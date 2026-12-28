import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import {
  CONVEYOR_TYPES,
  COUPLING_TYPES,
  MOTOR_TYPES,
  SENSOR_TYPES,
  getPartBlueprint,
  type PartBlueprint,
  type SceneObjectItem,
} from "../studio3d/catalog";
import { buildPartGroup } from "../studio3d/geometry";
import AssetDrawer from "../studio3d/AssetDrawer";
import LogicPanel from "../studio3d/LogicPanel";
import {
  SCRIPT_SNIPPETS,
  compileUserScript,
  evaluateCondition,
  parseTypedValue,
  type LogicOverrides,
  type LogicRule,
  type LogicScriptApi,
} from "../studio3d/logic";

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
type InspectorTab = "object" | "workpiece" | "laser" | "logic";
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
  phase: string;
  driveWarning: string | null;
  activeSensors: string[];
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

  /* Physics & Custom Workpiece Configuration (Saved inside .maproj) */
  const [strictPhysics, setStrictPhysics] = useState<boolean>(true);
  const [wpMaterial, setWpMaterial] = useState<WorkpieceMaterial>("aluminum");
  const [wpWidthMm, setWpWidthMm] = useState<number>(280);
  const [wpHeightMm, setWpHeightMm] = useState<number>(180);
  const [wpDepthMm, setWpDepthMm] = useState<number>(280);
  const [endBehavior, setEndBehavior] = useState<EndOfBeltBehavior>("despawn");

  /* Batch & Laser Job Configuration (Saved inside .maproj) */
  const [targetQty, setTargetQty] = useState<number>(5);
  const [laserMode, setLaserMode] = useState<LaserMode>("stop_mark");
  const [gateByTag, setGateByTag] = useState<boolean>(false);
  const [patternPreset, setPatternPreset] = useState<PatternPreset>("square");
  const [patternSizeMm, setPatternSizeMm] = useState<number>(140);
  const [laserOffsetX, setLaserOffsetX] = useState<number>(0);
  const [laserOffsetY, setLaserOffsetY] = useState<number>(0);
  const [customRawPoints, setCustomRawPoints] = useState<PathPoint[]>([]);
  const [isDrawingPad, setIsDrawingPad] = useState<boolean>(false);

  /* Visual Logic Rules & Custom Script State (Saved inside .maproj) */
  const [rules, setRules] = useState<LogicRule[]>([]);
  const [scriptCode, setScriptCode] = useState<string>(SCRIPT_SNIPPETS[0].code);
  const [scriptLoopEnabled, setScriptLoopEnabled] = useState<boolean>(false);
  const [scriptError, setScriptError] = useState<string | null>(null);

  const [simStats, setSimStats] = useState<SimStats>({
    spawned: 0,
    marked: 0,
    done: 0,
    oobCount: 0,
    phase: "EDIT IDLE",
    driveWarning: null,
    activeSensors: [],
    firedRuleIds: [],
  });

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

  /* Notify App.tsx when 3D simulation is active (for background SIM indicator) */
  useEffect(() => {
    onSimRunningChange?.(studioMode === "simulate" && simPlaying);
  }, [studioMode, simPlaying, onSimRunningChange]);

  /* History helpers */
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

  /* Three.js Refs */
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
  const wpIdCounterRef = useRef<number>(1);

  /* Runtime Logic, Sensor & Laser Feedback Refs */
  const sensorStateRef = useRef(new Map<string, boolean>());
  const prevLaserFiringRef = useRef<boolean>(false);
  const prevRuleMatchRef = useRef(new Map<string, boolean>());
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
    phase: "EDIT IDLE",
    driveWarning: null,
    activeSensors: [],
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

  /* Compile JS Script when edited */
  useEffect(() => {
    const res = compileUserScript(scriptCode);
    compiledScriptRef.current = res.fn;
    setScriptError(res.error);
  }, [scriptCode]);

  /* Mark dirty when Logic / Script / Laser / Workpiece settings change */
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

  /* Re-sync renderer dimensions cleanly when switching back to 3D Studio tab */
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

  /* Rate-limited Tag Writer for 3D Sensors, Laser Firing, Visual Rules & Scripts */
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

  /* Procedural addPart helper usable by JS Scripts */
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
      };
      commitObjects((prev) => [...prev, next]);
    },
    [commitObjects]
  );

  const addPartFromScriptRef = useRef(addPartFromScript);
  addPartFromScriptRef.current = addPartFromScript;

  /* Load BOTH 3D Scene & Workspace (Logic/Script/Laser/Workpiece) from .maproj */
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

  /* Save ALL (3D Scene + Logic Rules + Script + Laser + Workpiece) to .maproj */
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

  /* Initialize Three.js Viewport (Mounted once — runs live even when tab is hidden!) */
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const wpRoot = new THREE.Group();
    scene.add(wpRoot);
    workpieceRootRef.current = wpRoot;

    const mateLines = new THREE.Group();
    scene.add(mateLines);
    mateLinesRef.current = mateLines;

    const initW = Math.max(300, container.clientWidth);
    const initH = Math.max(200, container.clientHeight);

    const camera = new THREE.PerspectiveCamera(45, initW / initH, 0.1, 120);
    camera.position.set(5.4, 4.2, 5.8);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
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
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.target.set(0, 0.7, 0);
    orbitRef.current = orbit;

    const transform = new TransformControls(camera, renderer.domElement);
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

    const resetAllOutputsOff = () => {
      for (const item of objectsRef.current) {
        if (!SENSOR_TYPES.has(item.type)) continue;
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

    const restoreSavedTransforms = () => {
      for (const item of objectsRef.current) {
        const grp = meshMapRef.current.get(item.id);
        if (!grp) continue;
        grp.position.set(item.position[0], item.position[1], item.position[2]);
        grp.rotation.y = (item.rotationY * Math.PI) / 180;
        grp.scale.set(item.scale[0], item.scale[1], item.scale[2]);
      }
    };

    const clearAllWorkpieces = () => {
      const root = workpieceRootRef.current;
      if (root) {
        for (const wp of workpiecesRef.current) {
          disposeWorkpiece(wp, root);
        }
      }
      workpiecesRef.current = [];
      resetAllOutputsOff();
      prevRuleMatchRef.current.clear();
      simTimeRef.current = 0;
      restoreSavedTransforms();
      simCountersRef.current = {
        spawned: 0,
        marked: 0,
        done: 0,
        oobCount: 0,
        phase: simConfigRef.current.studioMode === "edit" ? "EDIT IDLE" : "READY",
        driveWarning: null,
        activeSensors: [],
        firedRuleIds: [],
      };
      setSimStats({ ...simCountersRef.current });
    };

    let animId = 0;
    let lastTime = performance.now();
    let lastUiSync = 0;

    const animate = (now: number) => {
      animId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const cfg = simConfigRef.current;
      const liveTags = tagsRef.current;
      const tagMap = new Map(liveTags.map((t) => [t.id, t.value]));
      const tagMetaMap = new Map(liveTags.map((t) => [t.id, t]));
      const sysRun = Boolean(tagMap.get("SYS.RUN_CMD"));
      const globalSpeed = Number(tagMap.get("CONV.SPEED_HZ") ?? 30);
      const globalOverheat = Boolean(tagMap.get("ALM.OVERHEAT"));

      if (resetSimFlagRef.current) {
        resetSimFlagRef.current = false;
        clearAllWorkpieces();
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
        if (workpiecesRef.current.length > 0 || prevLaserFiringRef.current) {
          clearAllWorkpieces();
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

      /* ================================================================
         STEP A: Evaluate Visual Logic Rules & User Loop Script
         ================================================================ */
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
        for (const sItem of objectsRef.current) {
          if (SENSOR_TYPES.has(sItem.type) && sItem.bindTag === sourceId) {
            return sensorStateRef.current.get(sItem.id) ?? Boolean(tagMap.get(sourceId));
          }
        }
        return tagMap.get(sourceId);
      };

      for (const rule of rulesRef.current) {
        if (!rule.enabled) {
          prevRuleMatchRef.current.set(rule.id, false);
          continue;
        }
        const actualVal = resolveSourceValue(rule.whenSource);
        const matched = evaluateCondition(actualVal, rule.whenOp, rule.whenValue);
        const wasMatched = prevRuleMatchRef.current.get(rule.id) ?? false;
        const risingEdge = matched && !wasMatched;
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
              pendingManualSpawnRef.current += 1;
            }
          }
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
            pendingManualSpawnRef.current += 1;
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

      /* ================================================================
         STEP B: Strict Physics Mechanical Coupling Check
         ================================================================ */
      let driveWarning: string | null = null;
      let beltPowered = true;
      if (convItem && cfg.strictPhysics) {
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

      let beltStoppedForMark = overrides.haltBelt || overrides.stopperRaise;
      let activePhase = !beltPowered
        ? "NO MECHANICAL DRIVE"
        : overrides.haltBelt
        ? "HALTED BY LOGIC"
        : cfg.simPlaying
        ? "RUNNING"
        : "PAUSED";
      let laserFiredThisFrame = false;
      let laserBeamLitThisFrame = false;

      if (convItem && convGrp) {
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
                cfg.laserMode === "stop_mark"
                  ? laserStationU
                  : laserStationU - 0.34;
              if (laserItem && wp.u >= triggerU) {
                if (cfg.laserMode === "stop_mark") {
                  wp.u = Math.min(maxAllowedU, laserStationU);
                  beltStoppedForMark = true;
                }
                wp.state = "marking";
                wp.markProgress = 0;
                wp.lastPx = null;
                wp.lastPy = null;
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

      /* Push Live LASER.FIRING Feedback to Monitor Immediately */
      if (laserBeamLitThisFrame !== prevLaserFiringRef.current) {
        prevLaserFiringRef.current = laserBeamLitThisFrame;
        pushTagToCore("LASER.FIRING", laserBeamLitThisFrame, true);
      }

      /* ================================================================
         STEP C: Bi-directional 3D Sensor Detection -> Instant Tag Push
         ================================================================ */
      const activeSensorLabels: string[] = [];
      for (const item of objectsRef.current) {
        if (!SENSOR_TYPES.has(item.type)) continue;
        const sGrp = meshMapRef.current.get(item.id);
        if (!sGrp) continue;
        sGrp.updateMatrixWorld();

        let detected = false;
        for (const wp of workpiecesRef.current) {
          if (item.type === "inductive_sensor" && !wp.isMetal) continue;

          const localWp = sGrp.worldToLocal(wp.mesh.position.clone());
          if (item.type === "sensor_post") {
            const inX = Math.abs(localWp.x) <= wp.widthM / 2 + 0.04;
            const inZ = localWp.z <= 0.02 + wp.depthM / 2 && localWp.z >= -1.05 - wp.depthM / 2;
            const inY = Math.abs(localWp.y - 0.88) <= wp.heightM / 2 + 0.22;
            if (inX && inZ && inY) {
              detected = true;
              break;
            }
          } else {
            const inX = Math.abs(localWp.x) <= wp.widthM / 2 + 0.06;
            const inZ = localWp.z <= 0.05 && localWp.z >= -0.68 - wp.depthM / 2;
            const inY = Math.abs(localWp.y - 0.12) <= wp.heightM / 2 + 0.25;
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

      /* ================================================================
         STEP D: Animate Auxiliary Equipment
         ================================================================ */
      const activeMotion =
        cfg.simPlaying &&
        beltPowered &&
        !beltStoppedForMark &&
        workpiecesRef.current.some((w) => w.state !== "held");

      for (const item of objectsRef.current) {
        const grp = meshMapRef.current.get(item.id);
        if (!grp) continue;
        const boundVal = item.bindTag ? tagMap.get(item.bindTag) : undefined;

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
            fan.rotation.x += dt * globalSpeed * 0.35;
          }
        } else if (item.type === "stepper_motor") {
          const shaft = grp.userData.motorFan as THREE.Object3D | undefined;
          if (shaft && activeMotion) {
            shaft.rotation.z += dt * globalSpeed * 0.3;
          }
        } else if (item.type === "drive_belt") {
          const pulleys = grp.userData.drivePulleys as THREE.Mesh[] | undefined;
          if (pulleys && activeMotion) {
            pulleys.forEach((p) => {
              p.rotation.y += dt * globalSpeed * 0.25;
            });
          }
        } else if (item.type === "pusher") {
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

      simCountersRef.current.phase = activePhase;
      simCountersRef.current.driveWarning = driveWarning;
      simCountersRef.current.activeSensors = activeSensorLabels;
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
      clearAllWorkpieces();
      orbit.dispose();
      transform.dispose();
      renderer.dispose();
      meshMapRef.current.clear();
    };
  }, [pushTagToCore]);

  /* Sync Viewport Background & Grid */
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    scene.background = new THREE.Color(theme === "dark" ? 0x191d22 : 0xe9edf2);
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

  /* Sync React `objects` with Three.js Meshes */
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
        grp = buildPartGroup(item);
        scene.add(grp);
        map.set(item.id, grp);
      }
      if (!isDraggingGizmoRef.current) {
        grp.position.set(item.position[0], item.position[1], item.position[2]);
        grp.rotation.y = (item.rotationY * Math.PI) / 180;
        grp.scale.set(item.scale[0], item.scale[1], item.scale[2]);
      }
    }
  }, [objects]);

  /* Draw Mate Links & Drive Coupling Links in EDIT Mode */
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

  /* Attach Gizmo ONLY in EDIT mode */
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

  /* Gizmo Mode & Snap */
  useEffect(() => {
    const transform = transformRef.current;
    if (!transform) return;
    transform.setMode(gizmoMode);
    transform.setTranslationSnap(snapEnabled ? 0.1 : null);
    transform.setRotationSnap(snapEnabled ? THREE.MathUtils.degToRad(15) : null);
    transform.setScaleSnap(snapEnabled ? 0.05 : null);
  }, [gizmoMode, snapEnabled]);

  /* Keyboard Shortcuts (Only when 3D Studio is Visible & in EDIT Mode) */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!visible || studioMode !== "edit") return;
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
  }, [visible, studioMode, selectedId, handleUndo, handleRedo]);

  /* Run Script Once */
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
        pendingManualSpawnRef.current += 1;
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
      `3D SIM STARTED: ${targetQty}× ${wpMaterial.toUpperCase()} (${wpWidthMm}×${wpHeightMm}×${wpDepthMm}mm)`
    );
  };

  const handleResetSim = () => {
    resetSimFlagRef.current = true;
    setSimPlaying(false);
    onLog("info", "3D Simulation reset.");
  };

  const handleSpawnOne = () => {
    if (studioMode !== "simulate") {
      setStudioMode("simulate");
      setShowLibrary(false);
    }
    setSimPlaying(true);
    pendingManualSpawnRef.current += 1;
    onLog("cmd", `3D SIM: Manual +1 ${wpMaterial} workpiece spawned.`);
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

  /* Builder Actions with Undo/Redo History */
  const addPart = (bp: PartBlueprint) => {
    if (studioMode !== "edit") enterEditMode();
    const id = `${bp.type}-${Date.now().toString(36).slice(-4)}`;
    const offset = (objects.length % 4) * 0.25;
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
    };
    commitObjects((prev) => [...prev, next]);
    setSelectedId(id);
    setInspectorTab("object");
    onLog("info", `3D PART ADDED: ${next.name}`);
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

  const resetDefaultScene = async () => {
    if (
      !window.confirm(
        lang === "th"
          ? "รีเซ็ตผัง 3D เป็นชุดเริ่มต้น (มีมอเตอร์ + พูลเลย์ + เซ็นเซอร์ครบ) ใช่ไหม?"
          : "Reset 3D layout to default coupled station?"
      )
    )
      return;
    try {
      const res = await fetch(`${apiBase}/api/scene/reset`, { method: "POST" });
      const data = await res.json();
      if (Array.isArray(data?.objects)) {
        commitObjects(() => data.objects, false);
        setSelectedId(data.objects[0]?.id ?? null);
        setDirty(false);
        onLog("info", "3D layout reset to default coupled station.");
      }
    } catch {
      onLog("alm", "Failed to reset 3D scene.");
    }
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

  return (
    <div className="studio3d-shell">
      {/* Top 3D Bar */}
      <div className="subbar">
        <div className="subbar-group">
          <div className="mode-switch">
            <button
              className={`eng-btn sm ${studioMode === "edit" ? "primary" : ""}`}
              onClick={enterEditMode}
            >
              {lang === "th" ? "แก้ไขผัง (EDIT)" : "EDIT LAYOUT"}
            </button>
            <button
              className={`eng-btn sm ${studioMode === "simulate" ? "run-active" : ""}`}
              onClick={enterSimulateMode}
            >
              {lang === "th" ? "จำลองทำงาน (SIM)" : "SIMULATE"}
            </button>
          </div>

          {studioMode === "edit" ? (
            <>
              <span style={{ color: "var(--border)" }}>|</span>
              <button
                className="eng-btn sm"
                onClick={handleUndo}
                disabled={!canUndo}
                title={lang === "th" ? "ย้อนกลับ (Ctrl+Z)" : "Undo (Ctrl+Z)"}
              >
                ↶ {lang === "th" ? "ย้อนกลับ" : "Undo"}
              </button>
              <button
                className="eng-btn sm"
                onClick={handleRedo}
                disabled={!canRedo}
                title={lang === "th" ? "เดินหน้า (Ctrl+Y)" : "Redo (Ctrl+Y)"}
              >
                ↷ {lang === "th" ? "เดินหน้า" : "Redo"}
              </button>

              <span style={{ color: "var(--border)" }}>|</span>
              <button
                className={`eng-btn sm ${showLibrary ? "primary" : ""}`}
                onClick={() => setShowLibrary((v) => !v)}
              >
                {lang === "th" ? "คลังชิ้นส่วน" : "Parts"}
              </button>
              <button
                className={`eng-btn sm ${gizmoMode === "translate" ? "primary" : ""}`}
                onClick={() => setGizmoMode("translate")}
              >
                {lang === "th" ? "ย้าย (W)" : "Move (W)"}
              </button>
              <button
                className={`eng-btn sm ${gizmoMode === "rotate" ? "primary" : ""}`}
                onClick={() => setGizmoMode("rotate")}
              >
                {lang === "th" ? "หมุน (E)" : "Rotate (E)"}
              </button>
              <button
                className={`eng-btn sm ${gizmoMode === "scale" ? "primary" : ""}`}
                onClick={() => setGizmoMode("scale")}
              >
                {lang === "th" ? "ยืด-หด (R)" : "Stretch (R)"}
              </button>
              <button
                className={`eng-btn sm ${snapEnabled ? "primary" : ""}`}
                onClick={() => setSnapEnabled((s) => !s)}
              >
                Snap
              </button>
            </>
          ) : (
            <>
              <span style={{ color: "var(--border)" }}>|</span>
              <button
                className={`eng-btn sm ${simPlaying ? "stop-active" : "run-active"}`}
                onClick={() => setSimPlaying((p) => !p)}
              >
                {simPlaying ? (lang === "th" ? "หยุดชั่วคราว" : "Pause") : lang === "th" ? "เล่นต่อ" : "Play"}
              </button>
              <button className="eng-btn sm primary" onClick={handleSpawnOne}>
                + Spawn 1
              </button>
              <button className="eng-btn sm" onClick={handleResetSim}>
                Reset Sim
              </button>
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

          <span style={{ color: "var(--border)" }}>|</span>
          <button className="eng-btn sm" onClick={() => setCameraPreset("iso")}>Iso</button>
          <button className="eng-btn sm" onClick={() => setCameraPreset("top")}>Top</button>
          <button className="eng-btn sm" onClick={() => setCameraPreset("front")}>Front</button>
        </div>

        <div className="subbar-group">
          <button className="eng-btn sm" onClick={resetDefaultScene}>
            Reset
          </button>
          <button
            className={`eng-btn sm ${dirty ? "primary" : ""}`}
            onClick={saveAllToProject}
            disabled={saving}
          >
            {saving ? "Saving..." : dirty ? "Save .maproj *" : "Saved .maproj"}
          </button>
        </div>
      </div>

      {/* Simulation Telemetry & Live Sensor/Rule Strip */}
      {studioMode === "simulate" && (
        <div className="parts-strip mono" style={{ justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 11, flexWrap: "wrap" }}>
            <span
              style={{
                fontWeight: 700,
                color: simStats.driveWarning ? "var(--status-alm)" : "var(--accent)",
              }}
            >
              PHASE: {simStats.phase}
            </span>
            <span>SPAWNED: {simStats.spawned}/{targetQty}</span>
            <span style={{ color: "var(--status-run)" }}>MARKED: {simStats.marked}</span>
            <span>DONE: {simStats.done}</span>
            {simStats.activeSensors.length > 0 && (
              <span className="sensor-live-pill">
                SENSOR ON: {simStats.activeSensors.join(", ")}
              </span>
            )}
            {simStats.firedRuleIds.length > 0 && (
              <span className="rule-live-dot">
                RULES ACTIVE: {simStats.firedRuleIds.length}
              </span>
            )}
            {simStats.oobCount > 0 && (
              <span style={{ color: "var(--status-alm)", fontWeight: 700 }}>
                OOB: {simStats.oobCount}
              </span>
            )}
          </div>
          <span style={{ fontSize: 10, color: "var(--text-muted)" }}>
            BG-SIM READY | {wpMaterial.toUpperCase()}
          </span>
        </div>
      )}

      {/* Strict Physics Warning Banner */}
      {studioMode === "simulate" && simStats.driveWarning && (
        <div className="physics-warn-bar">
          <span className="mono">
            {lang === "th"
              ? `ฟิสิกส์ล็อกการหมุน: ${simStats.driveWarning} — กลับไปโหมด EDIT แล้วเลือกสายพานเพื่อเชื่อมมอเตอร์ + ชุดพูลเลย์ส่งกำลัง (หรือกด Reset)`
              : `STRICT PHYSICS HALT: ${simStats.driveWarning} — Link Motor + Pulley/Belt to Conveyor in EDIT mode.`}
          </span>
          <div style={{ display: "flex", gap: 4 }}>
            <button className="eng-btn sm primary" onClick={enterEditMode}>
              {lang === "th" ? "ไปต่อชุดขับ" : "Fix in Edit"}
            </button>
            <button className="eng-btn sm" onClick={() => setStrictPhysics(false)}>
              {lang === "th" ? "ข้ามฟิสิกส์" : "Bypass Physics"}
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
            onAddPart={addPart}
            onClose={() => setShowLibrary(false)}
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
              ? `EDIT | CTRL+S: SAVE | CTRL+Z: UNDO | W: MOVE | E: ROTATE | R: STRETCH | DEL: REMOVE`
              : `SIMULATE | STRICT PHYSICS: ${strictPhysics ? "ON" : "OFF"} | RULES: ${rules.filter((r) => r.enabled).length} | SCRIPT: ${scriptLoopEnabled ? "LOOP" : "OFF"}`}
          </div>
        </div>

        <aside className="studio3d-inspector wide">
          <div className="inspector-tabs cols-4">
            <button
              className={`inspector-tab-btn ${inspectorTab === "object" ? "active" : ""}`}
              onClick={() => setInspectorTab("object")}
            >
              {lang === "th" ? "ชิ้นส่วน" : "Object"}
            </button>
            <button
              className={`inspector-tab-btn ${inspectorTab === "workpiece" ? "active" : ""}`}
              onClick={() => setInspectorTab("workpiece")}
            >
              {lang === "th" ? "ชิ้นงาน" : "Part"}
            </button>
            <button
              className={`inspector-tab-btn ${inspectorTab === "laser" ? "active" : ""}`}
              onClick={() => setInspectorTab("laser")}
            >
              {lang === "th" ? "เลเซอร์" : "Laser"}
            </button>
            <button
              className={`inspector-tab-btn ${inspectorTab === "logic" ? "active" : ""}`}
              onClick={() => setInspectorTab("logic")}
            >
              {lang === "th" ? "คำสั่ง" : "Logic"}
            </button>
          </div>

          <div className="pane-scroll" style={{ padding: 8 }}>
            {/* TAB 1: OBJECT INSPECTOR + MATE + MECHANICAL COUPLING */}
            {inspectorTab === "object" && (
              <>
                {selectedObj ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div className="form-field">
                      <label>{lang === "th" ? "ชื่อชิ้นส่วน" : "Part Name"}</label>
                      <input
                        className="eng-input"
                        value={selectedObj.name}
                        onChange={(e) => updateSelected({ name: e.target.value })}
                      />
                    </div>

                    {isSelectedConveyor && (
                      <div className="coupling-box">
                        <div className="coupling-head">
                          <span>{lang === "th" ? "ระบบส่งกำลัง (Physics)" : "Mechanical Drive Link"}</span>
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
                          <label>{lang === "th" ? "1. มอเตอร์ต้นกำลัง (Motor)" : "1. Drive Motor"}</label>
                          <select
                            className="eng-select"
                            value={selectedObj.driveMotorId ?? ""}
                            onChange={(e) =>
                              updateSelected({ driveMotorId: e.target.value || null })
                            }
                          >
                            <option value="">
                              {lang === "th" ? "-- ยังไม่ได้ต่อมอเตอร์ --" : "-- No Motor --"}
                            </option>
                            {motorParts.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="form-field">
                          <label>{lang === "th" ? "2. สายพาน/พูลเลย์ส่งกำลัง" : "2. Drive Belt / Pulley"}</label>
                          <select
                            className="eng-select"
                            value={selectedObj.driveCouplingId ?? ""}
                            onChange={(e) =>
                              updateSelected({ driveCouplingId: e.target.value || null })
                            }
                          >
                            <option value="">
                              {lang === "th" ? "-- ยังไม่ได้ต่อสายพานส่งกำลัง --" : "-- No Coupling --"}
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
                      <label>{lang === "th" ? "ล็อกติดกับชิ้นหลัก (Mate Lock)" : "Mate / Lock To Parent"}</label>
                      <select
                        className="eng-select"
                        value={selectedObj.parentId ?? ""}
                        onChange={(e) => updateSelected({ parentId: e.target.value || null })}
                      >
                        <option value="">
                          {lang === "th" ? "-- อิสระ (ไม่ล็อก) --" : "-- Independent (World) --"}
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
                          ? lang === "th"
                            ? "ยิงสัญญาณเข้า Tag (3D → Tag)"
                            : "Output Sensor Tag (3D → Tag)"
                          : lang === "th"
                          ? "ผูกกับ Tag"
                          : "Bind Live Tag"}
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
                        {(["X", "Y", "Z"] as const).map((axis, idx) => (
                          <input
                            key={axis}
                            className="eng-input mono"
                            type="number"
                            step="0.1"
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
                          {lang === "th" ? "จับยืดด้วยเมาส์" : "Drag Scale"}
                        </button>
                      </div>
                      <div className="vec3-grid">
                        {(["X", "Y", "Z"] as const).map((axis, idx) => (
                          <input
                            key={axis}
                            className="eng-input mono"
                            type="number"
                            step="0.1"
                            min="0.1"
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
                        {lang === "th" ? "คัดลอก" : "Duplicate"}
                      </button>
                      <button className="eng-btn sm danger" onClick={() => deleteById(selectedObj.id)}>
                        {lang === "th" ? "ลบ" : "Delete"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ color: "var(--text-muted)", fontSize: 11, padding: "6px 0" }}>
                    {lang === "th"
                      ? "คลิกชิ้นส่วนในจอ 3D หรือเลือกจากรายการด้านล่าง"
                      : "Click a part in the 3D viewport or outliner below."}
                  </div>
                )}

                <div className="scene-list-head">
                  {lang === "th" ? `รายการในฉาก (${objects.length})` : `SCENE OUTLINER (${objects.length})`}
                </div>
                <div className="scene-list">
                  {objects.map((o) => (
                    <button
                      key={o.id}
                      className={`scene-list-item ${o.id === selectedId ? "active" : ""}`}
                      onClick={() => setSelectedId(o.id)}
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                        {o.parentId ? "↳ " : ""}
                        {o.name}
                      </span>
                      <span className="mono" style={{ fontSize: 9, opacity: 0.72 }}>
                        {o.bindTag || "-"}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {/* TAB 2: CUSTOM WORKPIECE BUILDER & PHYSICS RULES */}
            {inspectorTab === "workpiece" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className="form-field">
                  <label>{lang === "th" ? "วัสดุชิ้นงานที่จะวิ่งบนสายพาน" : "Workpiece Material"}</label>
                  <div className="material-grid">
                    {(
                      [
                        { id: "cardboard", label: lang === "th" ? "กล่องกระดาษ" : "Cardboard", tag: "NON-METAL" },
                        { id: "aluminum", label: lang === "th" ? "อลูมิเนียม" : "Aluminum", tag: "METAL" },
                        { id: "steel", label: lang === "th" ? "เหล็ก" : "Steel", tag: "METAL" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        className={`eng-btn sm ${wpMaterial === m.id ? "primary" : ""}`}
                        style={{ justifyContent: "space-between", height: 26 }}
                        onClick={() => setWpMaterial(m.id)}
                      >
                        <span>{m.label}</span>
                        <span className="mono" style={{ fontSize: 9, opacity: 0.8 }}>
                          {m.tag}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 2 }}>
                    {lang === "th"
                      ? "* เซ็นเซอร์ Inductive PNP จะตรวจจับเฉพาะอลูมิเนียมและเหล็กเท่านั้น"
                      : "* Inductive PNP sensors only trigger on Aluminum or Steel."}
                  </div>
                </div>

                <div className="form-field">
                  <label>{lang === "th" ? "ขนาดชิ้นงาน กว้าง / สูง / ลึก (mm)" : "Dimensions W / H / D (mm)"}</label>
                  <div className="vec3-grid">
                    <input
                      className="eng-input mono"
                      type="number"
                      min={100}
                      max={450}
                      step={20}
                      value={wpWidthMm}
                      onChange={(e) => setWpWidthMm(Math.max(100, Math.min(450, Number(e.target.value) || 280)))}
                    />
                    <input
                      className="eng-input mono"
                      type="number"
                      min={60}
                      max={350}
                      step={20}
                      value={wpHeightMm}
                      onChange={(e) => setWpHeightMm(Math.max(60, Math.min(350, Number(e.target.value) || 180)))}
                    />
                    <input
                      className="eng-input mono"
                      type="number"
                      min={100}
                      max={450}
                      step={20}
                      value={wpDepthMm}
                      onChange={(e) => setWpDepthMm(Math.max(100, Math.min(450, Number(e.target.value) || 280)))}
                    />
                  </div>
                </div>

                <div className="form-field">
                  <label>{lang === "th" ? "เมื่อวิ่งสุดสายพานให้ทำอะไร" : "End-of-Conveyor Behavior"}</label>
                  <div className="btn-pair">
                    <button
                      className={`eng-btn sm ${endBehavior === "despawn" ? "primary" : ""}`}
                      onClick={() => setEndBehavior("despawn")}
                    >
                      {lang === "th" ? "หายไปเอง" : "Auto Despawn"}
                    </button>
                    <button
                      className={`eng-btn sm ${endBehavior === "hold" ? "primary" : ""}`}
                      onClick={() => setEndBehavior("hold")}
                    >
                      {lang === "th" ? "หยุดรอปลายทาง" : "Hold / Queue"}
                    </button>
                  </div>
                </div>

                <div className="form-field">
                  <label>{lang === "th" ? "จำนวนชิ้นงานเป้าหมาย (Batch Qty)" : "Batch Target Qty (0 = Manual)"}</label>
                  <div className="input-row">
                    <input
                      className="eng-input mono"
                      type="number"
                      min={0}
                      max={99}
                      value={targetQty}
                      onChange={(e) => setTargetQty(Math.max(0, Math.min(99, Number(e.target.value) || 0)))}
                    />
                    <button className="eng-btn sm primary" onClick={handleSpawnOne}>
                      +1 Part
                    </button>
                  </div>
                </div>

                <div className="coupling-box">
                  <label className="form-checkbox-row" style={{ fontSize: 11, fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={strictPhysics}
                      onChange={(e) => setStrictPhysics(e.target.checked)}
                    />
                    <span>
                      {lang === "th"
                        ? "Strict Physics (ต้องต่อมอเตอร์+พูลเลย์)"
                        : "Strict Physics (Require Motor+Belt)"}
                    </span>
                  </label>
                  <div style={{ fontSize: 10, color: "var(--text-muted)" }}>
                    {lang === "th"
                      ? "เมื่อเปิดไว้ สายพานจะไม่หมุนจนกว่าจะเชื่อมมอเตอร์และสายพานส่งกำลังครบชุด"
                      : "Conveyor stays stopped until linked to both a Motor and Drive Belt."}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: LASER JOB SETUP */}
            {inspectorTab === "laser" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="form-field">
                  <label>{lang === "th" ? "โหมดการยิงเลเซอร์" : "Laser Tracking Mode"}</label>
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
                  <span>{lang === "th" ? "รอสัญญาณ Tag (LASER.ENABLE)" : "Require PLC Tag (LASER.ENABLE)"}</span>
                </label>

                <div className="form-field">
                  <label>{lang === "th" ? "ลายเลเซอร์สำเร็จรูป" : "Laser Pattern Preset"}</label>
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
                      {lang === "th"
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

                <button
                  className="eng-btn sm"
                  onClick={() => {
                    setLaserOffsetX(0);
                    setLaserOffsetY(0);
                    setPatternSizeMm(140);
                  }}
                >
                  Center Target (0, 0 mm)
                </button>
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
    </div>
  );
}
