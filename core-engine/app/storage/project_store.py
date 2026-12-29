from datetime import datetime
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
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

SENSOR_SYSTEM_TAGS = [
    ("SENS.PHOTO_1", "3D Photoelectric Sensor", "simulator", "SIM_X0", "BOOL", "", 1),
    ("SENS.METAL_1", "3D Inductive Metal Sensor", "simulator", "SIM_X1", "BOOL", "", 1),
    ("LASER.FIRING", "3D Laser Beam Firing", "simulator", "SIM_Y0", "BOOL", "", 1),
]

# พิกัดมอเตอร์+สายพานไทมิ่งตั้งฉากตรงศูนย์เพลาเป๊ะ (มอเตอร์วางบนพื้น y=0 ต่อพูลเลย์ล่าง y=0.20 ขึ้นเพลาลูกกลิ้ง y=0.75)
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
        "position": [-2.3, 0.0, 0.88],
        "rotationY": 90.0,
        "scale": [1.0, 1.0, 1.0],
        "bindTag": "MOTOR.TEMP_C",
        "parentId": "conv-01",
    },
    {
        "id": "belt-01",
        "type": "drive_belt",
        "name": "Timing Pulley & Belt",
        "position": [-2.3, 0.08, 0.52],
        "rotationY": 0.0,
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

EXAMPLE_PROJECTS: dict[str, dict[str, Any]] = {
    "conveyor_laser": {
        "id": "conveyor_laser",
        "filename": "01_Conveyor_Laser_Marking.maproj",
        "title": "Conveyor + 2-Axis Laser Marking",
        "title_th": "สายพานลำเลียง + เลเซอร์มาร์ก 2 แกน",
        "desc": "Full coupled conveyor station with motor, vertical timing belt drive, AI vision camera, photo sensor, and 2-axis laser marker.",
        "desc_th": "สถานีสายพานครบชุด ต่อมอเตอร์+สายพานไทมิ่งตรงศูนย์ กล้อง AI เซ็นเซอร์ลำแสง และหัวเลเซอร์ 2 แกน",
        "badge": "LASER + VISION",
        "tags": DEFAULT_TAGS + SENSOR_SYSTEM_TAGS,
        "scene": DEFAULT_SCENE_OBJECTS,
        "workspace": DEFAULT_WORKSPACE,
    },
    "metal_sorting": {
        "id": "metal_sorting",
        "filename": "02_Metal_Sorting_Line.maproj",
        "title": "Inductive Metal Sorting Line",
        "title_th": "สายพานคัดแยกชิ้นงานโลหะอัตโนมัติ",
        "desc": "Uses Inductive PNP sensor to detect aluminum/steel parts and automatically trigger the pneumatic reject pusher via Visual Rule.",
        "desc_th": "ใช้เซ็นเซอร์ Inductive PNP ตรวจจับชิ้นงานโลหะ แล้วสั่งกระบอกลมดีดออกอัตโนมัติผ่านบล็อกคำสั่ง",
        "badge": "SENSOR + LOGIC",
        "tags": DEFAULT_TAGS + SENSOR_SYSTEM_TAGS,
        "scene": [
            {
                "id": "conv-sort",
                "type": "conveyor",
                "name": "Sorting Belt Conveyor",
                "position": [0.0, 0.0, 0.0],
                "rotationY": 0.0,
                "scale": [5.2, 1.0, 1.0],
                "bindTag": "CONV.SPEED_HZ",
                "parentId": None,
                "driveMotorId": "motor-sort",
                "driveCouplingId": "belt-sort",
            },
            {
                "id": "motor-sort",
                "type": "motor",
                "name": "Conveyor Drive Motor",
                "position": [-2.5, 0.0, 0.88],
                "rotationY": 90.0,
                "scale": [1.0, 1.0, 1.0],
                "bindTag": "MOTOR.TEMP_C",
                "parentId": "conv-sort",
            },
            {
                "id": "belt-sort",
                "type": "drive_belt",
                "name": "Timing Pulley & Belt",
                "position": [-2.5, 0.08, 0.52],
                "rotationY": 0.0,
                "scale": [1.0, 1.0, 1.0],
                "bindTag": "CONV.SPEED_HZ",
                "parentId": "conv-sort",
            },
            {
                "id": "ind-01",
                "type": "inductive_sensor",
                "name": "Metal Detector PNP",
                "position": [0.2, 0.78, 0.52],
                "rotationY": 0.0,
                "scale": [1.0, 1.0, 1.0],
                "bindTag": "SENS.METAL_1",
                "parentId": "conv-sort",
            },
            {
                "id": "pusher-sort",
                "type": "pusher",
                "name": "Metal Reject Pusher",
                "position": [0.85, 0.72, -0.78],
                "rotationY": 0.0,
                "scale": [1.0, 1.0, 1.0],
                "bindTag": "",
                "parentId": "conv-sort",
            },
            {
                "id": "cab-sort",
                "type": "control_box",
                "name": "PLC Control Cabinet",
                "position": [-2.6, 0.0, -1.4],
                "rotationY": 0.0,
                "scale": [1.0, 1.0, 1.0],
                "bindTag": "SYS.RUN_CMD",
                "parentId": None,
            },
        ],
        "workspace": {
            "rules": [
                {
                    "id": "rule-metal-push",
                    "name": "Metal Detected -> Extend Pusher",
                    "enabled": True,
                    "whenSource": "SENS.METAL_1",
                    "whenOp": "==",
                    "whenValue": "1",
                    "doAction": "pusher_push",
                    "doTagId": "",
                    "doTagValue": "",
                }
            ],
            "scriptCode": "",
            "scriptLoopEnabled": False,
            "simConfig": {
                **DEFAULT_WORKSPACE["simConfig"],
                "wpMaterial": "steel",
                "targetQty": 8,
            },
        },
    },
    "motor_bench": {
        "id": "motor_bench",
        "filename": "03_Motor_Thermal_Testbench.maproj",
        "title": "3-Phase Motor & PLC Testbench",
        "title_th": "แท่นทดสอบมอเตอร์ 3 เฟส + ระบบป้องกันความร้อน",
        "desc": "Standalone motor test station with PLC cabinet, safety guard, and overheat auto-pause logic (>= 75°C).",
        "desc_th": "แท่นทดสอบมอเตอร์เดี่ยวพร้อมตู้ไฟ PLC รั้วนิรภัย และคำสั่งหยุดระบบอัตโนมัติเมื่ออุณหภูมิมอเตอร์ถึง 75°C",
        "badge": "MOTOR + ALARM",
        "tags": [
            ("SYS.RUN_CMD", "Motor Start Command", "simulator", "SIM_M0", "BOOL", "", 1),
            ("CONV.SPEED_HZ", "Inverter Frequency", "simulator", "SIM_D100", "FLOAT", "Hz", 1),
            ("MOTOR.TEMP_C", "Motor Winding Temp", "simulator", "SIM_D102", "FLOAT", "°C", 0),
            ("ALM.OVERHEAT", "Overheat Trip (>75°C)", "simulator", "SIM_M100", "BOOL", "", 0),
        ],
        "scene": [
            {
                "id": "base-01",
                "type": "frame_block",
                "name": "Steel Test Bench",
                "position": [0.0, 0.0, 0.0],
                "rotationY": 0.0,
                "scale": [1.8, 0.75, 1.1],
                "bindTag": "",
                "parentId": None,
            },
            {
                "id": "motor-bench",
                "type": "motor",
                "name": "3-Phase Test Motor",
                "position": [0.0, 0.75, 0.0],
                "rotationY": 0.0,
                "scale": [1.3, 1.3, 1.3],
                "bindTag": "MOTOR.TEMP_C",
                "parentId": "base-01",
            },
            {
                "id": "guard-01",
                "type": "safety_guard",
                "name": "Front Safety Guard",
                "position": [0.0, 0.0, 1.15],
                "rotationY": 0.0,
                "scale": [2.2, 1.5, 1.0],
                "bindTag": "",
                "parentId": None,
            },
            {
                "id": "cab-bench",
                "type": "control_box",
                "name": "Inverter & PLC Cabinet",
                "position": [-1.8, 0.0, -0.4],
                "rotationY": 20.0,
                "scale": [1.0, 1.0, 1.0],
                "bindTag": "SYS.RUN_CMD",
                "parentId": None,
            },
        ],
        "workspace": {
            "rules": [
                {
                    "id": "rule-overheat",
                    "name": "Overheat >= 75°C -> Pause",
                    "enabled": True,
                    "whenSource": "MOTOR.TEMP_C",
                    "whenOp": ">=",
                    "whenValue": "75",
                    "doAction": "sim_pause",
                    "doTagId": "",
                    "doTagValue": "",
                }
            ],
            "scriptCode": "",
            "scriptLoopEnabled": False,
            "simConfig": {
                **DEFAULT_WORKSPACE["simConfig"],
                "strictPhysics": False,
                "targetQty": 0,
            },
        },
    },
    "auto_drill": {
        "id": "auto_drill",
        "filename": "04_Auto_Drill_Station.maproj",
        "title": "Auto Drill Station (X0 -> T0/T1/T2 -> M0)",
        "title_th": "เครื่องเจาะอัตโนมัติครบไซเคิล (X0 -> T0/T1/T2 -> M0)",
        "desc": "Full PLC cycle: X0 stops belt -> T0 (2s) lowers & spins drill M0 -> T1 (4.5s) lifts drill -> T2 (5.2s) resumes belt to collector D200.",
        "desc_th": "ครบไซเคิล PLC: X0 หยุดสายพาน -> T0 (2 วิ) สว่านลงเจาะกลางดาว -> T1 (4.5 วิ) ยกสว่านขึ้น -> T2 (5.2 วิ) สายพานเดินต่อลงกล่องเก็บ D200",
        "badge": "PLC TIMER",
        "tags": [
            ("X0", "Drill Position Sensor", "simulator", "X0", "BOOL", "", 1),
            ("M0", "Drill Slide & Spindle Run", "simulator", "M0", "BOOL", "", 1),
            ("Y_HALT", "Conveyor Belt Halt", "simulator", "Y0", "BOOL", "", 1),
            ("D200", "Drilled Parts Count", "simulator", "D200", "INT", "pcs", 1),
        ],
        "scene": [
            {
                "id": "conv-drill",
                "type": "conveyor",
                "name": "Drill Line Conveyor",
                "position": [0.0, 0.0, 0.0],
                "rotationY": 0.0,
                "scale": [4.4, 1.0, 1.0],
                "bindTag": "",
                "parentId": None,
                "behaviors": [
                    {
                        "id": "b-carrier-1",
                        "type": "carrier",
                        "enabled": True,
                        "axis": "x+",
                        "baseSpeedMps": 0.65,
                        "speedTag": "",
                        "hzToMpsScale": 0.025,
                        "enableTag": "",
                        "haltTag": "Y_HALT",
                        "requireDriveCoupling": False,
                    }
                ],
            },
            {
                "id": "spw-star",
                "type": "workpiece_spawner",
                "name": "Star Part Spawner",
                "position": [-1.8, 0.92, 0.0],
                "rotationY": 0.0,
                "scale": [1.0, 1.0, 1.0],
                "bindTag": "",
                "parentId": "conv-drill",
                "behaviors": [
                    {
                        "id": "b-spw-star",
                        "type": "spawner",
                        "enabled": True,
                        "sourceMode": "shape",
                        "sourceObjectId": "",
                        "shape": "star",
                        "material": "aluminum",
                        "color": "#38bdf8",
                        "widthMm": 280,
                        "heightMm": 140,
                        "depthMm": 280,
                        "intervalSec": 7.5,
                        "maxCount": 5,
                        "randomPosXMm": 0,
                        "randomPosZMm": 0,
                        "randomAngleDeg": 15,
                        "spawnOffsetY": 0.0,
                        "triggerMode": "auto",
                        "triggerTag": "",
                        "isMetal": True,
                        "canMark": True,
                        "allowPush": True,
                        "collide": True,
                    }
                ],
            },
            {
                "id": "sens-x0",
                "type": "sensor_post",
                "name": "Position Sensor (X0)",
                "position": [0.22, 0.0, 0.65],
                "rotationY": 0.0,
                "scale": [1.0, 1.0, 1.0],
                "bindTag": "X0",
                "parentId": "conv-drill",
                "behaviors": [
                    {
                        "id": "b-sens-x0",
                        "type": "sensor",
                        "enabled": True,
                        "filter": "all",
                        "rangeX": 0.08,
                        "rangeY": 0.5,
                        "rangeZ": 1.0,
                        "offsetX": 0.0,
                        "offsetY": 0.88,
                        "offsetZ": -0.55,
                        "holdMs": 80,
                        "invertOutput": False,
                        "outputTag": "X0",
                    }
                ],
            },
            {
                "id": "drill-m0",
                "type": "drill_spindle",
                "name": "Auto Drill Head (M0)",
                "position": [0.0, 1.38, 0.0],
                "rotationY": 0.0,
                "scale": [1.0, 1.0, 1.0],
                "bindTag": "M0",
                "parentId": "conv-drill",
                "behaviors": [
                    {
                        "id": "b-drill-lin",
                        "type": "linear",
                        "enabled": True,
                        "playMode": "tag",
                        "axis": "y",
                        "distanceM": -0.34,
                        "speedMps": 0.7,
                        "dwellSec": 0.2,
                        "triggerTag": "M0",
                        "invert": False,
                        "returnHome": True,
                        "atHomeTag": "",
                        "atEndTag": "",
                    },
                    {
                        "id": "b-drill-rot",
                        "type": "rotate",
                        "enabled": True,
                        "axis": "y",
                        "mode": "continuous",
                        "speedDegSec": 720,
                        "speedTag": "",
                        "stepAngleDeg": 90,
                        "dwellSec": 0.2,
                        "triggerTag": "M0",
                        "invert": False,
                        "returnHome": False,
                        "doneTag": "",
                    },
                    {
                        "id": "b-drill-tool",
                        "type": "tool",
                        "enabled": True,
                        "toolKind": "drill",
                        "triggerTag": "M0",
                        "alwaysOn": False,
                        "reachM": 0.6,
                        "markSizeMm": 52,
                        "effectColor": "#111827",
                        "pushAxis": "z+",
                        "pushForceMps": 1.0,
                        "activeFeedbackTag": "",
                    },
                ],
            },
            {
                "id": "col-out",
                "type": "workpiece_despawner",
                "name": "Output Collector",
                "position": [2.0, 0.78, 0.0],
                "rotationY": 0.0,
                "scale": [1.0, 1.0, 1.0],
                "bindTag": "",
                "parentId": "conv-drill",
                "behaviors": [
                    {
                        "id": "b-col-out",
                        "type": "despawner",
                        "enabled": True,
                        "rangeX": 0.55,
                        "rangeY": 0.65,
                        "rangeZ": 0.8,
                        "offsetX": 0.0,
                        "offsetY": 0.25,
                        "offsetZ": 0.0,
                        "countTag": "D200",
                        "pulseTag": "",
                    }
                ],
            },
        ],
        "workspace": {
            "rules": [
                {
                    "id": "rule-1-halt",
                    "name": "1) X0 -> Halt Belt (Y_HALT=1)",
                    "enabled": True,
                    "whenSource": "X0",
                    "whenOp": "==",
                    "whenValue": "1",
                    "timerType": "NONE",
                    "timerName": "",
                    "delaySec": 0.0,
                    "doAction": "set_tag",
                    "doTagId": "Y_HALT",
                    "doTagValue": "1",
                    "autoResetTag": True,
                },
                {
                    "id": "rule-2-drill-on",
                    "name": "2) X0 -> T0 (2.0s) -> Drill M0=1",
                    "enabled": True,
                    "whenSource": "X0",
                    "whenOp": "==",
                    "whenValue": "1",
                    "timerType": "TON",
                    "timerName": "T0",
                    "delaySec": 2.0,
                    "doAction": "set_tag",
                    "doTagId": "M0",
                    "doTagValue": "1",
                    "autoResetTag": True,
                },
                {
                    "id": "rule-3-drill-off",
                    "name": "3) X0 -> T1 (4.5s) -> Lift M0=0",
                    "enabled": True,
                    "whenSource": "X0",
                    "whenOp": "==",
                    "whenValue": "1",
                    "timerType": "TON",
                    "timerName": "T1",
                    "delaySec": 4.5,
                    "doAction": "set_tag",
                    "doTagId": "M0",
                    "doTagValue": "0",
                    "autoResetTag": False,
                },
                {
                    "id": "rule-4-release",
                    "name": "4) X0 -> T2 (5.2s) -> Resume Belt",
                    "enabled": True,
                    "whenSource": "X0",
                    "whenOp": "==",
                    "whenValue": "1",
                    "timerType": "TON",
                    "timerName": "T2",
                    "delaySec": 5.2,
                    "doAction": "set_tag",
                    "doTagId": "Y_HALT",
                    "doTagValue": "0",
                    "autoResetTag": False,
                },
            ],
            "scriptCode": "",
            "scriptLoopEnabled": False,
            "simConfig": {
                **DEFAULT_WORKSPACE["simConfig"],
                "strictPhysics": False,
                "targetQty": 0,
            },
        },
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


def open_native_file_dialog(
    mode: str,
    initial_dir: str,
    default_name: str = "Untitled.maproj",
) -> str | None:
    safe_dir = initial_dir if Path(initial_dir).exists() else str(Path.home())
    if mode == "open":
        py_code = (
            "import tkinter as tk; from tkinter import filedialog; "
            "r = tk.Tk(); r.withdraw(); r.attributes('-topmost', True); "
            f"p = filedialog.askopenfilename("
            f"title='Open MA Project (.maproj)', "
            f"initialdir={safe_dir!r}, "
            "filetypes=[('MA Project Files', '*.maproj'), ('Legacy MA Files', '*.ma'), ('All Files', '*.*')]); "
            "r.destroy(); print(p or '')"
        )
    else:
        py_code = (
            "import tkinter as tk; from tkinter import filedialog; "
            "r = tk.Tk(); r.withdraw(); r.attributes('-topmost', True); "
            f"p = filedialog.asksaveasfilename("
            f"title='Save MA Project As (.maproj)', "
            f"initialdir={safe_dir!r}, "
            f"initialfile={default_name!r}, "
            "defaultextension='.maproj', "
            "filetypes=[('MA Project Files', '*.maproj')]); "
            "r.destroy(); print(p or '')"
        )

    env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    res = subprocess.run(
        [sys.executable, "-c", py_code],
        capture_output=True,
        text=True,
        encoding="utf-8",
        env=env,
    )
    chosen = res.stdout.strip()
    return chosen if chosen else None


class ProjectStore:
    """จัดการไฟล์โปรเจกต์ .maproj และคลังชิ้นส่วนสร้างเองของผู้ใช้ (User Custom Parts Library)"""

    def __init__(self, file_path: str = "projects/Line01_Sim.maproj") -> None:
        target = Path(file_path)
        self.projects_dir = target.parent.resolve()
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        self.examples_dir = self.projects_dir / "examples"
        self.examples_dir.mkdir(parents=True, exist_ok=True)
        self.user_library_path = self.projects_dir / "user_parts_library.json"

        if target.suffix.lower() == ".ma":
            migrated = target.with_suffix(PROJECT_EXT)
            if not migrated.exists() and target.exists():
                shutil.copy2(target, migrated)
            target = migrated
        elif target.suffix.lower() != PROJECT_EXT:
            target = target.with_suffix(PROJECT_EXT)

        self.db_path = target.resolve()
        self.is_unsaved = False
        self.is_example = False
        self.display_name = self.db_path.name
        self._init_schema(self.db_path)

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
                ("format_version", "2.1"),
            )
            conn.commit()

    def _is_initialized(self, conn: sqlite3.Connection) -> bool:
        row = conn.execute(
            "SELECT value FROM project_meta WHERE key = 'initialized'"
        ).fetchone()
        return row is not None and row["value"] == "1"

    # ------------------------------------------------------------------
    # v2.1 Custom User Parts & Custom Categories Library (Global across projects)
    # ------------------------------------------------------------------
    def _read_library_file(self) -> dict[str, Any]:
        if not self.user_library_path.exists():
            return {"categories": [], "parts": []}
        try:
            data = json.loads(self.user_library_path.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                return {"categories": [], "parts": []}
            return {
                "categories": data.get("categories", []) if isinstance(data.get("categories"), list) else [],
                "parts": data.get("parts", []) if isinstance(data.get("parts"), list) else [],
            }
        except Exception:
            return {"categories": [], "parts": []}

    def _write_library_file(self, data: dict[str, Any]) -> None:
        self.user_library_path.write_text(
            json.dumps(data, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def get_custom_library(self) -> dict[str, Any]:
        return self._read_library_file()

    def upsert_custom_part(self, part: dict[str, Any]) -> dict[str, Any]:
        lib = self._read_library_file()
        part_id = str(part.get("id") or f"custom-{datetime.now().strftime('%Y%m%d%H%M%S')}")
        cat_id = str(part.get("category") or "structure").strip()
        cat_label = str(part.get("categoryLabel") or "").strip()

        # ถ้าผู้ใช้ตั้งชื่อหมวดหมู่ใหม่ที่ไม่ใช่ 6 หมวดมาตรฐาน ให้บันทึกหมวดนั้นลงคลังอัตโนมัติ
        builtin_cats = {"workpiece", "machining", "conveyor", "drive", "sensor", "structure"}
        if cat_id not in builtin_cats:
            existing_cat = next((c for c in lib["categories"] if c.get("id") == cat_id), None)
            if existing_cat:
                if cat_label:
                    existing_cat["label"] = cat_label
            else:
                lib["categories"].append({"id": cat_id, "label": cat_label or cat_id})

        record = {
            "id": part_id,
            "baseType": str(part.get("baseType") or "frame_block"),
            "name": str(part.get("name") or "Custom Part").strip(),
            "desc": str(part.get("desc") or "").strip(),
            "category": cat_id,
            "categoryLabel": cat_label,
            "defaultScale": part.get("defaultScale") or [1.0, 1.0, 1.0],
            "defaultTag": str(part.get("defaultTag") or ""),
            "behaviors": part.get("behaviors") if isinstance(part.get("behaviors"), list) else [],
            "updatedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        }

        idx = next((i for i, p in enumerate(lib["parts"]) if p.get("id") == part_id), -1)
        if idx >= 0:
            lib["parts"][idx] = record
        else:
            lib["parts"].append(record)

        self._write_library_file(lib)
        return record

    def delete_custom_part(self, part_id: str) -> bool:
        lib = self._read_library_file()
        before = len(lib["parts"])
        lib["parts"] = [p for p in lib["parts"] if p.get("id") != part_id]
        if len(lib["parts"]) == before:
            return False

        # ลบหมวดหมู่ที่ผู้ใช้สร้างเองถ้าไม่เหลือชิ้นส่วนข้างในแล้ว
        used_cats = {p.get("category") for p in lib["parts"]}
        lib["categories"] = [c for c in lib["categories"] if c.get("id") in used_cats]
        self._write_library_file(lib)
        return True

    # ------------------------------------------------------------------
    # New Blank Project (0 Parts, 0 Tags)
    # ------------------------------------------------------------------
    def new_blank_project(self) -> None:
        draft_path = self.projects_dir / ".untitled_draft.maproj"
        if draft_path.exists():
            draft_path.unlink()

        self.db_path = draft_path
        self.is_unsaved = True
        self.is_example = False
        self.display_name = "Untitled.maproj"
        self._init_schema(draft_path)

        with self._connect(draft_path) as conn:
            conn.execute("DELETE FROM tags")
            conn.execute(
                "INSERT OR REPLACE INTO scene_layout (id, json_data) VALUES ('main', '[]')"
            )
            conn.execute(
                "INSERT OR REPLACE INTO workspace_state (id, json_data) VALUES ('main', ?)",
                (json.dumps(DEFAULT_WORKSPACE, ensure_ascii=False),),
            )
            conn.execute(
                "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('project_name', 'Untitled.maproj')"
            )
            conn.execute(
                "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('initialized', '1')"
            )
            conn.commit()

    def open_file_path(self, file_path: str) -> Path:
        target = Path(file_path).resolve()
        if not target.exists():
            raise FileNotFoundError(f"Project file not found: {target}")
        raw_head = target.read_bytes()[:16]
        if len(raw_head) < 16 or raw_head != b"SQLite format 3\x00":
            raise ValueError("Selected file is not a valid .maproj project file.")

        self.db_path = target
        self.is_unsaved = False
        self.is_example = False
        self.display_name = target.name
        self._init_schema(target)
        return target

    def save_as_file_path(self, file_path: str) -> Path:
        target = Path(file_path)
        if target.suffix.lower() != PROJECT_EXT:
            target = target.with_suffix(PROJECT_EXT)
        target = target.resolve()
        target.parent.mkdir(parents=True, exist_ok=True)

        if target != self.db_path.resolve():
            shutil.copy2(self.db_path, target)

        self.db_path = target
        self.is_unsaved = False
        self.is_example = False
        self.display_name = target.name
        self._init_schema(target)
        with self._connect(target) as conn:
            conn.execute(
                "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('project_name', ?)",
                (target.name,),
            )
            conn.execute(
                "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('initialized', '1')"
            )
            conn.commit()
        return target

    def list_examples(self) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        for ex in EXAMPLE_PROJECTS.values():
            result.append(
                {
                    "id": ex["id"],
                    "filename": ex["filename"],
                    "title": ex["title"],
                    "title_th": ex["title_th"],
                    "desc": ex["desc"],
                    "desc_th": ex["desc_th"],
                    "badge": ex["badge"],
                    "part_count": len(ex["scene"]),
                    "tag_count": len(ex["tags"]),
                }
            )
        return result

    def open_example(self, example_id: str) -> Path:
        ex = EXAMPLE_PROJECTS.get(example_id)
        if not ex:
            raise KeyError(f"Unknown example project: {example_id}")

        target = (self.examples_dir / ex["filename"]).resolve()
        if target.exists():
            target.unlink()

        self.db_path = target
        self.is_unsaved = False
        self.is_example = True
        self.display_name = ex["filename"]
        self._init_schema(target)

        with self._connect(target) as conn:
            conn.executemany(
                """
                INSERT OR REPLACE INTO tags (id, name, driver, address, data_type, unit, writable)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                ex["tags"],
            )
            conn.execute(
                "INSERT OR REPLACE INTO scene_layout (id, json_data) VALUES ('main', ?)",
                (json.dumps(ex["scene"], ensure_ascii=False),),
            )
            conn.execute(
                "INSERT OR REPLACE INTO workspace_state (id, json_data) VALUES ('main', ?)",
                (json.dumps(ex["workspace"], ensure_ascii=False),),
            )
            conn.execute(
                "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('project_name', ?)",
                (ex["filename"],),
            )
            conn.execute(
                "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('initialized', '1')"
            )
            conn.commit()
        return target

    def list_projects(self) -> list[dict[str, Any]]:
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        files = sorted(
            [p for p in self.projects_dir.glob(f"*{PROJECT_EXT}") if not p.name.startswith(".")],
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
                    "active": (not self.is_unsaved) and f.resolve() == active_resolved,
                }
            )
        return items

    def switch_project(self, filename: str) -> Path:
        safe_name = Path(filename).name
        target = self.projects_dir / safe_name
        return self.open_file_path(str(target))

    def read_project_bytes(self) -> bytes:
        return self.db_path.read_bytes()

    def import_project_bytes(self, filename: str, raw_bytes: bytes) -> Path:
        if len(raw_bytes) < 16 or raw_bytes[:16] != b"SQLite format 3\x00":
            raise ValueError("Invalid .maproj file (not a valid MA Project container).")

        safe_name = sanitize_project_filename(filename)
        target = self.projects_dir / safe_name
        if target.exists():
            stem = target.stem
            safe_name = f"{stem}_{datetime.now().strftime('%H%M%S')}{PROJECT_EXT}"
            target = self.projects_dir / safe_name

        target.write_bytes(raw_bytes)
        try:
            return self.open_file_path(str(target))
        except Exception:
            target.unlink(missing_ok=True)
            raise ValueError("Corrupted .maproj project file.")

    def load_or_seed_tags(self) -> list[Tag]:
        with self._connect() as conn:
            if not self._is_initialized(conn):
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
                conn.execute(
                    "INSERT OR REPLACE INTO project_meta (key, value) VALUES ('initialized', '1')"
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

    def clear_scene(self) -> list[dict[str, Any]]:
        self.save_scene([])
        return []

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

    def get_dialog_initial_dir(self) -> str:
        if not self.is_unsaved and not self.is_example and self.db_path.parent.exists():
            return str(self.db_path.parent)
        return str(self.projects_dir)

    def get_info(self) -> dict[str, Any]:
        return {
            "name": self.display_name,
            "path": "" if self.is_unsaved else str(self.db_path.resolve()),
            "is_unsaved": self.is_unsaved,
            "is_example": self.is_example,
        }
