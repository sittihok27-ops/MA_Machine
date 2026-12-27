import json
import sqlite3
from pathlib import Path
from typing import Any
from app.core.models import DataType, Tag, TagQuality, default_value_for


DEFAULT_TAGS = [
    ("SYS.RUN_CMD", "Machine Run Command", "simulator", "SIM_M0", "BOOL", "", 1),
    ("CONV.SPEED_HZ", "Conveyor Speed Setpoint", "simulator", "SIM_D100", "FLOAT", "Hz", 1),
    ("MOTOR.TEMP_C", "Main Motor Temperature", "simulator", "SIM_D102", "FLOAT", "°C", 0),
    ("QC.OK_COUNT", "Vision QC Good Count", "simulator", "SIM_D200", "INT", "pcs", 0),
    ("QC.NG_COUNT", "Vision QC Reject Count", "simulator", "SIM_D202", "INT", "pcs", 0),
    ("ALM.OVERHEAT", "Motor Overheat Alarm (>75°C)", "simulator", "SIM_M100", "BOOL", "", 0),
]

# เซ็นเซอร์ 3D (สร้างเพิ่มให้อัตโนมัติแม้เปิดไฟล์โปรเจกต์เดิม)
SENSOR_SYSTEM_TAGS = [
    ("SENS.PHOTO_1", "3D Photoelectric Sensor", "simulator", "SIM_X0", "BOOL", "", 1),
    ("SENS.METAL_1", "3D Inductive Metal Sensor", "simulator", "SIM_X1", "BOOL", "", 1),
]

DEFAULT_SCENE_OBJECTS: list[dict[str, Any]] = [
    {
        "id": "conv-01",
        "type": "conveyor",
        "name": "Main Belt Conveyor",
        "position": [0.0, 0.0, 0.0],
        "rotationY": 0.0,
        "scale": [4.8, 1.0, 1.0],
        "bindTag": "CONV.SPEED_HZ",
        "parentId": None,
        "driveMotorId": "motor-01",
        "driveCouplingId": "belt-01",
    },
    {
        "id": "motor-01",
        "type": "motor",
        "name": "Main Drive Motor",
        "position": [-2.1, 0.45, 0.92],
        "rotationY": 0.0,
        "scale": [1.0, 1.0, 1.0],
        "bindTag": "MOTOR.TEMP_C",
        "parentId": "conv-01",
    },
    {
        "id": "belt-01",
        "type": "drive_belt",
        "name": "Main Drive Belt",
        "position": [-2.1, 0.62, 0.62],
        "rotationY": 90.0,
        "scale": [1.0, 1.0, 1.0],
        "bindTag": "CONV.SPEED_HZ",
        "parentId": "conv-01",
    },
    {
        "id": "vision-01",
        "type": "vision_arch",
        "name": "AI Vision Camera Station",
        "position": [-0.8, 0.0, 0.0],
        "rotationY": 0.0,
        "scale": [1.0, 1.0, 1.0],
        "bindTag": "QC.OK_COUNT",
        "parentId": "conv-01",
    },
    {
        "id": "photo-01",
        "type": "sensor_post",
        "name": "Entry Photo Sensor",
        "position": [0.1, 0.0, 0.65],
        "rotationY": 0.0,
        "scale": [1.0, 1.0, 1.0],
        "bindTag": "SENS.PHOTO_1",
        "parentId": "conv-01",
    },
    {
        "id": "laser-01",
        "type": "laser_head",
        "name": "Laser Marking Unit",
        "position": [0.95, 0.0, 0.0],
        "rotationY": 0.0,
        "scale": [1.0, 1.0, 1.0],
        "bindTag": "LASER.ENABLE",
        "parentId": "conv-01",
    },
    {
        "id": "pusher-01",
        "type": "pusher",
        "name": "Pneumatic Reject Pusher",
        "position": [1.9, 0.72, -0.78],
        "rotationY": 0.0,
        "scale": [1.0, 1.0, 1.0],
        "bindTag": "ALM.OVERHEAT",
        "parentId": "conv-01",
    },
]


class ProjectStore:
    """จัดการไฟล์โปรเจกต์ .ma (Tags + 3D Machine Layout) ด้วย SQLite"""

    def __init__(self, file_path: str = "projects/Line01_Sim.ma") -> None:
        self.db_path = Path(file_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS project_meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS tags (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    driver TEXT NOT NULL,
                    address TEXT NOT NULL,
                    data_type TEXT NOT NULL,
                    unit TEXT NOT NULL DEFAULT '',
                    writable INTEGER NOT NULL DEFAULT 0
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS scene_layout (
                    id TEXT PRIMARY KEY,
                    json_data TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "INSERT OR IGNORE INTO project_meta (key, value) VALUES (?, ?)",
                ("project_name", self.db_path.name),
            )
            conn.commit()

    def load_or_seed_tags(self) -> list[Tag]:
        with self._connect() as conn:
            count = conn.execute("SELECT COUNT(*) FROM tags").fetchone()[0]
            if count == 0:
                conn.executemany(
                    """
                    INSERT INTO tags (id, name, driver, address, data_type, unit, writable)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    DEFAULT_TAGS,
                )

            # เติม Tag เซ็นเซอร์ 3D เข้าไปอัตโนมัติถ้ายังไม่มี
            conn.executemany(
                """
                INSERT OR IGNORE INTO tags (id, name, driver, address, data_type, unit, writable)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                SENSOR_SYSTEM_TAGS,
            )
            conn.commit()

            rows = conn.execute("SELECT * FROM tags ORDER BY rowid ASC").fetchall()

        tags: list[Tag] = []
        for row in rows:
            dtype = DataType(row["data_type"])
            tags.append(
                Tag(
                    id=row["id"],
                    name=row["name"],
                    driver=row["driver"],
                    address=row["address"],
                    data_type=dtype,
                    unit=row["unit"],
                    value=default_value_for(dtype),
                    quality=TagQuality.GOOD if row["driver"] == "simulator" else TagQuality.UNCERTAIN,
                    writable=bool(row["writable"]),
                )
            )
        return tags

    def upsert_tag(self, tag: Tag) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO tags (id, name, driver, address, data_type, unit, writable)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    driver = excluded.driver,
                    address = excluded.address,
                    data_type = excluded.data_type,
                    unit = excluded.unit,
                    writable = excluded.writable
                """,
                (
                    tag.id,
                    tag.name,
                    tag.driver,
                    tag.address,
                    tag.data_type.value,
                    tag.unit,
                    1 if tag.writable else 0,
                ),
            )
            conn.commit()

    def delete_tag(self, tag_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM tags WHERE id = ?", (tag_id,))
            conn.commit()
            return cur.rowcount > 0

    def load_or_seed_scene(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT json_data FROM scene_layout WHERE id = 'main'"
            ).fetchone()
            if row is None:
                payload = json.dumps(DEFAULT_SCENE_OBJECTS, ensure_ascii=False)
                conn.execute(
                    "INSERT INTO scene_layout (id, json_data) VALUES ('main', ?)",
                    (payload,),
                )
                conn.commit()
                return [dict(item) for item in DEFAULT_SCENE_OBJECTS]
            return json.loads(row["json_data"])

    def save_scene(self, objects: list[dict[str, Any]]) -> None:
        payload = json.dumps(objects, ensure_ascii=False)
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO scene_layout (id, json_data) VALUES ('main', ?)
                ON CONFLICT(id) DO UPDATE SET json_data = excluded.json_data
                """,
                (payload,),
            )
            conn.commit()

    def reset_scene(self) -> list[dict[str, Any]]:
        self.save_scene(DEFAULT_SCENE_OBJECTS)
        return [dict(item) for item in DEFAULT_SCENE_OBJECTS]

    def get_info(self) -> dict[str, str]:
        return {
            "name": self.db_path.name,
            "path": str(self.db_path.resolve()),
        }
