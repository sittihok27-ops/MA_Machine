import asyncio
from contextlib import asynccontextmanager
from typing import Any
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel
from app.core.models import (
    Tag,
    TagCreateRequest,
    TagQuality,
    TagUpdateRequest,
    TagWriteRequest,
    default_value_for,
)
from app.core.tag_engine import TagEngine
from app.drivers.simulator import SimulatorDriver
from app.storage.project_store import ProjectStore

# ส่งชื่อเดิม .ma เพื่ออัปเกรดไฟล์เก่าเป็น Line01_Sim.maproj อัตโนมัติในครั้งแรก
project_store = ProjectStore("projects/Line01_Sim.ma")
tag_engine = TagEngine()
simulator = SimulatorDriver(tag_engine)

# เก็บ Event ของ WebSocket ทุกตัว เพื่อยิงค่าเข้าหน้า Monitor ทันทีเมื่อ Tag เปลี่ยน
ws_notify_events: set[asyncio.Event] = set()


def notify_ws_clients() -> None:
    for ev in list(ws_notify_events):
        ev.set()


def reload_tags_from_store() -> None:
    snap = tag_engine.get_snapshot()
    for t in snap.get("tags", []):
        tag_engine.unregister_tag(t["id"])
    for tag in project_store.load_or_seed_tags():
        tag_engine.register_tag(tag)
    notify_ws_clients()


class SceneObjectItem(BaseModel):
    id: str
    type: str
    name: str
    position: list[float]
    rotationY: float = 0.0
    scale: list[float] = [1.0, 1.0, 1.0]
    bindTag: str = ""
    parentId: str | None = None
    driveMotorId: str | None = None
    driveCouplingId: str | None = None


class SceneSaveRequest(BaseModel):
    objects: list[SceneObjectItem]


class WorkspaceSaveRequest(BaseModel):
    rules: list[dict[str, Any]] = []
    scriptCode: str = ""
    scriptLoopEnabled: bool = False
    simConfig: dict[str, Any] = {}


class ProjectCreateRequest(BaseModel):
    name: str
    template: str = "coupled_laser"


class ProjectOpenRequest(BaseModel):
    filename: str


class ProjectSaveAsRequest(BaseModel):
    name: str


@asynccontextmanager
async def lifespan(app: FastAPI):
    reload_tags_from_store()
    project_store.load_or_seed_scene()
    project_store.load_workspace()
    await simulator.start(interval_sec=0.5)
    yield
    await simulator.stop()


app = FastAPI(
    title="MA Core Engine",
    version="1.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
async def health_check():
    return {
        "system": "MA Core Engine",
        "version": "1.1.0",
        "status": "ONLINE",
        "project": project_store.get_info()["name"],
    }


@app.get("/api/project")
async def get_project_info():
    info = project_store.get_info()
    return {
        **info,
        "tag_count": tag_engine.get_snapshot()["count"],
    }


# ------------------------------------------------------------------
# .maproj Project File Management (New / Open / Save As / Export / Import)
# ------------------------------------------------------------------
@app.get("/api/projects")
async def list_projects():
    return {
        "active": project_store.get_info()["name"],
        "projects": project_store.list_projects(),
    }


@app.post("/api/projects/new", status_code=201)
async def create_project(payload: ProjectCreateRequest):
    try:
        path = project_store.create_project(payload.name, payload.template)
        reload_tags_from_store()
        return {
            "status": "CREATED",
            "project": path.name,
            "tag_count": tag_engine.get_snapshot()["count"],
        }
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc))


@app.post("/api/projects/open")
async def open_project(payload: ProjectOpenRequest):
    try:
        path = project_store.switch_project(payload.filename)
        reload_tags_from_store()
        return {
            "status": "OPENED",
            "project": path.name,
            "tag_count": tag_engine.get_snapshot()["count"],
        }
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.post("/api/projects/save-as")
async def save_project_as(payload: ProjectSaveAsRequest):
    path = project_store.save_as_project(payload.name)
    return {
        "status": "SAVED_AS",
        "project": path.name,
    }


@app.get("/api/projects/export")
async def export_project():
    info = project_store.get_info()
    data = project_store.read_project_bytes()
    return Response(
        content=data,
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{info["name"]}"'},
    )


@app.post("/api/projects/import")
async def import_project(request: Request, filename: str = "Imported.maproj"):
    raw_bytes = await request.body()
    try:
        path = project_store.import_project_bytes(filename, raw_bytes)
        reload_tags_from_store()
        return {
            "status": "IMPORTED",
            "project": path.name,
            "tag_count": tag_engine.get_snapshot()["count"],
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ------------------------------------------------------------------
# 3D Scene & All-in-One Workspace (Rules / Script / Laser / Workpiece)
# ------------------------------------------------------------------
@app.get("/api/scene")
async def get_scene():
    return {
        "project": project_store.get_info()["name"],
        "objects": project_store.load_or_seed_scene(),
    }


@app.put("/api/scene")
async def save_scene(payload: SceneSaveRequest):
    serialized = [obj.model_dump() for obj in payload.objects]
    project_store.save_scene(serialized)
    return {"status": "SAVED", "count": len(serialized)}


@app.post("/api/scene/reset")
async def reset_scene():
    objects = project_store.reset_scene()
    return {"status": "RESET", "objects": objects}


@app.get("/api/workspace")
async def get_workspace():
    return {
        "project": project_store.get_info()["name"],
        "workspace": project_store.load_workspace(),
    }


@app.put("/api/workspace")
async def save_workspace(payload: WorkspaceSaveRequest):
    project_store.save_workspace(payload.model_dump())
    return {"status": "SAVED"}


# ------------------------------------------------------------------
# Live Tags & Instant WebSocket Stream
# ------------------------------------------------------------------
@app.get("/api/tags")
async def list_tags():
    return tag_engine.get_snapshot()


@app.post("/api/tags", status_code=201)
async def create_tag(payload: TagCreateRequest):
    clean_id = payload.id.strip().upper()
    if not clean_id:
        raise HTTPException(status_code=400, detail="Tag ID ห้ามว่าง")
    if tag_engine.get_tag(clean_id):
        raise HTTPException(status_code=409, detail=f"มี Tag '{clean_id}' อยู่ในโปรเจกต์แล้ว")

    new_tag = Tag(
        id=clean_id,
        name=payload.name.strip() or clean_id,
        driver=payload.driver.strip(),
        address=payload.address.strip(),
        data_type=payload.data_type,
        unit=payload.unit.strip(),
        value=default_value_for(payload.data_type),
        quality=TagQuality.GOOD if payload.driver == "simulator" else TagQuality.UNCERTAIN,
        writable=payload.writable,
    )
    project_store.upsert_tag(new_tag)
    tag_engine.register_tag(new_tag)
    notify_ws_clients()
    return {"status": "CREATED", "tag": new_tag.model_dump(mode="json")}


@app.put("/api/tags/{tag_id}")
async def update_tag(tag_id: str, payload: TagUpdateRequest):
    existing = tag_engine.get_tag(tag_id)
    if not existing:
        raise HTTPException(status_code=404, detail=f"ไม่พบ Tag: {tag_id}")

    keep_value = (
        existing.value
        if existing.data_type == payload.data_type
        else default_value_for(payload.data_type)
    )
    updated = Tag(
        id=tag_id,
        name=payload.name.strip() or tag_id,
        driver=payload.driver.strip(),
        address=payload.address.strip(),
        data_type=payload.data_type,
        unit=payload.unit.strip(),
        value=keep_value,
        quality=TagQuality.GOOD if payload.driver == "simulator" else TagQuality.UNCERTAIN,
        writable=payload.writable,
    )
    project_store.upsert_tag(updated)
    tag_engine.register_tag(updated)
    notify_ws_clients()
    return {"status": "UPDATED", "tag": updated.model_dump(mode="json")}


@app.delete("/api/tags/{tag_id}")
async def delete_tag(tag_id: str):
    if not tag_engine.get_tag(tag_id):
        raise HTTPException(status_code=404, detail=f"ไม่พบ Tag: {tag_id}")

    project_store.delete_tag(tag_id)
    tag_engine.unregister_tag(tag_id)
    notify_ws_clients()
    return {"status": "DELETED", "id": tag_id}


@app.post("/api/tags/{tag_id}/write")
async def write_tag(tag_id: str, payload: TagWriteRequest):
    try:
        updated = await tag_engine.write_tag(tag_id, payload.value)
        notify_ws_clients()
        return {"status": "OK", "tag": updated.model_dump(mode="json")}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.websocket("/ws/tags")
async def websocket_tags(websocket: WebSocket):
    await websocket.accept()
    notify_event = asyncio.Event()
    ws_notify_events.add(notify_event)
    try:
        while True:
            notify_event.clear()
            await websocket.send_json(tag_engine.get_snapshot())
            try:
                await asyncio.wait_for(notify_event.wait(), timeout=0.5)
            except asyncio.TimeoutError:
                pass
    except WebSocketDisconnect:
        pass
    finally:
        ws_notify_events.discard(notify_event)
