export type MotionType = "none" | "linear" | "rotate";
export type MotionAxis = "x" | "y" | "z";
export type FlowAxis = "x+" | "x-" | "z+" | "z-";

export type WorkpieceShape = "box" | "cylinder" | "hex" | "star" | "ring";
export type WorkpieceMaterialType = "cardboard" | "plastic" | "aluminum" | "steel";
export type SpawnerTriggerMode = "auto" | "tag" | "manual";

/* Legacy Compatibility Interfaces */
export interface PartMotionConfig {
  type: MotionType;
  axis: MotionAxis;
  distance: number;
  speed: number;
  triggerTag: string;
  invert?: boolean;
  returnHome?: boolean;
}

export interface SpawnerConfig {
  shape: WorkpieceShape;
  material: WorkpieceMaterialType;
  color: string;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  intervalSec: number;
  maxCount: number;
  randomPosMm: number;
  randomAngleDeg: number;
  triggerMode: SpawnerTriggerMode;
  triggerTag: string;
}

export const DEFAULT_MOTION: PartMotionConfig = {
  type: "none",
  axis: "y",
  distance: -0.35,
  speed: 0.6,
  triggerTag: "",
  invert: false,
  returnHome: true,
};

export const DEFAULT_SPAWNER: SpawnerConfig = {
  shape: "box",
  material: "aluminum",
  color: "#cfd6df",
  widthMm: 260,
  heightMm: 160,
  depthMm: 260,
  intervalSec: 2.5,
  maxCount: 5,
  randomPosMm: 0,
  randomAngleDeg: 0,
  triggerMode: "auto",
  triggerTag: "",
};

/* =====================================================================
   v2.1 UNIVERSAL BEHAVIOR BLOCK DEFINITIONS
   ===================================================================== */
export type BehaviorType =
  | "workpiece"
  | "spawner"
  | "carrier"
  | "linear"
  | "rotate"
  | "sensor"
  | "tool"
  | "despawner";

interface BehaviorBase {
  id: string;
  enabled: boolean;
}

export interface WorkpieceBehavior extends BehaviorBase {
  type: "workpiece";
  isMetal: boolean;
  canMark: boolean;
  allowPush: boolean;
  collide: boolean;
  isTemplateOnly: boolean;
  friction: number;
}

export interface SpawnerBehavior extends BehaviorBase {
  type: "spawner";
  sourceMode: "shape" | "clone_part";
  sourceObjectId: string;
  shape: WorkpieceShape;
  material: WorkpieceMaterialType;
  color: string;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  intervalSec: number;
  maxCount: number;
  randomPosXMm: number;
  randomPosZMm: number;
  randomAngleDeg: number;
  spawnOffsetY: number;
  triggerMode: SpawnerTriggerMode;
  triggerTag: string;
  isMetal: boolean;
  canMark: boolean;
  allowPush: boolean;
  collide: boolean;
}

export interface CarrierBehavior extends BehaviorBase {
  type: "carrier";
  axis: FlowAxis;
  baseSpeedMps: number;
  speedTag: string;
  hzToMpsScale: number;
  enableTag: string;
  haltTag: string;
  requireDriveCoupling: boolean;
}

export interface LinearBehavior extends BehaviorBase {
  type: "linear";
  playMode: "tag" | "pingpong" | "position";
  axis: MotionAxis;
  distanceM: number;
  posMax?: number;
  speedMps: number;
  dwellSec: number;
  triggerTag: string;
  invert: boolean;
  returnHome: boolean;
  atHomeTag: string;
  atEndTag: string;
}

export interface RotateBehavior extends BehaviorBase {
  type: "rotate";
  axis: MotionAxis;
  mode: "continuous" | "step" | "pingpong";
  speedDegSec: number;
  speedTag: string;
  stepAngleDeg: number;
  dwellSec: number;
  triggerTag: string;
  invert: boolean;
  returnHome: boolean;
  doneTag: string;
}

export interface SensorBehavior extends BehaviorBase {
  type: "sensor";
  filter: "all" | "metal" | "non_metal";
  rangeX: number;
  rangeY: number;
  rangeZ: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  holdMs: number;
  invertOutput: boolean;
  outputTag: string;
}

export interface ToolBehavior extends BehaviorBase {
  type: "tool";
  toolKind: "laser" | "drill" | "weld" | "pusher";
  triggerTag: string;
  alwaysOn: boolean;
  reachM: number;
  markSizeMm: number;
  effectColor: string;
  pushAxis: FlowAxis;
  pushForceMps: number;
  activeFeedbackTag: string;
}

export interface DespawnerBehavior extends BehaviorBase {
  type: "despawner";
  rangeX: number;
  rangeY: number;
  rangeZ: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  countTag: string;
  pulseTag: string;
}

export type PartBehavior =
  | WorkpieceBehavior
  | SpawnerBehavior
  | CarrierBehavior
  | LinearBehavior
  | RotateBehavior
  | SensorBehavior
  | ToolBehavior
  | DespawnerBehavior;

export interface BehaviorMeta {
  type: BehaviorType;
  labelEn: string;
  labelTh: string;
  shortEn: string;
  shortTh: string;
  color: string;
}

export const BEHAVIOR_ORDER: BehaviorType[] = [
  "workpiece",
  "spawner",
  "carrier",
  "linear",
  "rotate",
  "sensor",
  "tool",
  "despawner",
];

export const BEHAVIOR_META: Record<BehaviorType, BehaviorMeta> = {
  workpiece: {
    type: "workpiece",
    labelEn: "Workpiece Body",
    labelTh: "เป็นชิ้นงาน (Workpiece)",
    shortEn: "Rides on carriers, stops on collisions, receives laser/drill/weld marks.",
    shortTh: "ทำให้วัตถุนี้วิ่งบนสายพาน หยุดเมื่อชนกัน/ชนสต็อปเปอร์ และโดนเลเซอร์/เจาะได้",
    color: "#0ea5e9",
  },
  spawner: {
    type: "spawner",
    labelEn: "Spawner Block",
    labelTh: "ปล่อยชิ้นงาน (Spawner)",
    shortEn: "Generates custom shapes or clones any other 3D part in the scene.",
    shortTh: "ปล่อยชิ้นงานหลายทรง (กล่อง/ดาว/วงแหวน) หรือโคลนชิ้นส่วนอื่นในฉาก",
    color: "#2563eb",
  },
  carrier: {
    type: "carrier",
    labelEn: "Belt Carrier",
    labelTh: "พาเคลื่อนที่ (Carrier)",
    shortEn: "Transports workpieces along this object's axis with PLC speed/halt tags.",
    shortTh: "พาชิ้นงานที่วางทับวิ่งไปตามแนวแกน พร้อมผูก Tag เดิน/หยุด/ความเร็ว",
    color: "#16a34a",
  },
  linear: {
    type: "linear",
    labelEn: "Linear Slide",
    labelTh: "เลื่อนแนวตรง (Linear)",
    shortEn: "Slide via Tag OR auto Ping-Pong loop on X/Y/Z with Home/End limits.",
    shortTh: "เลื่อนตาม Tag หรือวนลูปไป-กลับเองบนแกน X/Y/Z พร้อม Limit Switch",
    color: "#d97706",
  },
  rotate: {
    type: "rotate",
    labelEn: "Rotary Drive",
    labelTh: "หมุนรอบแกน (Rotate)",
    shortEn: "Continuous spin, step index, OR Ping-Pong swing loop on X/Y/Z.",
    shortTh: "หมุนต่อเนื่อง / หมุนทีละมุม / หรือหมุนส่ายไป-กลับวนลูปเอง",
    color: "#ca8a04",
  },
  sensor: {
    type: "sensor",
    labelEn: "Sensor Zone",
    labelTh: "โซนตรวจจับ (Sensor)",
    shortEn: "3D detection box (All/Metal/Non-Metal) with offset, hold timer & output Tag.",
    shortTh: "กล่องโซนตรวจจับ 3 มิติ ปรับระยะเยื้อง หน่วงสัญญาณ และยิงเข้า Tag/PLC",
    color: "#9333ea",
  },
  tool: {
    type: "tool",
    labelEn: "Tool Action",
    labelTh: "หัวทำงาน (Tool)",
    shortEn: "Laser mark, drill hole, weld arc, or directional pusher bound to a Tag.",
    shortTh: "สั่งยิงเลเซอร์ / เจาะรู / เชื่อมอาร์ค / ดันชิ้นงาน พร้อมส่ง Tag สถานะกลับ",
    color: "#dc2626",
  },
  despawner: {
    type: "despawner",
    labelEn: "Collector Zone",
    labelTh: "เก็บชิ้นงานออก (Collector)",
    shortEn: "Removes finished workpieces entering this zone and increments counter Tag.",
    shortTh: "เก็บชิ้นงานเมื่อเข้าโซน พร้อมบวกยอดเข้า Tag นับจำนวนหรือส่งพัลส์ออก",
    color: "#ea580c",
  },
};

function makeBehaviorId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).slice(-4)}-${Math.floor(Math.random() * 900 + 100)}`;
}

export function createDefaultBehavior(type: BehaviorType): PartBehavior {
  const id = makeBehaviorId(type);
  switch (type) {
    case "workpiece":
      return {
        id,
        type: "workpiece",
        enabled: true,
        isMetal: true,
        canMark: true,
        allowPush: true,
        collide: true,
        isTemplateOnly: false,
        friction: 1.0,
      };
    case "spawner":
      return {
        id,
        type: "spawner",
        enabled: true,
        sourceMode: "shape",
        sourceObjectId: "",
        shape: "box",
        material: "aluminum",
        color: "#cfd6df",
        widthMm: 260,
        heightMm: 160,
        depthMm: 260,
        intervalSec: 2.5,
        maxCount: 5,
        randomPosXMm: 0,
        randomPosZMm: 0,
        randomAngleDeg: 0,
        spawnOffsetY: 0,
        triggerMode: "auto",
        triggerTag: "",
        isMetal: true,
        canMark: true,
        allowPush: true,
        collide: true,
      };
    case "carrier":
      return {
        id,
        type: "carrier",
        enabled: true,
        axis: "x+",
        baseSpeedMps: 0.65,
        speedTag: "",
        hzToMpsScale: 0.025,
        enableTag: "",
        haltTag: "",
        requireDriveCoupling: false,
      };
    case "linear":
      return {
        id,
        type: "linear",
        enabled: true,
        playMode: "tag",
        axis: "y",
        distanceM: -0.35,
        speedMps: 0.55,
        dwellSec: 0.4,
        triggerTag: "",
        invert: false,
        returnHome: true,
        atHomeTag: "",
        atEndTag: "",
      };
    case "rotate":
      return {
        id,
        type: "rotate",
        enabled: true,
        axis: "y",
        mode: "continuous",
        speedDegSec: 420,
        speedTag: "",
        stepAngleDeg: 90,
        dwellSec: 0.35,
        triggerTag: "",
        invert: false,
        returnHome: false,
        doneTag: "",
      };
    case "sensor":
      return {
        id,
        type: "sensor",
        enabled: true,
        filter: "all",
        rangeX: 0.24,
        rangeY: 0.5,
        rangeZ: 0.95,
        offsetX: 0,
        offsetY: 0.45,
        offsetZ: -0.45,
        holdMs: 80,
        invertOutput: false,
        outputTag: "",
      };
    case "tool":
      return {
        id,
        type: "tool",
        enabled: true,
        toolKind: "drill",
        triggerTag: "",
        alwaysOn: false,
        reachM: 0.75,
        markSizeMm: 42,
        effectColor: "#111827",
        pushAxis: "z+",
        pushForceMps: 1.0,
        activeFeedbackTag: "",
      };
    case "despawner":
      return {
        id,
        type: "despawner",
        enabled: true,
        rangeX: 0.55,
        rangeY: 0.65,
        rangeZ: 0.8,
        offsetX: 0,
        offsetY: 0.25,
        offsetZ: 0,
        countTag: "",
        pulseTag: "",
      };
  }
}

export function cloneBehavior(b: PartBehavior): PartBehavior {
  return {
    ...b,
    id: makeBehaviorId(b.type),
  };
}

export interface BehaviorIoPins {
  inputs: string[];
  outputs: string[];
}

export function getBehaviorIoPins(b: PartBehavior): BehaviorIoPins {
  const inputs: string[] = [];
  const outputs: string[] = [];

  switch (b.type) {
    case "spawner":
      if (b.triggerMode === "tag" && b.triggerTag) inputs.push(b.triggerTag);
      break;
    case "carrier":
      if (b.enableTag) inputs.push(`EN:${b.enableTag}`);
      if (b.speedTag) inputs.push(`SPD:${b.speedTag}`);
      if (b.haltTag) inputs.push(`HALT:${b.haltTag}`);
      break;
    case "linear":
      if (b.playMode === "pingpong") {
        inputs.push(b.triggerTag ? `LOOP:${b.triggerTag}` : "AUTO LOOP");
      } else if (b.triggerTag) {
        inputs.push(b.triggerTag);
      }
      if (b.atHomeTag) outputs.push(`HOME:${b.atHomeTag}`);
      if (b.atEndTag) outputs.push(`END:${b.atEndTag}`);
      break;
    case "rotate":
      if (b.mode === "pingpong") {
        inputs.push(b.triggerTag ? `LOOP:${b.triggerTag}` : "SWING LOOP");
      } else if (b.triggerTag) {
        inputs.push(b.triggerTag);
      }
      if (b.speedTag) inputs.push(`SPD:${b.speedTag}`);
      if (b.doneTag) outputs.push(`DONE:${b.doneTag}`);
      break;
    case "sensor":
      if (b.outputTag) outputs.push(b.outputTag);
      break;
    case "tool":
      if (!b.alwaysOn && b.triggerTag) inputs.push(b.triggerTag);
      if (b.activeFeedbackTag) outputs.push(b.activeFeedbackTag);
      break;
    case "despawner":
      if (b.countTag) outputs.push(`CNT:${b.countTag}`);
      if (b.pulseTag) outputs.push(`PLS:${b.pulseTag}`);
      break;
    case "workpiece":
      break;
  }

  return { inputs, outputs };
}

export interface BehaviorPreset {
  id: string;
  labelEn: string;
  labelTh: string;
  build: () => PartBehavior[];
}

export const BEHAVIOR_PRESETS: BehaviorPreset[] = [
  {
    id: "make_workpiece",
    labelEn: "+ Make Workpiece",
    labelTh: "+ ทำชิ้นนี้เป็นชิ้นงาน",
    build: () => [createDefaultBehavior("workpiece")],
  },
  {
    id: "drill_head_pack",
    labelEn: "+ Auto Drill Pack (Slide+Spin+Drill)",
    labelTh: "+ ชุดหัวเจาะ (เลื่อน+หมุน+เจาะ)",
    build: () => {
      const lin = createDefaultBehavior("linear") as LinearBehavior;
      lin.playMode = "pingpong";
      lin.axis = "y";
      lin.distanceM = -0.32;
      lin.speedMps = 0.45;
      lin.dwellSec = 0.35;

      const rot = createDefaultBehavior("rotate") as RotateBehavior;
      rot.axis = "y";
      rot.mode = "continuous";
      rot.speedDegSec = 720;

      const drill = createDefaultBehavior("tool") as ToolBehavior;
      drill.toolKind = "drill";
      drill.alwaysOn = true;
      drill.reachM = 0.65;
      drill.markSizeMm = 44;

      return [lin, rot, drill];
    },
  },
  {
    id: "loop_slide_pack",
    labelEn: "+ Ping-Pong Loop Anim",
    labelTh: "+ แอนิเมชันวิ่งไป-กลับ (Loop)",
    build: () => {
      const lin = createDefaultBehavior("linear") as LinearBehavior;
      lin.playMode = "pingpong";
      lin.axis = "y";
      lin.distanceM = -0.35;
      lin.speedMps = 0.5;
      lin.dwellSec = 0.3;
      return [lin];
    },
  },
  {
    id: "belt_carrier_pack",
    labelEn: "+ Belt Carrier (+X)",
    labelTh: "+ ตัวพาวิ่งสายพาน (+X)",
    build: () => [createDefaultBehavior("carrier")],
  },
];

export function normalizeBehaviors(raw: {
  id: string;
  behaviors?: PartBehavior[] | null;
  motion?: PartMotionConfig | null;
  spawner?: SpawnerConfig | null;
}): PartBehavior[] {
  if (Array.isArray(raw.behaviors)) {
    return raw.behaviors.map((b) => {
      const base = createDefaultBehavior(b.type);
      return { ...base, ...b } as PartBehavior;
    });
  }

  const migrated: PartBehavior[] = [];
  if (raw.motion && raw.motion.type === "linear") {
    const lin = createDefaultBehavior("linear") as LinearBehavior;
    lin.id = `mig-lin-${raw.id}`;
    lin.axis = raw.motion.axis;
    lin.distanceM = raw.motion.distance;
    lin.speedMps = raw.motion.speed;
    lin.triggerTag = raw.motion.triggerTag;
    lin.invert = Boolean(raw.motion.invert);
    lin.returnHome = raw.motion.returnHome ?? true;
    migrated.push(lin);
  } else if (raw.motion && raw.motion.type === "rotate") {
    const rot = createDefaultBehavior("rotate") as RotateBehavior;
    rot.id = `mig-rot-${raw.id}`;
    rot.axis = raw.motion.axis;
    rot.mode = "continuous";
    rot.speedDegSec = Math.max(30, Math.round(raw.motion.speed * 57.3));
    rot.stepAngleDeg = raw.motion.distance || 90;
    rot.triggerTag = raw.motion.triggerTag;
    rot.invert = Boolean(raw.motion.invert);
    migrated.push(rot);
  }

  if (raw.spawner) {
    const spw = createDefaultBehavior("spawner") as SpawnerBehavior;
    spw.id = `mig-spw-${raw.id}`;
    spw.shape = raw.spawner.shape;
    spw.material = raw.spawner.material;
    spw.color = raw.spawner.color;
    spw.widthMm = raw.spawner.widthMm;
    spw.heightMm = raw.spawner.heightMm;
    spw.depthMm = raw.spawner.depthMm;
    spw.intervalSec = raw.spawner.intervalSec;
    spw.maxCount = raw.spawner.maxCount;
    spw.randomPosXMm = raw.spawner.randomPosMm;
    spw.randomPosZMm = raw.spawner.randomPosMm;
    spw.randomAngleDeg = raw.spawner.randomAngleDeg;
    spw.triggerMode = raw.spawner.triggerMode;
    spw.triggerTag = raw.spawner.triggerTag;
    spw.isMetal = raw.spawner.material === "aluminum" || raw.spawner.material === "steel";
    migrated.push(spw);
  }

  return migrated;
}
