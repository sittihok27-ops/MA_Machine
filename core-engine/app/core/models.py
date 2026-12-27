from datetime import datetime, timezone
from enum import Enum
from typing import Any
from pydantic import BaseModel, Field


class DataType(str, Enum):
    BOOL = "BOOL"
    INT = "INT"
    FLOAT = "FLOAT"
    STRING = "STRING"


class TagQuality(str, Enum):
    GOOD = "GOOD"
    BAD = "BAD"
    UNCERTAIN = "UNCERTAIN"


class Tag(BaseModel):
    id: str                         # เช่น "CONV.SPEED_HZ"
    name: str                       # ชื่ออ่านง่าย เช่น "Conveyor Speed"
    driver: str                     # ต้นทาง เช่น "simulator", "mitsubishi_mc", "opcua"
    address: str                    # แอดเดรสปลายทาง เช่น "D100", "M0", "SIM_SPEED"
    data_type: DataType
    unit: str = ""
    value: Any = None
    quality: TagQuality = TagQuality.UNCERTAIN
    writable: bool = False
    timestamp: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )


class TagWriteRequest(BaseModel):
    value: Any
