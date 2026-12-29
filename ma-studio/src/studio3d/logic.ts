export type CompareOp = "==" | "!=" | ">" | ">=" | "<" | "<=";
export type TimerMode = "NONE" | "TON" | "TOF";

export type RuleActionType =
  | "set_tag"
  | "belt_halt"
  | "pusher_push"
  | "stopper_block"
  | "laser_arm"
  | "sim_spawn"
  | "sim_pause";

export interface LogicRule {
  id: string;
  name: string;
  enabled: boolean;
  whenSource: string;
  whenOp: CompareOp;
  whenValue: string;
  timerType?: TimerMode;
  timerName?: string;
  delaySec?: number;
  doAction: RuleActionType;
  doTagId: string;
  doTagValue: string;
  autoResetTag?: boolean;
}

export interface LogicOverrides {
  haltBelt: boolean;
  pusherExtend: boolean;
  stopperRaise: boolean;
  laserForceEnable: boolean | null;
}

export interface TimerState {
  elapsedSec: number;
  done: boolean;
}

export interface LogicScriptApi {
  time: number;
  dt: number;
  getTag: (id: string) => boolean | number | string | null | undefined;
  setTag: (id: string, val: boolean | number | string) => void;
  setPusher: (extend: boolean) => void;
  setStopper: (raise: boolean) => void;
  haltBelt: (halt: boolean) => void;
  setLaserArm: (enable: boolean) => void;
  spawnPart: () => void;
  pauseSim: () => void;
  setPartTransform: (
    nameOrId: string,
    pos?: [number, number, number],
    rotYDeg?: number
  ) => void;
  addPart: (
    type: string,
    name: string,
    pos: [number, number, number],
    scale?: [number, number, number]
  ) => void;
  log: (msg: string) => void;
}

export const SCRIPT_SNIPPETS: { id: string; label: string; code: string }[] = [
  {
    id: "plc_basic",
    label: "Sensor X0 -> Tag M0",
    code: `// Runs every frame when Loop is enabled
const x0 = Boolean(api.getTag("X0"));
if (x0) {
  api.setTag("M0", true);
} else {
  api.setTag("M0", false);
}`,
  },
  {
    id: "overheat_guard",
    label: "Motor Temp >= 75 -> Pause",
    code: `const temp = Number(api.getTag("MOTOR.TEMP_C") ?? 0);
if (temp >= 75) {
  api.haltBelt(true);
  api.log("Thermal protection triggered: " + temp.toFixed(1) + " C");
}`,
  },
];

export function evaluateCondition(
  actual: boolean | number | string | null | undefined,
  op: CompareOp,
  expectedRaw: string
): boolean {
  if (actual === null || actual === undefined) return false;
  const expTrim = expectedRaw.trim().toLowerCase();

  if (typeof actual === "boolean") {
    const expBool =
      expTrim === "1" || expTrim === "true" || expTrim === "on" || expTrim === "yes";
    if (op === "==") return actual === expBool;
    if (op === "!=") return actual !== expBool;
    return false;
  }

  const numActual = Number(actual);
  const numExp = Number(expectedRaw);
  if (Number.isFinite(numActual) && Number.isFinite(numExp) && expectedRaw.trim() !== "") {
    if (op === "==") return numActual === numExp;
    if (op === "!=") return numActual !== numExp;
    if (op === ">") return numActual > numExp;
    if (op === ">=") return numActual >= numExp;
    if (op === "<") return numActual < numExp;
    if (op === "<=") return numActual <= numExp;
  }

  const strA = String(actual).toLowerCase();
  if (op === "==") return strA === expTrim;
  if (op === "!=") return strA !== expTrim;
  return false;
}

export function stepRuleWithTimer(
  rule: LogicRule,
  rawMatched: boolean,
  dt: number,
  timerMap: Map<string, TimerState>
): boolean {
  const mode: TimerMode = rule.timerType ?? "NONE";
  const delay = Math.max(0, Number(rule.delaySec ?? 0));

  if (mode === "NONE" || delay <= 0) {
    timerMap.delete(rule.id);
    return rawMatched;
  }

  let st = timerMap.get(rule.id);
  if (!st) {
    st = { elapsedSec: 0, done: false };
    timerMap.set(rule.id, st);
  }

  if (mode === "TON") {
    // On-Delay Timer: Input must stay TRUE continuously for delaySec
    if (rawMatched) {
      st.elapsedSec = Math.min(delay, st.elapsedSec + dt);
      st.done = st.elapsedSec >= delay;
    } else {
      st.elapsedSec = 0;
      st.done = false;
    }
    return st.done;
  }

  // TOF (Off-Delay Timer): Turns ON immediately; stays ON for delaySec after input drops
  if (rawMatched) {
    st.elapsedSec = delay;
    st.done = true;
  } else if (st.elapsedSec > 0) {
    st.elapsedSec = Math.max(0, st.elapsedSec - dt);
    st.done = st.elapsedSec > 0;
  } else {
    st.done = false;
  }
  return st.done;
}

export function parseTypedValue(
  raw: string,
  dataType: string
): boolean | number | string {
  const clean = raw.trim().toLowerCase();
  if (dataType === "BOOL") {
    return clean === "1" || clean === "true" || clean === "on" || clean === "yes";
  }
  if (dataType === "INT") {
    return Math.round(Number(raw) || 0);
  }
  if (dataType === "FLOAT") {
    return Number(raw) || 0;
  }
  return raw;
}

export function compileUserScript(code: string): {
  fn: ((api: LogicScriptApi) => void) | null;
  error: string | null;
} {
  try {
    const fn = new Function("api", code) as (api: LogicScriptApi) => void;
    return { fn, error: null };
  } catch (err) {
    return {
      fn: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
