import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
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

project_store = ProjectStore("projects/Line01_Sim.ma")
tag_engine = TagEngine()
simulator = SimulatorDriver(tag_engine)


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


@asynccontextmanager
async def lifespan(app: FastAPI):
    for tag in project_store.load_or_seed_tags():
        tag_engine.register_tag(tag)
    project_store.load_or_seed_scene()
    await simulator.start(interval_sec=0.5)
    yield
    await simulator.stop()


app = FastAPI(
    title="MA Core Engine",
    version="0.5.0",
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
        "version": "0.5.0",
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
    return {"status": "UPDATED", "tag": updated.model_dump(mode="json")}


@app.delete("/api/tags/{tag_id}")
async def delete_tag(tag_id: str):
    if not tag_engine.get_tag(tag_id):
        raise HTTPException(status_code=404, detail=f"ไม่พบ Tag: {tag_id}")

    project_store.delete_tag(tag_id)
    tag_engine.unregister_tag(tag_id)
    return {"status": "DELETED", "id": tag_id}


@app.post("/api/tags/{tag_id}/write")
async def write_tag(tag_id: str, payload: TagWriteRequest):
    try:
        updated = await tag_engine.write_tag(tag_id, payload.value)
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
    try:
        while True:
            await websocket.send_json(tag_engine.get_snapshot())
            await asyncio.sleep(0.5)
    except WebSocketDisconnect:
        pass
