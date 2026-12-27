import asyncio
import random
from abc import ABC, abstractmethod
from typing import Any
from app.core.models import Tag, TagQuality
from app.core.tag_engine import TagEngine


class BaseDriver(ABC):
    """แม่แบบสำหรับ Driver ทุกตัวในอนาคต (Mitsubishi, Siemens, OPC UA, Camera)"""

    def __init__(self, name: str, engine: TagEngine) -> None:
        self.name = name
        self.engine = engine
        self._running = False
        self._task: asyncio.Task | None = None

    @abstractmethod
    async def setup_tags(self) -> None:
        ...

    @abstractmethod
    async def poll_once(self) -> None:
        ...

    @abstractmethod
    async def write(self, tag: Tag, value: Any) -> bool:
        ...

    async def start(self, interval_sec: float = 0.5) -> None:
        await self.setup_tags()
        self.engine.register_driver_writer(self.name, self.write)
        self._running = True
        self._task = asyncio.create_task(self._loop(interval_sec))

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    async def _loop(self, interval_sec: float) -> None:
        while self._running:
            await self.poll_once()
            await asyncio.sleep(interval_sec)


class SimulatorDriver(BaseDriver):
    """จำลองเครื่องจักร + รองรับ Memory Tag ที่ผู้ใช้สร้างเพิ่มเอง"""

    def __init__(self, engine: TagEngine) -> None:
        super().__init__(name="simulator", engine=engine)
        self.is_running_cmd = True
        self.speed_hz = 35.0
        self.motor_temp = 32.0
        self.ok_count = 0
        self.ng_count = 0
        self.custom_memory: dict[str, Any] = {}

    async def setup_tags(self) -> None:
        # โหลด Tag จากไฟล์โปรเจกต์ .ma ผ่าน main.py แทนการฮาร์ดโค้ด
        pass

    async def write(self, tag: Tag, value: Any) -> bool:
        if tag.address == "SIM_M0":
            self.is_running_cmd = bool(value)
            return True
        if tag.address == "SIM_D100":
            self.speed_hz = max(0.0, min(60.0, float(value)))
            return True
        # รองรับการเขียนค่าลง Tag จำลองที่ผู้ใช้สร้างเพิ่มเอง
        self.custom_memory[tag.address] = value
        return True

    async def poll_once(self) -> None:
        if self.is_running_cmd and self.speed_hz > 0:
            target_temp = 35.0 + (self.speed_hz * 0.75)
            self.motor_temp += (target_temp - self.motor_temp) * 0.08 + random.uniform(-0.3, 0.4)

            if random.random() < (self.speed_hz / 100.0):
                if random.random() < 0.08:
                    self.ng_count += 1
                else:
                    self.ok_count += 1
        else:
            self.motor_temp += (30.0 - self.motor_temp) * 0.1

        overheat = self.motor_temp >= 75.0

        builtin_values: dict[str, Any] = {
            "SIM_M0": self.is_running_cmd,
            "SIM_D100": round(self.speed_hz, 2),
            "SIM_D102": round(self.motor_temp, 2),
            "SIM_D200": self.ok_count,
            "SIM_D202": self.ng_count,
            "SIM_M100": overheat,
        }

        for tag in self.engine.get_tags_by_driver(self.name):
            if tag.address in builtin_values:
                self.engine.update_value(tag.id, builtin_values[tag.address], TagQuality.GOOD)
            elif tag.address in self.custom_memory:
                self.engine.update_value(tag.id, self.custom_memory[tag.address], TagQuality.GOOD)
            else:
                self.engine.update_value(tag.id, tag.value, TagQuality.GOOD)
