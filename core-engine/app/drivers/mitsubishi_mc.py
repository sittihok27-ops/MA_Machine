from app.drivers.settings_store import load_driver_settings, save_driver_section
import asyncio
import re
import struct
from typing import Any
from app.core.models import DataType, TagQuality

# SLMP 3E Binary Device Codes (iQ-F FX5U / Q / L Series)
DEVICE_CODES: dict[str, tuple[int, bool, int]] = {
    # code, is_bit, base (8=octal for FX5U X/Y, 10=decimal)
    "X": (0x9C, True, 8),
    "Y": (0x9D, True, 8),
    "M": (0x90, True, 10),
    "L": (0x92, True, 10),
    "B": (0xA0, True, 16),
    "D": (0xA8, False, 10),
    "W": (0xB4, False, 16),
    "R": (0xAF, False, 10),
}


def parse_mc_address(address: str) -> tuple[int, int, bool]:
    """Parse FX5U address like X0, Y10, M100, D200 -> (device_code, head_num, is_bit)."""
    clean = address.strip().upper()
    m = re.match(r"^([A-Z]+)([0-9A-F]+)$", clean)
    if not m:
        raise ValueError(f"Invalid Mitsubishi address: {address}")
    prefix, num_str = m.group(1), m.group(2)
    if prefix not in DEVICE_CODES:
        raise ValueError(f"Unsupported Mitsubishi device: {prefix}")
    dev_code, is_bit, base = DEVICE_CODES[prefix]
    head_num = int(num_str, base)
    return dev_code, head_num, is_bit


def build_3e_frame(command: int, subcommand: int, payload: bytes) -> bytes:
    body = struct.pack("<HHH", 0x0010, command, subcommand) + payload
    header = struct.pack("<HBBHBH", 0x0050, 0x00, 0xFF, 0x03FF, 0x00, len(body))
    return header + body


class MitsubishiMCDriver:
    """Async TCP SLMP 3E Binary Driver for Mitsubishi FX5U / GX Works3."""

    def __init__(self, tag_engine: Any) -> None:
        self.tag_engine = tag_engine
        self.on_change = None
        self.host: str = "192.168.3.250"
        self.port: int = 5000
        self.enabled: bool = False
        self.connected: bool = False
        self.poll_ms: int = 200
        self.last_error: str = ""
        self._reader: asyncio.StreamReader | None = None
        self._writer: asyncio.StreamWriter | None = None
        self._lock = asyncio.Lock()
        self._task: asyncio.Task | None = None
        self._running = False

        _saved_mc = load_driver_settings().get("mitsubishi_mc", {})
        if _saved_mc.get("host"):
            self.host = str(_saved_mc["host"])
        if _saved_mc.get("port"):
            self.port = int(_saved_mc["port"])
        if hasattr(self, "poll_ms") and _saved_mc.get("poll_ms"):
            self.poll_ms = int(_saved_mc["poll_ms"])

    def get_status(self) -> dict[str, Any]:
        return {
            "host": self.host,
            "port": self.port,
            "enabled": self.enabled,
            "connected": self.connected,
            "poll_ms": self.poll_ms,
            "last_error": self.last_error,
        }

    async def configure(
        self, host: str, port: int, enabled: bool, poll_ms: int = 200
    ) -> dict[str, Any]:
        async with self._lock:
            await self._close_socket()
            self.host = host.strip() or "192.168.3.250"
            self.port = max(1, min(65535, int(port)))
            self.poll_ms = max(50, min(5000, int(poll_ms)))
            self.enabled = bool(enabled)
            self.last_error = ""
            if self.enabled:
                await self._connect_socket()
        save_driver_section("mitsubishi_mc", {
            "host": self.host,
            "port": self.port,
            "poll_ms": getattr(self, "poll_ms", 250),
        })
        return self.get_status()

    async def _connect_socket(self) -> bool:
        try:
            self._reader, self._writer = await asyncio.wait_for(
                asyncio.open_connection(self.host, self.port), timeout=2.0
            )
            self.connected = True
            self.last_error = ""
            return True
        except Exception as exc:
            self.connected = False
            self.last_error = f"Connect failed ({self.host}:{self.port}): {exc}"
            await self._close_socket()
            return False

    async def _close_socket(self) -> None:
        self.connected = False
        if self._writer is not None:
            try:
                self._writer.close()
                await self._writer.wait_closed()
            except Exception:
                pass
        self._reader = None
        self._writer = None

    async def _exchange(self, frame: bytes) -> bytes:
        if not self.connected or not self._writer or not self._reader:
            ok = await self._connect_socket()
            if not ok or not self._writer or not self._reader:
                raise ConnectionError(self.last_error or "Not connected to PLC")
        try:
            self._writer.write(frame)
            await self._writer.drain()
            hdr = await asyncio.wait_for(self._reader.readexactly(9), timeout=2.0)
            resp_len = struct.unpack_from("<H", hdr, 7)[0]
            body = await asyncio.wait_for(self._reader.readexactly(resp_len), timeout=2.0)
            end_code = struct.unpack_from("<H", body, 0)[0]
            if end_code != 0:
                raise RuntimeError(f"PLC SLMP Error Code: 0x{end_code:04X}")
            return body[2:]
        except Exception as exc:
            self.last_error = str(exc)
            await self._close_socket()
            raise

    async def read_device(self, address: str, data_type: DataType) -> Any:
        dev_code, head_num, is_bit = parse_mc_address(address)
        points = 2 if (not is_bit and data_type == DataType.FLOAT) else 1
        subcmd = 0x0001 if is_bit else 0x0000
        head_3b = head_num.to_bytes(3, "little")
        payload = head_3b + struct.pack("<BH", dev_code, points)
        frame = build_3e_frame(0x0401, subcmd, payload)
        data = await self._exchange(frame)

        if is_bit:
            return bool(data[0] & 0x10) if data else False
        if data_type == DataType.FLOAT and len(data) >= 4:
            return round(struct.unpack("<f", data[:4])[0], 3)
        if len(data) >= 2:
            val = struct.unpack("<h", data[:2])[0]
            return bool(val) if data_type == DataType.BOOL else val
        return 0

    async def handle_write(self, tag: Any, value: Any) -> bool:
        if not self.enabled:
            raise RuntimeError("ยังไม่ได้กดเชื่อมต่อ PLC FX5U")
        await self.write_device(tag.address, tag.data_type, value)
        return True

    async def write_device(self, address: str, data_type: DataType, value: Any) -> None:
        if not self.enabled:
            return
        async with self._lock:
            dev_code, head_num, is_bit = parse_mc_address(address)
            head_3b = head_num.to_bytes(3, "little")
            if is_bit:
                subcmd = 0x0001
                bit_byte = bytes([0x10 if bool(value) else 0x00])
                payload = head_3b + struct.pack("<BH", dev_code, 1) + bit_byte
            elif data_type == DataType.FLOAT:
                subcmd = 0x0000
                payload = head_3b + struct.pack("<BHf", dev_code, 2, float(value))
            else:
                subcmd = 0x0000
                int_val = 1 if value is True else (0 if value is False else int(float(value)))
                int_val = max(-32768, min(32767, int_val))
                payload = head_3b + struct.pack("<BHh", dev_code, 1, int_val)
            frame = build_3e_frame(0x1401, subcmd, payload)
            await self._exchange(frame)

    async def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._task = asyncio.create_task(self._poll_loop())

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        async with self._lock:
            await self._close_socket()

    async def _poll_loop(self) -> None:
        while self._running:
            if self.enabled:
                snap = self.tag_engine.get_snapshot()
                mc_tags = [t for t in snap.get("tags", []) if t.get("driver") == "mitsubishi_mc"]
                if mc_tags:
                    async with self._lock:
                        for t in mc_tags:
                            tag_obj = self.tag_engine.get_tag(t["id"])
                            if not tag_obj:
                                continue
                            try:
                                val = await self.read_device(tag_obj.address, tag_obj.data_type)
                                (getattr(self.tag_engine, 'update_value', None) or getattr(self.tag_engine, 'update_tag_value'))(tag_obj.id, val, TagQuality.GOOD)
                            except Exception:
                                (getattr(self.tag_engine, 'update_value', None) or getattr(self.tag_engine, 'update_tag_value'))(
                                    tag_obj.id, tag_obj.value, TagQuality.BAD
                                )
                                break
            await asyncio.sleep(self.poll_ms / 1000.0)
