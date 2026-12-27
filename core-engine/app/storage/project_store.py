import sqlite3
from pathlib import Path
from app.core.models import DataType, Tag, TagQuality, default_value_for


DEFAULT_TAGS = [
    ("SYS.RUN_CMD", "Machine Run Command", "simulator", "SIM_M0", "BOOL", "", 1),
    ("CONV.SPEED_HZ", "Conveyor Speed Setpoint", "simulator", "SIM_D100", "FLOAT", "Hz", 1),
    ("MOTOR.TEMP_C", "Main Motor Temperature", "simulator", "SIM_D102", "FLOAT", "°C", 0),
    ("QC.OK_COUNT", "Vision QC Good Count", "simulator", "SIM_D200", "INT", "pcs", 0),
    ("QC.NG_COUNT", "Vision QC Reject Count", "simulator", "SIM_D202", "INT", "pcs", 0),
    ("ALM.OVERHEAT", "Motor Overheat Alarm (>75°C)", "simulator", "SIM_M100", "BOOL", "", 0),
]


class ProjectStore:
    """จัดการไฟล์โปรเจกต์ .ma ด้วย SQLite"""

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

    def get_info(self) -> dict[str, str]:
        return {
            "name": self.db_path.name,
            "path": str(self.db_path.resolve()),
        }
