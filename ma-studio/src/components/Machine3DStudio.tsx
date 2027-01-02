import { type FormEvent, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import {
  CONVEYOR_TYPES,
  COUPLING_TYPES,
  DESPAWNER_TYPES,
  MOTOR_TYPES,
  PART_CATEGORIES,
  SENSOR_TYPES,
  SPAWNER_TYPES,
  cloneBehavior,
  createDefaultBehavior,
  getEffectiveBehaviors,
  getPartBlueprint,
  type CustomCategoryItem,
  type CustomPartItem,
  type PartBehavior,
  type PartBlueprint,
  type SceneObjectItem,
} from "../studio3d/catalog";
import { buildPartGroup } from "../studio3d/geometry";
import AssetDrawer from "../studio3d/AssetDrawer";
import BehaviorBlocks from "../studio3d/BehaviorBlocks";
import LogicPanel from "../studio3d/LogicPanel";
import { BehaviorRuntime } from "../studio3d/behaviorRuntime";
import {
  SCRIPT_SNIPPETS,
  compileUserScript,
  evaluateCondition,
  parseTypedValue,
  stepRuleWithTimer,
  type TimerState,
  type LogicOverrides,
  type LogicRule,
  type LogicScriptApi,
} from "../studio3d/logic";
import { emitStudioEvent, onStudioEvent } from "../utils/studioBus";
import { StudioRibbon } from "./StudioRibbon";
import { LimitSwitchPanel } from "./LimitSwitchPanel";

export type { SceneObjectItem };

export interface StudioTagRef {
  id: string;
  name: string;
  data_type: string;
  value: boolean | number | string | null;
  writable?: boolean;
}

interface Machine3DStudioProps {
  apiBase: string;
  projectName: string;
  projectVersion?: number;
  theme: "light" | "dark";
  lang?: "en" | "th";
  visible?: boolean;
  tags: StudioTagRef[];
  onLog: (level: "info" | "ok" | "cmd" | "alm", message: string) => void;
  onSimRunningChange?: (running: boolean) => void;
  saveAllRef?: { current: (() => Promise<boolean>) | null };
}

type StudioMode = "edit" | "simulate";
type GizmoMode = "translate" | "rotate" | "scale";
type LaserMode = "stop_mark" | "fly_track";
type PatternPreset = "square" | "circle" | "cross" | "zigzag" | "custom";
type InspectorTab = "object" | "blocks" | "laser" | "logic";
type WorkpieceMaterial = "cardboard" | "aluminum" | "steel";
type EndOfBeltBehavior = "despawn" | "hold";

interface SceneHistory {
  past: SceneObjectItem[][];
  present: SceneObjectItem[];
  future: SceneObjectItem[][];
}

interface PathPoint {
  x: number;
  y: number;
  penUp?: boolean;
}

interface SimStats {
  spawned: number;
  marked: number;
  done: number;
  oobCount: number;
  activeCustomParts: number;
  collectedCustomParts: number;
  phase: string;
  driveWarning: string | null;
  activeSensors: string[];
  activeTools: string[];
  firedRuleIds: string[];
}

interface ActiveWorkpiece {
  id: number;
  mesh: THREE.Mesh;
  sideMat: THREE.MeshStandardMaterial;
  topMat: THREE.MeshStandardMaterial;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  widthM: number;
  heightM: number;
  depthM: number;
  material: WorkpieceMaterial;
  isMetal: boolean;
  u: number;
  state: "travel_in" | "marking" | "travel_out" | "held";
  markProgress: number;
  lastPx: number | null;
  lastPy: number | null;
  hitOob: boolean;
}

interface DragSnapshot {
  parentId: string;
  startPos: THREE.Vector3;
  startRotY: number;
  descendants: {
    id: string;
    startPos: THREE.Vector3;
    startRotY: number;
  }[];
}

interface CustomPartDraft {
  id: string | null;
  baseType: string;
  name: string;
  desc: string;
  category: string;
  newCategoryName: string;
  defaultScale: [number, number, number];
  defaultTag: string;
  behaviors: PartBehavior[];
}

const MAX_HISTORY = 40;
const GANTRY_LIMIT_X = 0.42;
const GANTRY_LIMIT_Z = 0.4;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function cloneScene(list: SceneObjectItem[]): SceneObjectItem[] {
  return list.map((item) => ({
    ...item,
    position: [item.position[0], item.position[1], item.position[2]],
    scale: [item.scale[0], item.scale[1], item.scale[2]],
    behaviors: item.behaviors ? item.behaviors.map((b) => ({ ...b })) : undefined,
    solidCollider: item.solidCollider,
  }));
}

function getDescendantIds(rootId: string, allObjects: SceneObjectItem[]): Set<string> {
  const result = new Set<string>();
  const queue = [rootId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const obj of allObjects) {
      if (obj.parentId === current && !result.has(obj.id) && obj.id !== rootId) {
        result.add(obj.id);
        queue.push(obj.id);
      }
    }
  }
  return result;
}

function buildPresetNormalized(preset: Exclude<PatternPreset, "custom">): PathPoint[] {
  if (preset === "square") {
    return [
      { x: -0.5, y: -0.5, penUp: true },
      { x: 0.5, y: -0.5 },
      { x: 0.5, y: 0.5 },
      { x: -0.5, y: 0.5 },
      { x: -0.5, y: -0.5 },
    ];
  }
  if (preset === "circle") {
    const pts: PathPoint[] = [];
    const steps = 28;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      pts.push({ x: Math.cos(a) * 0.5, y: Math.sin(a) * 0.5, penUp: i === 0 });
    }
    return pts;
  }
  if (preset === "cross") {
    return [
      { x: -0.5, y: 0, penUp: true },
      { x: 0.5, y: 0 },
      { x: 0, y: -0.5, penUp: true },
      { x: 0, y: 0.5 },
    ];
  }
  return [
    { x: -0.5, y: -0.45, penUp: true },
    { x: 0.5, y: -0.45 },
    { x: -0.5, y: -0.15 },
    { x: 0.5, y: -0.15 },
    { x: -0.5, y: 0.15 },
    { x: 0.5, y: 0.15 },
    { x: -0.5, y: 0.45 },
    { x: 0.5, y: 0.45 },
  ];
}

function samplePathAt(points: PathPoint[], t: number): { x: number; y: number; firing: boolean } {
  if (points.length === 0) return { x: 0, y: 0, firing: false };
  if (points.length === 1) return { x: points[0].x, y: points[0].y, firing: true };

  const segLens: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const weight = b.penUp ? Math.max(8, len * 0.35) : Math.max(1, len);
    segLens.push(weight);
    total += weight;
  }
  if (total <= 0) return { x: points[0].x, y: points[0].y, firing: true };

  const targetDist = Math.max(0, Math.min(1, t)) * total;
  let acc = 0;
  for (let i = 1; i < points.length; i++) {
    const w = segLens[i - 1];
    if (acc + w >= targetDist || i === points.length - 1) {
      const localT = w > 0 ? Math.max(0, Math.min(1, (targetDist - acc) / w)) : 1;
      const a = points[i - 1];
      const b = points[i];
      return {
        x: a.x + (b.x - a.x) * localT,
        y: a.y + (b.y - a.y) * localT,
        firing: !b.penUp,
      };
    }
    acc += w;
  }
  const last = points[points.length - 1];
  return { x: last.x, y: last.y, firing: true };
}

function createWorkpiece(
  id: number,
  material: WorkpieceMaterial,
  widthMm: number,
  heightMm: number,
  depthMm: number
): ActiveWorkpiece {
  const widthM = widthMm / 1000;
  const heightM = heightMm / 1000;
  const depthM = depthMm / 1000;
  const isMetal = material === "aluminum" || material === "steel";

  const palette =
    material === "aluminum"
      ? { top: "#cfd6df", border: "#9aa5b4", side: 0xbac4d0, metalness: 0.6, roughness: 0.3 }
      : material === "steel"
      ? { top: "#56606d", border: "#373f49", side: 0x4b5563, metalness: 0.65, roughness: 0.4 }
      : { top: "#cda069", border: "#9d7443", side: 0xb9854c, metalness: 0.05, roughness: 0.72 };

  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = palette.top;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 250, 250);
  ctx.strokeStyle = "rgba(0, 0, 0, 0.16)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(128, 12);
  ctx.lineTo(128, 244);
  ctx.moveTo(12, 128);
  ctx.lineTo(244, 128);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sideMat = new THREE.MeshStandardMaterial({
    color: palette.side,
    metalness: palette.metalness,
    roughness: palette.roughness,
  });
  const topMat = new THREE.MeshStandardMaterial({
    map: texture,
    metalness: palette.metalness * 0.7,
    roughness: palette.roughness,
  });
  const geo = new THREE.BoxGeometry(widthM, heightM, depthM);
  const mesh = new THREE.Mesh(geo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);

  return {
    id,
    mesh,
    sideMat,
    topMat,
    canvas,
    ctx,
    texture,
    widthM,
    heightM,
    depthM,
    material,
    isMetal,
    u: 0,
    state: "travel_in",
    markProgress: 0,
    lastPx: null,
    lastPy: null,
    hitOob: false,
  };
}

function disposeWorkpiece(wp: ActiveWorkpiece, parent: THREE.Object3D): void {
  parent.remove(wp.mesh);
  wp.mesh.geometry.dispose();
  wp.sideMat.dispose();
  wp.topMat.dispose();
  wp.texture.dispose();
}

export default function Machine3DStudio({
  apiBase,
  projectName,
  projectVersion = 0,
  theme,
  lang = "en",
  visible = true,
  tags,
  onLog,
  onSimRunningChange,
  saveAllRef,
}: Machine3DStudioProps) {
  const [history, setHistory] = useState<SceneHistory>({
    past: [],
    present: [],
    future: [],
  });
  const objects = history.present;
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [studioMode, setStudioMode] = useState<StudioMode>("edit");
  const [simPlaying, setSimPlaying] = useState<boolean>(false);
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>("translate");
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [showLibrary, setShowLibrary] = useState<boolean>(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("object");
  const [dirty, setDirty] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  /* v2.1 SolidWorks Axis Lock & Align Reference */
  const [axisLock, setAxisLock] = useState({ x: false, y: false, z: false });
  const [alignRefId, setAlignRefId] = useState<string>("");

  /* v2.1 Custom User Parts Library (#23, #24...) */
  const [customParts, setCustomParts] = useState<CustomPartItem[]>([]);
  const [customCategories, setCustomCategories] = useState<CustomCategoryItem[]>([]);

  // === v2.7 CAD Controls: SolidWorks Pan/Orbit, Crossing Marquee, Direct Pick, Group/Ungroup, Context Menu ===
  const cadObjs = history.present;
  type CadObj = (typeof cadObjs)[number];
  const cadT = (th: string, en: string) => (lang === "th" ? th : en);
  const [cadSelectedIds, setCadSelectedIds] = useState<string[]>([]);
  const [cadSelectOnly, setCadSelectOnly] = useState<boolean>(false);
  const cadSelectOnlyRef = useRef<boolean>(false);
  useEffect(() => {
    cadSelectOnlyRef.current = cadSelectOnly;
    const g = cadGizmoRef.current as unknown as { visible?: boolean; enabled?: boolean } | null;
    if (g) {
      if (typeof g.visible === "boolean") g.visible = !cadSelectOnly;
      if (typeof g.enabled === "boolean") g.enabled = !cadSelectOnly;
    }
    const sc = cadSceneRef.current;
    if (sc) {
      sc.traverse((child) => {
        const c = child as unknown as Record<string, unknown>;
        const nm = (child.name || "").toLowerCase();
        if (c.isTransformControls || c.isTransformControlsGizmo || nm.includes("transformcontrols") || nm.includes("gizmo")) {
          if (cadSelectOnly) {
            if (child.userData.__cadOrigVis === undefined) child.userData.__cadOrigVis = child.visible;
            child.visible = false;
          } else if (child.userData.__cadOrigVis !== undefined) {
            child.visible = Boolean(child.userData.__cadOrigVis);
            delete child.userData.__cadOrigVis;
          }
        }
      });
    }
  }, [cadSelectOnly]);
  useEffect(() => {
    const onToolBtnClick = (ev: MouseEvent) => {
      const btn = (ev.target as HTMLElement | null)?.closest("button");
      if (!btn) return;
      const txt = btn.textContent || "";
      if (txt.includes("Move (W)") || txt.includes("Rotate (E)") || txt.includes("Stretch (R)")) {
        setCadSelectOnly(false);
      }
    };
    document.addEventListener("click", onToolBtnClick);
    return () => document.removeEventListener("click", onToolBtnClick);
  }, []);
  const cadPrevModeRef = useRef<string>(studioMode);
  useEffect(() => {
    return onStudioEvent("ma:sim-mode", ({ simulate }) => {
      if (simulate) setStudioMode("simulate");
      else setStudioMode("edit");
    });
  }, []);
  useEffect(() => {
    if (cadPrevModeRef.current !== "simulate" && studioMode === "simulate") {
      emitStudioEvent("ma:plc-run", { run: true });
      setCadSelectOnly(false);
    }
    cadPrevModeRef.current = studioMode;
  }, [studioMode]);
  const [cadMarquee, setCadMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [cadCtxMenu, setCadCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const cadClipboardRef = useRef<CadObj[]>([]);
  const cadCamRef = useRef<THREE.PerspectiveCamera | null>(null);
  const cadSceneRef = useRef<THREE.Scene | null>(null);
  const cadRenRef = useRef<THREE.WebGLRenderer | null>(null);
  const cadOrbitRef = useRef<{ target: THREE.Vector3; update: () => void } | null>(null);
  const cadGizmoRef = useRef<{ dragging?: boolean } | null>(null);
  const cadPanOffsetRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 0, 0));
  const cadUpdateCamRef = useRef<(() => void) | null>(null);
  const cadMeshMapRef = useRef<unknown>(null);
  
  const cadBoxHelpersRef = useRef<THREE.BoxHelper[]>([]);
  const cadSelectedIdsRef = useRef<string[]>([]);
  const cadSelectedIdRef = useRef<string | null>(null);
  const cadRightClickLockRef = useRef<{ active: boolean; until: number; selId: string | null; ids: string[] }>({ active: false, until: 0, selId: null, ids: [] });
  const cadObjectsRef = useRef<CadObj[]>([]);
  const cadIsEditRef = useRef<boolean>(true);
  const cadLastPrimaryRef = useRef<{ id: string | null; pos: THREE.Vector3 }>({ id: null, pos: new THREE.Vector3() });

  const cadObjsVerRef = useRef<number>(0);
  const cadAnimLastVerRef = useRef<number>(-1);
  const cadGroupSnapRef = useRef<{
    idsKey: string;
    primaryId: string | null;
    map: Map<string, { x: number; y: number; z: number; rotY: number }>;
  }>({ idsKey: "", primaryId: null, map: new Map() });
  const cadIgnoreNextSyncRef = useRef<boolean>(false);
const cadUpdateObjs = useCallback((fn: (prev: CadObj[]) => CadObj[]) => {
    setHistory((h) => ({
      ...h,
      past: [...h.past.slice(-30), h.present],
      present: fn(h.present),
      future: [],
    }));
  }, []);
  const cadUpdatePresentInPlace = useCallback((fn: (prev: CadObj[]) => CadObj[]) => {
    setHistory((h) => ({
      ...h,
      present: fn(h.present),
    }));
  }, []);

  const cadGetRotY = (o: CadObj): number => {
    const r = o as unknown as Record<string, unknown>;
    return Number(r.rotationY ?? r.rotY ?? 0) || 0;
  };

  const cadWithRotY = (o: CadObj, nextRot: number): CadObj => {
    const r = o as unknown as Record<string, unknown>;
    return ("rotY" in r && !("rotationY" in r)
      ? { ...o, rotY: nextRot }
      : { ...o, rotationY: nextRot }) as unknown as CadObj;
  };


  const cadGetPos = (o: CadObj) => {
    const r = o as unknown as Record<string, unknown>;
    if (Array.isArray(r.position)) {
      return { x: Number(r.position[0]) || 0, y: Number(r.position[1]) || 0, z: Number(r.position[2]) || 0 };
    }
    if (r.position && typeof r.position === "object") {
      const p = r.position as Record<string, unknown>;
      return { x: Number(p.x) || 0, y: Number(p.y) || 0, z: Number(p.z) || 0 };
    }
    if (Array.isArray(r.pos)) {
      return { x: Number(r.pos[0]) || 0, y: Number(r.pos[1]) || 0, z: Number(r.pos[2]) || 0 };
    }
    if (r.pos && typeof r.pos === "object") {
      const p = r.pos as Record<string, unknown>;
      return { x: Number(p.x) || 0, y: Number(p.y) || 0, z: Number(p.z) || 0 };
    }
    if ("posX" in r) {
      return { x: Number(r.posX) || 0, y: Number(r.posY) || 0, z: Number(r.posZ) || 0 };
    }
    return { x: Number(r.x) || 0, y: Number(r.y) || 0, z: Number(r.z) || 0 };
  };

  const cadWithPos = (o: CadObj, x: number, y: number, z: number): CadObj => {
    const r = o as unknown as Record<string, unknown>;
    if (Array.isArray(r.position)) return { ...o, position: [x, y, z] } as unknown as CadObj;
    if (r.position && typeof r.position === "object") return { ...o, position: { x, y, z } } as unknown as CadObj;
    if (Array.isArray(r.pos)) return { ...o, pos: [x, y, z] } as unknown as CadObj;
    if (r.pos && typeof r.pos === "object") return { ...o, pos: { x, y, z } } as unknown as CadObj;
    if ("posX" in r) return { ...o, posX: x, posY: y, posZ: z } as unknown as CadObj;
    return { ...o, x, y, z } as unknown as CadObj;
  };

  const cadGetName = (o: CadObj): string => {
    const r = o as unknown as Record<string, unknown>;
    return String(r.name ?? r.label ?? r.id ?? "");
  };

  const cadWithName = (o: CadObj, nextName: string): CadObj => {
    const r = o as unknown as Record<string, unknown>;
    return ("label" in r && !("name" in r)
      ? { ...o, label: nextName }
      : { ...o, name: nextName }) as unknown as CadObj;
  };

  const cadGetBehaviors = (o: CadObj): Array<{ id?: string; type?: string; toolKind?: string }> => {
    const r = o as unknown as Record<string, unknown>;
    const raw = Array.isArray(r.behaviors) ? r.behaviors : Array.isArray(r.blocks) ? r.blocks : [];
    return raw as Array<{ id?: string; type?: string; toolKind?: string }>;
  };

  const cadWithBehaviors = (o: CadObj, list: unknown[]): CadObj => {
    const r = o as unknown as Record<string, unknown>;
    return ("blocks" in r && !("behaviors" in r)
      ? { ...o, blocks: list }
      : { ...o, behaviors: list }) as unknown as CadObj;
  };

  const cadGetMeshMap = useCallback((): Map<string, THREE.Object3D> => {
    const out = new Map<string, THREE.Object3D>();
    const known = new Set(cadObjectsRef.current.map((o: CadObj) => o.id));
    const raw = cadMeshMapRef.current;
    if (raw && typeof raw === "object") {
      const entries: Array<[string, unknown]> =
        raw instanceof Map
          ? Array.from(raw.entries())
          : Object.entries(raw as Record<string, unknown>);
      for (const [id, val] of entries) {
        if (known.size > 0 && !known.has(id)) continue;
        if (!val || typeof val !== "object") continue;
        const v = val as Record<string, unknown>;
        const obj = (v.isObject3D ? val : v.group || v.mesh || v.root || v.object3D || v.obj) as
          | THREE.Object3D
          | undefined;
        if (obj && obj.isObject3D) out.set(id, obj);
      }
    }
    if (out.size < known.size && cadSceneRef.current) {
      cadSceneRef.current.traverse((child) => {
        if (child.name && known.has(child.name) && !out.has(child.name)) {
          out.set(child.name, child);
          return;
        }
        const ud = child.userData as Record<string, unknown> | undefined;
        if (ud && typeof ud === "object") {
          for (const val of Object.values(ud)) {
            if (typeof val === "string" && known.has(val) && !out.has(val)) {
              out.set(val, child);
              return;
            }
          }
        }
      });
    }
    return out;
  }, []);

  const cadSelectedObj = cadObjs.find((o: CadObj) => o.id === selectedId) || null;
  const isSelectedLaser = Boolean(
    cadSelectedObj &&
      ((cadSelectedObj as unknown as Record<string, unknown>).type === "laser_head" ||
        (cadSelectedObj as unknown as Record<string, unknown>).partType === "laser_head" ||
        cadGetBehaviors(cadSelectedObj).some((b) => b.type === "tool" && b.toolKind === "laser"))
  );
  const cadHasGroupSelected = cadObjs.some(
    (o: CadObj) => cadSelectedIds.includes(o.id) && Boolean((o as unknown as { groupId?: string }).groupId)
  );

  useEffect(() => {
    cadSelectedIdsRef.current = cadSelectedIds;
  }, [cadSelectedIds]);
  useEffect(() => {
    cadSelectedIdRef.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    cadObjectsRef.current = cadObjs;
  }, [cadObjs]);

  // v2.7.4 State-driven Group / Multi-Select Move & Rotate sync
  useLayoutEffect(() => {
    cadObjsVerRef.current += 1;
    const pid = selectedId;
    const ids = cadSelectedIds;
    const idsKey = [...ids].sort().join("|");

    const makeSnap = (list: CadObj[]) => {
      const m = new Map<string, { x: number; y: number; z: number; rotY: number }>();
      for (const o of list) {
        if (!ids.includes(o.id)) continue;
        const p = cadGetPos(o);
        m.set(o.id, { x: p.x, y: p.y, z: p.z, rotY: cadGetRotY(o) });
      }
      return m;
    };

    if (!pid || ids.length <= 1 || !ids.includes(pid)) {
      cadGroupSnapRef.current = { idsKey, primaryId: pid, map: makeSnap(cadObjs) };
      cadIgnoreNextSyncRef.current = false;
      return;
    }

    const prev = cadGroupSnapRef.current;
    if (cadIgnoreNextSyncRef.current || prev.primaryId !== pid || prev.idsKey !== idsKey) {
      cadIgnoreNextSyncRef.current = false;
      cadGroupSnapRef.current = { idsKey, primaryId: pid, map: makeSnap(cadObjs) };
      return;
    }

    const curPrim = cadObjs.find((o: CadObj) => o.id === pid);
    const prevPrim = prev.map.get(pid);
    if (!curPrim || !prevPrim) {
      cadGroupSnapRef.current = { idsKey, primaryId: pid, map: makeSnap(cadObjs) };
      return;
    }

    const cp = cadGetPos(curPrim);
    const cRot = cadGetRotY(curPrim);
    const dx = cp.x - prevPrim.x;
    const dy = cp.y - prevPrim.y;
    const dz = cp.z - prevPrim.z;
    const dRot = cRot - prevPrim.rotY;

    const movedPos = Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 1e-5;
    const movedRot = Math.abs(dRot) > 1e-5;
    if (!movedPos && !movedRot) {
      cadGroupSnapRef.current = { idsKey, primaryId: pid, map: makeSnap(cadObjs) };
      return;
    }

    const mm = cadGetMeshMap();
    const isNestedUnderSel = (id: string): boolean => {
      const mesh = mm.get(id);
      if (!mesh) return false;
      let cur = mesh.parent;
      while (cur) {
        for (const sid of ids) {
          if (sid !== id && mm.get(sid) === cur) return true;
        }
        cur = cur.parent;
      }
      return false;
    };

    const toMove = new Set<string>();
    for (const oid of ids) {
      if (oid === pid || isNestedUnderSel(oid)) continue;
      const oCur = cadObjs.find((o: CadObj) => o.id === oid);
      const oPrev = prev.map.get(oid);
      if (!oCur || !oPrev) continue;
      const op = cadGetPos(oCur);
      const oRot = cadGetRotY(oCur);
      const alreadyMoved =
        Math.abs(op.x - oPrev.x) + Math.abs(op.y - oPrev.y) + Math.abs(op.z - oPrev.z) > 1e-5 ||
        Math.abs(oRot - oPrev.rotY) > 1e-5;
      if (!alreadyMoved) toMove.add(oid);
    }

    if (toMove.size === 0) {
      cadGroupSnapRef.current = { idsKey, primaryId: pid, map: makeSnap(cadObjs) };
      return;
    }

    const rad = true ? (dRot * Math.PI) / 180 : dRot;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);

    cadIgnoreNextSyncRef.current = true;
    cadUpdatePresentInPlace((list: CadObj[]) => {
      const nextList = list.map((o: CadObj) => {
        if (!toMove.has(o.id)) return o;
        const op = cadGetPos(o);
        let nx = op.x;
        let ny = op.y + dy;
        let nz = op.z;
        if (movedRot) {
          const rx = op.x - prevPrim.x;
          const rz = op.z - prevPrim.z;
          nx = prevPrim.x + rx * cosR + rz * sinR + dx;
          nz = prevPrim.z - rx * sinR + rz * cosR + dz;
        } else {
          nx = op.x + dx;
          nz = op.z + dz;
        }
        let nextObj = cadWithPos(o, +nx.toFixed(3), +ny.toFixed(3), +nz.toFixed(3));
        if (movedRot) {
          nextObj = cadWithRotY(nextObj, +(cadGetRotY(o) + dRot).toFixed(2));
        }
        return nextObj;
      });
      cadGroupSnapRef.current = { idsKey, primaryId: pid, map: makeSnap(nextList) };
      return nextList;
    });
  }, [cadObjs, selectedId, cadSelectedIds, cadGetMeshMap, cadUpdatePresentInPlace]);

  useEffect(() => {
    cadIsEditRef.current = studioMode === "edit";
  }, [studioMode]);

  // Auto-expand group when selecting any grouped object
  useLayoutEffect(() => {
    if (!selectedId) {
      const __lock = cadRightClickLockRef.current;
      if (
        (__lock.active || performance.now() < __lock.until) &&
        __lock.selId &&
        cadObjs.some((o: CadObj) => o.id === __lock.selId)
      ) {
        setSelectedId(__lock.selId);
        setCadSelectedIds(__lock.ids);
        return;
      }
      setCadSelectedIds([]);
      return;
    }
    const obj = cadObjs.find((o: CadObj) => o.id === selectedId);
    const gid = (obj as unknown as { groupId?: string } | undefined)?.groupId;
    if (gid) {
      const grp = cadObjs
        .filter((o: CadObj) => (o as unknown as { groupId?: string }).groupId === gid)
        .map((o: CadObj) => o.id);
      setCadSelectedIds(grp);
    } else {
      setCadSelectedIds((prev) => (prev.includes(selectedId) && prev.length > 1 ? prev : [selectedId]));
    }
  }, [selectedId]);

  // Hide Laser tab if selected object is not configured as a laser
  useEffect(() => {
    if (inspectorTab === "laser" && !isSelectedLaser) {
      setInspectorTab("object");
    }
  }, [inspectorTab, isSelectedLaser]);

  // Highlight outlines for multi-selected (cyan) or grouped (amber) objects
  useEffect(() => {
    const sc = cadSceneRef.current;
    if (!sc) return;
    for (const h of cadBoxHelpersRef.current) {
      sc.remove(h);
      h.dispose();
    }
    cadBoxHelpersRef.current = [];
    if (cadSelectedIds.length <= 1) return;
    const mm = cadGetMeshMap();
    for (const id of cadSelectedIds) {
      const mesh = mm.get(id);
      if (!mesh) continue;
      const item = cadObjs.find((o: CadObj) => o.id === id);
      const isGrp = Boolean((item as unknown as { groupId?: string } | undefined)?.groupId);
      const helper = new THREE.BoxHelper(mesh, isGrp ? 0xf59e0b : 0x38bdf8);
      sc.add(helper);
      cadBoxHelpersRef.current.push(helper);
    }
    return () => {
      for (const h of cadBoxHelpersRef.current) {
        sc.remove(h);
        h.dispose();
      }
      cadBoxHelpersRef.current = [];
    };
  }, [cadSelectedIds, cadObjs, cadGetMeshMap]);

  const cadGetActiveIds = useCallback((): string[] => {
    if (cadSelectedIdsRef.current.length > 0) return cadSelectedIdsRef.current;
    return cadSelectedIdRef.current ? [cadSelectedIdRef.current] : [];
  }, []);

  const cadFocusSelected = useCallback(() => {
    const cam = cadCamRef.current;
    if (!cam) return;
    const mm = cadGetMeshMap();
    const ids = cadGetActiveIds();
    const box = new THREE.Box3();
    for (const id of ids) {
      const m = mm.get(id);
      if (m) box.expandByObject(m);
    }
    const center = new THREE.Vector3(0, 0.5, 0);
    if (!box.isEmpty()) box.getCenter(center);
    if (cadOrbitRef.current) {
      const delta = center.clone().sub(cadOrbitRef.current.target);
      cadOrbitRef.current.target.copy(center);
      cam.position.add(delta);
      cadOrbitRef.current.update();
    } else {
      cadPanOffsetRef.current.copy(center);
      cadUpdateCamRef.current?.();
    }
  }, [cadGetActiveIds, cadGetMeshMap]);

  const cadResetCamera = useCallback(() => {
    const cam = cadCamRef.current;
    if (cadOrbitRef.current && cam) {
      cadOrbitRef.current.target.set(0, 0.5, 0);
      cam.position.set(5, 4.5, 6);
      cadOrbitRef.current.update();
    } else {
      cadPanOffsetRef.current.set(0, 0, 0);
      cadUpdateCamRef.current?.();
    }
  }, []);

  const cadCopy = useCallback(() => {
    const ids = cadGetActiveIds();
    if (ids.length === 0) return;
    cadClipboardRef.current = cadObjectsRef.current
      .filter((o: CadObj) => ids.includes(o.id))
      .map((o: CadObj) => JSON.parse(JSON.stringify(o)) as CadObj);
  }, [cadGetActiveIds]);

  const cadDeleteIds = useCallback((ids: string[]) => {
    cadRightClickLockRef.current = { active: false, until: 0, selId: null, ids: [] };
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    cadUpdateObjs((prev: CadObj[]) => prev.filter((o: CadObj) => !idSet.has(o.id)));
    setSelectedId(null);
    setCadSelectedIds([]);
  }, [cadUpdateObjs]);

  const cadCut = useCallback(() => {
    const ids = cadGetActiveIds();
    if (ids.length === 0) return;
    cadCopy();
    cadDeleteIds(ids);
  }, [cadGetActiveIds, cadCopy, cadDeleteIds]);

  const cadPasteItems = useCallback((srcItems: CadObj[]) => {
    if (srcItems.length === 0) return;
    const ts = Date.now().toString(36);
    const grpRemap = new Map<string, string>();
    const clones = srcItems.map((raw, idx) => {
      const o = JSON.parse(JSON.stringify(raw)) as CadObj;
      const p = cadGetPos(o);
      let newGrp = (o as unknown as { groupId?: string }).groupId;
      if (newGrp) {
        if (!grpRemap.has(newGrp)) grpRemap.set(newGrp, `grp_${ts}_${idx}`);
        newGrp = grpRemap.get(newGrp);
      }
      const moved = cadWithPos(o, +(p.x + 0.5).toFixed(3), p.y, +(p.z + 0.5).toFixed(3));
      const named = cadWithName(moved, `${cadGetName(o)} (Copy)`);
      return {
        ...named,
        id: `${o.id}_c_${ts}_${idx}`,
        groupId: newGrp,
      } as unknown as CadObj;
    });
    cadUpdateObjs((prev: CadObj[]) => [...prev, ...clones]);
    const newIds = clones.map((c) => c.id);
    setSelectedId(newIds[0] || null);
    setCadSelectedIds(newIds);
  }, [cadUpdateObjs]);

  const cadPaste = useCallback(() => {
    cadPasteItems(cadClipboardRef.current);
  }, [cadPasteItems]);

  const cadDuplicate = useCallback(() => {
    const ids = cadGetActiveIds();
    if (ids.length === 0) return;
    cadPasteItems(cadObjectsRef.current.filter((o: CadObj) => ids.includes(o.id)));
  }, [cadGetActiveIds, cadPasteItems]);

  const cadRenameSelected = useCallback(() => {
    const id = cadSelectedIdRef.current;
    if (!id) return;
    const obj = cadObjectsRef.current.find((o: CadObj) => o.id === id);
    if (!obj) return;
    const nextName = window.prompt(cadT("ตั้งชื่อชิ้นส่วนใหม่:", "Rename part:"), cadGetName(obj));
    if (!nextName || !nextName.trim()) return;
    cadUpdateObjs((prev: CadObj[]) => prev.map((o: CadObj) => (o.id === id ? cadWithName(o, nextName.trim()) : o)));
  }, [cadUpdateObjs]);

  const cadGroupSelected = useCallback(() => {
    const ids = cadGetActiveIds();
    if (ids.length < 2) return;
    const gid = `grp_${Date.now().toString(36)}`;
    const idSet = new Set(ids);
    cadUpdateObjs((prev: CadObj[]) =>
      prev.map((o: CadObj) => (idSet.has(o.id) ? ({ ...o, groupId: gid } as unknown as CadObj) : o))
    );
    setCadSelectedIds(ids);
  }, [cadGetActiveIds, cadUpdateObjs]);

  const cadUngroupSelected = useCallback(() => {
    const ids = cadGetActiveIds();
    if (ids.length === 0) return;
    const gids = new Set(
      cadObjectsRef.current
        .filter((o: CadObj) => ids.includes(o.id) && (o as unknown as { groupId?: string }).groupId)
        .map((o: CadObj) => (o as unknown as { groupId?: string }).groupId!)
    );
    if (gids.size === 0) return;
    cadUpdateObjs((prev: CadObj[]) =>
      prev.map((o: CadObj) => {
        const g = (o as unknown as { groupId?: string }).groupId;
        return g && gids.has(g) ? ({ ...o, groupId: undefined } as unknown as CadObj) : o;
      })
    );
  }, [cadGetActiveIds, cadUpdateObjs]);

  const cadToggleLaserTool = useCallback(() => {
    const id = cadSelectedIdRef.current;
    if (!id) return;
    let turnedOn = false;
    cadUpdateObjs((prev: CadObj[]) =>
      prev.map((o: CadObj) => {
        if (o.id !== id) return o;
        const list = [...cadGetBehaviors(o)];
        const hasLas = list.some((b) => b.type === "tool" && b.toolKind === "laser");
        if (hasLas) {
          return cadWithBehaviors(
            o,
            list.filter((b) => !(b.type === "tool" && b.toolKind === "laser"))
          );
        }
        turnedOn = true;
        return cadWithBehaviors(o, [...list, { id: `blk_${Date.now().toString(36)}`, type: "tool", enabled: true, toolKind: "laser" }]);
      })
    );
    if (turnedOn) setInspectorTab("laser");
  }, [cadUpdateObjs]);

  // Viewport events: SolidWorks Rotate (Middle/Right) + Pan (Ctrl+Middle / Shift+Right / Alt+Left) + Crossing Marquee + Context Menu
  useEffect(() => {
    const attachTimer = window.setInterval(() => {
      const dom = cadRenRef.current?.domElement;
      if (!dom) return;
      window.clearInterval(attachTimer);

      let panActive = false;
      let panLastX = 0;
      let panLastY = 0;
      let rDownX = 0;
      let rDownY = 0;
      let rTracking = false;
      let mqActive = false;
      let mqStartX = 0;
      let mqStartY = 0;
      let mqAdditive = false;
      let gizmoUsed = false;

      const makeRay = (clientX: number, clientY: number) => {
        const cam = cadCamRef.current;
        if (!cam) return null;
        const rect = dom.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((clientX - rect.left) / rect.width) * 2 - 1,
          -((clientY - rect.top) / rect.height) * 2 + 1
        );
        const ray = new THREE.Raycaster();
        ray.setFromCamera(ndc, cam);
        return ray;
      };

      const pickObjIdAt = (clientX: number, clientY: number): string | null => {
        const mm = cadGetMeshMap();
        const ray = makeRay(clientX, clientY);
        if (!ray) return null;
        if (mm.size > 0) {
          const roots = Array.from(mm.values()).filter((m) => m.visible !== false);
          const hits = ray.intersectObjects(roots, true);
          if (hits.length > 0) {
            const rev = new Map<THREE.Object3D, string>();
            for (const [id, grp] of mm.entries()) rev.set(grp, id);
            let cur: THREE.Object3D | null = hits[0].object;
            while (cur) {
              const hitId = rev.get(cur);
              if (hitId) return hitId;
              cur = cur.parent;
            }
          }
        }
        // Fallback: raycast full scene and match userData/name against known IDs
        const sc = cadSceneRef.current;
        if (!sc) return null;
        const known = new Set(cadObjectsRef.current.map((o: CadObj) => o.id));
        const hits = ray.intersectObjects(sc.children, true);
        for (const h of hits) {
          let cur: THREE.Object3D | null = h.object;
          while (cur) {
            if (cur.name && known.has(cur.name)) return cur.name;
            const ud = cur.userData as Record<string, unknown> | undefined;
            if (ud && typeof ud === "object") {
              for (const val of Object.values(ud)) {
                if (typeof val === "string" && known.has(val)) return val;
              }
            }
            cur = cur.parent;
          }
        }
        return null;
      };

      const hitsGizmoAt = (clientX: number, clientY: number): boolean => {
        if (cadSelectOnlyRef.current) return false;
        if (cadGizmoRef.current?.dragging) return true;
        const sc = cadSceneRef.current;
        const ray = makeRay(clientX, clientY);
        if (!sc || !ray) return false;
        const hits = ray.intersectObjects(sc.children, true);
        for (const h of hits) {
          let cur: THREE.Object3D | null = h.object;
          while (cur) {
            const c = cur as unknown as Record<string, unknown>;
            const nm = (cur.name || "").toLowerCase();
            if (c.isTransformControls || c.isTransformControlsGizmo || nm.includes("transformcontrols") || nm.includes("gizmo")) {
              return true;
            }
            cur = cur.parent;
          }
        }
        return false;
      };

      const expandWithGroups = (ids: Iterable<string>): string[] => {
        const out = new Set<string>(ids);
        const gids = new Set(
          cadObjectsRef.current
            .filter((o: CadObj) => out.has(o.id) && (o as unknown as { groupId?: string }).groupId)
            .map((o: CadObj) => (o as unknown as { groupId?: string }).groupId!)
        );
        for (const o of cadObjectsRef.current) {
          const g = (o as unknown as { groupId?: string }).groupId;
          if (g && gids.has(g)) out.add(o.id);
        }
        return Array.from(out);
      };

      const onWinPointerDown = (e: PointerEvent) => {
        const tgt = e.target as HTMLElement | null;
        if (tgt && tgt.closest(".cad-ctx-menu")) return;
        setCadCtxMenu(null);
      };

      const onPointerDown = (e: PointerEvent) => {
        setCadCtxMenu(null);
        gizmoUsed = false;

        // SolidWorks Pan: Ctrl+Middle OR Shift+Middle OR Shift+Right OR Alt+Left
        const wantPan =
          (e.button === 1 && (e.ctrlKey || e.shiftKey)) ||
          (e.button === 2 && (e.shiftKey || e.ctrlKey)) ||
          (e.button === 0 && e.altKey);
        if (wantPan) {
          if (e.button === 2) {
            cadRightClickLockRef.current = {
              active: true,
              until: performance.now() + 1000,
              selId: cadSelectedIdRef.current,
              ids: [...cadSelectedIdsRef.current],
            };
          }
          panActive = true;
          panLastX = e.clientX;
          panLastY = e.clientY;
          e.preventDefault();
          e.stopPropagation();
          return;
        }

        if (e.button === 1) {
          e.preventDefault();
          return;
        }

        if (e.button === 2) {
          rTracking = true;
          rDownX = e.clientX;
          rDownY = e.clientY;
          cadRightClickLockRef.current = {
            active: true,
            until: performance.now() + 1000,
            selId: cadSelectedIdRef.current,
            ids: [...cadSelectedIdsRef.current],
          };
          return;
        }

        // Left-click / drag in Edit mode
        if (e.button === 0 && cadIsEditRef.current) {
          cadRightClickLockRef.current = { active: false, until: 0, selId: null, ids: [] };
          if (hitsGizmoAt(e.clientX, e.clientY)) {
            gizmoUsed = true;
            return;
          }
          const hitId = pickObjIdAt(e.clientX, e.clientY);
          if (hitId) {
            if (e.shiftKey || e.ctrlKey) {
              e.stopPropagation();
              const cur = cadSelectedIdsRef.current;
              const next = cur.includes(hitId)
                ? cur.filter((x) => x !== hitId)
                : expandWithGroups([...cur, hitId]);
              setCadSelectedIds(next);
              setSelectedId(next[next.length - 1] || null);
            } else if (cadSelectedIdsRef.current.includes(hitId) && cadSelectedIdsRef.current.length > 1) {
              setSelectedId(hitId);
            } else {
              const next = expandWithGroups([hitId]);
              setCadSelectedIds(next);
              setSelectedId(hitId);
            }
            return;
          }
          // Left-drag on empty space => Marquee Box Select
          mqActive = true;
          mqStartX = e.clientX;
          mqStartY = e.clientY;
          mqAdditive = e.shiftKey || e.ctrlKey;
          if (!cadOrbitRef.current) {
            e.stopPropagation();
          }
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (cadGizmoRef.current?.dragging) gizmoUsed = true;
        if (panActive && cadCamRef.current) {
          const dx = e.clientX - panLastX;
          const dy = e.clientY - panLastY;
          panLastX = e.clientX;
          panLastY = e.clientY;
          const cam = cadCamRef.current;
          cam.updateMatrixWorld();
          const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
          const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
          if (cadOrbitRef.current) {
            const dist = Math.max(1.2, cam.position.distanceTo(cadOrbitRef.current.target));
            const spd = dist * 0.0018;
            const move = new THREE.Vector3()
              .addScaledVector(right, -dx * spd)
              .addScaledVector(up, dy * spd);
            cam.position.add(move);
            cadOrbitRef.current.target.add(move);
            cadOrbitRef.current.update();
          } else {
            const dist = Math.max(1.5, cam.position.distanceTo(cadPanOffsetRef.current));
            const spd = dist * 0.0018;
            const delta = new THREE.Vector3()
              .addScaledVector(right, -dx * spd)
              .addScaledVector(up, dy * spd);
            cadPanOffsetRef.current.add(delta);
            if (cadUpdateCamRef.current) cadUpdateCamRef.current();
            else cam.position.add(delta);
          }
          return;
        }
        if (mqActive) {
          if (cadGizmoRef.current?.dragging) {
            mqActive = false;
            setCadMarquee(null);
            return;
          }
          const x = Math.min(mqStartX, e.clientX);
          const y = Math.min(mqStartY, e.clientY);
          const w = Math.abs(e.clientX - mqStartX);
          const h = Math.abs(e.clientY - mqStartY);
          if (w > 5 || h > 5) {
            setCadMarquee({ x, y, w, h });
          }
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        if (panActive) {
          panActive = false;
          cadRightClickLockRef.current.active = false;
          cadRightClickLockRef.current.until = performance.now() + 250;
        }
        if (mqActive) {
          mqActive = false;
          const x1 = Math.min(mqStartX, e.clientX);
          const y1 = Math.min(mqStartY, e.clientY);
          const x2 = Math.max(mqStartX, e.clientX);
          const y2 = Math.max(mqStartY, e.clientY);
          setCadMarquee(null);
          if (!gizmoUsed && (x2 - x1 > 6 || y2 - y1 > 6)) {
            const cam = cadCamRef.current;
            const mm = cadGetMeshMap();
            if (cam && mm.size > 0) {
              const rect = dom.getBoundingClientRect();
              const found = new Set<string>(mqAdditive ? cadSelectedIdsRef.current : []);
              const b = new THREE.Box3();
              const pts = [
                new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(),
                new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(),
                new THREE.Vector3(),
              ];
              for (const [id, mesh] of mm.entries()) {
                mesh.updateWorldMatrix(true, true);
                b.setFromObject(mesh);
                if (b.isEmpty()) {
                  const wpos = new THREE.Vector3();
                  mesh.getWorldPosition(wpos);
                  wpos.project(cam);
                  if (wpos.z < -1 || wpos.z > 1) continue;
                  const sx = rect.left + (wpos.x * 0.5 + 0.5) * rect.width;
                  const sy = rect.top + (-wpos.y * 0.5 + 0.5) * rect.height;
                  if (sx >= x1 && sx <= x2 && sy >= y1 && sy <= y2) found.add(id);
                  continue;
                }
                const mn = b.min;
                const mx = b.max;
                pts[0].set(mn.x, mn.y, mn.z);
                pts[1].set(mn.x, mn.y, mx.z);
                pts[2].set(mn.x, mx.y, mn.z);
                pts[3].set(mn.x, mx.y, mx.z);
                pts[4].set(mx.x, mn.y, mn.z);
                pts[5].set(mx.x, mn.y, mx.z);
                pts[6].set(mx.x, mx.y, mn.z);
                pts[7].set(mx.x, mx.y, mx.z);
                b.getCenter(pts[8]);
                let minSx = Infinity, maxSx = -Infinity, minSy = Infinity, maxSy = -Infinity;
                let anyInFront = false;
                for (const p of pts) {
                  p.project(cam);
                  if (p.z >= -1 && p.z <= 1) {
                    anyInFront = true;
                    const sx = rect.left + (p.x * 0.5 + 0.5) * rect.width;
                    const sy = rect.top + (-p.y * 0.5 + 0.5) * rect.height;
                    if (sx < minSx) minSx = sx;
                    if (sx > maxSx) maxSx = sx;
                    if (sy < minSy) minSy = sy;
                    if (sy > maxSy) maxSy = sy;
                  }
                }
                if (anyInFront && maxSx >= x1 && minSx <= x2 && maxSy >= y1 && minSy <= y2) {
                  found.add(id);
                }
              }
              const list = expandWithGroups(found);
              setCadSelectedIds(list);
              setSelectedId(list[0] || null);
            }
          } else if (!gizmoUsed && !mqAdditive) {
            setSelectedId(null);
            setCadSelectedIds([]);
          }
        }
        if (rTracking && e.button === 2) {
          rTracking = false;
          const __lock = cadRightClickLockRef.current;
          __lock.active = false;
          __lock.until = performance.now() + 350;
          const dist = Math.hypot(e.clientX - rDownX, e.clientY - rDownY);
          if (dist < 6 && !e.shiftKey && !e.ctrlKey) {
            const hitId = pickObjIdAt(e.clientX, e.clientY);
            if (hitId) {
              if (!__lock.ids.includes(hitId)) {
                const next = expandWithGroups([hitId]);
                __lock.selId = hitId;
                __lock.ids = next;
                setCadSelectedIds(next);
                setSelectedId(hitId);
              } else {
                setCadSelectedIds(__lock.ids);
                setSelectedId(__lock.selId || hitId);
              }
            } else if (__lock.selId) {
              setCadSelectedIds(__lock.ids);
              setSelectedId(__lock.selId);
            }
            const mx = Math.min(e.clientX, window.innerWidth - 235);
            const my = Math.min(e.clientY, window.innerHeight - 360);
            setCadCtxMenu({ x: Math.max(8, mx), y: Math.max(8, my) });
          }
        }
      };

      const onCtxMenu = (e: MouseEvent) => {
        e.preventDefault();
      };

      window.addEventListener("pointerdown", onWinPointerDown);
      dom.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      dom.addEventListener("contextmenu", onCtxMenu);

      (dom as unknown as { __cadCleanup?: () => void }).__cadCleanup = () => {
        window.removeEventListener("pointerdown", onWinPointerDown);
        dom.removeEventListener("pointerdown", onPointerDown, true);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        dom.removeEventListener("contextmenu", onCtxMenu);
      };
    }, 200);

    return () => {
      window.clearInterval(attachTimer);
      const dom = cadRenRef.current?.domElement as unknown as { __cadCleanup?: () => void } | undefined;
      dom?.__cadCleanup?.();
    };
  }, [cadGetMeshMap, cadUpdateObjs]);

  // Desktop-style CAD Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (k === "escape") {
        setCadCtxMenu(null);
        setCadMarquee(null);
        return;
      }
      if (!cadIsEditRef.current) {
        if (k === "f") { e.preventDefault(); cadFocusSelected(); }
        if (e.key === "Home") { e.preventDefault(); cadResetCamera(); }
        return;
      }
      if (mod && k === "c") { e.preventDefault(); cadCopy(); }
      else if (mod && k === "x") { e.preventDefault(); cadCut(); }
      else if (mod && k === "v") { e.preventDefault(); cadPaste(); }
      else if (mod && k === "d") { e.preventDefault(); cadDuplicate(); }
      else if (mod && k === "g" && e.shiftKey) { e.preventDefault(); cadUngroupSelected(); }
      else if (mod && k === "g") { e.preventDefault(); cadGroupSelected(); }
      else if (mod && k === "a") {
        e.preventDefault();
        const all = cadObjectsRef.current.map((o: CadObj) => o.id);
        setCadSelectedIds(all);
        if (all[0]) setSelectedId(all[0]);
      }
      else if (e.key === "F2") { e.preventDefault(); cadRenameSelected(); }
      else if (k === "q" && !mod) { e.preventDefault(); setCadSelectOnly(true); }
      else if ((k === "w" || k === "e" || k === "r") && !mod) { setCadSelectOnly(false); }
      else if (k === "f" && !mod) { e.preventDefault(); cadFocusSelected(); }
      else if (e.key === "Home") { e.preventDefault(); cadResetCamera(); }
      else if (e.key === "Delete") {
        const ids = cadGetActiveIds();
        if (ids.length > 0) { e.preventDefault(); cadDeleteIds(ids); }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cadCopy, cadCut, cadPaste, cadDuplicate, cadGroupSelected, cadUngroupSelected, cadRenameSelected, cadFocusSelected, cadResetCamera, cadGetActiveIds, cadDeleteIds]);

  const [partModalDraft, setPartModalDraft] = useState<CustomPartDraft | null>(null);
  const [partModalBusy, setPartModalBusy] = useState<boolean>(false);
  const [partModalError, setPartModalError] = useState<string>("");

  /* Legacy Example Physics & Laser Configuration */
  const [strictPhysics, setStrictPhysics] = useState<boolean>(true);
  const [wpMaterial, setWpMaterial] = useState<WorkpieceMaterial>("aluminum");
  const [wpWidthMm, setWpWidthMm] = useState<number>(280);
  const [wpHeightMm, setWpHeightMm] = useState<number>(180);
  const [wpDepthMm, setWpDepthMm] = useState<number>(280);
  const [endBehavior, setEndBehavior] = useState<EndOfBeltBehavior>("despawn");

  const [targetQty, setTargetQty] = useState<number>(5);
  const [laserMode, setLaserMode] = useState<LaserMode>("stop_mark");
  const [gateByTag, setGateByTag] = useState<boolean>(false);
  const [patternPreset, setPatternPreset] = useState<PatternPreset>("square");
  const [patternSizeMm, setPatternSizeMm] = useState<number>(140);
  const [laserOffsetX, setLaserOffsetX] = useState<number>(0);
  const [laserOffsetY, setLaserOffsetY] = useState<number>(0);
  const [customRawPoints, setCustomRawPoints] = useState<PathPoint[]>([]);
  const [isDrawingPad, setIsDrawingPad] = useState<boolean>(false);

  /* Visual Logic Rules & Custom Script State */
  const [rules, setRules] = useState<LogicRule[]>([]);
  const [scriptCode, setScriptCode] = useState<string>(SCRIPT_SNIPPETS[0].code);
  const [scriptLoopEnabled, setScriptLoopEnabled] = useState<boolean>(false);
  const [scriptError, setScriptError] = useState<string | null>(null);

  const [simStats, setSimStats] = useState<SimStats>({
    spawned: 0,
    marked: 0,
    done: 0,
    oobCount: 0,
    activeCustomParts: 0,
    collectedCustomParts: 0,
    phase: "EDIT IDLE",
    driveWarning: null,
    activeSensors: [],
    activeTools: [],
    firedRuleIds: [],
  });

  const sceneCapabilities = useMemo(() => {
    let hasSpawnerBlock = false;
    let hasWorkpieceBlock = false;
    let hasCarrierBlock = false;
    let hasAnyBehavior = false;
    let hasConveyor = false;
    let hasLaser = false;

    for (const o of objects) {
      if (CONVEYOR_TYPES.has(o.type)) hasConveyor = true;
      if (o.type === "laser_head") hasLaser = true;
      const bhvs = getEffectiveBehaviors(o);
      if (bhvs.length > 0) hasAnyBehavior = true;
      for (const b of bhvs) {
        if (!b.enabled) continue;
        if (b.type === "spawner") hasSpawnerBlock = true;
        if (b.type === "workpiece") hasWorkpieceBlock = true;
        if (b.type === "carrier") hasCarrierBlock = true;
      }
    }

    const useUniversalFlow = hasSpawnerBlock || hasWorkpieceBlock || hasCarrierBlock;
    const useLegacyConveyor = !useUniversalFlow && hasConveyor && targetQty > 0;

    return {
      hasSpawnerBlock,
      hasWorkpieceBlock,
      hasCarrierBlock,
      hasAnyBehavior,
      hasConveyor,
      hasLaser,
      useUniversalFlow,
      useLegacyConveyor,
    };
  }, [objects, targetQty]);

  const activePathMm = useMemo<PathPoint[]>(() => {
    if (patternPreset === "custom") {
      return customRawPoints.map((p) => ({
        x: p.x + laserOffsetX,
        y: p.y + laserOffsetY,
        penUp: p.penUp,
      }));
    }
    return buildPresetNormalized(patternPreset).map((p) => ({
      x: p.x * patternSizeMm + laserOffsetX,
      y: p.y * patternSizeMm + laserOffsetY,
      penUp: p.penUp,
    }));
  }, [patternPreset, patternSizeMm, laserOffsetX, laserOffsetY, customRawPoints]);

  const pathOutOfBounds = useMemo(
    () =>
      activePathMm.some(
        (p) => Math.abs(p.x) > wpWidthMm / 2 - 4 || Math.abs(p.y) > wpDepthMm / 2 - 4
      ),
    [activePathMm, wpWidthMm, wpDepthMm]
  );

  useEffect(() => {
    onSimRunningChange?.(studioMode === "simulate" && simPlaying);
  }, [studioMode, simPlaying, onSimRunningChange]);

  const commitObjects = useCallback(
    (updater: (prev: SceneObjectItem[]) => SceneObjectItem[], markDirty = true) => {
      setHistory((h) => {
        const nextPresent = updater(h.present);
        return {
          past: [...h.past.slice(-(MAX_HISTORY - 1)), cloneScene(h.present)],
          present: nextPresent,
          future: [],
        };
      });
      if (markDirty) setDirty(true);
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      return {
        past: h.past.slice(0, -1),
        present: cloneScene(previous),
        future: [cloneScene(h.present), ...h.future].slice(0, MAX_HISTORY),
      };
    });
    setDirty(true);
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      return {
        past: [...h.past, cloneScene(h.present)].slice(-MAX_HISTORY),
        present: cloneScene(next),
        future: h.future.slice(1),
      };
    });
    setDirty(true);
  }, []);

  /* Three.js & Universal Runtime Refs */
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const liveDimRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const orbitRef = useRef<OrbitControls | null>(null);
  const transformRef = useRef<TransformControls | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const mateLinesRef = useRef<THREE.Group | null>(null);
  const meshMapRef = useRef(new Map<string, THREE.Group>());
  const workpieceRootRef = useRef<THREE.Group | null>(null);
  const workpiecesRef = useRef<ActiveWorkpiece[]>([]);
  const behaviorRuntimeRef = useRef<BehaviorRuntime | null>(null);
  const wpIdCounterRef = useRef<number>(1);

  const sensorStateRef = useRef(new Map<string, boolean>());
  const prevLaserFiringRef = useRef<boolean>(false);
  const prevRuleMatchRef = useRef(new Map<string, boolean>());
  const timerStatesRef = useRef(new Map<string, TimerState>());
  const lastTagWriteRef = useRef(new Map<string, { val: string; ts: number }>());
  const compiledScriptRef = useRef<((api: LogicScriptApi) => void) | null>(null);
  const simTimeRef = useRef<number>(0);
  const loadingProjectRef = useRef<boolean>(true);

  const isDraggingGizmoRef = useRef<boolean>(false);
  const lastGizmoEndRef = useRef<number>(0);
  const dragSnapshotRef = useRef<DragSnapshot | null>(null);
  const preDragSceneRef = useRef<SceneObjectItem[] | null>(null);

  const visibleRef = useRef<boolean>(visible);
  const tagsRef = useRef<StudioTagRef[]>(tags);
  const objectsRef = useRef<SceneObjectItem[]>(objects);
  const apiBaseRef = useRef<string>(apiBase);
  const onLogRef = useRef(onLog);
  const rulesRef = useRef<LogicRule[]>(rules);
  const scriptLoopRef = useRef<boolean>(scriptLoopEnabled);
  const capsRef = useRef(sceneCapabilities);

  const simConfigRef = useRef({
    studioMode,
    simPlaying,
    targetQty,
    laserMode,
    gateByTag,
    activePathMm,
    strictPhysics,
    wpMaterial,
    wpWidthMm,
    wpHeightMm,
    wpDepthMm,
    endBehavior,
  });

  const simCountersRef = useRef<SimStats>({
    spawned: 0,
    marked: 0,
    done: 0,
    oobCount: 0,
    activeCustomParts: 0,
    collectedCustomParts: 0,
    phase: "EDIT IDLE",
    driveWarning: null,
    activeSensors: [],
    activeTools: [],
    firedRuleIds: [],
  });
  const pendingManualSpawnRef = useRef<number>(0);
  const resetSimFlagRef = useRef<boolean>(false);

  visibleRef.current = visible;
  tagsRef.current = tags;
  objectsRef.current = objects;
  apiBaseRef.current = apiBase;
  onLogRef.current = onLog;
  rulesRef.current = rules;
  scriptLoopRef.current = scriptLoopEnabled;
  capsRef.current = sceneCapabilities;
  simConfigRef.current = {
    studioMode,
    simPlaying,
    targetQty,
    laserMode,
    gateByTag,
    activePathMm,
    strictPhysics,
    wpMaterial,
    wpWidthMm,
    wpHeightMm,
    wpDepthMm,
    endBehavior,
  };

  /* Load User Custom Parts Library (#23+) from Core Engine */
  useEffect(() => {
    fetch(`${apiBase}/api/library/parts`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        if (Array.isArray(data.parts)) setCustomParts(data.parts);
        if (Array.isArray(data.categories)) setCustomCategories(data.categories);
      })
      .catch(() => {});
  }, [apiBase]);

  useEffect(() => {
    const res = compileUserScript(scriptCode);
    compiledScriptRef.current = res.fn;
    setScriptError(res.error);
  }, [scriptCode]);

  useEffect(() => {
    if (loadingProjectRef.current) return;
    setDirty(true);
  }, [
    rules,
    scriptCode,
    scriptLoopEnabled,
    strictPhysics,
    wpMaterial,
    wpWidthMm,
    wpHeightMm,
    wpDepthMm,
    endBehavior,
    targetQty,
    laserMode,
    gateByTag,
    patternPreset,
    patternSizeMm,
    laserOffsetX,
    laserOffsetY,
    customRawPoints,
  ]);

  useEffect(() => {
    if (!visible) return;
    const raf = requestAnimationFrame(() => {
      const container = viewportRef.current;
      const camera = cameraRef.current;
      const renderer = rendererRef.current;
      if (!container || !camera || !renderer) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w >= 10 && h >= 10) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [visible]);

  const selectedObj = objects.find((o) => o.id === selectedId) ?? null;
  const selectedBehaviors = useMemo(
    () => (selectedObj ? getEffectiveBehaviors(selectedObj) : []),
    [selectedObj]
  );

  const otherObjectsForAlign = useMemo(
    () => objects.filter((o) => o.id !== selectedId),
    [objects, selectedId]
  );

  useEffect(() => {
    if (otherObjectsForAlign.length === 0) {
      setAlignRefId("");
    } else if (!otherObjectsForAlign.some((o) => o.id === alignRefId)) {
      setAlignRefId(otherObjectsForAlign[0].id);
    }
  }, [otherObjectsForAlign, alignRefId]);

  const validParents = useMemo(() => {
    if (!selectedObj) return [];
    const blocked = getDescendantIds(selectedObj.id, objects);
    blocked.add(selectedObj.id);
    return objects.filter((o) => !blocked.has(o.id));
  }, [selectedObj, objects]);

  const motorParts = useMemo(() => objects.filter((o) => MOTOR_TYPES.has(o.type)), [objects]);
  const couplingParts = useMemo(() => objects.filter((o) => COUPLING_TYPES.has(o.type)), [objects]);

  const formatDimText = (type: string, scale: [number, number, number]) => {
    const bp = getPartBlueprint(type);
    const base = bp ? bp.baseDims : ([1, 1, 1] as [number, number, number]);
    const w = base[0] * scale[0];
    const h = base[1] * scale[1];
    const d = base[2] * scale[2];
    return `W ${w.toFixed(2)}m (${Math.round(w * 1000)}mm)  ×  H ${h.toFixed(2)}m  ×  D ${d.toFixed(2)}m`;
  };

  const pushTagToCore = useCallback((tagId: string, value: boolean | number | string, force = false) => {
    if (!tagId) return;
    const key = String(value);
    const now = performance.now();
    const prev = lastTagWriteRef.current.get(tagId);
    if (!force && prev && prev.val === key && now - prev.ts < 800) return;
    lastTagWriteRef.current.set(tagId, { val: key, ts: now });

    fetch(`${apiBaseRef.current}/api/tags/${encodeURIComponent(tagId)}/write`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value }),
    }).catch(() => {});
  }, []);

  const addPartFromScript = useCallback(
    (
      type: string,
      name: string,
      pos: [number, number, number],
      scale?: [number, number, number]
    ) => {
      const bp = getPartBlueprint(type);
      const id = `${type}-${Date.now().toString(36).slice(-4)}-${Math.floor(Math.random() * 99)}`;
      const next: SceneObjectItem = {
        id,
        type: bp ? bp.type : "frame_block",
        name: name || bp?.defaultName || type,
        position: [round2(pos[0] || 0), round2(pos[1] || 0), round2(pos[2] || 0)],
        rotationY: 0,
        scale: scale
          ? [Math.max(0.1, round2(scale[0])), Math.max(0.1, round2(scale[1])), Math.max(0.1, round2(scale[2]))]
          : bp
          ? [...bp.defaultScale]
          : [1, 1, 1],
        bindTag: bp ? bp.defaultTag : "",
        parentId: null,
        driveMotorId: null,
        driveCouplingId: null,
        behaviors: [],
        solidCollider: false,
      };
      commitObjects((prev) => [...prev, next]);
    },
    [commitObjects]
  );

  const addPartFromScriptRef = useRef(addPartFromScript);
  addPartFromScriptRef.current = addPartFromScript;

  /* Load BOTH 3D Scene & Workspace from .maproj */
  useEffect(() => {
    let cancelled = false;
    loadingProjectRef.current = true;
    resetSimFlagRef.current = true;
    setStudioMode("edit");
    setSimPlaying(false);

    Promise.all([
      fetch(`${apiBase}/api/scene`).then((res) => (res.ok ? res.json() : null)),
      fetch(`${apiBase}/api/workspace`).then((res) => (res.ok ? res.json() : null)),
    ])
      .then(([sceneData, wsData]) => {
        if (cancelled) return;
        if (Array.isArray(sceneData?.objects)) {
          setHistory({ past: [], present: sceneData.objects, future: [] });
          setSelectedId(sceneData.objects[0]?.id ?? null);
        }

        const ws = wsData?.workspace;
        if (ws) {
          setRules(Array.isArray(ws.rules) ? ws.rules : []);
          setScriptCode(
            typeof ws.scriptCode === "string" && ws.scriptCode.trim().length > 0
              ? ws.scriptCode
              : SCRIPT_SNIPPETS[0].code
          );
          setScriptLoopEnabled(Boolean(ws.scriptLoopEnabled));

          const sc = ws.simConfig ?? {};
          setStrictPhysics(typeof sc.strictPhysics === "boolean" ? sc.strictPhysics : true);
          setWpMaterial(
            sc.wpMaterial === "cardboard" || sc.wpMaterial === "steel" ? sc.wpMaterial : "aluminum"
          );
          setWpWidthMm(typeof sc.wpWidthMm === "number" ? sc.wpWidthMm : 280);
          setWpHeightMm(typeof sc.wpHeightMm === "number" ? sc.wpHeightMm : 180);
          setWpDepthMm(typeof sc.wpDepthMm === "number" ? sc.wpDepthMm : 280);
          setEndBehavior(sc.endBehavior === "hold" ? "hold" : "despawn");
          setTargetQty(typeof sc.targetQty === "number" ? sc.targetQty : 5);
          setLaserMode(sc.laserMode === "fly_track" ? "fly_track" : "stop_mark");
          setGateByTag(Boolean(sc.gateByTag));
          setPatternPreset(
            ["square", "circle", "cross", "zigzag", "custom"].includes(sc.patternPreset)
              ? sc.patternPreset
              : "square"
          );
          setPatternSizeMm(typeof sc.patternSizeMm === "number" ? sc.patternSizeMm : 140);
          setLaserOffsetX(typeof sc.laserOffsetX === "number" ? sc.laserOffsetX : 0);
          setLaserOffsetY(typeof sc.laserOffsetY === "number" ? sc.laserOffsetY : 0);
          setCustomRawPoints(Array.isArray(sc.customRawPoints) ? sc.customRawPoints : []);
        }
        setDirty(false);
        window.setTimeout(() => {
          loadingProjectRef.current = false;
        }, 60);
      })
      .catch(() => {
        loadingProjectRef.current = false;
        onLogRef.current("alm", "Failed to load .maproj workspace from Core Engine.");
      });

    return () => {
      cancelled = true;
    };
  }, [apiBase, projectVersion]);

  /* Save ALL to .maproj */
  const saveAllToProject = useCallback(async (): Promise<boolean> => {
    setSaving(true);
    try {
      const workspacePayload = {
        rules,
        scriptCode,
        scriptLoopEnabled,
        simConfig: {
          strictPhysics,
          wpMaterial,
          wpWidthMm,
          wpHeightMm,
          wpDepthMm,
          endBehavior,
          targetQty,
          laserMode,
          gateByTag,
          patternPreset,
          patternSizeMm,
          laserOffsetX,
          laserOffsetY,
          customRawPoints,
        },
      };

      const [sceneRes, wsRes] = await Promise.all([
        fetch(`${apiBase}/api/scene`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ objects }),
        }),
        fetch(`${apiBase}/api/workspace`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(workspacePayload),
        }),
      ]);

      if (!sceneRes.ok || !wsRes.ok) throw new Error("Save failed");
      setDirty(false);
      onLogRef.current(
        "ok",
        `PROJECT SAVED: ${objects.length} 3D parts + ${rules.length} rules written to ${projectName}`
      );
      return true;
    } catch {
      onLogRef.current("alm", "SAVE ERROR: Cannot write project data to Core Engine.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [
    apiBase,
    projectName,
    objects,
    rules,
    scriptCode,
    scriptLoopEnabled,
    strictPhysics,
    wpMaterial,
    wpWidthMm,
    wpHeightMm,
    wpDepthMm,
    endBehavior,
    targetQty,
    laserMode,
    gateByTag,
    patternPreset,
    patternSizeMm,
    laserOffsetX,
    laserOffsetY,
    customRawPoints,
  ]);

  useEffect(() => {
    if (saveAllRef) {
      saveAllRef.current = saveAllToProject;
    }
    return () => {
      if (saveAllRef) saveAllRef.current = null;
    };
  }, [saveAllRef, saveAllToProject]);

  /* Initialize Three.js Viewport + Universal Behavior Runtime */
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
      cadSceneRef.current = scene;
    sceneRef.current = scene;

    const wpRoot = new THREE.Group();
    scene.add(wpRoot);
    workpieceRootRef.current = wpRoot;

    const mateLines = new THREE.Group();
    scene.add(mateLines);
    mateLinesRef.current = mateLines;

    const runtime = new BehaviorRuntime(scene);
    behaviorRuntimeRef.current = runtime;

    const initW = Math.max(300, container.clientWidth);
    const initH = Math.max(200, container.clientHeight);

    const camera = new THREE.PerspectiveCamera(45, initW / initH, 0.1, 120);
      cadCamRef.current = camera;
    camera.position.set(5.4, 4.2, 5.8);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
      cadRenRef.current = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(initW, initH);
    rendererRef.current = renderer;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x444c56, 1.0);
    scene.add(hemi);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.15);
    dirLight.position.set(7, 12, 8);
    scene.add(dirLight);

    const fillLight = new THREE.DirectionalLight(0xbcd4f0, 0.45);
    fillLight.position.set(-6, 5, -6);
    scene.add(fillLight);

    const axes = new THREE.AxesHelper(1.2);
    axes.position.set(-4.5, 0.01, -4.5);
    scene.add(axes);

    const orbit = new OrbitControls(camera, renderer.domElement);
      cadOrbitRef.current = orbit;
      orbit.enablePan = true;
      orbit.screenSpacePanning = true;
      orbit.mouseButtons = {
        LEFT: null as unknown as THREE.MOUSE,
        MIDDLE: THREE.MOUSE.ROTATE,
        RIGHT: THREE.MOUSE.ROTATE,
      };
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.target.set(0, 0.7, 0);
    orbitRef.current = orbit;

    const transform = new TransformControls(camera, renderer.domElement);
      cadGizmoRef.current = transform;
    transform.setSize(0.95);
    transform.showX = true;
    transform.showY = true;
    transform.showZ = true;
    transformRef.current = transform;

    const tcCompat = transform as unknown as {
      getHelper?: () => THREE.Object3D;
      addEventListener: (event: string, fn: (e: { value?: boolean }) => void) => void;
    };
    const gizmoVisual =
      typeof tcCompat.getHelper === "function"
        ? tcCompat.getHelper()
        : (transform as unknown as THREE.Object3D);
    scene.add(gizmoVisual);

    tcCompat.addEventListener("objectChange", () => {
      const obj = transform.object;
      if (!obj || !isDraggingGizmoRef.current) return;

      obj.scale.x = Math.max(0.1, obj.scale.x);
      obj.scale.y = Math.max(0.1, obj.scale.y);
      obj.scale.z = Math.max(0.1, obj.scale.z);

      if (liveDimRef.current) {
        const pType = (obj.userData.partType as string) || "";
        const bp = getPartBlueprint(pType);
        const base = bp ? bp.baseDims : ([1, 1, 1] as [number, number, number]);
        const w = base[0] * obj.scale.x;
        const h = base[1] * obj.scale.y;
        const d = base[2] * obj.scale.z;
        liveDimRef.current.textContent = `SIZE: ${w.toFixed(2)}m (${Math.round(w * 1000)}mm) × ${h.toFixed(2)}m × ${d.toFixed(2)}m  |  POS: (${obj.position.x.toFixed(2)}, ${obj.position.y.toFixed(2)}, ${obj.position.z.toFixed(2)})`;
      }

      const snap = dragSnapshotRef.current;
      if (snap && snap.descendants.length > 0) {
        const dRot = obj.rotation.y - snap.startRotY;
        for (const child of snap.descendants) {
          const cGrp = meshMapRef.current.get(child.id);
          if (!cGrp) continue;
          const rel = child.startPos.clone().sub(snap.startPos).applyAxisAngle(Y_AXIS, dRot);
          cGrp.position.copy(obj.position).add(rel);
          cGrp.rotation.y = child.startRotY + dRot;
        }
      }
    });

    tcCompat.addEventListener("dragging-changed", (event) => {
      const active = Boolean(event.value);
      isDraggingGizmoRef.current = active;
      orbit.enabled = !active;

      if (active && transform.object) {
        preDragSceneRef.current = cloneScene(objectsRef.current);
        const rootId = transform.object.userData.sceneObjId as string | undefined;
        if (rootId) {
          const descIds = getDescendantIds(rootId, objectsRef.current);
          const descendants: DragSnapshot["descendants"] = [];
          for (const cid of descIds) {
            const cGrp = meshMapRef.current.get(cid);
            if (cGrp) {
              descendants.push({
                id: cid,
                startPos: cGrp.position.clone(),
                startRotY: cGrp.rotation.y,
              });
            }
          }
          dragSnapshotRef.current = {
            parentId: rootId,
            startPos: transform.object.position.clone(),
            startRotY: transform.object.rotation.y,
            descendants,
          };
        }
      } else if (!active) {
        lastGizmoEndRef.current = performance.now();

        if (transform.object) {
          const obj = transform.object;
          const rootId = obj.userData.sceneObjId as string | undefined;
          const snap = dragSnapshotRef.current;
          const preSnap = preDragSceneRef.current;
          const affectedIds = new Set<string>();
          if (rootId) affectedIds.add(rootId);
          if (snap) snap.descendants.forEach((d) => affectedIds.add(d.id));

          if (affectedIds.size > 0) {
            setHistory((h) => {
              const nextPresent = h.present.map((item) => {
                if (!affectedIds.has(item.id)) return item;
                const grp = meshMapRef.current.get(item.id);
                if (!grp) return item;
                return {
                  ...item,
                  position: [round2(grp.position.x), round2(grp.position.y), round2(grp.position.z)] as [number, number, number],
                  rotationY: round2((grp.rotation.y * 180) / Math.PI),
                  scale: [
                    Math.max(0.1, round2(grp.scale.x)),
                    Math.max(0.1, round2(grp.scale.y)),
                    Math.max(0.1, round2(grp.scale.z)),
                  ] as [number, number, number],
                };
              });
              return {
                past: [...h.past.slice(-(MAX_HISTORY - 1)), preSnap ?? cloneScene(h.present)],
                present: nextPresent,
                future: [],
              };
            });
            setDirty(true);
          }
        }
        dragSnapshotRef.current = null;
        preDragSceneRef.current = null;
      }
    });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (isDraggingGizmoRef.current) return;
      if (performance.now() - lastGizmoEndRef.current < 180) return;
      if (simConfigRef.current.studioMode !== "edit") return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;

      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointer, camera);
      const roots = Array.from(meshMapRef.current.values());
      const hits = raycaster.intersectObjects(roots, true);
      if (hits.length > 0) {
        let cur: THREE.Object3D | null = hits[0].object;
        while (cur && !cur.userData.sceneObjId) {
          cur = cur.parent;
        }
        if (cur?.userData.sceneObjId) {
          setSelectedId(cur.userData.sceneObjId as string);
        }
      } else {
        setSelectedId(null);
      }
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w < 10 || h < 10) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    const resetLegacyOutputsOff = () => {
      for (const item of objectsRef.current) {
        if (!SENSOR_TYPES.has(item.type)) continue;
        const hasCustomSensor = getEffectiveBehaviors(item).some((b) => b.enabled && b.type === "sensor");
        if (hasCustomSensor) continue;

        const grp = meshMapRef.current.get(item.id);
        if (grp) {
          const beamMat = grp.userData.sensorBeamMat as THREE.MeshBasicMaterial | undefined;
          const ledMat = grp.userData.sensorLedMat as THREE.MeshBasicMaterial | undefined;
          if (item.type === "sensor_post") {
            if (beamMat) beamMat.color.setHex(0xff3b30);
            if (ledMat) ledMat.color.setHex(0x6b7280);
          } else {
            if (beamMat) beamMat.color.setHex(0x38bdf8);
            if (ledMat) ledMat.color.setHex(0x926218);
          }
        }
        if (sensorStateRef.current.get(item.id)) {
          sensorStateRef.current.set(item.id, false);
          if (item.bindTag) pushTagToCore(item.bindTag, false, true);
        }
      }
      if (prevLaserFiringRef.current) {
        prevLaserFiringRef.current = false;
        pushTagToCore("LASER.FIRING", false, true);
      }
    };

    const clearAllSimState = () => {
      const root = workpieceRootRef.current;
      if (root) {
        for (const wp of workpiecesRef.current) {
          disposeWorkpiece(wp, root);
        }
      }
      workpiecesRef.current = [];
      resetLegacyOutputsOff();
      runtime.reset(objectsRef.current, meshMapRef.current, pushTagToCore);
      prevRuleMatchRef.current.clear();
      timerStatesRef.current.clear();
      simTimeRef.current = 0;

      simCountersRef.current = {
        spawned: 0,
        marked: 0,
        done: 0,
        oobCount: 0,
        activeCustomParts: 0,
        collectedCustomParts: 0,
        phase: simConfigRef.current.studioMode === "edit" ? "EDIT IDLE" : "READY",
        driveWarning: null,
        activeSensors: [],
        activeTools: [],
        firedRuleIds: [],
      };
      setSimStats({ ...simCountersRef.current });
    };

    let animId = 0;
    let lastTime = performance.now();
    let lastUiSync = 0;

    const animate = (now: number) => {
        // v2.7 sync grouped / multi-selected meshes & update BoxHelpers
        if (cadIsEditRef.current) {
          const __ids = cadSelectedIdsRef.current;
          const __pid = cadSelectedIdRef.current;
          if (__ids.length > 1 && __pid) {
            const __mm = cadGetMeshMap();
            const __pm = __mm.get(__pid);
            if (__pm) {
              const __verChanged = cadAnimLastVerRef.current !== cadObjsVerRef.current;
              cadAnimLastVerRef.current = cadObjsVerRef.current;
              if (!__verChanged && cadLastPrimaryRef.current.id === __pid) {
                const __dx = __pm.position.x - cadLastPrimaryRef.current.pos.x;
                const __dy = __pm.position.y - cadLastPrimaryRef.current.pos.y;
                const __dz = __pm.position.z - cadLastPrimaryRef.current.pos.z;
                if (Math.abs(__dx) + Math.abs(__dy) + Math.abs(__dz) > 1e-5) {
                  for (const __oid of __ids) {
                    if (__oid === __pid) continue;
                    const __om = __mm.get(__oid);
                    if (!__om) continue;
                    let __nested = false;
                    let __p = __om.parent;
                    while (__p) {
                      for (const __sid of __ids) {
                        if (__sid !== __oid && __mm.get(__sid) === __p) { __nested = true; break; }
                      }
                      if (__nested) break;
                      __p = __p.parent;
                    }
                    if (!__nested) {
                      __om.position.x += __dx;
                      __om.position.y += __dy;
                      __om.position.z += __dz;
                    }
                  }
                }
              }
              cadLastPrimaryRef.current.id = __pid;
              cadLastPrimaryRef.current.pos.copy(__pm.position);
            }
          } else {
            cadLastPrimaryRef.current.id = null;
          }
        }
        for (const __bh of cadBoxHelpersRef.current) {
          __bh.update();
        }

      animId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const cfg = simConfigRef.current;
      const caps = capsRef.current;
      const liveTags = tagsRef.current;
      const tagMap = new Map(liveTags.map((t) => [t.id, t.value]));
      const tagMetaMap = new Map(liveTags.map((t) => [t.id, t]));
      const sysRun = Boolean(tagMap.get("SYS.RUN_CMD"));
      const globalSpeed = Number(tagMap.get("CONV.SPEED_HZ") ?? 30);
      const globalOverheat = Boolean(tagMap.get("ALM.OVERHEAT"));

      if (resetSimFlagRef.current) {
        resetSimFlagRef.current = false;
        clearAllSimState();
      }

      const convItem = objectsRef.current.find((o) => CONVEYOR_TYPES.has(o.type)) ?? null;
      const laserItem = objectsRef.current.find((o) => o.type === "laser_head") ?? null;
      const convGrp = convItem ? meshMapRef.current.get(convItem.id) ?? null : null;
      const laserGrp = laserItem ? meshMapRef.current.get(laserItem.id) ?? null : null;

      const parkLaserHome = () => {
        if (!laserGrp) return;
        const cx = laserGrp.userData.laserCarriageX as THREE.Group | undefined;
        const cz = laserGrp.userData.laserCarriageZ as THREE.Group | undefined;
        const beam = laserGrp.userData.laserBeam as THREE.Mesh | undefined;
        const spark = laserGrp.userData.laserSpark as THREE.Mesh | undefined;
        if (cx) cx.position.x += (0 - cx.position.x) * Math.min(1, dt * 8);
        if (cz) cz.position.z += (0 - cz.position.z) * Math.min(1, dt * 8);
        if (beam) beam.visible = false;
        if (spark) spark.visible = false;
      };

      if (cfg.studioMode === "edit") {
        parkLaserHome();
        if (
          workpiecesRef.current.length > 0 ||
          prevLaserFiringRef.current ||
          simCountersRef.current.activeCustomParts > 0
        ) {
          clearAllSimState();
        }
        if (visibleRef.current) {
          orbit.update();
          renderer.render(scene, camera);
        }
        return;
      }

      if (!visibleRef.current) {
        scene.updateMatrixWorld();
      }

      if (cfg.simPlaying) {
        simTimeRef.current += dt;
      }

      /* STEP A: Visual Logic Rules & User Loop Script */
      const overrides: LogicOverrides = {
        haltBelt: false,
        pusherExtend: false,
        stopperRaise: false,
        laserForceEnable: null,
      };
      const firedRuleIds: string[] = [];

      const resolveSourceValue = (sourceId: string) => {
        if (sourceId === "SIM.SPAWNED") return simCountersRef.current.spawned;
        if (sourceId === "SIM.MARKED") return simCountersRef.current.marked;
        if (sourceId === "SIM.DONE") return simCountersRef.current.done;
        if (sourceId === "SIM.OOB") return simCountersRef.current.oobCount;
        if (sourceId === "LASER.FIRING") return prevLaserFiringRef.current;
        for (const r of rulesRef.current) {
          if (r.timerName && r.timerName === sourceId) {
            return Boolean(timerStatesRef.current.get(r.id)?.done);
          }
        }
        for (const sItem of objectsRef.current) {
          if (SENSOR_TYPES.has(sItem.type) && sItem.bindTag === sourceId) {
            const legacy = sensorStateRef.current.get(sItem.id);
            if (legacy !== undefined) return legacy;
          }
        }
        return tagMap.get(sourceId);
      };

      for (const rule of rulesRef.current) {
        if (!rule.enabled) {
          prevRuleMatchRef.current.set(rule.id, false);
          timerStatesRef.current.delete(rule.id);
          continue;
        }
        const actualVal = resolveSourceValue(rule.whenSource);
        const rawMatched = evaluateCondition(actualVal, rule.whenOp, rule.whenValue);
        const matched = stepRuleWithTimer(
          rule,
          rawMatched,
          cfg.simPlaying ? dt : 0,
          timerStatesRef.current
        );
        const wasMatched = prevRuleMatchRef.current.get(rule.id) ?? false;
        const risingEdge = matched && !wasMatched;
        const fallingEdge = !matched && wasMatched;
        prevRuleMatchRef.current.set(rule.id, matched);

        if (matched) {
          firedRuleIds.push(rule.id);
          if (rule.doAction === "pusher_push") overrides.pusherExtend = true;
          else if (rule.doAction === "stopper_block") overrides.stopperRaise = true;
          else if (rule.doAction === "belt_halt") overrides.haltBelt = true;
          else if (rule.doAction === "laser_arm") overrides.laserForceEnable = true;
          else if (risingEdge) {
            if (rule.doAction === "set_tag" && rule.doTagId) {
              const targetMeta = tagMetaMap.get(rule.doTagId);
              const typed = parseTypedValue(rule.doTagValue, targetMeta?.data_type ?? "BOOL");
              pushTagToCore(rule.doTagId, typed, true);
              tagMap.set(rule.doTagId, typed);
            } else if (rule.doAction === "sim_pause" && cfg.simPlaying) {
              setSimPlaying(false);
              onLogRef.current("alm", `LOGIC RULE [${rule.name}]: Simulation paused.`);
            } else if (rule.doAction === "sim_spawn") {
              if (caps.hasSpawnerBlock) runtime.queueSpawnAll(objectsRef.current);
              else pendingManualSpawnRef.current += 1;
            }
          }
        } else if (fallingEdge && rule.autoResetTag && rule.doAction === "set_tag" && rule.doTagId) {
          const targetMeta = tagMetaMap.get(rule.doTagId);
          const offVal = targetMeta?.data_type === "BOOL" ? false : 0;
          pushTagToCore(rule.doTagId, offVal, true);
          tagMap.set(rule.doTagId, offVal);
        }
      }

      if (cfg.simPlaying && scriptLoopRef.current && compiledScriptRef.current) {
        const scriptApi: LogicScriptApi = {
          time: simTimeRef.current,
          dt,
          getTag: (id) => resolveSourceValue(id),
          setTag: (id, val) => {
            pushTagToCore(id, val);
            tagMap.set(id, val);
          },
          setPusher: (ext) => {
            if (ext) overrides.pusherExtend = true;
          },
          setStopper: (raise) => {
            if (raise) overrides.stopperRaise = true;
          },
          haltBelt: (halt) => {
            if (halt) overrides.haltBelt = true;
          },
          setLaserArm: (en) => {
            overrides.laserForceEnable = en;
          },
          spawnPart: () => {
            if (caps.hasSpawnerBlock) runtime.queueSpawnAll(objectsRef.current);
            else pendingManualSpawnRef.current += 1;
          },
          pauseSim: () => {
            setSimPlaying(false);
          },
          setPartTransform: (nameOrId, pos, rotYDeg) => {
            const q = nameOrId.toLowerCase();
            const found = objectsRef.current.find(
              (o) => o.id === nameOrId || o.name.toLowerCase().includes(q)
            );
            if (!found) return;
            const grp = meshMapRef.current.get(found.id);
            if (!grp) return;
            if (pos) grp.position.set(pos[0], pos[1], pos[2]);
            if (typeof rotYDeg === "number") grp.rotation.y = (rotYDeg * Math.PI) / 180;
          },
          addPart: (type, name, pos, scale) => {
            addPartFromScriptRef.current(type, name, pos, scale);
          },
          log: (msg) => onLogRef.current("info", `[SCRIPT] ${msg}`),
        };
        try {
          compiledScriptRef.current(scriptApi);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setScriptError(msg);
          setScriptLoopEnabled(false);
          onLogRef.current("alm", `SCRIPT RUNTIME ERROR: ${msg}`);
        }
      }

      /* STEP B: Legacy Conveyor + 2-Axis Laser Sim (For Built-In Examples) */
      let driveWarning: string | null = null;
      let beltPowered = true;
      let beltStoppedForMark = overrides.haltBelt || overrides.stopperRaise;
      let activePhase = cfg.simPlaying ? "RUNNING" : "PAUSED";
      let laserFiredThisFrame = false;
      let laserBeamLitThisFrame = false;

      if (caps.useLegacyConveyor && convItem && convGrp) {
        if (cfg.strictPhysics) {
          const hasMotor = Boolean(
            convItem.driveMotorId &&
              objectsRef.current.some(
                (o) => o.id === convItem.driveMotorId && MOTOR_TYPES.has(o.type)
              )
          );
          const hasCoupling = Boolean(
            convItem.driveCouplingId &&
              objectsRef.current.some(
                (o) => o.id === convItem.driveCouplingId && COUPLING_TYPES.has(o.type)
              )
          );
          if (!hasMotor) {
            beltPowered = false;
            driveWarning = "NO MOTOR LINKED TO CONVEYOR";
          } else if (!hasCoupling) {
            beltPowered = false;
            driveWarning = "NO PULLEY/BELT COUPLING LINKED";
          }
        }

        if (!beltPowered) activePhase = "NO MECHANICAL DRIVE";
        else if (overrides.haltBelt) activePhase = "HALTED BY LOGIC";

        const beltLen = Math.max(1.2, convItem.scale[0]);
        const halfLen = beltLen / 2;
        const spawnWidthM = cfg.wpWidthMm / 1000;
        const entryU = -halfLen + spawnWidthM / 2 + 0.08;
        const exitU = halfLen - spawnWidthM / 2 - 0.08;
        const convRotRad = (convItem.rotationY * Math.PI) / 180;
        const convPos = new THREE.Vector3(convItem.position[0], convItem.position[1], convItem.position[2]);
        const beltTopY = convItem.position[1] + 0.785 * convItem.scale[1];

        const boundConvVal = convItem.bindTag ? tagMap.get(convItem.bindTag) : undefined;
        const convHz = typeof boundConvVal === "number" ? boundConvVal : globalSpeed;
        const beltSpeedMps = beltPowered ? Math.max(0.04, convHz * 0.025) : 0;

        let laserStationU = 0;
        if (laserItem) {
          const relLaser = new THREE.Vector3(
            laserItem.position[0] - convPos.x,
            0,
            laserItem.position[2] - convPos.z
          ).applyAxisAngle(Y_AXIS, -convRotRad);
          laserStationU = relLaser.x;
        }

        const minExistingU =
          workpiecesRef.current.length > 0
            ? Math.min(...workpiecesRef.current.map((w) => w.u - w.widthM / 2))
            : Infinity;
        const entryClear = minExistingU > entryU + spawnWidthM / 2 + 0.28;

        const wantManual = pendingManualSpawnRef.current > 0;
        const wantAuto =
          cfg.simPlaying &&
          beltPowered &&
          !overrides.haltBelt &&
          simCountersRef.current.spawned < cfg.targetQty &&
          entryClear;

        if ((wantManual || wantAuto) && workpieceRootRef.current) {
          if (wantManual) pendingManualSpawnRef.current -= 1;
          const wp = createWorkpiece(
            wpIdCounterRef.current++,
            cfg.wpMaterial,
            cfg.wpWidthMm,
            cfg.wpHeightMm,
            cfg.wpDepthMm
          );
          wp.u = entryU;
          workpieceRootRef.current.add(wp.mesh);
          workpiecesRef.current.push(wp);
          simCountersRef.current.spawned += 1;
        }

        if (cfg.simPlaying && beltPowered && cfg.laserMode === "stop_mark") {
          for (const wp of workpiecesRef.current) {
            if (wp.state === "marking") {
              beltStoppedForMark = true;
              break;
            }
          }
        }

        const laserHasCustomTool = Boolean(
          laserItem && getEffectiveBehaviors(laserItem).some((b) => b.enabled && b.type === "tool")
        );
        const laserTagAllowed =
          overrides.laserForceEnable !== null
            ? overrides.laserForceEnable
            : !cfg.gateByTag ||
              !laserItem?.bindTag ||
              Boolean(tagMap.get(laserItem.bindTag));

        const ordered = [...workpiecesRef.current].sort((a, b) => b.u - a.u);
        const finishedIds = new Set<number>();

        for (let idx = 0; idx < ordered.length; idx++) {
          const wp = ordered[idx];
          const ahead = idx > 0 ? ordered[idx - 1] : null;
          const maxAllowedU = ahead
            ? ahead.u - (ahead.widthM / 2 + wp.widthM / 2 + 0.05)
            : exitU;

          if (cfg.simPlaying && beltPowered) {
            if (wp.state === "travel_in") {
              if (!beltStoppedForMark) {
                wp.u = Math.min(maxAllowedU, wp.u + beltSpeedMps * dt);
              }
              const triggerU =
                cfg.laserMode === "stop_mark" ? laserStationU : laserStationU - 0.34;
              if (laserItem && !laserHasCustomTool && wp.u >= triggerU) {
                if (cfg.laserMode === "stop_mark") {
                  wp.u = Math.min(maxAllowedU, laserStationU);
                  beltStoppedForMark = true;
                }
                wp.state = "marking";
                wp.markProgress = 0;
                wp.lastPx = null;
                wp.lastPy = null;
              } else if (!laserItem && wp.u >= exitU - 0.005) {
                wp.state = "travel_out";
              }
            } else if (wp.state === "marking") {
              if (cfg.laserMode === "fly_track" && !overrides.haltBelt) {
                wp.u = Math.min(maxAllowedU, wp.u + beltSpeedMps * dt);
              }
              if (laserTagAllowed && cfg.activePathMm.length > 0) {
                activePhase =
                  cfg.laserMode === "stop_mark"
                    ? "MARKING (BELT HALTED)"
                    : "FLY-TRACKING LASER";
                wp.markProgress = Math.min(1, wp.markProgress + dt * 0.52);

                const boxWorldCenter = new THREE.Vector3(wp.u, beltTopY + wp.heightM, 0)
                  .applyAxisAngle(Y_AXIS, convRotRad)
                  .add(convPos);

                const sample = samplePathAt(cfg.activePathMm, wp.markProgress);
                const targetWorld = new THREE.Vector3(
                  wp.u + sample.x / 1000,
                  beltTopY + wp.heightM,
                  sample.y / 1000
                )
                  .applyAxisAngle(Y_AXIS, convRotRad)
                  .add(convPos);

                if (laserGrp) {
                  laserGrp.updateMatrixWorld();
                  const localTarget = laserGrp.worldToLocal(targetWorld.clone());
                  const clampedX = Math.max(-GANTRY_LIMIT_X, Math.min(GANTRY_LIMIT_X, localTarget.x));
                  const clampedZ = Math.max(-GANTRY_LIMIT_Z, Math.min(GANTRY_LIMIT_Z, localTarget.z));

                  const cx = laserGrp.userData.laserCarriageX as THREE.Group | undefined;
                  const cz = laserGrp.userData.laserCarriageZ as THREE.Group | undefined;
                  const beam = laserGrp.userData.laserBeam as THREE.Mesh | undefined;
                  const spark = laserGrp.userData.laserSpark as THREE.Mesh | undefined;

                  if (cx) cx.position.x = clampedX;
                  if (cz) cz.position.z = clampedZ;

                  const nozzleLocalY = 1.28;
                  const hitLocalY = localTarget.y;
                  const beamLen = Math.max(0.05, nozzleLocalY - hitLocalY);

                  if (beam) {
                    beam.visible = sample.firing;
                    beam.scale.y = beamLen;
                    beam.position.y = hitLocalY + beamLen / 2;
                  }
                  if (spark) {
                    spark.visible = sample.firing;
                    spark.position.y = hitLocalY + 0.01;
                  }

                  laserFiredThisFrame = true;
                  if (sample.firing) laserBeamLitThisFrame = true;

                  const actualWorldHit = laserGrp.localToWorld(
                    new THREE.Vector3(clampedX, hitLocalY, clampedZ)
                  );
                  const relToBox = actualWorldHit
                    .clone()
                    .sub(boxWorldCenter)
                    .applyAxisAngle(Y_AXIS, -convRotRad);

                  const px = ((relToBox.x / wp.widthM) + 0.5) * 256;
                  const py = ((relToBox.z / wp.depthM) + 0.5) * 256;
                  const insideBox = px >= 2 && px <= 254 && py >= 2 && py <= 254;

                  if (sample.firing) {
                    if (!insideBox) {
                      if (!wp.hitOob) {
                        wp.hitOob = true;
                        simCountersRef.current.oobCount += 1;
                      }
                      wp.lastPx = null;
                      wp.lastPy = null;
                    } else {
                      const burnHex =
                        wp.material === "steel"
                          ? "#e6edf3"
                          : wp.material === "aluminum"
                          ? "#1f2937"
                          : "#1c120b";
                      wp.ctx.strokeStyle = burnHex;
                      wp.ctx.fillStyle = burnHex;
                      wp.ctx.lineWidth = 4;
                      wp.ctx.lineCap = "round";
                      if (wp.lastPx !== null && wp.lastPy !== null) {
                        wp.ctx.beginPath();
                        wp.ctx.moveTo(wp.lastPx, wp.lastPy);
                        wp.ctx.lineTo(px, py);
                        wp.ctx.stroke();
                      } else {
                        wp.ctx.beginPath();
                        wp.ctx.arc(px, py, 2.2, 0, Math.PI * 2);
                        wp.ctx.fill();
                      }
                      wp.lastPx = px;
                      wp.lastPy = py;
                      wp.texture.needsUpdate = true;
                    }
                  } else {
                    wp.lastPx = null;
                    wp.lastPy = null;
                  }
                }

                const exceededFlyReach =
                  cfg.laserMode === "fly_track" && wp.u > laserStationU + GANTRY_LIMIT_X + 0.14;

                if (wp.markProgress >= 1 || exceededFlyReach) {
                  wp.state = "travel_out";
                  simCountersRef.current.marked += 1;
                }
              } else {
                activePhase = "WAITING LASER TAG";
                if (cfg.laserMode === "fly_track" && wp.u > laserStationU + 0.36) {
                  wp.state = "travel_out";
                }
              }
            } else if (wp.state === "travel_out") {
              if (!beltStoppedForMark) {
                wp.u = Math.min(maxAllowedU, wp.u + beltSpeedMps * dt);
              }
              if (wp.u >= exitU - 0.005) {
                if (cfg.endBehavior === "despawn") {
                  finishedIds.add(wp.id);
                } else {
                  wp.state = "held";
                  simCountersRef.current.done += 1;
                }
              }
            } else if (wp.state === "held" && cfg.endBehavior === "despawn") {
              finishedIds.add(wp.id);
            }
          }

          const wpWorldPos = new THREE.Vector3(wp.u, beltTopY + wp.heightM / 2, 0)
            .applyAxisAngle(Y_AXIS, convRotRad)
            .add(convPos);
          wp.mesh.position.copy(wpWorldPos);
          wp.mesh.rotation.y = convRotRad;
        }

        if (finishedIds.size > 0 && workpieceRootRef.current) {
          const remaining: ActiveWorkpiece[] = [];
          for (const wp of workpiecesRef.current) {
            if (finishedIds.has(wp.id)) {
              disposeWorkpiece(wp, workpieceRootRef.current);
              if (wp.state !== "held") simCountersRef.current.done += 1;
            } else {
              remaining.push(wp);
            }
          }
          workpiecesRef.current = remaining;
        }

        const anyMovingBox = workpiecesRef.current.some((w) => w.state !== "held");
        const beltMoving =
          cfg.simPlaying && beltPowered && !beltStoppedForMark && anyMovingBox;

        const slats = convGrp.userData.beltSlatGroup as THREE.Group | undefined;
        if (slats && beltMoving) {
          const slatDelta = (beltSpeedMps / beltLen) * dt;
          for (const slat of slats.children) {
            slat.position.x += slatDelta;
            if (slat.position.x > 0.48) slat.position.x -= 0.96;
          }
        }
        const rollers = convGrp.userData.rollerGroup as THREE.Group | undefined;
        if (rollers && beltMoving) {
          for (const r of rollers.children) {
            r.rotation.z -= beltSpeedMps * dt * 8;
          }
        }

        if (
          cfg.simPlaying &&
          beltPowered &&
          !overrides.haltBelt &&
          simCountersRef.current.spawned >= cfg.targetQty &&
          !anyMovingBox
        ) {
          activePhase =
            workpiecesRef.current.length > 0 ? "HELD AT EXIT" : "BATCH COMPLETE";
        }
      }

      if (!laserFiredThisFrame) {
        parkLaserHome();
      }
      if (laserBeamLitThisFrame !== prevLaserFiringRef.current) {
        prevLaserFiringRef.current = laserBeamLitThisFrame;
        pushTagToCore("LASER.FIRING", laserBeamLitThisFrame, true);
      }

      /* STEP C: Universal Behavior Blocks Runtime */
      const legacyProxies = workpiecesRef.current.map((wp) => ({
        position: wp.mesh.position.clone(),
        halfSize: new THREE.Vector3(wp.widthM / 2, wp.heightM / 2, wp.depthM / 2),
        isMetal: wp.isMetal,
      }));

      const rtStats = runtime.step({
        dt,
        nowMs: now,
        playing: cfg.simPlaying,
        objects: objectsRef.current,
        meshMap: meshMapRef.current,
        tagMap,
        externalWorkpieces: legacyProxies,
        pushTag: pushTagToCore,
        onLog: onLogRef.current,
      });

      /* STEP D: Legacy Built-In Sensors */
      const activeSensorLabels: string[] = [...rtStats.activeSensors];
      const allPartsForLegacySensors = [
        ...legacyProxies,
        ...runtime.getActiveWorkpieceProxies(),
      ];

      for (const item of objectsRef.current) {
        if (!SENSOR_TYPES.has(item.type)) continue;
        if (getEffectiveBehaviors(item).some((b) => b.enabled && b.type === "sensor")) continue;

        const sGrp = meshMapRef.current.get(item.id);
        if (!sGrp) continue;
        sGrp.updateMatrixWorld();

        let detected = false;
        for (const wp of allPartsForLegacySensors) {
          if (item.type === "inductive_sensor" && !wp.isMetal) continue;

          const localWp = sGrp.worldToLocal(wp.position.clone());
          if (item.type === "sensor_post") {
            const inX = Math.abs(localWp.x) <= wp.halfSize.x + 0.04;
            const inZ = localWp.z <= 0.02 + wp.halfSize.z && localWp.z >= -1.05 - wp.halfSize.z;
            const inY = Math.abs(localWp.y - 0.88) <= wp.halfSize.y + 0.22;
            if (inX && inZ && inY) {
              detected = true;
              break;
            }
          } else {
            const inX = Math.abs(localWp.x) <= wp.halfSize.x + 0.06;
            const inZ = localWp.z <= 0.05 && localWp.z >= -0.68 - wp.halfSize.z;
            const inY = Math.abs(localWp.y - 0.12) <= wp.halfSize.y + 0.25;
            if (inX && inZ && inY) {
              detected = true;
              break;
            }
          }
        }

        const beamMat = sGrp.userData.sensorBeamMat as THREE.MeshBasicMaterial | undefined;
        const ledMat = sGrp.userData.sensorLedMat as THREE.MeshBasicMaterial | undefined;
        if (item.type === "sensor_post") {
          if (beamMat) beamMat.color.setHex(detected ? 0x22c55e : 0xff3b30);
          if (ledMat) ledMat.color.setHex(detected ? 0x22c55e : 0x6b7280);
        } else {
          if (beamMat) beamMat.color.setHex(detected ? 0x22c55e : 0x38bdf8);
          if (ledMat) ledMat.color.setHex(detected ? 0x22c55e : 0x926218);
        }

        if (detected) {
          activeSensorLabels.push(item.bindTag || item.name);
        }

        const prevState = sensorStateRef.current.get(item.id) ?? false;
        if (detected !== prevState) {
          sensorStateRef.current.set(item.id, detected);
          if (item.bindTag) {
            pushTagToCore(item.bindTag, detected, true);
          }
        }
      }

      /* STEP E: Auxiliary Equipment Animations */
      const activeMotion =
        cfg.simPlaying &&
        ((caps.useLegacyConveyor &&
          beltPowered &&
          !beltStoppedForMark &&
          workpiecesRef.current.some((w) => w.state !== "held")) ||
          (!caps.useLegacyConveyor && sysRun));

      for (const item of objectsRef.current) {
        const grp = meshMapRef.current.get(item.id);
        if (!grp) continue;
        const boundVal = item.bindTag ? tagMap.get(item.bindTag) : undefined;
        const bhvs = getEffectiveBehaviors(item);
        const hasCustomTool = bhvs.some((b) => b.enabled && b.type === "tool");

        if (item.type === "motor" || item.type === "servo_motor") {
          const temp = typeof boundVal === "number" ? boundVal : Number(tagMap.get("MOTOR.TEMP_C") ?? 30);
          const bodyMat = grp.userData.motorBodyMat as THREE.MeshStandardMaterial | undefined;
          if (bodyMat) {
            if (temp >= 75) bodyMat.emissive.setHex(0xd93838);
            else if (temp >= 60) bodyMat.emissive.setHex(0xb87314);
            else bodyMat.emissive.setHex(0x000000);
          }
          const fan = grp.userData.motorFan as THREE.Group | undefined;
          if (fan && activeMotion) {
            fan.rotation.x += dt * Math.max(10, globalSpeed) * 0.35;
          }
        } else if (item.type === "stepper_motor") {
          const shaft = grp.userData.motorFan as THREE.Object3D | undefined;
          if (shaft && activeMotion) {
            shaft.rotation.z += dt * Math.max(10, globalSpeed) * 0.3;
          }
        } else if (item.type === "drive_belt") {
          const pulleysZ = grp.userData.drivePulleysZ as THREE.Object3D[] | undefined;
          if (pulleysZ && activeMotion) {
            pulleysZ.forEach((p) => {
              p.rotation.z -= dt * Math.max(10, globalSpeed) * 0.25;
            });
          }
          const pulleys = grp.userData.drivePulleys as THREE.Mesh[] | undefined;
          if (pulleys && activeMotion) {
            pulleys.forEach((p) => {
              p.rotation.y += dt * Math.max(10, globalSpeed) * 0.25;
            });
          }
        } else if (item.type === "pusher" && !hasCustomTool) {
          const piston = grp.userData.pistonGroup as THREE.Group | undefined;
          if (piston) {
            const shouldExtend = overrides.pusherExtend || Boolean(boundVal);
            const targetZ = shouldExtend ? 0.36 : 0.0;
            piston.position.z += (targetZ - piston.position.z) * Math.min(1, dt * 12);
          }
        } else if (item.type === "stopper") {
          const plate = grp.userData.stopperPlate as THREE.Mesh | undefined;
          if (plate) {
            const shouldRaise = overrides.stopperRaise || beltStoppedForMark || !Boolean(boundVal);
            const targetY = shouldRaise ? 0.26 : 0.1;
            plate.position.y += (targetY - plate.position.y) * Math.min(1, dt * 14);
          }
        } else if (item.type === "vision_arch") {
          const ledMat = grp.userData.visionLedMat as THREE.MeshStandardMaterial | undefined;
          if (ledMat) {
            ledMat.emissiveIntensity = cfg.simPlaying ? 0.45 + Math.sin(now * 0.008) * 0.35 : 0.12;
          }
        } else if (item.type === "control_box") {
          const runMat = grp.userData.runLampMat as THREE.MeshStandardMaterial | undefined;
          const almMat = grp.userData.almLampMat as THREE.MeshStandardMaterial | undefined;
          if (runMat) runMat.emissiveIntensity = cfg.simPlaying && sysRun ? 0.9 : 0.1;
          if (almMat) {
            almMat.emissiveIntensity = globalOverheat ? 0.6 + Math.sin(now * 0.015) * 0.4 : 0.06;
          }
        }
      }

      simCountersRef.current.activeCustomParts = rtStats.activeParts;
      simCountersRef.current.collectedCustomParts = rtStats.collectedTotal;
      simCountersRef.current.phase = activePhase;
      simCountersRef.current.driveWarning = driveWarning;
      simCountersRef.current.activeSensors = activeSensorLabels;
      simCountersRef.current.activeTools = rtStats.activeTools;
      simCountersRef.current.firedRuleIds = firedRuleIds;

      if (visibleRef.current && now - lastUiSync > 120) {
        lastUiSync = now;
        setSimStats({ ...simCountersRef.current });
      }

      if (visibleRef.current) {
        orbit.update();
        renderer.render(scene, camera);
      }
    };

    animId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      clearAllSimState();
      runtime.dispose();
      orbit.dispose();
      transform.dispose();
      renderer.dispose();
      meshMapRef.current.clear();
    };
  }, [pushTagToCore]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    scene.background = new THREE.Color(theme === "dark" ? 0x1e2228 : 0xdce4ee);
    if (gridRef.current) {
      scene.remove(gridRef.current);
      gridRef.current.dispose();
    }
    const grid = new THREE.GridHelper(
      14,
      28,
      theme === "dark" ? 0x454d58 : 0x9aa4b2,
      theme === "dark" ? 0x2a2f36 : 0xd0d6df
    );
    scene.add(grid);
    gridRef.current = grid;
  }, [theme]);

  useEffect(() => {
    const scene = sceneRef.current;
    const transform = transformRef.current;
    if (!scene) return;

    const map = meshMapRef.current;
    const activeIds = new Set(objects.map((o) => o.id));

    for (const [id, grp] of map.entries()) {
      if (!activeIds.has(id)) {
        if (transform && transform.object === grp) transform.detach();
        scene.remove(grp);
        map.delete(id);
      }
    }

    for (const item of objects) {
      let grp = map.get(item.id);
      if (!grp) {
        grp = buildPartGroup(item, apiBase);
        scene.add(grp);
        map.set(item.id, grp);
      }
      if (!isDraggingGizmoRef.current && simConfigRef.current.studioMode === "edit") {
        grp.position.set(item.position[0], item.position[1], item.position[2]);
        grp.rotation.set(0, (item.rotationY * Math.PI) / 180, 0);
        grp.scale.set(item.scale[0], item.scale[1], item.scale[2]);
      }
    }
  }, [objects]);

  useEffect(() => {
    const linkGroup = mateLinesRef.current;
    if (!linkGroup) return;

    while (linkGroup.children.length > 0) {
      const child = linkGroup.children[0] as THREE.Line;
      linkGroup.remove(child);
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }

    if (studioMode !== "edit" || !selectedId) return;
    const sel = objects.find((o) => o.id === selectedId);
    if (!sel) return;

    const addLinkLine = (a: [number, number, number], b: [number, number, number], hex: number, yOff = 0.35) => {
      const pts = [
        new THREE.Vector3(a[0], a[1] + yOff, a[2]),
        new THREE.Vector3(b[0], b[1] + yOff, b[2]),
      ];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: hex });
      linkGroup.add(new THREE.Line(geo, mat));
    };

    if (sel.parentId) {
      const parent = objects.find((o) => o.id === sel.parentId);
      if (parent) addLinkLine(sel.position, parent.position, 0xf59e0b);
    }
    for (const child of objects) {
      if (child.parentId === sel.id) {
        addLinkLine(sel.position, child.position, 0x38bdf8);
      }
    }
    if (CONVEYOR_TYPES.has(sel.type)) {
      const m = sel.driveMotorId ? objects.find((o) => o.id === sel.driveMotorId) : null;
      const c = sel.driveCouplingId ? objects.find((o) => o.id === sel.driveCouplingId) : null;
      if (m && c) {
        addLinkLine(m.position, c.position, 0x22c55e, 0.55);
        addLinkLine(c.position, sel.position, 0x22c55e, 0.55);
      } else if (m) {
        addLinkLine(m.position, sel.position, 0xef4444, 0.55);
      }
    }
  }, [studioMode, selectedId, objects]);

  useEffect(() => {
    const transform = transformRef.current;
    if (!transform) return;

    if (studioMode !== "edit" || !selectedId) {
      transform.detach();
      return;
    }
    const grp = meshMapRef.current.get(selectedId);
    if (grp) {
      transform.attach(grp);
    } else {
      transform.detach();
    }
  }, [studioMode, selectedId, objects]);

  /* Sync Gizmo Mode, Snap, and SolidWorks Axis Locks */
  useEffect(() => {
    const transform = transformRef.current;
    if (!transform) return;
    transform.setMode(gizmoMode);
    transform.setTranslationSnap(snapEnabled ? 0.1 : null);
    transform.setRotationSnap(snapEnabled ? THREE.MathUtils.degToRad(15) : null);
    transform.setScaleSnap(snapEnabled ? 0.05 : null);
    transform.showX = !axisLock.x;
    transform.showY = !axisLock.y;
    transform.showZ = !axisLock.z;
  }, [gizmoMode, snapEnabled, axisLock]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!visible || studioMode !== "edit" || partModalDraft) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;

      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (key === "w") setGizmoMode("translate");
      else if (key === "e") setGizmoMode("rotate");
      else if (key === "r") setGizmoMode("scale");
      else if (e.key === "Delete" && selectedId) {
        deleteById(selectedId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visible, studioMode, selectedId, partModalDraft, handleUndo, handleRedo]);

  /* ================================================================
     v2.1 Custom User Parts Library CRUD (Save Part #23+, Edit, Delete)
     ================================================================ */
  const openSaveSelectedAsCustomPart = () => {
    if (!selectedObj) return;
    const bp = getPartBlueprint(selectedObj.type);
    setPartModalError("");
    setPartModalDraft({
      id: null,
      baseType: selectedObj.type,
      name: selectedObj.name,
      desc: "",
      category: bp ? bp.category : "structure",
      newCategoryName: "",
      defaultScale: [...selectedObj.scale],
      defaultTag: selectedObj.bindTag,
      behaviors: getEffectiveBehaviors(selectedObj).map((b) => cloneBehavior(b)),
    });
  };

  const openEditCustomPart = (part: CustomPartItem) => {
    setPartModalError("");
    setPartModalDraft({
      id: part.id,
      baseType: part.baseType,
      name: part.name,
      desc: part.desc || "",
      category: part.category,
      newCategoryName: "",
      defaultScale: [...part.defaultScale],
      defaultTag: part.defaultTag || "",
      behaviors: (part.behaviors || []).map((b) => ({ ...b })),
    });
  };

  const handleSaveCustomPartSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!partModalDraft) return;
    const cleanName = partModalDraft.name.trim();
    if (!cleanName) {
      setPartModalError(lang === "th" ? "กรุณากรอกชื่อชิ้นส่วน" : "Part name is required.");
      return;
    }

    let finalCategory = partModalDraft.category;
    let finalCategoryLabel = "";
    if (finalCategory === "__new__") {
      const catText = partModalDraft.newCategoryName.trim();
      if (!catText) {
        setPartModalError(lang === "th" ? "กรุณากรอกชื่อหมวดหมู่ใหม่" : "Please enter a new category name.");
        return;
      }
      finalCategory = `cat_${catText.toLowerCase().replace(/[^a-z0-9\u0E00-\u0E7F]+/g, "_")}`;
      finalCategoryLabel = catText;
    } else {
      const existingCustomCat = customCategories.find((c) => c.id === finalCategory);
      if (existingCustomCat) finalCategoryLabel = existingCustomCat.label;
    }

    setPartModalBusy(true);
    setPartModalError("");
    try {
      const isEdit = Boolean(partModalDraft.id);
      const url = isEdit
        ? `${apiBase}/api/library/parts/${encodeURIComponent(partModalDraft.id!)}`
        : `${apiBase}/api/library/parts`;
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: partModalDraft.id,
          baseType: partModalDraft.baseType,
          name: cleanName,
          desc: partModalDraft.desc.trim(),
          category: finalCategory,
          categoryLabel: finalCategoryLabel,
          defaultScale: partModalDraft.defaultScale,
          defaultTag: partModalDraft.defaultTag,
          behaviors: partModalDraft.behaviors,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPartModalError(data.detail ?? "Failed to save custom part.");
        return;
      }
      if (data.library) {
        if (Array.isArray(data.library.parts)) setCustomParts(data.library.parts);
        if (Array.isArray(data.library.categories)) setCustomCategories(data.library.categories);
      }
      setPartModalDraft(null);
      setShowLibrary(true);
      onLog(
        "ok",
        isEdit
          ? `CUSTOM PART UPDATED: ${cleanName}`
          : `SAVED TO MY LIBRARY: ${cleanName} (Total ${22 + (data.library?.parts?.length ?? 0)} parts)`
      );
    } catch {
      setPartModalError("Cannot reach Core Engine.");
    } finally {
      setPartModalBusy(false);
    }
  };

  const handleDeleteCustomPart = async (part: CustomPartItem) => {
    if (
      !window.confirm(
        lang === "th"
          ? `ลบชิ้นส่วน "${part.name}" ออกจากคลังส่วนตัวใช่ไหม?`
          : `Delete custom part "${part.name}" from your library?`
      )
    )
      return;
    try {
      const res = await fetch(`${apiBase}/api/library/parts/${encodeURIComponent(part.id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) return;
      if (data.library) {
        if (Array.isArray(data.library.parts)) setCustomParts(data.library.parts);
        if (Array.isArray(data.library.categories)) setCustomCategories(data.library.categories);
      }
      onLog("cmd", `CUSTOM PART DELETED: ${part.name}`);
    } catch {
      onLog("alm", "Failed to delete custom part.");
    }
  };

  /* ================================================================
     v2.1 SolidWorks Align / Snap Tools
     ================================================================ */
  const handleAlignAxis = (axisIdx: 0 | 1 | 2) => {
    if (!selectedObj || !alignRefId) return;
    const refObj = objects.find((o) => o.id === alignRefId);
    if (!refObj) return;
    const nextPos: [number, number, number] = [...selectedObj.position];
    nextPos[axisIdx] = refObj.position[axisIdx];
    updateSelected({ position: nextPos });
    const axisName = axisIdx === 0 ? "X" : axisIdx === 1 ? "Y" : "Z";
    onLog("info", `ALIGN ${axisName}: ${selectedObj.name} → ${refObj.name}`);
  };

  const handleAlignCenterXZ = () => {
    if (!selectedObj || !alignRefId) return;
    const refObj = objects.find((o) => o.id === alignRefId);
    if (!refObj) return;
    updateSelected({
      position: [refObj.position[0], selectedObj.position[1], refObj.position[2]],
    });
    onLog("info", `ALIGN CENTER XZ: ${selectedObj.name} → ${refObj.name}`);
  };

  const handleSnapOnTop = () => {
    if (!selectedObj || !alignRefId) return;
    const refGrp = meshMapRef.current.get(alignRefId);
    const selGrp = meshMapRef.current.get(selectedObj.id);
    if (!refGrp || !selGrp) return;
    refGrp.updateMatrixWorld(true);
    selGrp.updateMatrixWorld(true);
    const refBox = new THREE.Box3().setFromObject(refGrp);
    const selBox = new THREE.Box3().setFromObject(selGrp);
    if (refBox.isEmpty() || selBox.isEmpty()) return;
    const deltaY = refBox.max.y - selBox.min.y;
    const nextY = round2(selectedObj.position[1] + deltaY);
    updateSelected({
      position: [selectedObj.position[0], nextY, selectedObj.position[2]],
    });
    onLog("ok", `SNAP TOP: ${selectedObj.name} placed flush on surface (Y=${nextY}m)`);
  };

  const handleSnapToGround = () => {
    if (!selectedObj) return;
    const selGrp = meshMapRef.current.get(selectedObj.id);
    if (!selGrp) return;
    selGrp.updateMatrixWorld(true);
    const selBox = new THREE.Box3().setFromObject(selGrp);
    if (selBox.isEmpty()) return;
    const nextY = round2(selectedObj.position[1] - selBox.min.y);
    updateSelected({
      position: [selectedObj.position[0], nextY, selectedObj.position[2]],
    });
  };

  const handleRunScriptOnce = () => {
    const compiled = compileUserScript(scriptCode);
    if (compiled.error || !compiled.fn) {
      setScriptError(compiled.error ?? "Invalid script");
      return;
    }
    setScriptError(null);
    const tagMap = new Map(tagsRef.current.map((t) => [t.id, t.value]));
    const api: LogicScriptApi = {
      time: simTimeRef.current,
      dt: 0.016,
      getTag: (id) => tagMap.get(id),
      setTag: (id, val) => pushTagToCore(id, val, true),
      setPusher: () => {},
      setStopper: () => {},
      haltBelt: () => {},
      setLaserArm: () => {},
      spawnPart: () => {
        if (capsRef.current.hasSpawnerBlock) {
          behaviorRuntimeRef.current?.queueSpawnAll(objectsRef.current);
        } else {
          pendingManualSpawnRef.current += 1;
        }
      },
      pauseSim: () => setSimPlaying(false),
      setPartTransform: (nameOrId, pos, rotYDeg) => {
        const q = nameOrId.toLowerCase();
        const found = objectsRef.current.find(
          (o) => o.id === nameOrId || o.name.toLowerCase().includes(q)
        );
        if (!found) return;
        commitObjects((prev) =>
          prev.map((o) =>
            o.id === found.id
              ? {
                  ...o,
                  position: pos ? [round2(pos[0]), round2(pos[1]), round2(pos[2])] : o.position,
                  rotationY: typeof rotYDeg === "number" ? round2(rotYDeg) : o.rotationY,
                }
              : o
          )
        );
      },
      addPart: (type, name, pos, scale) => addPartFromScript(type, name, pos, scale),
      log: (msg) => onLog("info", `[SCRIPT] ${msg}`),
    };
    try {
      compiled.fn(api);
      onLog("ok", "Custom script executed once.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setScriptError(msg);
      onLog("alm", `SCRIPT ERROR: ${msg}`);
    }
  };

  /* Mode Switching */
  const enterEditMode = () => {
    setStudioMode("edit");
    setSimPlaying(false);
    setShowLibrary(true);
    resetSimFlagRef.current = true;
    onLog("info", "3D Studio switched to EDIT mode.");
  };

  const enterSimulateMode = () => {
    setStudioMode("simulate");
    setShowLibrary(false);
    resetSimFlagRef.current = true;
    setSimPlaying(true);
    onLog(
      "ok",
      sceneCapabilities.useUniversalFlow
        ? "3D SIM STARTED (Universal Behavior Engine)."
        : "3D SIM STARTED."
    );
  };

  const handleResetSim = () => {
    resetSimFlagRef.current = true;
    setSimPlaying(false);
    onLog("info", "3D Simulation reset.");
  };

  const handleManualSpawnFromBlock = (objectId: string, behaviorId?: string) => {
    if (studioMode !== "simulate") {
      setStudioMode("simulate");
      setShowLibrary(false);
      resetSimFlagRef.current = true;
    }
    setSimPlaying(true);
    behaviorRuntimeRef.current?.queueManualSpawn(objectId, behaviorId);
    onLog("cmd", "3D SIM: Manual spawn triggered from Spawner block.");
  };

  const handleSpawnOneGlobal = () => {
    if (studioMode !== "simulate") {
      setStudioMode("simulate");
      setShowLibrary(false);
    }
    setSimPlaying(true);
    if (sceneCapabilities.hasSpawnerBlock) {
      behaviorRuntimeRef.current?.queueSpawnAll(objectsRef.current);
      onLog("cmd", "3D SIM: Triggered all Spawner blocks (+1).");
    } else {
      pendingManualSpawnRef.current += 1;
      onLog("cmd", `3D SIM: Manual +1 ${wpMaterial} workpiece spawned.`);
    }
  };

  /* 2D Interactive Laser Pad */
  const padEventToMm = (e: ReactPointerEvent<SVGSVGElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const xMm = Math.max(-wpWidthMm / 2, Math.min(wpWidthMm / 2, (nx - 0.5) * wpWidthMm));
    const yMm = Math.max(-wpDepthMm / 2, Math.min(wpDepthMm / 2, (ny - 0.5) * wpDepthMm));
    return { x: Math.round(xMm), y: Math.round(yMm) };
  };

  const onPadDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = padEventToMm(e);
    setPatternPreset("custom");
    setIsDrawingPad(true);
    const rawPt: PathPoint = { x: pt.x - laserOffsetX, y: pt.y - laserOffsetY, penUp: true };
    setCustomRawPoints((prev) => (patternPreset === "custom" ? [...prev, rawPt] : [rawPt]));
  };

  const onPadMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!isDrawingPad) return;
    const pt = padEventToMm(e);
    const rx = pt.x - laserOffsetX;
    const ry = pt.y - laserOffsetY;
    setCustomRawPoints((prev) => {
      const last = prev[prev.length - 1];
      if (last && Math.hypot(rx - last.x, ry - last.y) < 6) return prev;
      return [...prev, { x: rx, y: ry }];
    });
  };

  const onPadUp = () => setIsDrawingPad(false);

  /* Builder Actions */
  const addPart = (bp: PartBlueprint) => {
    if (studioMode !== "edit") enterEditMode();
    const id = `${bp.type}-${Date.now().toString(36).slice(-4)}`;
    const offset = (objects.length % 4) * 0.25;

    const initialBehaviors: PartBehavior[] = SPAWNER_TYPES.has(bp.type)
      ? [createDefaultBehavior("spawner")]
      : DESPAWNER_TYPES.has(bp.type)
      ? [createDefaultBehavior("despawner")]
      : [];

    const next: SceneObjectItem = {
      id,
      type: bp.type,
      name: `${bp.defaultName} ${objects.length + 1}`,
      position: [round2(bp.defaultPos[0] + offset), bp.defaultPos[1], round2(bp.defaultPos[2] + offset)],
      rotationY: 0,
      scale: [...bp.defaultScale],
      bindTag: bp.defaultTag,
      parentId: null,
      driveMotorId: null,
      driveCouplingId: null,
      behaviors: initialBehaviors,
      solidCollider: false,
    };
    commitObjects((prev) => [...prev, next]);
    setSelectedId(id);
    if (initialBehaviors.length > 0) setInspectorTab("blocks");
    else setInspectorTab("object");
    onLog("info", `3D PART ADDED: ${next.name}`);
  };

  const addCustomPartToScene = (part: CustomPartItem) => {
    if (studioMode !== "edit") enterEditMode();
    const bp = getPartBlueprint(part.baseType);
    const id = `custom-${Date.now().toString(36).slice(-4)}`;
    const offset = (objects.length % 4) * 0.25;
    const basePos = bp ? bp.defaultPos : ([0, 0, 0] as [number, number, number]);

    const clonedBehaviors = (part.behaviors || []).map((b) => cloneBehavior(b));
    const next: SceneObjectItem = {
      id,
      type: bp ? bp.type : "frame_block",
      name: `${part.name} ${objects.length + 1}`,
      ...(part.modelUrl ? { modelUrl: part.modelUrl } : {}),
      position: [round2(basePos[0] + offset), basePos[1], round2(basePos[2] + offset)],
      rotationY: 0,
      scale: [...part.defaultScale],
      bindTag: part.defaultTag || "",
      parentId: null,
      driveMotorId: null,
      driveCouplingId: null,
      behaviors: clonedBehaviors,
      solidCollider: false,
    };
    commitObjects((prev) => [...prev, next]);
    setSelectedId(id);
    setInspectorTab(clonedBehaviors.length > 0 ? "blocks" : "object");
    onLog("ok", `MY PART PLACED: ${next.name}`);
  };

  const handleAddImportedModel = (model: { filename: string; url: string; ext: string; scale?: number }) => {
    const s = model.scale ?? 1;
    const cleanName = model.filename.replace(/\.[^.]+$/, "");
    addCustomPartToScene({
      id: `imp_${Date.now()}`,
      baseType: "frame_block",
      name: cleanName,
      desc: `3D Import (${model.ext.toUpperCase()})`,
      category: "workpiece",
      defaultScale: [s, s, s],
      defaultTag: "",
      behaviors: [],
      modelUrl: model.url,
    });
  };

  const duplicateSelected = () => {
    if (!selectedObj) return;
    const id = `${selectedObj.type}-${Date.now().toString(36).slice(-4)}`;
    const copy: SceneObjectItem = {
      ...selectedObj,
      id,
      name: `${selectedObj.name} Copy`,
      position: [round2(selectedObj.position[0] + 0.5), selectedObj.position[1], round2(selectedObj.position[2] + 0.5)],
      scale: [...selectedObj.scale],
      behaviors: selectedObj.behaviors ? selectedObj.behaviors.map((b) => cloneBehavior(b)) : undefined,
    };
    commitObjects((prev) => [...prev, copy]);
    setSelectedId(id);
  };

  const deleteById = (id: string) => {
    const victim = objects.find((o) => o.id === id);
    commitObjects((prev) =>
      prev
        .filter((o) => o.id !== id)
        .map((o) => ({
          ...o,
          parentId: o.parentId === id ? null : o.parentId,
          driveMotorId: o.driveMotorId === id ? null : o.driveMotorId,
          driveCouplingId: o.driveCouplingId === id ? null : o.driveCouplingId,
        }))
    );
    setSelectedId(null);
    if (victim) onLog("cmd", `3D PART REMOVED: ${victim.name}`);
  };

  const updateSelected = (patch: Partial<SceneObjectItem>) => {
    if (!selectedId) return;
    commitObjects((prev) => {
      const target = prev.find((o) => o.id === selectedId);
      if (!target) return prev;

      const oldPos = new THREE.Vector3(...target.position);
      const newPos = new THREE.Vector3(...(patch.position ?? target.position));
      const oldRotY = target.rotationY;
      const newRotY = patch.rotationY ?? target.rotationY;
      const dRotDeg = newRotY - oldRotY;
      const dRotRad = (dRotDeg * Math.PI) / 180;
      const hasRigidMove = patch.position !== undefined || patch.rotationY !== undefined;
      const descIds = hasRigidMove ? getDescendantIds(selectedId, prev) : new Set<string>();

      return prev.map((o) => {
        if (o.id === selectedId) return { ...o, ...patch };
        if (descIds.has(o.id)) {
          const rel = new THREE.Vector3(...o.position).sub(oldPos).applyAxisAngle(Y_AXIS, dRotRad);
          const moved = newPos.clone().add(rel);
          return {
            ...o,
            position: [round2(moved.x), round2(moved.y), round2(moved.z)],
            rotationY: round2(o.rotationY + dRotDeg),
          };
        }
        return o;
      });
    });
  };

  const handleBehaviorsChange = (nextBehaviors: PartBehavior[]) => {
    updateSelected({ behaviors: nextBehaviors });
  };

  const setCameraPreset = (preset: "iso" | "top" | "front") => {
    const cam = cameraRef.current;
    const orbit = orbitRef.current;
    if (!cam || !orbit) return;
    orbit.target.set(0, 0.7, 0);
    if (preset === "iso") cam.position.set(5.4, 4.2, 5.8);
    else if (preset === "top") cam.position.set(0, 9.5, 0.01);
    else cam.position.set(0, 1.5, 7.2);
    orbit.update();
  };

  const clearEntireScene = async () => {
    if (
      !window.confirm(
        lang === "th"
          ? "ล้างชิ้นส่วน 3D ทั้งหมดออกให้เป็นฉากเปล่าใช่ไหม?"
          : "Clear all 3D parts to an empty scene?"
      )
    )
      return;
    commitObjects(() => []);
    setSelectedId(null);
    onLog("info", "3D scene cleared to blank.");
  };

  const padSvgPath = useMemo(() => {
    const segs: string[] = [];
    activePathMm.forEach((p, idx) => {
      const sx = ((p.x + wpWidthMm / 2) / wpWidthMm) * 180;
      const sy = ((p.y + wpDepthMm / 2) / wpDepthMm) * 180;
      segs.push(`${idx === 0 || p.penUp ? "M" : "L"}${sx.toFixed(1)},${sy.toFixed(1)}`);
    });
    return segs.join(" ");
  }, [activePathMm, wpWidthMm, wpDepthMm]);

  const targetDotX = ((laserOffsetX + wpWidthMm / 2) / wpWidthMm) * 180;
  const targetDotY = ((laserOffsetY + wpDepthMm / 2) / wpDepthMm) * 180;

  const isSelectedConveyor = Boolean(selectedObj && CONVEYOR_TYPES.has(selectedObj.type));
  const selectedConveyorCoupled = Boolean(
    isSelectedConveyor &&
      selectedObj?.driveMotorId &&
      selectedObj?.driveCouplingId &&
      objects.some((o) => o.id === selectedObj.driveMotorId) &&
      objects.some((o) => o.id === selectedObj.driveCouplingId)
  );

  const isTh = lang === "th";

  return (
    <div className="studio3d-shell">
      {/* Save / Edit Custom Part Modal (Part #23+ & Custom Categories) */}
      {partModalDraft && (
        <div className="proj-modal-backdrop" onClick={() => setPartModalDraft(null)}>
          <div className="proj-modal" onClick={(e) => e.stopPropagation()}>
            <div className="proj-modal-head">
              <span>
                {partModalDraft.id
                  ? isTh
                    ? "แก้ไขชิ้นส่วนในคลังส่วนตัว"
                    : "Edit Custom Library Part"
                  : isTh
                  ? `บันทึกชิ้นส่วนเข้าคลังส่วนตัว (ชิ้นที่ #${22 + customParts.length + 1})`
                  : `Save To My Library (Part #${22 + customParts.length + 1})`}
              </span>
              <button className="pane-close-btn" onClick={() => setPartModalDraft(null)}>
                ×
              </button>
            </div>
            <form className="proj-modal-body" onSubmit={handleSaveCustomPartSubmit}>
              <div className="form-field">
                <label>{isTh ? "ชื่อชิ้นส่วนใหม่" : "Part Name"}</label>
                <input
                  className="eng-input"
                  autoFocus
                  placeholder={isTh ? "เช่น อลูมิเนียมโครงใหญ่ 3m / หัวเจาะวนลูป" : "e.g. Heavy Aluminum Frame 3m"}
                  value={partModalDraft.name}
                  onChange={(e) => setPartModalDraft({ ...partModalDraft, name: e.target.value })}
                />
              </div>

              <div className="form-field">
                <label>{isTh ? "คำอธิบายสั้นๆ" : "Short Description"}</label>
                <input
                  className="eng-input"
                  placeholder={isTh ? "เช่น โครงฐานเครื่องเจาะ + บล็อกแอนิเมชัน" : "Optional description"}
                  value={partModalDraft.desc}
                  onChange={(e) => setPartModalDraft({ ...partModalDraft, desc: e.target.value })}
                />
              </div>

              <div className="form-field">
                <label>{isTh ? "เก็บไว้ในหมวดหมู่ (เลือกหรือสร้างช่องใหม่)" : "Category (Existing or Create New)"}</label>
                <select
                  className="eng-select"
                  value={partModalDraft.category}
                  onChange={(e) => setPartModalDraft({ ...partModalDraft, category: e.target.value })}
                >
                  {PART_CATEGORIES.filter((c) => c.id !== "all").map((c) => (
                    <option key={c.id} value={c.id}>
                      {isTh ? c.labelTh : c.labelEn}
                    </option>
                  ))}
                  {customCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      ★ {c.label}
                    </option>
                  ))}
                  <option value="__new__">
                    {isTh ? "+ สร้างหมวดหมู่ใหม่เอง..." : "+ Create New Category..."}
                  </option>
                </select>
              </div>

              {partModalDraft.category === "__new__" && (
                <div className="form-field">
                  <label>{isTh ? "ตั้งชื่อหมวดหมู่ใหม่" : "New Category Name"}</label>
                  <input
                    className="eng-input"
                    placeholder={isTh ? "เช่น เครื่องเจาะของฉัน / อะไหล่พิเศษ" : "e.g. My Jigs / Custom Frames"}
                    value={partModalDraft.newCategoryName}
                    onChange={(e) =>
                      setPartModalDraft({ ...partModalDraft, newCategoryName: e.target.value })
                    }
                  />
                </div>
              )}

              <div className="form-field">
                <label>{isTh ? "ขนาดเริ่มต้น Scale X / Y / Z" : "Default Scale X / Y / Z"}</label>
                <div className="vec3-grid">
                  {([0, 1, 2] as const).map((idx) => (
                    <input
                      key={idx}
                      className="eng-input mono"
                      type="number"
                      step={0.1}
                      min={0.1}
                      value={partModalDraft.defaultScale[idx]}
                      onChange={(e) => {
                        const next: [number, number, number] = [...partModalDraft.defaultScale];
                        next[idx] = Math.max(0.1, Number(e.target.value) || 0.1);
                        setPartModalDraft({ ...partModalDraft, defaultScale: next });
                      }}
                    />
                  ))}
                </div>
              </div>

              <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                {isTh
                  ? `จะบันทึกติดไปด้วย: โมเดลฐาน (${partModalDraft.baseType}) + บล็อกคำสั่ง/แอนิเมชัน ${partModalDraft.behaviors.length} บล็อก — ใช้ได้ทุกโปรเจกต์และแก้ได้ทุกเมื่อ`
                  : `Includes base mesh (${partModalDraft.baseType}) + ${partModalDraft.behaviors.length} behavior blocks. Reusable across all projects.`}
              </div>

              {partModalError && <div className="form-error">{partModalError}</div>}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                <button
                  type="button"
                  className="eng-btn sm"
                  onClick={() => setPartModalDraft(null)}
                >
                  {isTh ? "ยกเลิก" : "Cancel"}
                </button>
                <button type="submit" className="eng-btn sm primary" disabled={partModalBusy}>
                  {partModalBusy
                    ? isTh
                      ? "กำลังบันทึก..."
                      : "Saving..."
                    : isTh
                    ? "บันทึกลงคลัง"
                    : "Save To Library"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Top 3D Bar */}
      <div className="subbar">
        <StudioRibbon />
      <div className="subbar-group wb-legacy-subbar">
          <div className="mode-switch">
            <button
              className={`eng-btn sm ${studioMode === "edit" ? "primary" : ""}`}
              onClick={enterEditMode}
            >
              {isTh ? "แก้ไขผัง (EDIT)" : "EDIT LAYOUT"}
            </button>
            <button
              className={`eng-btn sm ${studioMode === "simulate" ? "run-active" : ""}`}
              onClick={enterSimulateMode}
            >
              {isTh ? "จำลองทำงาน (SIM)" : "SIMULATE"}
            </button>
          </div>

          {studioMode === "edit" ? (
            <>
              <span style={{ color: "var(--border)" }}>|</span>
              <button
                className="eng-btn sm"
                onClick={handleUndo}
                disabled={!canUndo}
                title="Undo (Ctrl+Z)"
              >
                ↶
              </button>
              <button
                className="eng-btn sm"
                onClick={handleRedo}
                disabled={!canRedo}
                title="Redo (Ctrl+Y)"
              >
                ↷
              </button>

              <span style={{ color: "var(--border)" }}>|</span>
              <button
                className={`eng-btn sm ${showLibrary ? "primary" : ""}`}
                onClick={() => setShowLibrary((v) => !v)}
              >
                {isTh ? `คลัง (${22 + customParts.length})` : `Parts (${22 + customParts.length})`}
              </button>
              <button
                className={`eng-btn sm ${gizmoMode === "translate" ? "primary" : ""}`}
                onClick={() => setGizmoMode("translate")}
              >
                {isTh ? "ย้าย (W)" : "Move (W)"}
              </button>
              <button
                className={`eng-btn sm ${gizmoMode === "rotate" ? "primary" : ""}`}
                onClick={() => setGizmoMode("rotate")}
              >
                {isTh ? "หมุน (E)" : "Rotate (E)"}
              </button>
              <button
                className={`eng-btn sm ${gizmoMode === "scale" ? "primary" : ""}`}
                onClick={() => setGizmoMode("scale")}
              >
                {isTh ? "ยืด-หด (R)" : "Stretch (R)"}
              </button>
              <button
                className={`eng-btn sm ${snapEnabled ? "primary" : ""}`}
                onClick={() => setSnapEnabled((s) => !s)}
              >
                Snap
              </button>

              {/* SolidWorks Axis Lock Toggles */}
              <span style={{ color: "var(--border)" }}>|</span>
              <span className="mono" style={{ fontSize: 9.5, color: "var(--text-muted)" }}>
                LOCK:
              </span>
              {(["x", "y", "z"] as const).map((ax) => (
                <button
                  key={ax}
                  className={`eng-btn sm mono ${axisLock[ax] ? "stop-active" : ""}`}
                  style={{ padding: "0 5px", minWidth: 22 }}
                  title={isTh ? `ล็อกแกน ${ax.toUpperCase()}` : `Lock ${ax.toUpperCase()} axis`}
                  onClick={() => setAxisLock((prev) => ({ ...prev, [ax]: !prev[ax] }))}
                >
                  {ax.toUpperCase()}
                </button>
              ))}
            </>
          ) : (
            <>
              <span style={{ color: "var(--border)" }}>|</span>
              <button
                className={`eng-btn sm ${simPlaying ? "stop-active" : "run-active"}`}
                onClick={() => setSimPlaying((p) => !p)}
              >
                {simPlaying ? (isTh ? "หยุดชั่วคราว" : "Pause") : isTh ? "เล่นต่อ" : "Play"}
              </button>
              <button className="eng-btn sm" onClick={handleResetSim}>
                Reset Sim
              </button>

              {(sceneCapabilities.hasSpawnerBlock || sceneCapabilities.useLegacyConveyor) && (
                <button className="eng-btn sm primary" onClick={handleSpawnOneGlobal}>
                  + {isTh ? "ปล่อยชิ้นงาน 1" : "Spawn 1"}
                </button>
              )}

              {sceneCapabilities.useLegacyConveyor && (
                <>
                  <span className="mono" style={{ fontSize: 11, color: "var(--text-secondary)", marginLeft: 4 }}>
                    QTY:
                  </span>
                  <input
                    className="eng-input mono"
                    type="number"
                    min={0}
                    max={99}
                    style={{ width: 46, height: 22, fontSize: 11 }}
                    value={targetQty}
                    onChange={(e) => setTargetQty(Math.max(0, Math.min(99, Number(e.target.value) || 0)))}
                  />
                </>
              )}
            </>
          )}

          <span style={{ color: "var(--border)" }}>|</span>
          <button className="eng-btn sm" onClick={() => setCameraPreset("iso")}>Iso</button>
          <button className="eng-btn sm" onClick={() => setCameraPreset("top")}>Top</button>
          <button className="eng-btn sm" onClick={() => setCameraPreset("front")}>Front</button>
            <span className="cad-tb-sep" />
            <button
              type="button"
              className="cad-tb-btn"
              onClick={cadGroupSelected}
              disabled={cadSelectedIds.length < 2}
              title="Group Selected (Ctrl+G)"
            >
              {cadT("รวมกรุ๊ป", "Group")}
            </button>
            <button
              type="button"
              className="cad-tb-btn"
              onClick={cadUngroupSelected}
              disabled={!cadHasGroupSelected}
              title="Ungroup (Ctrl+Shift+G)"
            >
              {cadT("ปลดกรุ๊ป", "Ungroup")}
            </button>
            <button
              type="button"
              className="cad-tb-btn cad-tb-btn-accent"
              onClick={cadFocusSelected}
              title="Focus Selected (F)"
            >
              {cadT("โฟกัส (F)", "Focus")}
            </button>
            {cadSelectedIds.length > 1 && (
              <span className="cad-sel-badge">
                {cadSelectedIds.length} {cadT("ชิ้น", "sel")}
              </span>
            )}
        </div>

        <div className="subbar-group">
          <button className="eng-btn sm" onClick={clearEntireScene} disabled={objects.length === 0}>
            {isTh ? "ล้างฉาก" : "Clear"}
          </button>
          <button
            className={`eng-btn sm ${dirty ? "primary" : ""}`}
            onClick={saveAllToProject}
            disabled={saving}
          >
            {saving ? "Saving..." : dirty ? "Save *" : "Saved"}
          </button>
        </div>
      </div>

      {/* Simulation Telemetry Strip */}
      {studioMode === "simulate" && (
        <div className="parts-strip mono" style={{ justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 11, flexWrap: "wrap" }}>
            <span
              style={{
                fontWeight: 700,
                color: simStats.driveWarning ? "var(--status-alm)" : "var(--accent)",
              }}
            >
              {simStats.phase}
            </span>

            {sceneCapabilities.useUniversalFlow && (
              <>
                <span>PARTS: {simStats.activeCustomParts}</span>
                {simStats.collectedCustomParts > 0 && (
                  <span style={{ color: "var(--status-run)" }}>
                    COLLECTED: {simStats.collectedCustomParts}
                  </span>
                )}
              </>
            )}

            {sceneCapabilities.useLegacyConveyor && (
              <>
                <span>SPAWNED: {simStats.spawned}/{targetQty}</span>
                {sceneCapabilities.hasLaser && (
                  <span style={{ color: "var(--status-run)" }}>MARKED: {simStats.marked}</span>
                )}
                <span>DONE: {simStats.done}</span>
                {simStats.oobCount > 0 && (
                  <span style={{ color: "var(--status-alm)", fontWeight: 700 }}>
                    OOB: {simStats.oobCount}
                  </span>
                )}
              </>
            )}

            {simStats.activeSensors.length > 0 && (
              <span className="sensor-live-pill">
                SENSOR ON: {simStats.activeSensors.join(", ")}
              </span>
            )}
            {simStats.activeTools.length > 0 && (
              <span className="rule-live-dot">
                TOOL: {simStats.activeTools.join(", ")}
              </span>
            )}
            {simStats.firedRuleIds.length > 0 && (
              <span className="rule-live-dot">
                RULES: {simStats.firedRuleIds.length}
              </span>
            )}
          </div>
          <span style={{ fontSize: 10, color: "var(--text-muted)" }}>
            {sceneCapabilities.useUniversalFlow ? "UNIVERSAL BLOCK ENGINE" : "SIM READY"}
          </span>
        </div>
      )}

      {/* Strict Physics Warning Banner */}
      {studioMode === "simulate" && simStats.driveWarning && (
        <div className="physics-warn-bar">
          <span className="mono">
            {isTh
              ? `ฟิสิกส์ล็อกการหมุน: ${simStats.driveWarning} — เลือกสายพานใน EDIT เพื่อเชื่อมมอเตอร์ + พูลเลย์ หรือกดข้าม`
              : `STRICT PHYSICS HALT: ${simStats.driveWarning} — Link Motor + Pulley/Belt to Conveyor in EDIT mode.`}
          </span>
          <div style={{ display: "flex", gap: 4 }}>
            <button className="eng-btn sm primary" onClick={enterEditMode}>
              {isTh ? "ไปต่อชุดขับ" : "Fix in Edit"}
            </button>
            <button className="eng-btn sm" onClick={() => setStrictPhysics(false)}>
              {isTh ? "ข้ามฟิสิกส์" : "Bypass Physics"}
            </button>
          </div>
        </div>
      )}

      {/* Main 3D Area */}
      <div className="studio3d-body">
        {studioMode === "edit" && showLibrary && (
          <AssetDrawer
            theme={theme}
            lang={lang}
            customParts={customParts}
            customCategories={customCategories}
            onAddPart={addPart}
            onAddCustomPart={addCustomPartToScene}
            onEditCustomPart={openEditCustomPart}
            onDeleteCustomPart={handleDeleteCustomPart}
            onClose={() => setShowLibrary(false)}
          
          apiBase={apiBase}
          onImportModel={handleAddImportedModel}
        />
        )}

        <div className="studio3d-viewport-wrap">
          <div ref={viewportRef} className="studio3d-viewport" />

          {studioMode === "edit" && selectedObj && (
            <div ref={liveDimRef} className="live-dim-hud mono">
              {formatDimText(selectedObj.type, selectedObj.scale)}
            </div>
          )}

          <div className="viewport-hud mono">
            {studioMode === "edit"
              ? `EDIT | LOCKED: ${[axisLock.x && "X", axisLock.y && "Y", axisLock.z && "Z"].filter(Boolean).join("/") || "NONE"} | W: MOVE | E: ROT | R: STRETCH`
              : `SIMULATE | ENGINE: ${sceneCapabilities.useUniversalFlow ? "UNIVERSAL BLOCKS" : "STANDARD"} | RULES: ${rules.filter((r) => r.enabled).length} | SCRIPT: ${scriptLoopEnabled ? "LOOP" : "OFF"}`}
          </div>
        </div>

        <aside className="studio3d-inspector wide">
          <div className="inspector-tabs cols-4">
            <button
              className={`inspector-tab-btn ${inspectorTab === "object" ? "active" : ""}`}
              onClick={() => setInspectorTab("object")}
            >
              {isTh ? "ชิ้นส่วน" : "Object"}
            </button>
            <button
              className={`inspector-tab-btn ${inspectorTab === "blocks" ? "active" : ""}`}
              onClick={() => setInspectorTab("blocks")}
            >
              {isTh ? "บล็อก" : "Blocks"}
              {selectedBehaviors.length > 0 ? ` (${selectedBehaviors.length})` : ""}
            </button>
            {isSelectedLaser && (<button
              className={`inspector-tab-btn ${inspectorTab === "laser" ? "active" : ""}`}
              onClick={() => setInspectorTab("laser")}
            >
              {isTh ? "เลเซอร์" : "Laser"}
            </button>)}
            <button
              className={`inspector-tab-btn ${inspectorTab === "logic" ? "active" : ""}`}
              onClick={() => setInspectorTab("logic")}
            >
              {isTh ? "คำสั่ง" : "Logic"}
            </button>
          </div>

          <div className="pane-scroll" style={{ padding: 8 }}>
            {/* TAB 1: OBJECT INSPECTOR + SOLIDWORKS ALIGN/SNAP + SAVE CUSTOM PART */}
            {inspectorTab === "object" && (
              <>
                {selectedObj ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div className="form-field">
                      <label>{isTh ? "ชื่อชิ้นส่วน" : "Part Name"}</label>
                      <input
                        className="eng-input"
                        value={selectedObj.name}
                        onChange={(e) => updateSelected({ name: e.target.value })}
                      />
                    </div>

                    <div className="btn-pair">
                      <button
                        className="eng-btn sm primary"
                        onClick={() => setInspectorTab("blocks")}
                      >
                        {isTh ? `บล็อกคำสั่ง (${selectedBehaviors.length})` : `Blocks (${selectedBehaviors.length})`}
                      </button>
                      <button
                        className="eng-btn sm"
                        onClick={openSaveSelectedAsCustomPart}
                        title={isTh ? "เซฟชิ้นนี้เข้าคลังส่วนตัวไว้ใช้ซ้ำ" : "Save resized/configured part into My Library"}
                      >
                        ★ {isTh ? "เซฟเข้าคลัง" : "Save Part"}
                      </button>
                    </div>

                    {/* SolidWorks-Style Alignment, Snap & Collision Box */}
                    <div className="sw-align-box">
                      <div className="sw-align-head">
                        <span>{isTh ? "จัดแนว & ชนผิว (SolidWorks)" : "CAD Align & Snap"}</span>
                        <button
                          className="eng-btn sm mono"
                          style={{ height: 18, padding: "0 5px", fontSize: 9 }}
                          onClick={handleSnapToGround}
                          title={isTh ? "วางฐานชนพื้น Y=0 พอดี" : "Drop flush onto floor Y=0"}
                        >
                          Y=0
                        </button>
                      </div>

                      {otherObjectsForAlign.length > 0 && (
                        <>
                          <select
                            className="eng-select"
                            value={alignRefId}
                            onChange={(e) => setAlignRefId(e.target.value)}
                          >
                            {otherObjectsForAlign.map((o) => (
                              <option key={o.id} value={o.id}>
                                {isTh ? `อ้างอิง: ${o.name}` : `Ref: ${o.name}`}
                              </option>
                            ))}
                          </select>
                          <div className="sw-align-grid">
                            <button className="eng-btn sm mono" onClick={() => handleAlignAxis(0)}>
                              Align X
                            </button>
                            <button className="eng-btn sm mono" onClick={() => handleAlignAxis(1)}>
                              Align Y
                            </button>
                            <button className="eng-btn sm mono" onClick={() => handleAlignAxis(2)}>
                              Align Z
                            </button>
                          </div>
                          <div className="btn-pair">
                            <button className="eng-btn sm" onClick={handleAlignCenterXZ}>
                              {isTh ? "ตรงศูนย์ XZ" : "Center XZ"}
                            </button>
                            <button className="eng-btn sm primary" onClick={handleSnapOnTop}>
                              {isTh ? "วางชนผิวบน" : "Snap Top"}
                            </button>
                          </div>
                        </>
                      )}

                      <label className="form-checkbox-row" style={{ fontSize: 10, marginTop: 2 }}>
                        <input
                          type="checkbox"
                          checked={Boolean(selectedObj.solidCollider)}
                          onChange={(e) => updateSelected({ solidCollider: e.target.checked })}
                        />
                        <span>
                          {isTh
                            ? "เป็นกำแพงกันชน (ชิ้นงานวิ่งชนแล้วหยุด)"
                            : "Solid Blocker (Stops colliding workpieces)"}
                        </span>
                      </label>
                    </div>

                    {isSelectedConveyor && (
                      <div className="coupling-box">
                        <div className="coupling-head">
                          <span>{isTh ? "ระบบส่งกำลัง (Physics)" : "Mechanical Drive Link"}</span>
                          <span
                            className="mono"
                            style={{
                              fontSize: 9,
                              fontWeight: 700,
                              color: selectedConveyorCoupled
                                ? "var(--status-run)"
                                : "var(--status-alm)",
                            }}
                          >
                            {selectedConveyorCoupled ? "COUPLED OK" : "UNCOUPLED"}
                          </span>
                        </div>
                        <div className="form-field">
                          <label>{isTh ? "1. มอเตอร์ต้นกำลัง (Motor)" : "1. Drive Motor"}</label>
                          <select
                            className="eng-select"
                            value={selectedObj.driveMotorId ?? ""}
                            onChange={(e) =>
                              updateSelected({ driveMotorId: e.target.value || null })
                            }
                          >
                            <option value="">
                              {isTh ? "-- ยังไม่ได้ต่อมอเตอร์ --" : "-- No Motor --"}
                            </option>
                            {motorParts.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="form-field">
                          <label>{isTh ? "2. สายพาน/พูลเลย์ส่งกำลัง" : "2. Drive Belt / Pulley"}</label>
                          <select
                            className="eng-select"
                            value={selectedObj.driveCouplingId ?? ""}
                            onChange={(e) =>
                              updateSelected({ driveCouplingId: e.target.value || null })
                            }
                          >
                            <option value="">
                              {isTh ? "-- ยังไม่ได้ต่อสายพานส่งกำลัง --" : "-- No Coupling --"}
                            </option>
                            {couplingParts.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}

                    <div className="form-field">
                      <label>{isTh ? "ล็อกติดกับชิ้นหลัก (Mate Lock)" : "Mate / Lock To Parent"}</label>
                      <select
                        className="eng-select"
                        value={selectedObj.parentId ?? ""}
                        onChange={(e) => updateSelected({ parentId: e.target.value || null })}
                      >
                        <option value="">
                          {isTh ? "-- อิสระ (ไม่ล็อก) --" : "-- Independent (World) --"}
                        </option>
                        {validParents.map((p) => (
                          <option key={p.id} value={p.id}>
                            ↳ {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="form-field">
                      <label>
                        {SENSOR_TYPES.has(selectedObj.type)
                          ? isTh
                            ? "ยิงสัญญาณเข้า Tag (พื้นฐาน)"
                            : "Default Sensor Tag"
                          : isTh
                          ? "ผูกกับ Tag (พื้นฐาน)"
                          : "Default Bound Tag"}
                      </label>
                      <select
                        className="eng-select mono"
                        value={selectedObj.bindTag}
                        onChange={(e) => updateSelected({ bindTag: e.target.value })}
                      >
                        <option value="">-- Unbound --</option>
                        {tags.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.id} ({t.data_type})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="form-field">
                      <label>Position (X / Y / Z m)</label>
                      <div className="vec3-grid">
                        {(["x", "y", "z"] as const).map((axis, idx) => (
                          <input
                            key={axis}
                            className="eng-input mono"
                            type="number"
                            step="0.1"
                            disabled={axisLock[axis]}
                            value={selectedObj.position[idx]}
                            onChange={(e) => {
                              const next: [number, number, number] = [...selectedObj.position];
                              next[idx] = Number(e.target.value) || 0;
                              updateSelected({ position: next });
                            }}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="form-field">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <label>Scale (X / Y / Z)</label>
                        <button
                          className="eng-btn sm"
                          style={{ height: 18, padding: "0 6px", fontSize: 9 }}
                          onClick={() => setGizmoMode("scale")}
                        >
                          {isTh ? "จับยืดด้วยเมาส์" : "Drag Scale"}
                        </button>
                      </div>
                      <div className="vec3-grid">
                        {(["x", "y", "z"] as const).map((axis, idx) => (
                          <input
                            key={axis}
                            className="eng-input mono"
                            type="number"
                            step="0.1"
                            min="0.1"
                            disabled={axisLock[axis]}
                            value={selectedObj.scale[idx]}
                            onChange={(e) => {
                              const next: [number, number, number] = [...selectedObj.scale];
                              next[idx] = Math.max(0.1, Number(e.target.value) || 0.1);
                              updateSelected({ scale: next });
                            }}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="form-field">
                      <label>Rotation Y (deg)</label>
                      <input
                        className="eng-input mono"
                        type="number"
                        step="15"
                        value={selectedObj.rotationY}
                        onChange={(e) => updateSelected({ rotationY: Number(e.target.value) || 0 })}
                      />
                    </div>

                    <div className="btn-pair">
                      <button className="eng-btn sm" onClick={duplicateSelected}>
                        {isTh ? "คัดลอก" : "Duplicate"}
                      </button>
                      <button className="eng-btn sm danger" onClick={() => deleteById(selectedObj.id)}>
                        {isTh ? "ลบ" : "Delete"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ color: "var(--text-muted)", fontSize: 11, padding: "6px 0" }}>
                    {isTh
                      ? "คลิกชิ้นส่วนในจอ 3D หรือกดเพิ่มชิ้นส่วนจากคลังด้านซ้าย"
                      : "Click a part in the 3D viewport or add parts from the left library."}
                  </div>
                )}

                <div className="scene-list-head">
                  {isTh ? `รายการในฉาก (${objects.length})` : `SCENE OUTLINER (${objects.length})`}
                </div>
                <div className="scene-list">
                  {objects.map((o) => {
                    const bCount = getEffectiveBehaviors(o).length;
                    return (
                      <button
                        key={o.id}
                        className={`scene-list-item ${o.id === selectedId ? "active" : ""}`}
                        onClick={() => setSelectedId(o.id)}
                      >
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                          {o.parentId ? "↳ " : ""}
                          {o.name}
                        </span>
                        <span className="mono" style={{ fontSize: 9, opacity: 0.78 }}>
                          {bCount > 0 ? `[${bCount}B]` : o.bindTag || "-"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* TAB 2: UNIVERSAL BEHAVIOR BLOCK DIAGRAM */}
            {inspectorTab === "blocks" && (
              <>
                {selectedObj ? (
                  <BehaviorBlocks
                    lang={lang}
                    objectItem={selectedObj}
                    allObjects={objects}
                    behaviors={selectedBehaviors}
                    tags={tags}
                    onChangeBehaviors={handleBehaviorsChange}
                    onManualSpawn={(bId) => handleManualSpawnFromBlock(selectedObj.id, bId)}
                  />
                ) : (
                  <div className="bhv-empty">
                    {isTh
                      ? "คลิกเลือกชิ้นส่วน 3D ในฉากก่อน เพื่อต่อบล็อกคำสั่งหรือแอนิเมชันวนลูปให้ชิ้นส่วนนั้น"
                      : "Select any 3D part in the viewport to attach and configure Behavior Blocks."}
                  </div>
                )}
              </>
            )}

            {/* TAB 3: LASER JOB & LEGACY CONVEYOR SETUP */}
            {inspectorTab === "laser" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="form-field">
                  <label>{isTh ? "โหมดการยิงเลเซอร์ (ชุดสายพานตัวอย่าง)" : "Laser Tracking Mode"}</label>
                  <div className="btn-pair">
                    <button
                      className={`eng-btn sm ${laserMode === "stop_mark" ? "primary" : ""}`}
                      onClick={() => setLaserMode("stop_mark")}
                    >
                      Stop &amp; Mark
                    </button>
                    <button
                      className={`eng-btn sm ${laserMode === "fly_track" ? "primary" : ""}`}
                      onClick={() => setLaserMode("fly_track")}
                    >
                      Fly Track
                    </button>
                  </div>
                </div>

                <label className="form-checkbox-row" style={{ fontSize: 11 }}>
                  <input
                    type="checkbox"
                    checked={gateByTag}
                    onChange={(e) => setGateByTag(e.target.checked)}
                  />
                  <span>{isTh ? "รอสัญญาณ Tag (LASER.ENABLE)" : "Require PLC Tag (LASER.ENABLE)"}</span>
                </label>

                <div className="form-field">
                  <label>{isTh ? "ลายเลเซอร์สำเร็จรูป" : "Laser Pattern Preset"}</label>
                  <div className="preset-grid">
                    {(["square", "circle", "cross", "zigzag"] as const).map((p) => (
                      <button
                        key={p}
                        className={`eng-btn sm ${patternPreset === p ? "primary" : ""}`}
                        onClick={() => setPatternPreset(p)}
                      >
                        {p.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-field">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <label>
                      {isTh
                        ? `วาดลาย (${wpWidthMm}×${wpDepthMm}mm)`
                        : `Draw (${wpWidthMm}×${wpDepthMm}mm)`}
                    </label>
                    <button
                      className="eng-btn sm"
                      style={{ height: 18, padding: "0 5px", fontSize: 9 }}
                      onClick={() => {
                        setCustomRawPoints([]);
                        setPatternPreset("custom");
                      }}
                    >
                      Clear
                    </button>
                  </div>

                  <div className="laser-pad-wrap">
                    <svg
                      width="180"
                      height="180"
                      viewBox="0 0 180 180"
                      className="laser-pad-svg"
                      onPointerDown={onPadDown}
                      onPointerMove={onPadMove}
                      onPointerUp={onPadUp}
                    >
                      <rect x="0" y="0" width="180" height="180" fill="var(--bg-surface)" />
                      {[45, 90, 135].map((g) => (
                        <g key={g}>
                          <line x1={g} y1="0" x2={g} y2="180" stroke="var(--border-subtle)" strokeWidth="1" />
                          <line x1="0" y1={g} x2="180" y2={g} stroke="var(--border-subtle)" strokeWidth="1" />
                        </g>
                      ))}
                      <rect
                        x="6"
                        y="6"
                        width="168"
                        height="168"
                        fill="none"
                        stroke={pathOutOfBounds ? "var(--status-alm)" : "var(--border)"}
                        strokeDasharray="4 2"
                        strokeWidth="1"
                      />
                      <circle cx={targetDotX} cy={targetDotY} r="3" fill="var(--accent)" />
                      {padSvgPath && (
                        <path
                          d={padSvgPath}
                          fill="none"
                          stroke={pathOutOfBounds ? "var(--status-alm)" : "#e03e3e"}
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                    </svg>
                  </div>
                  {pathOutOfBounds && (
                    <div className="warn-badge mono">WARNING: MARK EXCEEDS PART EDGE!</div>
                  )}
                </div>

                <div className="form-field">
                  <label>Mark Offset X / Y (mm)</label>
                  <div className="btn-pair">
                    <input
                      className="eng-input mono"
                      type="number"
                      step="10"
                      min={-200}
                      max={200}
                      value={laserOffsetX}
                      onChange={(e) => setLaserOffsetX(Number(e.target.value) || 0)}
                    />
                    <input
                      className="eng-input mono"
                      type="number"
                      step="10"
                      min={-200}
                      max={200}
                      value={laserOffsetY}
                      onChange={(e) => setLaserOffsetY(Number(e.target.value) || 0)}
                    />
                  </div>
                </div>

                {patternPreset !== "custom" && (
                  <div className="form-field">
                    <label>Pattern Size: {patternSizeMm} mm</label>
                    <input
                      className="eng-slider"
                      type="range"
                      min={40}
                      max={Math.min(wpWidthMm, wpDepthMm)}
                      step={10}
                      value={patternSizeMm}
                      onChange={(e) => setPatternSizeMm(Number(e.target.value))}
                    />
                  </div>
                )}

                <div className="bhv-divider" />

                <div className="form-field">
                  <label>{isTh ? "วัสดุกล่องตัวอย่าง (Legacy)" : "Legacy Box Material"}</label>
                  <select
                    className="eng-select"
                    value={wpMaterial}
                    onChange={(e) => setWpMaterial(e.target.value as WorkpieceMaterial)}
                  >
                    <option value="cardboard">{isTh ? "กระดาษ (ไม่โลหะ)" : "Cardboard"}</option>
                    <option value="aluminum">{isTh ? "อลูมิเนียม (โลหะ)" : "Aluminum"}</option>
                    <option value="steel">{isTh ? "เหล็ก (โลหะ)" : "Steel"}</option>
                  </select>
                </div>

                <div className="form-field">
                  <label>{isTh ? "ขนาดกล่องตัวอย่าง W/H/D (mm)" : "Legacy Box W/H/D (mm)"}</label>
                  <div className="vec3-grid">
                    <input
                      className="eng-input mono"
                      type="number"
                      step={20}
                      min={100}
                      max={450}
                      value={wpWidthMm}
                      onChange={(e) => setWpWidthMm(Math.max(100, Number(e.target.value) || 280))}
                    />
                    <input
                      className="eng-input mono"
                      type="number"
                      step={20}
                      min={60}
                      max={350}
                      value={wpHeightMm}
                      onChange={(e) => setWpHeightMm(Math.max(60, Number(e.target.value) || 180))}
                    />
                    <input
                      className="eng-input mono"
                      type="number"
                      step={20}
                      min={100}
                      max={450}
                      value={wpDepthMm}
                      onChange={(e) => setWpDepthMm(Math.max(100, Number(e.target.value) || 280))}
                    />
                  </div>
                </div>

                <label className="form-checkbox-row" style={{ fontSize: 10.5 }}>
                  <input
                    type="checkbox"
                    checked={strictPhysics}
                    onChange={(e) => setStrictPhysics(e.target.checked)}
                  />
                  <span>
                    {isTh
                      ? "Strict Physics (ต้องต่อมอเตอร์+พูลเลย์)"
                      : "Strict Physics (Require Motor+Belt)"}
                  </span>
                </label>
              </div>
            )}

            {/* TAB 4: VISUAL LOGIC RULES & CUSTOM JS SCRIPT */}
            {inspectorTab === "logic" && (
              <LogicPanel
                lang={lang}
                tags={tags}
                rules={rules}
                firedRuleIds={simStats.firedRuleIds}
                onChangeRules={setRules}
                scriptCode={scriptCode}
                onChangeScriptCode={setScriptCode}
                scriptLoopEnabled={scriptLoopEnabled}
                onToggleScriptLoop={setScriptLoopEnabled}
                scriptError={scriptError}
                onRunScriptOnce={handleRunScriptOnce}
              />
            )}
          </div>
        </aside>
      </div>
    
      {cadMarquee && (
        <div
          style={{
            position: "fixed",
            left: cadMarquee.x,
            top: cadMarquee.y,
            width: cadMarquee.w,
            height: cadMarquee.h,
            border: "1.5px solid #38bdf8",
            background: "rgba(56, 189, 248, 0.16)",
            pointerEvents: "none",
            zIndex: 9998,
          }}
        />
      )}
      {cadCtxMenu && (
        <div
          className="cad-ctx-menu"
          style={{ left: cadCtxMenu.x, top: cadCtxMenu.y }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="cad-ctx-head">
            {cadSelectedIds.length > 1
              ? `${cadSelectedIds.length} ${cadT("ชิ้นส่วนที่เลือก", "parts selected")}`
              : cadSelectedObj
                ? cadGetName(cadSelectedObj)
                : cadT("พื้นที่ฉาก 3D", "3D Viewport")}
          </div>
          {cadSelectedIds.length > 0 && (
            <>
              <button type="button" className="cad-ctx-item" onClick={() => { cadCopy(); setCadCtxMenu(null); }}>
                <span>{cadT("คัดลอก", "Copy")}</span><span className="cad-ctx-kbd">Ctrl+C</span>
              </button>
              <button type="button" className="cad-ctx-item" onClick={() => { cadCut(); setCadCtxMenu(null); }}>
                <span>{cadT("ตัด", "Cut")}</span><span className="cad-ctx-kbd">Ctrl+X</span>
              </button>
            </>
          )}
          <button
            type="button"
            className="cad-ctx-item"
            disabled={cadClipboardRef.current.length === 0}
            onClick={() => { cadPaste(); setCadCtxMenu(null); }}
          >
            <span>{cadT("วาง", "Paste")}</span><span className="cad-ctx-kbd">Ctrl+V</span>
          </button>
          {cadSelectedIds.length > 0 && (
            <>
              <button type="button" className="cad-ctx-item" onClick={() => { cadDuplicate(); setCadCtxMenu(null); }}>
                <span>{cadT("ทำซ้ำ", "Duplicate")}</span><span className="cad-ctx-kbd">Ctrl+D</span>
              </button>
              <div className="cad-ctx-sep" />
              <button type="button" className="cad-ctx-item" onClick={() => { cadRenameSelected(); setCadCtxMenu(null); }}>
                <span>{cadT("เปลี่ยนชื่อ", "Rename")}</span><span className="cad-ctx-kbd">F2</span>
              </button>
              <button type="button" className="cad-ctx-item" onClick={() => { setInspectorTab("blocks"); setCadCtxMenu(null); }}>
                <span>{cadT("ผูกแท็ก / Blocks", "Bind Tag / Blocks")}</span><span className="cad-ctx-kbd">Tag</span>
              </button>
              <button type="button" className="cad-ctx-item" onClick={() => { emitStudioEvent("ma:navigate-tab", { target: "tags" }); setCadCtxMenu(null); }}>
                <span>{cadT("เปิดหน้าตั้งค่าแท็ก PLC", "Open Tag Config")}</span><span className="cad-ctx-kbd">PLC</span>
              </button>
              <button type="button" className="cad-ctx-item" onClick={() => { cadToggleLaserTool(); setCadCtxMenu(null); }}>
                <span>{isSelectedLaser ? cadT("ยกเลิกเป็นหัวเลเซอร์", "Remove Laser Role") : cadT("ตั้งเป็นหัวเลเซอร์", "Set as Laser Head")}</span>
                <span className="cad-ctx-kbd">Laser</span>
              </button>
              <div className="cad-ctx-sep" />
              <button
                type="button"
                className="cad-ctx-item"
                disabled={cadSelectedIds.length < 2}
                onClick={() => { cadGroupSelected(); setCadCtxMenu(null); }}
              >
                <span>{cadT("รวมกรุ๊ป", "Group")}</span><span className="cad-ctx-kbd">Ctrl+G</span>
              </button>
              <button
                type="button"
                className="cad-ctx-item"
                disabled={!cadHasGroupSelected}
                onClick={() => { cadUngroupSelected(); setCadCtxMenu(null); }}
              >
                <span>{cadT("ปลดกรุ๊ป", "Ungroup")}</span><span className="cad-ctx-kbd">Ctrl+Shift+G</span>
              </button>
            </>
          )}
          <div className="cad-ctx-sep" />
          <button
            type="button"
            className="cad-ctx-item"
            onClick={() => {
              const all = cadObjectsRef.current.map((o) => o.id);
              setCadSelectedIds(all);
              if (all[0]) setSelectedId(all[0]);
              setCadCtxMenu(null);
            }}
          >
            <span>{cadT("เลือกทั้งหมด", "Select All")}</span><span className="cad-ctx-kbd">Ctrl+A</span>
          </button>
          <button type="button" className="cad-ctx-item" onClick={() => { cadFocusSelected(); setCadCtxMenu(null); }}>
            <span>{cadT("โฟกัสกล้อง", "Focus View")}</span><span className="cad-ctx-kbd">F</span>
          </button>
          <button type="button" className="cad-ctx-item" onClick={() => { cadResetCamera(); setCadCtxMenu(null); }}>
            <span>{cadT("รีเซ็ตมุมกล้อง", "Reset Camera")}</span><span className="cad-ctx-kbd">Home</span>
          </button>
          {cadSelectedIds.length > 0 && (
            <>
              <div className="cad-ctx-sep" />
              <button
                type="button"
                className="cad-ctx-item cad-ctx-danger"
                onClick={() => { cadDeleteIds(cadGetActiveIds()); setCadCtxMenu(null); }}
              >
                <span>{cadT("ลบชิ้นส่วน", "Delete")}</span><span className="cad-ctx-kbd">Del</span>
              </button>
            </>
          )}
        </div>
      )}

      <LimitSwitchPanel
        apiBase={apiBase}
        projectName={projectName}
        lang={lang}
        studioMode={studioMode}
        simPlaying={simPlaying}
        objects={objects}
        selectedId={selectedId}
        tags={tags}
        getMeshMap={cadGetMeshMap}
        sceneRef={cadSceneRef}
        onUpdateObjects={cadUpdateObjs}
        onLog={onLog}
      />
    </div>
  );
}
