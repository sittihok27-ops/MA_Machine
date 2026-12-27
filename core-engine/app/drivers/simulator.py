import asyncio
import random
from abc import ABC, abstractmethod
from typing import Any
from app.core.models import DataType, Tag, TagQuality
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
    """จำลองเครื่องจักรสายพาน + มอเตอร์ + กล้องตรวจจับ OK/NG"""

    def __init__(self, engine: TagEngine) -> None:
        super().__init__(name="simulator", engine=engine)
        self.is_running_cmd = True
        self.speed_hz = 35.0
        self.motor_temp = 32.0
        self.ok_count = 0
        self.ng_count = 0

    async def setup_tags(self) -> None:
        default_tags = [
            Tag(
                id="SYS.RUN_CMD",
                name="Machine Run Command",
                driver=self.name,
                address="SIM_M0",
                data_type=DataType.BOOL,
                value=self.is_running_cmd,
                quality=TagQuality.GOOD,
                writable=True,
            ),
            Tag(
                id="CONV.SPEED_HZ",
                name="Conveyor Speed Setpoint",
                driver=self.name,
                address="SIM_D100",
                data_type=DataType.FLOAT,
                unit="Hz",
                value=self.speed_hz,
                quality=TagQuality.GOOD,
                writable=True,
            ),
            Tag(
                id="MOTOR.TEMP_C",
                name="Main Motor Temperature",
                driver=self.name,
                address="SIM_D102",
                data_type=DataType.FLOAT,
                unit="°C",
                value=self.motor_temp,
                quality=TagQuality.GOOD,
                writable=False,
            ),
            Tag(
                id="QC.OK_COUNT",
                name="Vision QC Good Count",
                driver=self.name,
                address="SIM_D200",
                data_type=DataType.INT,
                unit="pcs",
                value=self.ok_count,
                quality=TagQuality.GOOD,
                writable=False,
            ),
            Tag(
                id="QC.NG_COUNT",
                name="Vision QC Reject Count",
                driver=self.name,
                address="SIM_D202",
                data_type=DataType.INT,
                unit="pcs",
                value=self.ng_count,
                quality=TagQuality.GOOD,
                writable=False,
            ),
            Tag(
                id="ALM.OVERHEAT",
                name="Motor Overheat Alarm (>75°C)",
                driver=self.name,
                address="SIM_M100",
                data_type=DataType.BOOL,
                value=False,
                quality=TagQuality.GOOD,
                writable=False,
            ),
        ]
        for tag in default_tags:
            self.engine.register_tag(tag)

    async def write(self, tag: Tag, value: Any) -> bool:
        if tag.id == "SYS.RUN_CMD":
            self.is_running_cmd = bool(value)
            return True
        if tag.id == "CONV.SPEED_HZ":
            # ล็อกช่วงความถี่ 0 - 60 Hz เหมือน Inverter จริง
            self.speed_hz = max(0.0, min(60.0, float(value)))
            return True
        return False

    async def poll_once(self) -> None:
        if self.is_running_cmd and self.speed_hz > 0:
            # อุณหภูมิมอเตอร์ค่อยๆ ไต่ตามความเร็วสายพาน
            target_temp = 35.0 + (self.speed_hz * 0.75)
            self.motor_temp += (target_temp - self.motor_temp) * 0.08 + random.uniform(-0.3, 0.4)

            # จำลองชิ้นงานผ่านกล้องตามความเร็วสายพาน
            if random.random() < (self.speed_hz / 100.0):
                if random.random() < 0.08:
                    self.ng_count += 1
                else:
                    self.ok_count += 1
        else:
            # หยุดเครื่อง อุณหภูมิค่อยๆ เย็นลงสู่อุณหภูมิห้อง (30°C)
            self.motor_temp += (30.0 - self.motor_temp) * 0.1

        overheat = self.motor_temp >= 75.0

        self.engine.update_value("SYS.RUN_CMD", self.is_running_cmd)
        self.engine.update_value("CONV.SPEED_HZ", round(self.speed_hz, 2))
        self.engine.update_value("MOTOR.TEMP_C", round(self.motor_temp, 2))
        self.engine.update_value("QC.OK_COUNT", self.ok_count)
        self.engine.update_value("QC.NG_COUNT", self.ng_count)
        self.engine.update_value("ALM.OVERHEAT", overheat)
