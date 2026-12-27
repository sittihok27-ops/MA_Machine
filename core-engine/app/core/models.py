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


def default_value_for(data_type: DataType) -> Any:
    if data_type == DataType.BOOL:
        return False
    if data_type == DataType.INT:
        return 0
    if data_type == DataType.FLOAT:
        return 0.0
    return ""


class Tag(BaseModel):
    id: str
    name: str
    driver: str
    address: str
    data_type: DataType
    unit: str = ""
    value: Any = None
    quality: TagQuality = TagQuality.UNCERTAIN
    writable: bool = False
    timestamp: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )


class TagCreateRequest(BaseModel):
    id: str
    name: str
    driver: str = "simulator"
    address: str
    data_type: DataType = DataType.FLOAT
    unit: str = ""
    writable: bool = False


class TagUpdateRequest(BaseModel):
    name: str
    driver: str = "simulator"
    address: str
    data_type: DataType = DataType.FLOAT
    unit: str = ""
    writable: bool = False


class TagWriteRequest(BaseModel):
    value: Any
