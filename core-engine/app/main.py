import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from app.core.models import TagWriteRequest
from app.core.tag_engine import TagEngine
from app.drivers.simulator import SimulatorDriver

tag_engine = TagEngine()
simulator = SimulatorDriver(tag_engine)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # เปิดเครื่องจำลองตอนรันเซิร์ฟเวอร์
    await simulator.start(interval_sec=0.5)
    yield
    # ปิดเครื่องจำลองอย่างเรียบร้อยตอนหยุดเซิร์ฟเวอร์
    await simulator.stop()


app = FastAPI(
    title="MA Core Engine",
    version="0.1.0",
    lifespan=lifespan,
)

# เปิด CORS เพื่อให้ MA Machine Studio และ MA View เชื่อมต่อเข้ามาได้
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
        "version": "0.1.0",
        "status": "ONLINE",
    }


@app.get("/api/tags")
async def list_tags():
    """ดึงค่า Tag ทั้งหมด"""
    return tag_engine.get_snapshot()


@app.post("/api/tags/{tag_id}/write")
async def write_tag(tag_id: str, payload: TagWriteRequest):
    """สั่งเขียนค่าไปยัง Tag (เช่น สั่ง Start/Stop หรือปรับ Hz)"""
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
    """ท่อส่งข้อมูล Real-time ให้หน้าจอ PC และมือถือ"""
    await websocket.accept()
    try:
        while True:
            await websocket.send_json(tag_engine.get_snapshot())
            await asyncio.sleep(0.5)
    except WebSocketDisconnect:
        pass
