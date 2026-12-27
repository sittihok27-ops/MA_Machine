export type PartCategory =
  | "structures"
  | "motors"
  | "actuators"
  | "sensors"
  | "controls";

export interface SceneObjectItem {
  id: string;
  type: string;
  name: string;
  position: [number, number, number];
  rotationY: number;
  scale: [number, number, number];
  bindTag: string;
  parentId?: string | null;
  /** Physics mechanical link: motor that powers this conveyor */
  driveMotorId?: string | null;
  /** Physics mechanical link: belt/pulley coupling between motor and conveyor */
  driveCouplingId?: string | null;
}

export interface PartBlueprint {
  type: string;
  category: PartCategory;
  label: string;
  labelTh: string;
  defaultName: string;
  defaultPos: [number, number, number];
  defaultScale: [number, number, number];
  baseDims: [number, number, number];
  defaultTag: string;
}

export const MOTOR_TYPES = new Set(["motor", "stepper_motor", "servo_motor"]);
export const COUPLING_TYPES = new Set(["drive_belt"]);
export const CONVEYOR_TYPES = new Set(["conveyor", "roller_conveyor"]);
export const SENSOR_TYPES = new Set(["sensor_post", "inductive_sensor"]);

export const PART_CATEGORIES: { id: PartCategory | "all"; label: string; labelTh: string }[] = [
  { id: "all", label: "All", labelTh: "ทั้งหมด" },
  { id: "structures", label: "Structures", labelTh: "โครงสร้าง" },
  { id: "motors", label: "Motors & Drives", labelTh: "มอเตอร์/ส่งกำลัง" },
  { id: "actuators", label: "Actuators", labelTh: "ชุดทำงาน" },
  { id: "sensors", label: "Sensors", labelTh: "เซ็นเซอร์" },
  { id: "controls", label: "Controls & Parts", labelTh: "ตู้ไฟ & ชิ้นงาน" },
];

export const PART_CATALOG: PartBlueprint[] = [
  /* 1. STRUCTURES */
  {
    type: "conveyor",
    category: "structures",
    label: "Belt Conveyor",
    labelTh: "สายพานลำเลียง",
    defaultName: "Belt Conveyor",
    defaultPos: [0, 0, 0],
    defaultScale: [4.8, 1, 1],
    baseDims: [1.0, 0.8, 0.94],
    defaultTag: "CONV.SPEED_HZ",
  },
  {
    type: "roller_conveyor",
    category: "structures",
    label: "Roller Conveyor",
    labelTh: "สายพานลูกกลิ้ง",
    defaultName: "Roller Conveyor",
    defaultPos: [0, 0, 1.3],
    defaultScale: [3.0, 1, 1],
    baseDims: [1.0, 0.8, 0.94],
    defaultTag: "CONV.SPEED_HZ",
  },
  {
    type: "alu_profile",
    category: "structures",
    label: "Alu Profile 4040",
    labelTh: "อลูมิเนียมโปรไฟล์",
    defaultName: "Alu Profile 4040",
    defaultPos: [0, 0.04, -1.3],
    defaultScale: [2.0, 1, 1],
    baseDims: [1.0, 0.08, 0.08],
    defaultTag: "",
  },
  {
    type: "frame_block",
    category: "structures",
    label: "Steel Base Frame",
    labelTh: "แท่นโครงเหล็ก",
    defaultName: "Steel Base Frame",
    defaultPos: [0, 0, -1.6],
    defaultScale: [1.2, 0.72, 0.8],
    baseDims: [1.0, 1.0, 1.0],
    defaultTag: "",
  },
  {
    type: "safety_guard",
    category: "structures",
    label: "Safety Guard",
    labelTh: "รั้วนิรภัย",
    defaultName: "Safety Guard Panel",
    defaultPos: [0, 0, 1.35],
    defaultScale: [2.2, 1.6, 1],
    baseDims: [1.0, 1.0, 0.06],
    defaultTag: "",
  },

  /* 2. MOTORS & DRIVES */
  {
    type: "motor",
    category: "motors",
    label: "3-Phase Motor",
    labelTh: "มอเตอร์ 3 เฟส",
    defaultName: "3-Phase Induction Motor",
    defaultPos: [-2.1, 0.45, 0.92],
    defaultScale: [1, 1, 1],
    baseDims: [0.58, 0.52, 0.56],
    defaultTag: "MOTOR.TEMP_C",
  },
  {
    type: "stepper_motor",
    category: "motors",
    label: "Stepper NEMA 23",
    labelTh: "สเต็ปเปอร์มอเตอร์",
    defaultName: "Stepper Motor NEMA23",
    defaultPos: [-1.2, 0.75, 0.75],
    defaultScale: [1, 1, 1],
    baseDims: [0.3, 0.3, 0.44],
    defaultTag: "SYS.RUN_CMD",
  },
  {
    type: "servo_motor",
    category: "motors",
    label: "AC Servo Motor",
    labelTh: "เซอร์โวมอเตอร์",
    defaultName: "AC Servo Motor",
    defaultPos: [1.5, 0.72, 0.85],
    defaultScale: [1, 1, 1],
    baseDims: [0.48, 0.34, 0.34],
    defaultTag: "CONV.SPEED_HZ",
  },
  {
    type: "drive_belt",
    category: "motors",
    label: "Pulley & Belt",
    labelTh: "ชุดพูลเลย์ส่งกำลัง",
    defaultName: "Drive Belt Coupling",
    defaultPos: [-2.1, 0.62, 0.62],
    defaultScale: [1, 1, 1],
    baseDims: [0.64, 0.24, 0.14],
    defaultTag: "CONV.SPEED_HZ",
  },

  /* 3. ACTUATORS */
  {
    type: "laser_head",
    category: "actuators",
    label: "2-Axis Laser",
    labelTh: "หัวเลเซอร์ 2 แกน",
    defaultName: "2-Axis Laser Station",
    defaultPos: [0.95, 0, 0],
    defaultScale: [1, 1, 1],
    baseDims: [1.04, 1.88, 1.24],
    defaultTag: "LASER.ENABLE",
  },
  {
    type: "pusher",
    category: "actuators",
    label: "Pneumatic Pusher",
    labelTh: "กระบอกลมดัน",
    defaultName: "Reject Pusher",
    defaultPos: [1.9, 0.72, -0.78],
    defaultScale: [1, 1, 1],
    baseDims: [0.26, 0.24, 0.95],
    defaultTag: "ALM.OVERHEAT",
  },
  {
    type: "stopper",
    category: "actuators",
    label: "Belt Stopper",
    labelTh: "สต็อปเปอร์กั้นกล่อง",
    defaultName: "Pneumatic Stopper",
    defaultPos: [0.2, 0.72, 0],
    defaultScale: [1, 1, 1],
    baseDims: [0.18, 0.36, 0.54],
    defaultTag: "SYS.RUN_CMD",
  },

  /* 4. SENSORS */
  {
    type: "vision_arch",
    category: "sensors",
    label: "AI Vision Cam",
    labelTh: "กล้อง AI QC",
    defaultName: "AI Vision Station",
    defaultPos: [-0.8, 0, 0],
    defaultScale: [1, 1, 1],
    baseDims: [0.24, 1.76, 1.24],
    defaultTag: "QC.OK_COUNT",
  },
  {
    type: "sensor_post",
    category: "sensors",
    label: "Photo Sensor",
    labelTh: "เซ็นเซอร์ลำแสง",
    defaultName: "Photoelectric Sensor",
    defaultPos: [0.1, 0, 0.65],
    defaultScale: [1, 1, 1],
    baseDims: [0.2, 0.95, 0.2],
    defaultTag: "SENS.PHOTO_1",
  },
  {
    type: "inductive_sensor",
    category: "sensors",
    label: "Inductive PNP",
    labelTh: "เซ็นเซอร์จับโลหะ",
    defaultName: "Inductive Metal Sensor",
    defaultPos: [-0.1, 0.78, 0.52],
    defaultScale: [1, 1, 1],
    baseDims: [0.16, 0.24, 0.26],
    defaultTag: "SENS.METAL_1",
  },

  /* 5. CONTROLS & WORKPIECES */
  {
    type: "control_box",
    category: "controls",
    label: "PLC Cabinet",
    labelTh: "ตู้คอนโทรล PLC",
    defaultName: "PLC Control Cabinet",
    defaultPos: [-2.8, 0, -1.3],
    defaultScale: [1, 1, 1],
    baseDims: [0.72, 1.98, 0.54],
    defaultTag: "SYS.RUN_CMD",
  },
  {
    type: "workpiece_block",
    category: "controls",
    label: "Aluminum Block",
    labelTh: "บล็อกอลูมิเนียม",
    defaultName: "Aluminum Workpiece",
    defaultPos: [0, 0.88, 0],
    defaultScale: [1, 1, 1],
    baseDims: [0.28, 0.2, 0.28],
    defaultTag: "",
  },
];

export function getPartBlueprint(type: string): PartBlueprint | undefined {
  return PART_CATALOG.find((p) => p.type === type);
}
