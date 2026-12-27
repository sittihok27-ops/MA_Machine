export type RuleOperator = "==" | "!=" | ">=" | "<=" | ">";

export type RuleActionType =
  | "set_tag"
  | "pusher_push"
  | "stopper_block"
  | "belt_halt"
  | "laser_arm"
  | "sim_pause"
  | "sim_spawn";

export interface LogicRule {
  id: string;
  name: string;
  enabled: boolean;
  /** Tag ID (e.g. SENS.PHOTO_1, MOTOR.TEMP_C) or virtual SIM metric */
  whenSource: string;
  whenOp: RuleOperator;
  /** "1" / "0" for BOOL or numeric string for INT/FLOAT */
  whenValue: string;
  doAction: RuleActionType;
  /** Used when doAction === "set_tag" */
  doTagId: string;
  /** Used when doAction === "set_tag" */
  doTagValue: string;
}

export interface LogicOverrides {
  haltBelt: boolean;
  pusherExtend: boolean;
  stopperRaise: boolean;
  laserForceEnable: boolean | null;
}

export interface ScriptSnippet {
  id: string;
  label: string;
  labelTh: string;
  mode: "once" | "loop";
  code: string;
}

export interface LogicScriptApi {
  /** Elapsed simulation seconds */
  time: number;
  /** Frame delta seconds */
  dt: number;
  /** Read live value of any Tag */
  getTag: (tagId: string) => boolean | number | string | null | undefined;
  /** Write value to a writable Tag (rate-limited automatically) */
  setTag: (tagId: string, value: boolean | number | string) => void;
  /** Control 3D actuators directly */
  setPusher: (extend: boolean) => void;
  setStopper: (raise: boolean) => void;
  haltBelt: (halt: boolean) => void;
  setLaserArm: (enable: boolean) => void;
  /** Simulation actions */
  spawnPart: () => void;
  pauseSim: () => void;
  /** Move/rotate any 3D part by name or id (great for custom animations!) */
  setPartTransform: (
    nameOrId: string,
    pos?: [number, number, number],
    rotYDeg?: number
  ) => void;
  /** Procedurally add a 3D part (best used with "Run Once") */
  addPart: (
    type: string,
    name: string,
    pos: [number, number, number],
    scale?: [number, number, number]
  ) => void;
  /** Print message to Output Console */
  log: (msg: string) => void;
}

export const VIRTUAL_SOURCES = [
  { id: "SIM.SPAWNED", label: "SIM: Spawned Count", data_type: "INT" },
  { id: "SIM.MARKED", label: "SIM: Marked Count", data_type: "INT" },
  { id: "SIM.DONE", label: "SIM: Done Count", data_type: "INT" },
  { id: "SIM.OOB", label: "SIM: Out-of-Bounds Count", data_type: "INT" },
];

export const RULE_PRESETS: {
  label: string;
  labelTh: string;
  rule: Omit<LogicRule, "id">;
}[] = [
  {
    label: "Photo Sensor → Arm Laser",
    labelTh: "เซ็นเซอร์แสงเจอ → เปิดเลเซอร์",
    rule: {
      name: "Auto Arm Laser on Box",
      enabled: true,
      whenSource: "SENS.PHOTO_1",
      whenOp: "==",
      whenValue: "1",
      doAction: "set_tag",
      doTagId: "LASER.ENABLE",
      doTagValue: "1",
    },
  },
  {
    label: "Metal Sensor → Extend Pusher",
    labelTh: "เจอโลหะ → ดีดกระบอกลม",
    rule: {
      name: "Reject Metal Part",
      enabled: true,
      whenSource: "SENS.METAL_1",
      whenOp: "==",
      whenValue: "1",
      doAction: "pusher_push",
      doTagId: "",
      doTagValue: "",
    },
  },
  {
    label: "Motor >= 75°C → Pause Sim",
    labelTh: "มอเตอร์ร้อน ≥ 75°C → หยุดซิม",
    rule: {
      name: "Overheat Auto Stop",
      enabled: true,
      whenSource: "MOTOR.TEMP_C",
      whenOp: ">=",
      whenValue: "75",
      doAction: "sim_pause",
      doTagId: "",
      doTagValue: "",
    },
  },
  {
    label: "Photo Sensor → Raise Stopper",
    labelTh: "เซ็นเซอร์แสงเจอ → ยกสต็อปเปอร์กั้น",
    rule: {
      name: "Stopper Gate on Sensor",
      enabled: true,
      whenSource: "SENS.PHOTO_1",
      whenOp: "==",
      whenValue: "1",
      doAction: "stopper_block",
      doTagId: "",
      doTagValue: "",
    },
  },
];

export const SCRIPT_SNIPPETS: ScriptSnippet[] = [
  {
    id: "metal_reject",
    label: "Auto Reject Metal",
    labelTh: "ดีดชิ้นงานโลหะอัตโนมัติ",
    mode: "loop",
    code: `// รันทุกเฟรมระหว่างกด SIMULATE
const isMetal = Boolean(api.getTag("SENS.METAL_1"));
const temp = Number(api.getTag("MOTOR.TEMP_C") ?? 0);

// ถ้าเซ็นเซอร์จับโลหะติด ให้สั่งกระบอกลมดีดออก
api.setPusher(isMetal);

// ถ้าอุณหภูมิมอเตอร์เกิน 75°C ให้หยุดสายพานและแจ้งเตือน
if (temp >= 75) {
  api.haltBelt(true);
}`,
  },
  {
    id: "custom_anim",
    label: "Custom Animation",
    labelTh: "ขยับชิ้นส่วนเป็นอนิเมชันเอง",
    mode: "loop",
    code: `// ขยับชิ้นส่วนชื่อ "Pneumatic Stopper" หรือ "Alu Profile" ขึ้น-ลงเป็นคลื่น
const waveY = 0.72 + Math.sin(api.time * 4) * 0.15;
api.setPartTransform("Pneumatic Stopper", [0.2, waveY, 0], api.time * 45);`,
  },
  {
    id: "build_arch",
    label: "Build Safety Fence",
    labelTh: "สร้างเสารั้วด้วยโค้ด (Run Once)",
    mode: "once",
    code: `// กดปุ่ม "รันโค้ด 1 ครั้ง" เพื่อสร้างโครงอลูมิเนียมอัตโนมัติ
for (let i = 0; i < 3; i++) {
  const x = -1.6 + i * 1.6;
  api.addPart("alu_profile", "Auto_Beam_" + (i + 1), [x, 0.04, 1.4], [1.4, 1, 1]);
}
api.log("สร้างโครงอลูมิเนียม 3 ชิ้นจากโค้ดสำเร็จ!");`,
  },
];

export function evaluateCondition(
  actual: boolean | number | string | null | undefined,
  op: RuleOperator,
  expectedStr: string
): boolean {
  if (actual === null || actual === undefined) return false;

  if (typeof actual === "boolean") {
    const expBool = expectedStr === "1" || expectedStr.toLowerCase() === "true";
    return op === "!=" ? actual !== expBool : actual === expBool;
  }

  const numA = Number(actual);
  const numB = Number(expectedStr);
  if (!Number.isNaN(numA) && !Number.isNaN(numB)) {
    if (op === "==") return Math.abs(numA - numB) < 0.0001;
    if (op === "!=") return Math.abs(numA - numB) >= 0.0001;
    if (op === ">=") return numA >= numB;
    if (op === "<=") return numA <= numB;
    if (op === ">") return numA > numB;
  }

  const strA = String(actual);
  return op === "!=" ? strA !== expectedStr : strA === expectedStr;
}

export function parseTypedValue(
  raw: string,
  dataType: string
): boolean | number | string {
  if (dataType === "BOOL") {
    return raw === "1" || raw.toLowerCase() === "true";
  }
  if (dataType === "INT") {
    return Math.round(Number(raw) || 0);
  }
  if (dataType === "FLOAT") {
    return Number(raw) || 0;
  }
  return raw;
}

export function compileUserScript(
  code: string
): { fn: ((api: LogicScriptApi) => void) | null; error: string | null } {
  try {
    const fn = new Function("api", `"use strict";\n${code}`) as (api: LogicScriptApi) => void;
    return { fn, error: null };
  } catch (err) {
    return {
      fn: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
