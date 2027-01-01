import asyncio
from typing import Any, Callable
from app.core.models import DataType, TagQuality
from app.drivers.settings_store import load_driver_settings, save_driver_section

try:
    from asyncua import Client, ua
    HAS_ASYNCUA = True
except ImportError:
    Client = None  # type: ignore
    ua = None  # type: ignore
    HAS_ASYNCUA = False


class OpcUaDriver:
    """Async OPC UA Client Driver (DeviceXPlorer, Kepware, Siemens S7, Mitsubishi)."""

    def __init__(self, tag_engine: Any) -> None:
        self.tag_engine = tag_engine
        self.on_change: Callable[[], None] | None = None
        saved = load_driver_settings().get("opcua", {})
        self.endpoint_url: str = str(saved.get("endpoint_url") or "opc.tcp://127.0.0.1:52250")
        self.enabled: bool = False
        self.connected: bool = False
        self.poll_ms: int = int(saved.get("poll_ms") or 250)
        self._auto_connect: bool = bool(saved.get("auto_connect", False))
        self.last_error: str = ""
        self._client: Any = None
        self._lock = asyncio.Lock()
        self._task: asyncio.Task | None = None
        self._running = False

    def _get_tag(self, tag_id: str) -> Any:
        if hasattr(self.tag_engine, "get_tag"):
            return self.tag_engine.get_tag(tag_id)
        tags_map = getattr(self.tag_engine, "_tags", None) or getattr(self.tag_engine, "tags", {})
        return tags_map.get(tag_id)

    def _update_tag(self, tag_id: str, value: Any, quality: TagQuality) -> None:
        tag_obj = self._get_tag(tag_id)
        changed = tag_obj is None or tag_obj.value != value or tag_obj.quality != quality
        fn = getattr(self.tag_engine, "update_value", None) or getattr(
            self.tag_engine, "update_tag_value", None
        )
        if fn:
            fn(tag_id, value, quality)
        if changed and self.on_change:
            self.on_change()

    def get_status(self) -> dict[str, Any]:
        return {
            "endpoint_url": self.endpoint_url,
            "enabled": self.enabled,
            "connected": self.connected,
            "poll_ms": self.poll_ms,
            "last_error": self.last_error,
            "library_ready": HAS_ASYNCUA,
        }

    async def configure(
        self, endpoint_url: str, enabled: bool, poll_ms: int = 250
    ) -> dict[str, Any]:
        async with self._lock:
            await self._disconnect_client()
            self.endpoint_url = endpoint_url.strip() or "opc.tcp://127.0.0.1:52250"
            self.poll_ms = max(100, min(5000, int(poll_ms)))
            self.enabled = bool(enabled)
            self.last_error = ""
            if self.enabled:
                if not HAS_ASYNCUA:
                    self.enabled = False
                    self.last_error = "Missing 'asyncua' package. Run: pip install asyncua"
                else:
                    await self._connect_client()
            self._auto_connect = bool(enabled)
            save_driver_section("opcua", {
                "endpoint_url": self.endpoint_url,
                "poll_ms": self.poll_ms,
                "auto_connect": self._auto_connect,
            })
        return self.get_status()

    async def _connect_client(self) -> bool:
        if not HAS_ASYNCUA:
            self.last_error = "Missing 'asyncua' package."
            return False
        try:
            client = Client(url=self.endpoint_url, timeout=3.0)
            await client.connect()
            self._client = client
            self.connected = True
            self.last_error = ""
            return True
        except Exception as exc:
            self.connected = False
            self.last_error = f"OPC UA connect failed: {exc}"
            self._client = None
            return False

    async def _disconnect_client(self) -> None:
        self.connected = False
        if self._client is not None:
            try:
                await self._client.disconnect()
            except Exception:
                pass
        self._client = None

    def _cast_read_value(self, raw: Any, data_type: DataType) -> Any:
        if data_type == DataType.BOOL:
            return bool(raw)
        if data_type == DataType.INT:
            return int(float(raw))
        if data_type == DataType.FLOAT:
            return round(float(raw), 3)
        return str(raw)

    async def handle_write(self, tag: Any, value: Any) -> bool:
        if not self.enabled:
            raise RuntimeError("ยังไม่ได้กดเชื่อมต่อ OPC UA Server (Online > เชื่อมต่อ OPC UA Server)")
        await self.write_node(tag.address, tag.data_type, value)
        return True

    async def write_node(self, node_id: str, data_type: DataType, value: Any) -> None:
        if not self.enabled or not HAS_ASYNCUA:
            return
        async with self._lock:
            if not self.connected or self._client is None:
                ok = await self._connect_client()
                if not ok or self._client is None:
                    raise ConnectionError(self.last_error or "OPC UA not connected")
            try:
                node = self._client.get_node(ua.NodeId.from_string(node_id.strip()))
                try:
                    vtype = await node.read_data_type_as_variant_type()
                except Exception:
                    vtype = None

                if vtype == ua.VariantType.Boolean or (vtype is None and data_type == DataType.BOOL):
                    val: Any = (
                        value.strip().lower() in ("1", "true", "on")
                        if isinstance(value, str)
                        else bool(value)
                    )
                elif vtype in (ua.VariantType.Float, ua.VariantType.Double) or (
                    vtype is None and data_type == DataType.FLOAT
                ):
                    val = float(value)
                elif vtype == ua.VariantType.String:
                    val = str(value)
                elif data_type == DataType.INT or vtype in (
                    ua.VariantType.SByte,
                    ua.VariantType.Byte,
                    ua.VariantType.Int16,
                    ua.VariantType.UInt16,
                    ua.VariantType.Int32,
                    ua.VariantType.UInt32,
                    ua.VariantType.Int64,
                    ua.VariantType.UInt64,
                ):
                    val = (1 if value else 0) if isinstance(value, bool) else int(float(value))
                else:
                    val = str(value)

                if vtype is not None and hasattr(node, "write_data_value"):
                    try:
                        await node.write_data_value(ua.DataValue(ua.Variant(val, vtype)))
                    except Exception:
                        await node.write_value(val, vtype)
                elif vtype is not None:
                    await node.write_value(val, vtype)
                else:
                    await node.write_value(val)
            except Exception as exc:
                self.last_error = f"Write [{node_id}] failed: {exc}"
                raise

    def _map_variant_type(self, vtype: Any) -> str:
        if vtype == ua.VariantType.Boolean:
            return "BOOL"
        if vtype in (ua.VariantType.Float, ua.VariantType.Double):
            return "FLOAT"
        if vtype == ua.VariantType.String:
            return "STRING"
        return "INT"

    async def browse_nodes(self, max_depth: int = 4, max_nodes: int = 300) -> list[dict[str, Any]]:
        if not HAS_ASYNCUA:
            raise RuntimeError("Missing 'asyncua' package.")
        if not self.enabled:
            raise RuntimeError("กรุณากดเชื่อมต่อ OPC UA Server ก่อนใช้งาน Browse Tag")
        async with self._lock:
            if not self.connected or self._client is None:
                ok = await self._connect_client()
                if not ok or self._client is None:
                    raise ConnectionError(self.last_error or "OPC UA not connected")

            results: list[dict[str, Any]] = []
            visited: set[str] = set()
            root = getattr(getattr(self._client, "nodes", None), "objects", None)
            if root is None:
                root = self._client.get_node(ua.ObjectIds.ObjectsFolder)

            async def walk(node: Any, prefix: str, depth: int) -> None:
                if depth > max_depth or len(results) >= max_nodes:
                    return
                try:
                    children = await node.get_children()
                except Exception:
                    return
                for child in children:
                    if len(results) >= max_nodes:
                        break
                    nid = child.nodeid
                    nid_str = nid.to_string()
                    if nid_str in visited:
                        continue
                    visited.add(nid_str)
                    if nid.NamespaceIndex == 0 and nid.Identifier in (2253, 23470):
                        continue
                    try:
                        bname = await child.read_browse_name()
                        name = str(getattr(bname, "Name", "") or nid_str)
                    except Exception:
                        name = nid_str
                    if depth == 0 and name == "Server":
                        continue
                    try:
                        nclass = await child.read_node_class()
                    except Exception:
                        continue
                    path = f"{prefix}.{name}" if prefix else name
                    if nclass == ua.NodeClass.Variable:
                        dtype = "INT"
                        try:
                            vt = await child.read_data_type_as_variant_type()
                            dtype = self._map_variant_type(vt)
                        except Exception:
                            pass
                        results.append({
                            "node_id": nid_str,
                            "name": name,
                            "path": path,
                            "data_type": dtype,
                        })
                    elif nclass == ua.NodeClass.Object:
                        await walk(child, path, depth + 1)

            await walk(root, "", 0)
            return results

    async def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._task = asyncio.create_task(self._poll_loop())
        if self._auto_connect and HAS_ASYNCUA:
            asyncio.create_task(self._try_auto_connect())

    async def _try_auto_connect(self) -> None:
        async with self._lock:
            ok = await self._connect_client()
            if ok:
                self.enabled = True
                if self.on_change:
                    self.on_change()

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        async with self._lock:
            await self._disconnect_client()

    async def _poll_loop(self) -> None:
        while self._running:
            if self.enabled and HAS_ASYNCUA:
                snap = self.tag_engine.get_snapshot()
                opc_tags = [t for t in snap.get("tags", []) if t.get("driver") == "opcua"]
                if opc_tags:
                    async with self._lock:
                        if not self.connected or self._client is None:
                            await self._connect_client()
                        if self.connected and self._client is not None:
                            for t in opc_tags:
                                tag_obj = self._get_tag(t["id"])
                                if not tag_obj or not tag_obj.address.strip():
                                    continue
                                try:
                                    node = self._client.get_node(ua.NodeId.from_string(tag_obj.address.strip()))
                                    raw_val = await node.read_value()
                                    casted = self._cast_read_value(raw_val, tag_obj.data_type)
                                    self._update_tag(tag_obj.id, casted, TagQuality.GOOD)
                                except Exception as exc:
                                    self.last_error = f"Read [{tag_obj.address}]: {exc}"
                                    self._update_tag(tag_obj.id, tag_obj.value, TagQuality.BAD)
            await asyncio.sleep(self.poll_ms / 1000.0)
