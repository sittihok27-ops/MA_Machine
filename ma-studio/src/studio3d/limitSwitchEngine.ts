import * as THREE from "three";

export type LimitAxis = "x" | "y" | "z";
export type LimitMode = "min" | "max";
export type ContactType = "NO" | "NC";
export type RefFrame = "world" | "relative";

export interface LimitSwitchConfig {
  id: string;
  name: string;
  objectId: string;
  axis: LimitAxis;
  mode: LimitMode;
  refFrame: RefFrame;
  triggerVal: number;
  hysteresis: number;
  mmPerUnit: number;
  contactType: ContactType;
  tagId: string;
  enabled: boolean;
  hardStop: boolean;
}

export interface LimitRuntimeState {
  id: string;
  currentVal: number;
  currentMm: number;
  rawHit: boolean;
  plcOutput: boolean;
  missingObj: boolean;
}

export interface LimitSceneObj {
  id: string;
  name: string;
  parentId?: string | null;
  position: [number, number, number];
}

export interface LimitTagRef {
  id: string;
  name: string;
  data_type: string;
  value: boolean | number | string | null;
  writable?: boolean;
}

const STORAGE_PREFIX = "ma_v3_limits_";

export function loadLimitConfigs(projectName: string): LimitSwitchConfig[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + (projectName || "default"));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LimitSwitchConfig[]) : [];
  } catch {
    return [];
  }
}

export function saveLimitConfigs(projectName: string, list: LimitSwitchConfig[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_PREFIX + (projectName || "default"), JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

const _tmpObjWorld = new THREE.Vector3();
const _tmpParentWorld = new THREE.Vector3();

export function readObjectAxisValue(
  obj: LimitSceneObj | undefined,
  axis: LimitAxis,
  refFrame: RefFrame,
  meshMap: Map<string, THREE.Object3D>,
  allObjects: LimitSceneObj[]
): { val: number; found: boolean; worldPos: THREE.Vector3 } {
  const worldPos = new THREE.Vector3();
  if (!obj) return { val: 0, found: false, worldPos };

  const mesh = meshMap.get(obj.id);
  if (mesh) {
    mesh.updateWorldMatrix(true, false);
    mesh.getWorldPosition(_tmpObjWorld);
    worldPos.copy(_tmpObjWorld);
  } else {
    worldPos.set(obj.position[0], obj.position[1], obj.position[2]);
  }

  let val = worldPos[axis];

  if (refFrame === "relative" && obj.parentId) {
    const pMesh = meshMap.get(obj.parentId);
    if (pMesh) {
      pMesh.updateWorldMatrix(true, false);
      pMesh.getWorldPosition(_tmpParentWorld);
      val = worldPos[axis] - _tmpParentWorld[axis];
    } else {
      const pObj = allObjects.find((o) => o.id === obj.parentId);
      if (pObj) {
        const idx = axis === "x" ? 0 : axis === "y" ? 1 : 2;
        val = worldPos[axis] - pObj.position[idx];
      }
    }
  }

  return { val: Math.round(val * 10000) / 10000, found: true, worldPos };
}

export function evaluateLimitSwitch(
  cfg: LimitSwitchConfig,
  currentVal: number,
  prevRawHit: boolean
): { rawHit: boolean; plcOutput: boolean } {
  const h = Math.max(0.001, Math.abs(cfg.hysteresis || 0.015));
  let rawHit = prevRawHit;

  if (cfg.mode === "min") {
    if (!prevRawHit && currentVal <= cfg.triggerVal) rawHit = true;
    else if (prevRawHit && currentVal > cfg.triggerVal + h) rawHit = false;
  } else {
    if (!prevRawHit && currentVal >= cfg.triggerVal) rawHit = true;
    else if (prevRawHit && currentVal < cfg.triggerVal - h) rawHit = false;
  }

  const plcOutput = cfg.contactType === "NC" ? !rawHit : rawHit;
  return { rawHit, plcOutput };
}

export function buildXYPresetLimits(
  objects: LimitSceneObj[],
  tags: LimitTagRef[],
  meshMap: Map<string, THREE.Object3D>
): LimitSwitchConfig[] {
  const findPart = (re: RegExp, fallbackIdx: number): LimitSceneObj | undefined =>
    objects.find((o) => re.test(o.name)) || objects[fallbackIdx];

  const xPart = findPart(/02|x[_ -]?axis|bridge|gantry/i, Math.min(1, Math.max(0, objects.length - 1)));
  const yPart = findPart(/03|y[_ -]?axis|laser|carriage|head/i, Math.min(2, Math.max(0, objects.length - 1)));

  const boolTags = tags.filter((t) => /bool/i.test(t.data_type) && t.writable !== false);
  const pickTag = (re: RegExp, idx: number): string => {
    const exact = tags.find((t) => re.test(t.id) || re.test(t.name));
    if (exact) return exact.id;
    return boolTags[idx]?.id || "";
  };

  const out: LimitSwitchConfig[] = [];
  const ts = Date.now().toString(36);

  if (xPart) {
    const xCur = readObjectAxisValue(xPart, "x", "world", meshMap, objects).val;
    out.push(
      {
        id: `lim_${ts}_xh`,
        name: "X-Home (Min)",
        objectId: xPart.id,
        axis: "x",
        mode: "min",
        refFrame: "world",
        triggerVal: +(xCur - 0.02).toFixed(3),
        hysteresis: 0.015,
        mmPerUnit: 1000,
        contactType: "NO",
        tagId: pickTag(/lim_?x_?home|x_?home|x2/i, 0),
        enabled: true,
        hardStop: true,
      },
      {
        id: `lim_${ts}_xe`,
        name: "X-End (Max)",
        objectId: xPart.id,
        axis: "x",
        mode: "max",
        refFrame: "world",
        triggerVal: +(xCur + 0.6).toFixed(3),
        hysteresis: 0.015,
        mmPerUnit: 1000,
        contactType: "NO",
        tagId: pickTag(/lim_?x_?end|x_?end|x3/i, 1),
        enabled: true,
        hardStop: true,
      }
    );
  }

  if (yPart && (!xPart || yPart.id !== xPart.id)) {
    const ref: RefFrame = yPart.parentId ? "relative" : "world";
    const yCur = readObjectAxisValue(yPart, "z", ref, meshMap, objects).val;
    out.push(
      {
        id: `lim_${ts}_yh`,
        name: "Y-Home (Min)",
        objectId: yPart.id,
        axis: "z",
        mode: "min",
        refFrame: ref,
        triggerVal: +(yCur - 0.02).toFixed(3),
        hysteresis: 0.015,
        mmPerUnit: 1000,
        contactType: "NO",
        tagId: pickTag(/lim_?y_?home|y_?home|x4/i, 2),
        enabled: true,
        hardStop: true,
      },
      {
        id: `lim_${ts}_ye`,
        name: "Y-End (Max)",
        objectId: yPart.id,
        axis: "z",
        mode: "max",
        refFrame: ref,
        triggerVal: +(yCur + 0.4).toFixed(3),
        hysteresis: 0.015,
        mmPerUnit: 1000,
        contactType: "NO",
        tagId: pickTag(/lim_?y_?end|y_?end|x5/i, 3),
        enabled: true,
        hardStop: true,
      }
    );
  }

  return out;
}

export async function writeLimitTagValue(
  apiBase: string,
  tagId: string,
  value: boolean
): Promise<boolean> {
  if (!apiBase || !tagId) return false;
  const base = apiBase.replace(/\/$/, "");
  const enc = encodeURIComponent(tagId);
  const mode = "path_write";
  const prefix = "/api/tags";

  const attempts: Array<{ url: string; body: Record<string, unknown> }> = [];
  if (mode === "path_write") {
    attempts.push({ url: `${base}${prefix}/${enc}/write`, body: { value: value } });
    attempts.push({ url: `${base}/api/tags/write`, body: { tag_id: tagId, value } });
  } else if (mode === "body_write") {
    attempts.push({ url: `${base}${prefix}`, body: { tag_id: tagId, value: value } });
    attempts.push({ url: `${base}/api/tags/${enc}/write`, body: { value } });
  } else {
    attempts.push({ url: `${base}${prefix}/${enc}`, body: { value } });
    attempts.push({ url: `${base}/api/tags/${enc}/write`, body: { value } });
  }

  for (const req of attempts) {
    try {
      const r = await fetch(req.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req.body),
      });
      if (r.ok) return true;
    } catch {
      // try fallback
    }
  }
  return false;
}

export async function createStandardLimitTags(
  apiBase: string,
  existingTags: LimitTagRef[]
): Promise<{ created: number; failed: number }> {
  const base = apiBase.replace(/\/$/, "");
  const existingIds = new Set(existingTags.map((t) => t.id.toUpperCase()));
  const specs = [
    { id: "LIM_X_HOME", name: "X-Axis Home Limit Switch", driver: "simulator", address: "SIM_X2", data_type: "BOOL", writable: true, value: false },
    { id: "LIM_X_END", name: "X-Axis End Limit Switch", driver: "simulator", address: "SIM_X3", data_type: "BOOL", writable: true, value: false },
    { id: "LIM_Y_HOME", name: "Y-Axis Home Limit Switch", driver: "simulator", address: "SIM_X4", data_type: "BOOL", writable: true, value: false },
    { id: "LIM_Y_END", name: "Y-Axis End Limit Switch", driver: "simulator", address: "SIM_X5", data_type: "BOOL", writable: true, value: false },
  ];

  let created = 0;
  let failed = 0;
  for (const sp of specs) {
    if (existingIds.has(sp.id)) continue;
    try {
      const r = await fetch(`${base}/api/tags`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sp),
      });
      if (r.ok) created += 1;
      else failed += 1;
    } catch {
      failed += 1;
    }
  }
  return { created, failed };
}

export function syncLimitMarkers3D(
  scene: THREE.Scene | null,
  configs: LimitSwitchConfig[],
  states: Map<string, LimitRuntimeState>,
  objects: LimitSceneObj[],
  meshMap: Map<string, THREE.Object3D>,
  visible: boolean
): void {
  if (!scene) return;
  const GROUP_NAME = "__ma_limit_markers__";
  let grp = scene.getObjectByName(GROUP_NAME) as THREE.Group | undefined;

  if (!visible || configs.length === 0) {
    if (grp) {
      grp.traverse((ch) => {
        const m = ch as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mt) => mt.dispose());
        }
      });
      scene.remove(grp);
    }
    return;
  }

  if (!grp) {
    grp = new THREE.Group();
    grp.name = GROUP_NAME;
    scene.add(grp);
  }

  while (grp.children.length > 0) {
    const ch = grp.children[0];
    ch.traverse((sub) => {
      const m = sub as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((mt) => mt.dispose());
      }
    });
    grp.remove(ch);
  }

  for (const cfg of configs) {
    if (!cfg.enabled) continue;
    const obj = objects.find((o) => o.id === cfg.objectId);
    if (!obj) continue;
    const posInfo = readObjectAxisValue(obj, cfg.axis, cfg.refFrame, meshMap, objects);
    const st = states.get(cfg.id);
    const hit = Boolean(st?.rawHit);

    const mx = posInfo.worldPos.x;
    const my = posInfo.worldPos.y;
    const mz = posInfo.worldPos.z;
    let targetCoord = cfg.triggerVal;
    if (cfg.refFrame === "relative" && obj.parentId) {
      const pMesh = meshMap.get(obj.parentId);
      if (pMesh) {
        pMesh.updateWorldMatrix(true, false);
        pMesh.getWorldPosition(_tmpParentWorld);
        targetCoord = _tmpParentWorld[cfg.axis] + cfg.triggerVal;
      }
    }

    const px = cfg.axis === "x" ? targetCoord : mx;
    const py = cfg.axis === "y" ? targetCoord : Math.max(0.08, my);
    const pz = cfg.axis === "z" ? targetCoord : mz;

    const color = hit ? 0xdc2626 : cfg.mode === "min" ? 0x16a34a : 0xd97706;
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: hit ? 0.92 : 0.65 });

    const dims: [number, number, number] =
      cfg.axis === "x" ? [0.008, 0.08, 0.08] : cfg.axis === "z" ? [0.08, 0.08, 0.008] : [0.08, 0.008, 0.08];
    const plate = new THREE.Mesh(new THREE.BoxGeometry(dims[0], dims[1], dims[2]), mat);
    plate.position.set(px, py, pz);
    plate.userData.__isLimitMarker = true;
    grp.add(plate);
  }
}
