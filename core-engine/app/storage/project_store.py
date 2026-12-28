from datetime import datetime
import json
from pathlib import Path
import re
import shutil
import sqlite3
from typing import Any
from app.core.models import DataType, Tag, TagQuality, default_value_for

PROJECT_EXT = ".maproj"

DEFAULT_TAGS = [
    ("SYS.RUN_CMD", "Machine Run Command", "simulator", "SIM_M0", "BOOL", "", 1),
    ("CONV.SPEED_HZ", "Conveyor Speed Setpoint", "simulator", "SIM_D100", "FLOAT", "Hz", 1),
    ("MOTOR.TEMP_C", "Main Motor Temperature", "simulator", "SIM_D102", "FLOAT", "°C", 0),
    ("QC.OK_COUNT", "Vision QC Good Count", "simulator", "SIM_D200", "INT", "pcs", 0),
    ("QC.NG_COUNT", "Vision QC Reject Count", "simulator", "SIM_D202", "INT", "pcs", 0),
    ("ALM.OVERHEAT", "Motor Overheat Alarm (>75°C)", "simulator", "SIM_M100", "BOOL", "", 0),
    ("LASER.ENABLE", "Laser Marking Enable", "simulator", "SIM_D300", "BOOL", "", 1),
]

# เซ็นเซอร์และสถานะ 3D (สร้างเพิ่มให้อัตโนมัติแม้เปิดไฟล์โปรเจกต์เดิม)
SENSOR_SYSTEM_TAGS = [
    ("SENS.PHOTO_1", "3D Photoelectric Sensor", "simulator", "SIM_X0", "BOOL", "", 1),
    ("SENS.METAL_1", "3D Inductive Metal Sensor", "simulator", "SIM_X1", "BOOL", "", 1),
    ("LASER.FIRING", "3D Laser Beam Firing", "simulator", "SIM_Y0", "BOOL", "", 1),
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

DEFAULT_WORKSPACE: dict[str, Any] = {
    "rules": [],
    "scriptCode": "",
    "scriptLoopEnabled": False,
    "simConfig": {
        "strictPhysics": True,
        "wpMaterial": "aluminum",
        "wpWidthMm": 280,
        "wpHeightMm": 180,
        "wpDepthMm": 280,
        "endBehavior": "despawn",
        "targetQty": 5,
        "laserMode": "stop_mark",
        "gateByTag": False,
        "patternPreset": "square",
        "patternSizeMm": 140,
        "laserOffsetX": 0,
        "laserOffsetY": 0,
        "customRawPoints": [],
    },
}


def sanitize_project_filename(raw_name: str) -> str:
    clean = raw_name.strip()
    for suffix in (PROJECT_EXT, ".ma", ".db"):
        if clean.lower().endswith(suffix):
            clean = clean[: -len(suffix)]
    clean = re.sub(r"[^A-Za-z0-9_\-\u0E00-\u0E7F ]+", "", clean).strip()
    clean = re.sub(r"\s+", "_", clean)
    if not clean:
        clean = f"Project_{datetime.now().strftime('%Y%m%d_%H%M%S')}"
    return f"{clean}{PROJECT_EXT}"


class ProjectStore:
    """จัดการไฟล์โปรเจกต์ .maproj (Tags + 3D Layout + Logic + Script + Sim Config) ในไฟล์เดียว"""

    def __init__(self, file_path: str = "projects/Line01_Sim.maproj") -> None:
        target = Path(file_path)
        self.projects_dir = target.parent
        self.projects_dir.mkdir(parents=True, exist_ok=True)

        # รองรับการอัปเกรดอัตโนมัติจากไฟล์เก่า .ma -> .maproj โดยไม่ลบของเดิม
        if target.suffix.lower() == ".ma":
            migrated = target.with_suffix(PROJECT_EXT)
            if not migrated.exists() and target.exists():
                shutil.copy2(target, migrated)
            target = migrated
        elif target.suffix.lower() != PROJECT_EXT:
            target = target.with_suffix(PROJECT_EXT)

        self.db_path = target
        self._init_schema()

    def _connect(self, path: Path | None = None) -> sqlite3.Connection:
        conn = sqlite3.connect(path or self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self, path: Path | None = None) -> None:
        target = path or self.db_path
        with self._connect(target) as conn:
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
                """
                CREATE TABLE IF NOT EXISTS workspace_state (
                    id TEXT PRIMARY KEY,
                    json_data TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "INSERT OR IGNORE INTO project_meta (key, value) VALUES (?, ?)",
                ("project_name", target.name),
            )
            conn.execute(
                "INSERT OR REPLACE INTO project_meta (key, value) VALUES (?, ?)",
                ("format_version", "1.1"),
            )
            conn.commit()

    # ------------------------------------------------------------------
    # Project File Management (.maproj)
    # ------------------------------------------------------------------
    def list_projects(self) -> list[dict[str, Any]]:
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        files = sorted(
            self.projects_dir.glob(f"*{PROJECT_EXT}"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        items: list[dict[str, Any]] = []
        active_resolved = self.db_path.resolve()
        for f in files:
            stat = f.stat()
            items.append(
                {
                    "name": f.name,
                    "size_kb": round(stat.st_size / 1024, 1),
                    "modified_at": datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
                    "active": f.resolve() == active_resolved,
                }
            )
        return items

    def switch_project(self, filename: str) -> Path:
        safe_name = Path(filename).name
        target = self.projects_dir / safe_name
        if not target.exists():
            raise FileNotFoundError(f"Project file not found: {safe_name}")
        self.db_path = target
        self._init_schema()
        return self.db_path

    def create_project(self, name: str, template: str = "coupled_laser") -> Path:
        filename = sanitize_project_filename(name)
        target = self.projects_dir / filename
        if target.exists():
            raise FileExistsError(f"Project already exists: {filename}")

        self.db_path = target
        self._init_schema(target)

        scene_seed = [] if template == "blank" else [dict(item) for item in DEFAULT_SCENE_OBJECTS]
        with self._connect(target) as conn:
            conn.executemany(
                """
                INSERT OR IGNORE INTO tags (id, name, driver, address, data_type, unit, writable)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                DEFAULT_TAGS + SENSOR_SYSTEM_TAGS,
            )
            conn.execute(
                """
                INSERT OR REPLACE INTO scene_layout (id, json_data) VALUES ('main', ?)
                """,
                (json.dumps(scene_seed, ensure_ascii=False),),
            )
            conn.execute(
                """
                INSERT OR REPLACE INTO workspace_state (id, json_data) VALUES ('main', ?)
                """,
                (json.dumps(DEFAULT_WORKSPACE, ensure_ascii=False),),
            )
            conn.execute(
                "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('project_name', ?)",
                (filename,),
            )
            conn.commit()
        return target

    def save_as_project(self, new_name: str) -> Path:
        filename = sanitize_project_filename(new_name)
        target = self.projects_dir / filename
        if target.resolve() != self.db_path.resolve():
            shutil.copy2(self.db_path, target)
        self.db_path = target
        self._init_schema(target)
        with self._connect(target) as conn:
            conn.execute(
                "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('project_name', ?)",
                (filename,),
            )
            conn.commit()
        return target

    def read_project_bytes(self) -> bytes:
        return self.db_path.read_bytes()

    def import_project_bytes(self, filename: str, raw_bytes: bytes) -> Path:
        if len(raw_bytes) < 16 or raw_bytes[:16] != b"SQLite format 3\x00":
            raise ValueError("Invalid .maproj file (not a valid MA Project container).")

        safe_name = sanitize_project_filename(filename)
        target = self.projects_dir / safe_name
        # ถ้าชื่อซ้ำ เติมเวลาต่อท้ายเพื่อไม่ทับไฟล์เดิม
        if target.exists():
            stem = target.stem
            safe_name = f"{stem}_{datetime.now().strftime('%H%M%S')}{PROJECT_EXT}"
            target = self.projects_dir / safe_name

        target.write_bytes(raw_bytes)
        try:
            self._init_schema(target)
            with self._connect(target) as conn:
                conn.execute(
                    "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('project_name', ?)",
                    (safe_name,),
                )
                conn.commit()
        except Exception:
            target.unlink(missing_ok=True)
            raise ValueError("Corrupted .maproj project file.")

        self.db_path = target
        return target

    # ------------------------------------------------------------------
    # Tags, Scene & Workspace Data
    # ------------------------------------------------------------------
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

    def load_workspace(self) -> dict[str, Any]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT json_data FROM workspace_state WHERE id = 'main'"
            ).fetchone()
            if row is None:
                payload = json.dumps(DEFAULT_WORKSPACE, ensure_ascii=False)
                conn.execute(
                    "INSERT INTO workspace_state (id, json_data) VALUES ('main', ?)",
                    (payload,),
                )
                conn.commit()
                return json.loads(payload)
            saved = json.loads(row["json_data"])
            merged = json.loads(json.dumps(DEFAULT_WORKSPACE))
            if isinstance(saved.get("rules"), list):
                merged["rules"] = saved["rules"]
            if isinstance(saved.get("scriptCode"), str):
                merged["scriptCode"] = saved["scriptCode"]
            if isinstance(saved.get("scriptLoopEnabled"), bool):
                merged["scriptLoopEnabled"] = saved["scriptLoopEnabled"]
            if isinstance(saved.get("simConfig"), dict):
                merged["simConfig"].update(saved["simConfig"])
            return merged

    def save_workspace(self, data: dict[str, Any]) -> None:
        payload = json.dumps(data, ensure_ascii=False)
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO workspace_state (id, json_data) VALUES ('main', ?)
                ON CONFLICT(id) DO UPDATE SET json_data = excluded.json_data
                """,
                (payload,),
            )
            conn.commit()

    def get_info(self) -> dict[str, str]:
        return {
            "name": self.db_path.name,
            "path": str(self.db_path.resolve()),
        }
