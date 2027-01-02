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
from app.drivers.mitsubishi_mc import MitsubishiMCDriver
from app.drivers.opcua_client import OpcUaDriver
from app.storage.project_store import ProjectStore, open_native_file_dialog

project_store = ProjectStore("projects/Line01_Sim.ma")
tag_engine = TagEngine()
simulator = SimulatorDriver(tag_engine)
mc_driver = MitsubishiMCDriver(tag_engine)
opcua_driver = OpcUaDriver(tag_engine)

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
    groupId: str | None = None
    modelUrl: str | None = None
    type: str
    name: str
    position: list[float]
    rotationY: float = 0.0
    scale: list[float] = [1.0, 1.0, 1.0]
    bindTag: str = ""
    parentId: str | None = None
    driveMotorId: str | None = None
    driveCouplingId: str | None = None
    motion: dict[str, Any] | None = None
    spawner: dict[str, Any] | None = None
    behaviors: list[dict[str, Any]] | None = None
    solidCollider: bool = False


class SceneSaveRequest(BaseModel):
    objects: list[SceneObjectItem]


class WorkspaceSaveRequest(BaseModel):
    rules: list[dict[str, Any]] = []
    scriptCode: str = ""
    scriptLoopEnabled: bool = False
    simConfig: dict[str, Any] = {}


class CustomPartRequest(BaseModel):
    id: str | None = None
    baseType: str = "frame_block"
    name: str
    desc: str = ""
    category: str = "structure"
    categoryLabel: str = ""
    defaultScale: list[float] = [1.0, 1.0, 1.0]
    defaultTag: str = ""
    behaviors: list[dict[str, Any]] = []


class ExampleOpenRequest(BaseModel):
    example_id: str


class ProjectOpenRequest(BaseModel):
    filename: str


@asynccontextmanager
async def lifespan(app: FastAPI):
    reload_tags_from_store()
    project_store.load_or_seed_scene()
    project_store.load_workspace()
    await simulator.start(interval_sec=0.5)
    mc_driver.on_change = notify_ws_clients
    opcua_driver.on_change = notify_ws_clients
    if hasattr(tag_engine, "register_write_handler"):
        tag_engine.register_write_handler("mitsubishi_mc", mc_driver.handle_write)
        tag_engine.register_write_handler("opcua", opcua_driver.handle_write)
    else:
        tag_engine._write_handlers["mitsubishi_mc"] = mc_driver.handle_write
        tag_engine._write_handlers["opcua"] = opcua_driver.handle_write
    await mc_driver.start()
    await opcua_driver.start()
    yield
    await opcua_driver.stop()
    await mc_driver.stop()
    await simulator.stop()


app = FastAPI(
    title="MA Core Engine",
    version="2.1.0",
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
    info = project_store.get_info()
    return {
        "system": "MA Core Engine",
        "version": "2.1.0",
        "status": "ONLINE",
        "project": info["name"],
    }




class MCConfigRequest(BaseModel):
    host: str = "192.168.3.250"
    port: int = 5000
    enabled: bool = False
    poll_ms: int = 200


@app.get("/api/drivers/mc")
async def get_mc_status():
    return mc_driver.get_status()


@app.post("/api/drivers/mc/config")
async def set_mc_config(payload: MCConfigRequest):
    status = await mc_driver.configure(
        host=payload.host,
        port=payload.port,
        enabled=payload.enabled,
        poll_ms=payload.poll_ms,
    )
    notify_ws_clients()
    return status




class OpcUaConfigRequest(BaseModel):
    endpoint_url: str = "opc.tcp://127.0.0.1:49320"
    enabled: bool = False
    poll_ms: int = 250


@app.get("/api/drivers/opcua/browse")
async def browse_opcua_nodes():
    try:
        nodes = await opcua_driver.browse_nodes()
        return {"ok": True, "nodes": nodes}
    except Exception as exc:
        return {"ok": False, "error": str(exc), "nodes": []}


from pathlib import Path as _MPath
import re as _mre
from fastapi import Request as _MRequest, HTTPException as _MHTTPException
from fastapi.responses import FileResponse as _MFileResponse

USER_MODELS_DIR = _MPath(__file__).resolve().parents[1] / "user_models"
USER_MODELS_DIR.mkdir(parents=True, exist_ok=True)
ALLOWED_MODEL_EXTS = {".stl", ".glb", ".gltf"}


def _safe_model_name(raw_name: str) -> str:
    base = _MPath(raw_name or "model.stl").name
    stem = _mre.sub(r"[^a-zA-Z0-9._\u0e00-\u0e7f-]", "_", _MPath(base).stem).strip("._") or "model"
    ext = _MPath(base).suffix.lower()
    if ext not in ALLOWED_MODEL_EXTS:
        raise _MHTTPException(status_code=400, detail=f"รองรับเฉพาะ .stl, .glb, .gltf (ได้รับ {ext or 'ไม่มีนามสกุล'})")
    return f"{stem}{ext}"


@app.get("/api/models")
async def list_user_models():
    items = []
    for fp in sorted(USER_MODELS_DIR.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True):
        if fp.is_file() and fp.suffix.lower() in ALLOWED_MODEL_EXTS:
            items.append({
                "filename": fp.name,
                "ext": fp.suffix.lower(),
                "size_kb": round(fp.stat().st_size / 1024, 1),
                "url": f"/api/models/{fp.name}",
            })
    return {"ok": True, "models": items}


@app.post("/api/models/upload")
async def upload_user_model(request: _MRequest, filename: str = "model.stl"):
    safe_name = _safe_model_name(filename)
    data = await request.body()
    if not data:
        raise _MHTTPException(status_code=400, detail="ไม่พบข้อมูลไฟล์ 3D")
    if len(data) > 150 * 1024 * 1024:
        raise _MHTTPException(status_code=413, detail="ไฟล์ใหญ่เกิน 150MB")
    target = USER_MODELS_DIR / safe_name
    target.write_bytes(data)
    return {
        "ok": True,
        "filename": safe_name,
        "ext": target.suffix.lower(),
        "size_kb": round(len(data) / 1024, 1),
        "url": f"/api/models/{safe_name}",
    }


@app.get("/api/models/{filename}")
async def get_user_model(filename: str):
    safe_name = _MPath(filename).name
    target = USER_MODELS_DIR / safe_name
    if not target.exists() or not target.is_file():
        raise _MHTTPException(status_code=404, detail="ไม่พบไฟล์โมเดล")
    mtype = "model/gltf-binary" if target.suffix.lower() == ".glb" else "application/octet-stream"
    return _MFileResponse(target, filename=safe_name, media_type=mtype)


@app.delete("/api/models/{filename}")
async def delete_user_model(filename: str):
    safe_name = _MPath(filename).name
    target = USER_MODELS_DIR / safe_name
    if target.exists() and target.is_file():
        target.unlink()
    return {"ok": True, "filename": safe_name}


@app.get("/api/drivers/opcua")
async def get_opcua_status():
    return opcua_driver.get_status()


@app.post("/api/drivers/opcua/config")
async def set_opcua_config(payload: OpcUaConfigRequest):
    status = await opcua_driver.configure(
        endpoint_url=payload.endpoint_url,
        enabled=payload.enabled,
        poll_ms=payload.poll_ms,
    )
    notify_ws_clients()
    return status


@app.get("/api/project")
async def get_project_info():
    info = project_store.get_info()
    return {
        **info,
        "tag_count": tag_engine.get_snapshot()["count"],
    }


# ------------------------------------------------------------------
# v2.1 Custom User Parts & Categories Library (Part #23, #24...)
# ------------------------------------------------------------------
@app.get("/api/library/parts")
async def get_custom_library():
    return project_store.get_custom_library()


@app.post("/api/library/parts", status_code=201)
async def create_custom_part(payload: CustomPartRequest):
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="Part name is required.")
    saved = project_store.upsert_custom_part(payload.model_dump())
    return {"status": "SAVED", "part": saved, "library": project_store.get_custom_library()}


@app.put("/api/library/parts/{part_id}")
async def update_custom_part(part_id: str, payload: CustomPartRequest):
    data = payload.model_dump()
    data["id"] = part_id
    saved = project_store.upsert_custom_part(data)
    return {"status": "UPDATED", "part": saved, "library": project_store.get_custom_library()}


@app.delete("/api/library/parts/{part_id}")
async def delete_custom_part(part_id: str):
    if not project_store.delete_custom_part(part_id):
        raise HTTPException(status_code=404, detail=f"Custom part not found: {part_id}")
    return {"status": "DELETED", "id": part_id, "library": project_store.get_custom_library()}


# ------------------------------------------------------------------
# Native Windows File Explorer Dialogs & Blank New Project
# ------------------------------------------------------------------
@app.post("/api/projects/new-blank")
async def new_blank_project():
    project_store.new_blank_project()
    reload_tags_from_store()
    info = project_store.get_info()
    return {
        "status": "CREATED_BLANK",
        **info,
        "tag_count": tag_engine.get_snapshot()["count"],
    }


@app.post("/api/projects/dialog/open")
async def dialog_open_project():
    chosen = await asyncio.to_thread(
        open_native_file_dialog,
        "open",
        project_store.get_dialog_initial_dir(),
        "",
    )
    if not chosen:
        return {"status": "CANCELLED"}
    try:
        project_store.open_file_path(chosen)
        reload_tags_from_store()
        info = project_store.get_info()
        return {
            "status": "OPENED",
            **info,
            "tag_count": tag_engine.get_snapshot()["count"],
        }
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/projects/dialog/save-as")
async def dialog_save_as_project():
    default_name = project_store.display_name
    chosen = await asyncio.to_thread(
        open_native_file_dialog,
        "saveas",
        project_store.get_dialog_initial_dir(),
        default_name,
    )
    if not chosen:
        return {"status": "CANCELLED"}
    try:
        project_store.save_as_file_path(chosen)
        info = project_store.get_info()
        return {
            "status": "SAVED_AS",
            **info,
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/projects/examples")
async def list_examples():
    return {"examples": project_store.list_examples()}


@app.post("/api/projects/examples/open")
async def open_example_project(payload: ExampleOpenRequest):
    try:
        project_store.open_example(payload.example_id)
        reload_tags_from_store()
        info = project_store.get_info()
        return {
            "status": "OPENED_EXAMPLE",
            **info,
            "tag_count": tag_engine.get_snapshot()["count"],
        }
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.get("/api/projects")
async def list_projects():
    return {
        "active": project_store.get_info()["name"],
        "projects": project_store.list_projects(),
    }


@app.post("/api/projects/open")
async def open_project(payload: ProjectOpenRequest):
    try:
        project_store.switch_project(payload.filename)
        reload_tags_from_store()
        info = project_store.get_info()
        return {
            "status": "OPENED",
            **info,
            "tag_count": tag_engine.get_snapshot()["count"],
        }
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=404, detail=str(exc))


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
        project_store.import_project_bytes(filename, raw_bytes)
        reload_tags_from_store()
        info = project_store.get_info()
        return {
            "status": "IMPORTED",
            **info,
            "tag_count": tag_engine.get_snapshot()["count"],
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ------------------------------------------------------------------
# 3D Scene & Workspace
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


@app.post("/api/scene/clear")
async def clear_scene():
    objects = project_store.clear_scene()
    return {"status": "CLEARED", "objects": objects}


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
