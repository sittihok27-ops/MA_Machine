import {
  DEFAULT_SPAWNER,
  normalizeBehaviors,
  type PartBehavior,
  type PartMotionConfig,
  type SpawnerConfig,
} from "./behaviors";

export * from "./behaviors";

export type PartCategory =
  | "workpiece"
  | "machining"
  | "conveyor"
  | "drive"
  | "sensor"
  | "structure";

export interface CustomCategoryItem {
  id: string;
  label: string;
}

export interface CustomPartItem {
  id: string;
  baseType: string;
  name: string;
  desc: string;
  category: string;
  categoryLabel?: string;
  defaultScale: [number, number, number];
  defaultTag: string;
  behaviors: PartBehavior[];
  updatedAt?: string;
  modelUrl?: string;
  groupId?: string;
}

export interface CustomLibraryData {
  categories: CustomCategoryItem[];
  parts: CustomPartItem[];
}

export interface SceneObjectItem {
  id: string;
  type: string;
  name: string;
  position: [number, number, number];
  rotationY: number;
  scale: [number, number, number];
  bindTag: string;
  parentId?: string | null;
  driveMotorId?: string | null;
  driveCouplingId?: string | null;
  motion?: PartMotionConfig | null;
  spawner?: SpawnerConfig | null;
  behaviors?: PartBehavior[];
  solidCollider?: boolean;
  modelUrl?: string;
  groupId?: string;
}

export function getEffectiveBehaviors(item: SceneObjectItem): PartBehavior[] {
  return normalizeBehaviors(item);
}

export interface PartBlueprint {
  type: string;
  category: PartCategory;
  defaultName: string;
  labelEn: string;
  labelTh: string;
  descEn: string;
  descTh: string;
  defaultPos: [number, number, number];
  defaultScale: [number, number, number];
  baseDims: [number, number, number];
  defaultTag: string;
  defaultMotion?: PartMotionConfig;
  defaultSpawner?: SpawnerConfig;
}

export const CONVEYOR_TYPES = new Set(["conveyor", "roller_conveyor"]);
export const MOTOR_TYPES = new Set(["motor", "servo_motor", "stepper_motor"]);
export const COUPLING_TYPES = new Set(["drive_belt"]);
export const SENSOR_TYPES = new Set(["sensor_post", "inductive_sensor"]);
export const SPAWNER_TYPES = new Set(["workpiece_spawner"]);
export const DESPAWNER_TYPES = new Set(["workpiece_despawner"]);

export const PART_CATEGORIES: { id: PartCategory | "all"; labelEn: string; labelTh: string }[] = [
  { id: "all", labelEn: "All", labelTh: "ทั้งหมด" },
  { id: "workpiece", labelEn: "Spawner", labelTh: "จุดปล่อย/เก็บ" },
  { id: "machining", labelEn: "Machines", labelTh: "หัวเครื่องจักร" },
  { id: "conveyor", labelEn: "Conveyor", labelTh: "สายพาน" },
  { id: "drive", labelEn: "Motors", labelTh: "มอเตอร์/ขับ" },
  { id: "sensor", labelEn: "Sensors", labelTh: "เซ็นเซอร์/ตู้" },
  { id: "structure", labelEn: "Frame", labelTh: "โครงสร้าง" },
];

export const PART_CATALOG: PartBlueprint[] = [
  {
    type: "workpiece_spawner",
    category: "workpiece",
    defaultName: "Workpiece Spawner",
    labelEn: "Workpiece Spawner",
    labelTh: "จุดปล่อยชิ้นงาน (Spawner)",
    descEn: "Place anywhere and attach a Spawner block (shapes or clone any scene part).",
    descTh: "วางจุดไหนก็ได้ แล้วปรับบล็อก Spawner ปล่อยทรงเองหรือโคลนชิ้นส่วนอื่นในฉาก",
    defaultPos: [-1.8, 0.85, 0],
    defaultScale: [1, 1, 1],
    baseDims: [0.42, 0.25, 0.42],
    defaultTag: "",
    defaultSpawner: { ...DEFAULT_SPAWNER },
  },
  {
    type: "workpiece_despawner",
    category: "workpiece",
    defaultName: "Output Collector",
    labelEn: "Part Collector / Despawner",
    labelTh: "จุดเก็บชิ้นงานออก (Collector)",
    descEn: "Attach a Collector block to remove & count arriving workpieces.",
    descTh: "โซนรับชิ้นงานปลายทาง เก็บชิ้นงานที่วิ่งเข้ามาและบวกยอดเข้า Tag ได้",
    defaultPos: [2.2, 0.78, 0],
    defaultScale: [1, 1, 1],
    baseDims: [0.48, 0.3, 0.65],
    defaultTag: "",
  },
  {
    type: "linear_slide",
    category: "machining",
    defaultName: "Linear Slide Axis",
    labelEn: "Linear Slide / Ball Screw",
    labelTh: "รางสไลด์แกนเชิงเส้น (Slide)",
    descEn: "Modular rail. Attach Linear block (Tag or Ping-Pong loop) & mate tools onto it.",
    descTh: "รางสไลด์เปล่า แปะบล็อก Linear เลื่อนแกน X/Y/Z หรือวนลูปไป-กลับ และเอาหัวเครื่องจักรมา Mate ได้",
    defaultPos: [0, 1.15, -0.45],
    defaultScale: [1, 1, 1],
    baseDims: [0.28, 1.1, 0.28],
    defaultTag: "",
  },
  {
    type: "drill_spindle",
    category: "machining",
    defaultName: "Drill Spindle Head",
    labelEn: "Drill Spindle Head",
    labelTh: "หัวสว่านเจาะ (Drill Spindle)",
    descEn: "Add Rotate + Tool(Drill) blocks, or make it a Workpiece if desired.",
    descTh: "แปะบล็อก Rotate + Tool(Drill) ให้หมุนเจาะชิ้นงานที่อยู่ข้างใต้ได้อิสระ",
    defaultPos: [0, 1.35, 0],
    defaultScale: [1, 1, 1],
    baseDims: [0.26, 0.68, 0.26],
    defaultTag: "",
  },
  {
    type: "welding_torch",
    category: "machining",
    defaultName: "Welding Torch",
    labelEn: "TIG/MIG Welding Torch",
    labelTh: "หัวเชื่อมไฟฟ้า (Welding Torch)",
    descEn: "Add Tool(Weld) block for arc flash & weld mark when Tag is ON.",
    descTh: "แปะบล็อก Tool(Weld) เพื่อให้มีประกายอาร์คไฟและแต้มรอยเชื่อมตาม Tag",
    defaultPos: [0.4, 1.3, 0],
    defaultScale: [1, 1, 1],
    baseDims: [0.22, 0.55, 0.22],
    defaultTag: "",
  },
  {
    type: "rotary_table",
    category: "machining",
    defaultName: "Rotary Index Table",
    labelEn: "Rotary Index Table",
    labelTh: "แท่นหมุนชิ้นงาน (Rotary Table)",
    descEn: "Add Rotate block (continuous, step index, or swing loop) bound to any Tag.",
    descTh: "แท่นหมุน แปะบล็อก Rotate เพื่อหมุนต่อเนื่อง ทีละองศา หรือส่ายไป-กลับได้",
    defaultPos: [0, 0, 1.4],
    defaultScale: [1, 1, 1],
    baseDims: [1.1, 0.78, 1.1],
    defaultTag: "",
  },
  {
    type: "robot_arm",
    category: "machining",
    defaultName: "4-Axis Robot Arm",
    labelEn: "Industrial Robot Arm",
    labelTh: "แขนกลอุตสาหกรรม (Robot Arm)",
    descEn: "Attach Rotate/Linear blocks or drive via Logic Rules / Scripts.",
    descTh: "แขนกลอุตสาหกรรม แปะบล็อก Rotate สั่งหมุนกวาดหรือวนลูปได้อิสระ",
    defaultPos: [0, 0, -1.35],
    defaultScale: [1, 1, 1],
    baseDims: [0.7, 1.55, 0.9],
    defaultTag: "",
  },
  {
    type: "laser_head",
    category: "machining",
    defaultName: "Laser Marking Unit",
    labelEn: "2-Axis Laser Marker",
    labelTh: "ชุดหัวเลเซอร์มาร์ก 2 แกน",
    descEn: "2-axis laser gantry. Add Tool(Laser) block to mark any passing workpiece.",
    descTh: "หัวเลเซอร์ 2 แกน ยิงลายลงชิ้นงานใดก็ได้ที่ติดบล็อก Workpiece",
    defaultPos: [0.95, 0, 0],
    defaultScale: [1, 1, 1],
    baseDims: [1.1, 1.65, 1.2],
    defaultTag: "LASER.ENABLE",
  },
  {
    type: "pusher",
    category: "machining",
    defaultName: "Pneumatic Pusher",
    labelEn: "Pneumatic Pusher",
    labelTh: "กระบอกลมดีดชิ้นงาน (Pusher)",
    descEn: "Pneumatic cylinder. Add Tool(Pusher) or Linear block to sort parts.",
    descTh: "กระบอกลมดีดชิ้นงาน แปะบล็อก Tool(Pusher) หรือ Linear ผูก Tag สั่งดีดได้",
    defaultPos: [1.6, 0.72, -0.78],
    defaultScale: [1, 1, 1],
    baseDims: [0.28, 0.25, 0.75],
    defaultTag: "",
  },
  {
    type: "stopper",
    category: "machining",
    defaultName: "Pneumatic Stopper",
    labelEn: "Pneumatic Stopper Gate",
    labelTh: "สต็อปเปอร์กั้นชิ้นงาน",
    descEn: "Stopper plate that physically blocks colliding workpieces when raised.",
    descTh: "แผ่นสต็อปเปอร์ยกกั้นหยุดชิ้นงาน ชิ้นงานจะวิ่งมาชนแล้วหยุดเรียงแถวไม่ทะลุ",
    defaultPos: [0.4, 0.72, 0],
    defaultScale: [1, 1, 1],
    baseDims: [0.16, 0.35, 0.76],
    defaultTag: "",
  },
  {
    type: "conveyor",
    category: "conveyor",
    defaultName: "Belt Conveyor",
    labelEn: "Flat Belt Conveyor",
    labelTh: "สายพานลำเลียงแบบเรียบ",
    descEn: "Stretchable belt (key R). Attach a Carrier block to transport any workpiece.",
    descTh: "สายพานแบน กด R ยืดได้ แปะบล็อก Carrier เพื่อตั้งทิศทาง/ความเร็ว/Tag หยุดได้เอง",
    defaultPos: [0, 0, 0],
    defaultScale: [4.2, 1, 1],
    baseDims: [1.0, 0.78, 0.86],
    defaultTag: "CONV.SPEED_HZ",
  },
  {
    type: "roller_conveyor",
    category: "conveyor",
    defaultName: "Roller Conveyor",
    labelEn: "Powered Roller Conveyor",
    labelTh: "สายพานลูกกลิ้ง (Roller)",
    descEn: "Heavy-duty roller bed. Attach Carrier block to control transport.",
    descTh: "สายพานลูกกลิ้ง แปะบล็อก Carrier เพื่อตั้งทิศทางและความเร็วพาชิ้นงาน",
    defaultPos: [0, 0, 1.3],
    defaultScale: [3.6, 1, 1],
    baseDims: [1.0, 0.78, 0.86],
    defaultTag: "CONV.SPEED_HZ",
  },
  {
    type: "motor",
    category: "drive",
    defaultName: "3-Phase AC Motor",
    labelEn: "3-Phase Induction Motor",
    labelTh: "มอเตอร์เหนี่ยวนำ 3 เฟส",
    descEn: "Finned AC motor with junction box & drive shaft. Use as drive or workpiece.",
    descTh: "มอเตอร์ 3 เฟสมีครีบระบายความร้อนและเพลาขับ ใช้ขับสายพานหรือทำเป็นชิ้นงานก็ได้",
    defaultPos: [-1.8, 0, 0.88],
    defaultScale: [1, 1, 1],
    baseDims: [0.64, 0.42, 0.36],
    defaultTag: "MOTOR.TEMP_C",
  },
  {
    type: "servo_motor",
    category: "drive",
    defaultName: "AC Servo Motor",
    labelEn: "AC Servo Motor",
    labelTh: "เซอร์โวมอเตอร์ (Servo)",
    descEn: "Compact servo motor. Link as drive or attach any behavior block.",
    descTh: "เซอร์โวมอเตอร์ ใช้ขับแกนหรือติดบล็อกคำสั่งเองได้อิสระ",
    defaultPos: [-1.4, 0, 0.88],
    defaultScale: [1, 1, 1],
    baseDims: [0.46, 0.28, 0.28],
    defaultTag: "",
  },
  {
    type: "stepper_motor",
    category: "drive",
    defaultName: "NEMA23 Stepper",
    labelEn: "NEMA23 Stepper Motor",
    labelTh: "สเต็ปเปอร์มอเตอร์ (Stepper)",
    descEn: "Stepper motor for mini CNC, slides, or feeders.",
    descTh: "สเต็ปเปอร์มอเตอร์สำหรับรางสไลด์หรือเครื่องจักรขนาดเล็ก",
    defaultPos: [-1.0, 0, 0.8],
    defaultScale: [1, 1, 1],
    baseDims: [0.24, 0.24, 0.3],
    defaultTag: "",
  },
  {
    type: "drive_belt",
    category: "drive",
    defaultName: "Timing Pulley & Belt",
    labelEn: "Timing Pulley & Belt Drive",
    labelTh: "ชุดพูลเลย์ + สายพานไทมิ่ง",
    descEn: "Vertical timing belt drive coupling motor shaft to conveyor roller shaft.",
    descTh: "ชุดพูลเลย์และสายพานไทมิ่งแนวตั้ง เชื่อมเพลาขับมอเตอร์ขึ้นเพลาลูกกลิ้งสายพาน",
    defaultPos: [-1.8, 0.08, 0.52],
    defaultScale: [1, 1, 1],
    baseDims: [0.18, 0.78, 0.14],
    defaultTag: "",
  },
  {
    type: "sensor_post",
    category: "sensor",
    defaultName: "Photoelectric Sensor",
    labelEn: "Photoelectric Beam Sensor",
    labelTh: "เซ็นเซอร์ลำแสง (Photoelectric)",
    descEn: "Attach/edit Sensor block to customize detection range & output Tag.",
    descTh: "เซ็นเซอร์ลำแสง ปรับระยะตรวจจับ ชนิดวัสดุ และ Tag ขาออกผ่านบล็อก Sensor",
    defaultPos: [0.1, 0, 0.65],
    defaultScale: [1, 1, 1],
    baseDims: [0.14, 1.0, 1.05],
    defaultTag: "SENS.PHOTO_1",
  },
  {
    type: "inductive_sensor",
    category: "sensor",
    defaultName: "Inductive Metal Sensor",
    labelEn: "Inductive Metal Sensor (PNP)",
    labelTh: "เซ็นเซอร์ตรวจจับโลหะ (Inductive)",
    descEn: "Metal sensor. Configure filter & output Tag via Sensor block.",
    descTh: "เซ็นเซอร์โลหะ ตั้งค่าตัวกรองโลหะ/ไม่โลหะและ Tag ขาออกในบล็อก Sensor",
    defaultPos: [-0.2, 0.78, 0.52],
    defaultScale: [1, 1, 1],
    baseDims: [0.16, 0.22, 0.6],
    defaultTag: "SENS.METAL_1",
  },
  {
    type: "vision_arch",
    category: "sensor",
    defaultName: "AI Vision Arch",
    labelEn: "AI Vision Camera Arch",
    labelTh: "ซุ้มกล้อง AI ตรวจสอบชิ้นงาน",
    descEn: "Overhead camera arch. Attach Sensor block to trigger inspection Tag.",
    descTh: "ซุ้มกล้อง AI แปะบล็อก Sensor เพื่อให้ส่งสัญญาณตอนชิ้นงานลอดผ่านได้",
    defaultPos: [-0.8, 0, 0],
    defaultScale: [1, 1, 1],
    baseDims: [0.55, 1.75, 1.25],
    defaultTag: "QC.OK_COUNT",
  },
  {
    type: "control_box",
    category: "sensor",
    defaultName: "PLC Control Cabinet",
    labelEn: "PLC Control Cabinet",
    labelTh: "ตู้ควบคุม PLC + ไฟสัญญาณ",
    descEn: "PLC cabinet with RUN/ALARM tower lamps.",
    descTh: "ตู้ควบคุม PLC พร้อมไฟสถานะ RUN และ ALARM",
    defaultPos: [-2.4, 0, -1.4],
    defaultScale: [1, 1, 1],
    baseDims: [0.75, 1.65, 0.55],
    defaultTag: "SYS.RUN_CMD",
  },
  {
    type: "frame_block",
    category: "structure",
    defaultName: "Aluminum Profile / Base",
    labelEn: "Worktable / Custom Block",
    labelTh: "แท่นวาง / อลูมิเนียมโปรไฟล์",
    descEn: "Stretchable block (press R). Resize & save into My Parts (#23+) anytime!",
    descTh: "บล็อกโครงสร้าง/อลูมิเนียม กด R ยืดหดแล้วเซฟเก็บเป็นชิ้นส่วนใหม่ (#23+) ไว้ใช้ซ้ำได้",
    defaultPos: [0, 0, 0],
    defaultScale: [1.2, 0.75, 0.9],
    baseDims: [1.0, 1.0, 1.0],
    defaultTag: "",
  },
  {
    type: "safety_guard",
    category: "structure",
    defaultName: "Safety Guard Fence",
    labelEn: "Safety Guard Fence",
    labelTh: "รั้วกั้นนิรภัยเครื่องจักร",
    descEn: "Yellow/clear safety perimeter guard.",
    descTh: "รั้วนิรภัยสีเหลืองพร้อมกระจกใสสำหรับกั้นเขตเครื่องจักร",
    defaultPos: [0, 0, 1.2],
    defaultScale: [2.0, 1.4, 1.0],
    baseDims: [1.0, 1.0, 0.08],
    defaultTag: "",
  },
];

export function getPartBlueprint(type: string): PartBlueprint | undefined {
  return PART_CATALOG.find((p) => p.type === type);
}
