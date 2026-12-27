from datetime import datetime, timezone
from typing import Any, Callable, Awaitable
from app.core.models import DataType, Tag, TagQuality


class TagEngine:
    def __init__(self) -> None:
        self._tags: dict[str, Tag] = {}
        self._write_handlers: dict[str, Callable[[Tag, Any], Awaitable[bool]]] = {}

    def register_driver_writer(
        self, driver_name: str, handler: Callable[[Tag, Any], Awaitable[bool]]
    ) -> None:
        self._write_handlers[driver_name] = handler

    def register_tag(self, tag: Tag) -> None:
        self._tags[tag.id] = tag

    def unregister_tag(self, tag_id: str) -> bool:
        return self._tags.pop(tag_id, None) is not None

    def get_tags_by_driver(self, driver_name: str) -> list[Tag]:
        return [t for t in self._tags.values() if t.driver == driver_name]

    def update_value(
        self, tag_id: str, value: Any, quality: TagQuality = TagQuality.GOOD
    ) -> None:
        tag = self._tags.get(tag_id)
        if not tag:
            return
        tag.value = value
        tag.quality = quality
        tag.timestamp = datetime.now(timezone.utc).isoformat()

    def get_tag(self, tag_id: str) -> Tag | None:
        return self._tags.get(tag_id)

    def get_snapshot(self) -> dict[str, Any]:
        return {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "count": len(self._tags),
            "tags": [tag.model_dump(mode="json") for tag in self._tags.values()],
        }

    async def write_tag(self, tag_id: str, raw_value: Any) -> Tag:
        tag = self._tags.get(tag_id)
        if not tag:
            raise KeyError(f"ไม่พบ Tag: {tag_id}")
        if not tag.writable:
            raise PermissionError(f"Tag '{tag_id}' เป็นแบบอ่านอย่างเดียว (Read-Only)")

        try:
            if tag.data_type == DataType.BOOL:
                if isinstance(raw_value, str):
                    value = raw_value.lower() in ("true", "1", "on")
                else:
                    value = bool(raw_value)
            elif tag.data_type == DataType.INT:
                value = int(raw_value)
            elif tag.data_type == DataType.FLOAT:
                value = float(raw_value)
            else:
                value = str(raw_value)
        except (ValueError, TypeError) as exc:
            raise ValueError(f"ชนิดข้อมูลไม่ถูกต้องสำหรับ {tag.data_type}") from exc

        handler = self._write_handlers.get(tag.driver)
        if not handler:
            raise RuntimeError(f"ไม่พบ Driver '{tag.driver}' ที่เชื่อมต่ออยู่")

        ok = await handler(tag, value)
        if not ok:
            raise RuntimeError(f"Driver '{tag.driver}' ปฏิเสธการเขียนค่าไปยัง {tag_id}")

        self.update_value(tag_id, value, TagQuality.GOOD)
        return tag
