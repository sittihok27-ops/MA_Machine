import { type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";

export interface SceneObjectItem {
  id: string;
  type: string;
  name: string;
  position: [number, number, number];
  rotationY: number;
  scale: [number, number, number];
  bindTag: string;
}

export interface StudioTagRef {
  id: string;
  name: string;
  data_type: string;
  value: boolean | number | string | null;
}

interface Machine3DStudioProps {
  apiBase: string;
  projectName: string;
  theme: "light" | "dark";
  tags: StudioTagRef[];
  onLog: (level: "info" | "ok" | "cmd" | "alm", message: string) => void;
}

type StudioMode = "edit" | "simulate";
type GizmoMode = "translate" | "rotate" | "scale";
type LaserMode = "stop_mark" | "fly_track";
type PatternPreset = "square" | "circle" | "cross" | "zigzag" | "custom";
type InspectorTab = "object" | "laser";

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
}

interface ActiveWorkpiece {
  id: number;
  mesh: THREE.Mesh;
  sideMat: THREE.MeshStandardMaterial;
  topMat: THREE.MeshStandardMaterial;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  u: number;
  state: "travel_in" | "marking" | "travel_out";
  markProgress: number;
  lastPx: number | null;
  lastPy: number | null;
  hitOob: boolean;
}

interface PartBlueprint {
  type: string;
  label: string;
  defaultName: string;
  defaultPos: [number, number, number];
  defaultScale: [number, number, number];
  defaultTag: string;
}

const BOX_SIZE_M = 0.28;
const BOX_HEIGHT_M = 0.2;
const BOX_SIZE_MM = 280;
const HALF_BOX_MM = BOX_SIZE_MM / 2;
const GANTRY_LIMIT_X = 0.42;
const GANTRY_LIMIT_Z = 0.4;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

const PART_CATALOG: PartBlueprint[] = [
  {
    type: "conveyor",
    label: "Conveyor",
    defaultName: "Belt Conveyor",
    defaultPos: [0, 0, 0],
    defaultScale: [4.8, 1, 1],
    defaultTag: "CONV.SPEED_HZ",
  },
  {
    type: "motor",
    label: "Motor",
    defaultName: "Drive Motor",
    defaultPos: [-2.1, 0.45, 0.92],
    defaultScale: [1, 1, 1],
    defaultTag: "MOTOR.TEMP_C",
  },
  {
    type: "vision_arch",
    label: "Vision Cam",
    defaultName: "AI Vision Station",
    defaultPos: [-0.65, 0, 0],
    defaultScale: [1, 1, 1],
    defaultTag: "QC.OK_COUNT",
  },
  {
    type: "laser_head",
    label: "Laser Unit",
    defaultName: "2-Axis Laser Station",
    defaultPos: [0.85, 0, 0],
    defaultScale: [1, 1, 1],
    defaultTag: "LASER.ENABLE",
  },
  {
    type: "pusher",
    label: "Pusher",
    defaultName: "Reject Pusher",
    defaultPos: [1.9, 0.72, -0.78],
    defaultScale: [1, 1, 1],
    defaultTag: "ALM.OVERHEAT",
  },
  {
    type: "frame_block",
    label: "Alu Frame",
    defaultName: "Aluminum Structure",
    defaultPos: [0, 0.5, -1.6],
    defaultScale: [1.2, 1.0, 0.8],
    defaultTag: "",
  },
  {
    type: "safety_guard",
    label: "Safety Guard",
    defaultName: "Safety Guard Panel",
    defaultPos: [0, 0, 1.35],
    defaultScale: [2.2, 1.6, 1],
    defaultTag: "",
  },
  {
    type: "control_box",
    label: "PLC Cabinet",
    defaultName: "Control Cabinet",
    defaultPos: [-2.8, 0, -1.3],
    defaultScale: [1, 1, 1],
    defaultTag: "SYS.RUN_CMD",
  },
  {
    type: "sensor_post",
    label: "Sensor",
    defaultName: "Photoelectric Sensor",
    defaultPos: [0.2, 0, 0.65],
    defaultScale: [1, 1, 1],
    defaultTag: "SYS.RUN_CMD",
  },
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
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
  // zigzag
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

function createWorkpiece(id: number): ActiveWorkpiece {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;

  // Cardboard / aluminum plate top texture with subtle alignment frame
  ctx.fillStyle = "#cda069";
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = "#9d7443";
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 250, 250);
  ctx.strokeStyle = "rgba(80, 56, 30, 0.25)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(128, 12);
  ctx.lineTo(128, 244);
  ctx.moveTo(12, 128);
  ctx.lineTo(244, 128);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sideMat = new THREE.MeshStandardMaterial({ color: 0xb9854c, roughness: 0.7 });
  const topMat = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.65 });
  const geo = new THREE.BoxGeometry(BOX_SIZE_M, BOX_HEIGHT_M, BOX_SIZE_M);
  const mesh = new THREE.Mesh(geo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);

  return {
    id,
    mesh,
    sideMat,
    topMat,
    canvas,
    ctx,
    texture,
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

function buildPartGroup(item: SceneObjectItem): THREE.Group {
  const group = new THREE.Group();
  group.userData.sceneObjId = item.id;
  group.userData.partType = item.type;

  const steelMat = new THREE.MeshStandardMaterial({ color: 0x6b7785, metalness: 0.45, roughness: 0.45 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x2c333d, metalness: 0.4, roughness: 0.55 });
  const aluMat = new THREE.MeshStandardMaterial({ color: 0xb8c1cc, metalness: 0.5, roughness: 0.35 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x1d5b9b, metalness: 0.25, roughness: 0.45 });
  const hazardMat = new THREE.MeshStandardMaterial({ color: 0xd9722b, metalness: 0.2, roughness: 0.5 });

  if (item.type === "conveyor") {
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1, 0.12, 0.86), darkMetalMat);
    bed.position.set(0, 0.72, 0);
    group.add(bed);

    const railL = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.16, 0.06), aluMat);
    railL.position.set(0, 0.74, 0.45);
    group.add(railL);

    const railR = railL.clone();
    railR.position.z = -0.45;
    group.add(railR);

    const legGeo = new THREE.BoxGeometry(0.06, 0.72, 0.06);
    const legPositions: [number, number][] = [
      [-0.44, 0.4],
      [-0.44, -0.4],
      [0.44, 0.4],
      [0.44, -0.4],
    ];
    for (const [lx, lz] of legPositions) {
      const leg = new THREE.Mesh(legGeo, steelMat);
      leg.position.set(lx, 0.36, lz);
      group.add(leg);
    }

    const beltSlatGroup = new THREE.Group();
    const slatMat = new THREE.MeshStandardMaterial({ color: 0x454f5b, roughness: 0.85 });
    for (let i = 0; i < 12; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.014, 0.78), slatMat);
      slat.position.set(-0.46 + i * 0.084, 0.785, 0);
      beltSlatGroup.add(slat);
    }
    group.add(beltSlatGroup);
    group.userData.beltSlatGroup = beltSlatGroup;
  } else if (item.type === "motor") {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.1, 0.46), darkMetalMat);
    base.position.set(0, 0.05, 0);
    group.add(base);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x2f5f8f,
      metalness: 0.5,
      roughness: 0.4,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.6,
    });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.52, 20), bodyMat);
    body.rotation.z = Math.PI / 2;
    body.position.set(0, 0.3, 0);
    group.add(body);
    group.userData.motorBodyMat = bodyMat;

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.24, 14), aluMat);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.set(0, 0.3, -0.3);
    group.add(shaft);

    const fan = new THREE.Group();
    fan.position.set(0.28, 0.3, 0);
    const blade1 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.32, 0.06), hazardMat);
    const blade2 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, 0.32), hazardMat);
    fan.add(blade1, blade2);
    group.add(fan);
    group.userData.motorFan = fan;
  } else if (item.type === "vision_arch") {
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.75, 0.08), aluMat);
    postL.position.set(0, 0.875, 0.58);
    const postR = postL.clone();
    postR.position.z = -0.58;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 1.24), aluMat);
    beam.position.set(0, 1.72, 0);
    group.add(postL, postR, beam);

    const cam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.18), darkMetalMat);
    cam.position.set(0, 1.56, 0);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 16), steelMat);
    lens.position.set(0, 1.41, 0);
    group.add(cam, lens);

    const ledMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x22c55e,
      emissiveIntensity: 0.35,
    });
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.04, 0.2), ledMat);
    led.position.set(0, 1.68, 0);
    group.add(led);
    group.userData.visionLedMat = ledMat;

    const fovCone = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 0.62, 4),
      new THREE.MeshBasicMaterial({ color: 0x3c82c7, transparent: true, opacity: 0.14, depthWrite: false })
    );
    fovCone.position.set(0, 1.08, 0);
    fovCone.rotation.y = Math.PI / 4;
    group.add(fovCone);
  } else if (item.type === "laser_head") {
    // 4-Post 2-Axis X-Y Gantry Frame
    const postGeo = new THREE.BoxGeometry(0.07, 1.85, 0.07);
    const posts: [number, number][] = [
      [-0.48, 0.58],
      [0.48, 0.58],
      [-0.48, -0.58],
      [0.48, -0.58],
    ];
    for (const [px, pz] of posts) {
      const p = new THREE.Mesh(postGeo, steelMat);
      p.position.set(px, 0.925, pz);
      group.add(p);
    }

    // Two X-axis linear rails
    const xRailF = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.07, 0.07), aluMat);
    xRailF.position.set(0, 1.82, 0.58);
    const xRailB = xRailF.clone();
    xRailB.position.z = -0.58;
    group.add(xRailF, xRailB);

    // Moving X-Axis Bridge
    const carriageX = new THREE.Group();
    const zBeam = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 1.24), darkMetalMat);
    zBeam.position.set(0, 1.74, 0);
    const sliderF = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.1), hazardMat);
    sliderF.position.set(0, 1.82, 0.58);
    const sliderB = sliderF.clone();
    sliderB.position.z = -0.58;
    carriageX.add(zBeam, sliderF, sliderB);

    // Moving Z-Axis Laser Head Carriage
    const carriageZ = new THREE.Group();
    const headBody = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.3, 0.22), accentMat);
    headBody.position.set(0, 1.56, 0);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.068, 0.14, 16), darkMetalMat);
    nozzle.position.set(0, 1.35, 0);
    carriageZ.add(headBody, nozzle);

    // Dynamic Laser Beam (unit height = 1, scaled live from nozzle y=1.28 to hit target)
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xff2d20,
      transparent: true,
      opacity: 0.9,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 1, 10), beamMat);
    beam.position.set(0, 1.13, 0);
    beam.scale.y = 0.3;
    beam.visible = false;
    carriageZ.add(beam);

    // Glowing Burn Spark Dot
    const spark = new THREE.Mesh(
      new THREE.SphereGeometry(0.026, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xffc83d })
    );
    spark.position.set(0, 0.99, 0);
    spark.visible = false;
    carriageZ.add(spark);

    carriageX.add(carriageZ);
    group.add(carriageX);

    group.userData.laserCarriageX = carriageX;
    group.userData.laserCarriageZ = carriageZ;
    group.userData.laserBeam = beam;
    group.userData.laserSpark = spark;
  } else if (item.type === "pusher") {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.55), aluMat);
    body.position.set(0, 0.11, -0.15);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.06), darkMetalMat);
    cap.position.set(0, 0.11, 0.14);
    group.add(body, cap);

    const piston = new THREE.Group();
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 12), steelMat);
    rod.rotation.x = Math.PI / 2;
    rod.position.set(0, 0.11, 0.34);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.04), hazardMat);
    plate.position.set(0, 0.11, 0.62);
    piston.add(rod, plate);
    group.add(piston);
    group.userData.pistonGroup = piston;
  } else if (item.type === "frame_block") {
    const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), aluMat);
    cube.position.set(0, 0.5, 0);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
      new THREE.LineBasicMaterial({ color: 0x3b4450 })
    );
    edges.position.set(0, 0.5, 0);
    group.add(cube, edges);
  } else if (item.type === "safety_guard") {
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 0.03),
      new THREE.MeshStandardMaterial({
        color: 0x94b8d7,
        transparent: true,
        opacity: 0.32,
        roughness: 0.15,
      })
    );
    glass.position.set(0, 0.5, 0);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.05, 0.06), hazardMat);
    topBar.position.set(0, 1.0, 0);
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.06, 0.06), darkMetalMat);
    botBar.position.set(0, 0.03, 0);
    group.add(glass, topBar, botBar);
  } else if (item.type === "control_box") {
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.55, 0.52), steelMat);
    cab.position.set(0, 0.775, 0);
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.66, 1.44, 0.02), aluMat);
    door.position.set(0, 0.775, 0.265);
    const hmi = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.26, 0.03), darkMetalMat);
    hmi.position.set(0, 1.18, 0.275);
    group.add(cab, door, hmi);

    const towerPost = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.24, 10), darkMetalMat);
    towerPost.position.set(0.22, 1.67, 0);
    const runMat = new THREE.MeshStandardMaterial({ color: 0x1b7a38, emissive: 0x1b7a38, emissiveIntensity: 0.2 });
    const almMat = new THREE.MeshStandardMaterial({ color: 0xc42b2b, emissive: 0xc42b2b, emissiveIntensity: 0.1 });
    const runLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 14), runMat);
    runLamp.position.set(0.22, 1.82, 0);
    const almLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 14), almMat);
    almLamp.position.set(0.22, 1.93, 0);
    group.add(towerPost, runLamp, almLamp);
    group.userData.runLampMat = runMat;
    group.userData.almLampMat = almMat;
  } else {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.95, 12), aluMat);
    pole.position.set(0, 0.475, 0);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.04, 14), darkMetalMat);
    foot.position.set(0, 0.02, 0);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.12), hazardMat);
    head.position.set(0, 0.88, 0);
    group.add(pole, foot, head);
  }

  return group;
}

export default function Machine3DStudio({
  apiBase,
  projectName,
  theme,
  tags,
  onLog,
}: Machine3DStudioProps) {
  const [objects, setObjects] = useState<SceneObjectItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [studioMode, setStudioMode] = useState<StudioMode>("edit");
  const [simPlaying, setSimPlaying] = useState<boolean>(false);
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>("translate");
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("object");
  const [dirty, setDirty] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  /* Batch & Laser Job Configuration */
  const [targetQty, setTargetQty] = useState<number>(5);
  const [laserMode, setLaserMode] = useState<LaserMode>("stop_mark");
  const [gateByTag, setGateByTag] = useState<boolean>(false);
  const [patternPreset, setPatternPreset] = useState<PatternPreset>("square");
  const [patternSizeMm, setPatternSizeMm] = useState<number>(140);
  const [laserOffsetX, setLaserOffsetX] = useState<number>(0);
  const [laserOffsetY, setLaserOffsetY] = useState<number>(0);
  const [customRawPoints, setCustomRawPoints] = useState<PathPoint[]>([]);
  const [isDrawingPad, setIsDrawingPad] = useState<boolean>(false);

  const [simStats, setSimStats] = useState<SimStats>({
    spawned: 0,
    marked: 0,
    done: 0,
    oobCount: 0,
    phase: "EDIT IDLE",
  });

  /* Compute active laser path in millimeters relative to box top center */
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
    () => activePathMm.some((p) => Math.abs(p.x) > HALF_BOX_MM - 4 || Math.abs(p.y) > HALF_BOX_MM - 4),
    [activePathMm]
  );

  /* Three.js Refs */
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orbitRef = useRef<OrbitControls | null>(null);
  const transformRef = useRef<TransformControls | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const meshMapRef = useRef(new Map<string, THREE.Group>());
  const workpieceRootRef = useRef<THREE.Group | null>(null);
  const workpiecesRef = useRef<ActiveWorkpiece[]>([]);
  const wpIdCounterRef = useRef<number>(1);
  const isDraggingGizmoRef = useRef<boolean>(false);

  const tagsRef = useRef<StudioTagRef[]>(tags);
  const objectsRef = useRef<SceneObjectItem[]>(objects);
  const simConfigRef = useRef({
    studioMode,
    simPlaying,
    targetQty,
    laserMode,
    gateByTag,
    activePathMm,
  });
  const simCountersRef = useRef<SimStats>({
    spawned: 0,
    marked: 0,
    done: 0,
    oobCount: 0,
    phase: "EDIT IDLE",
  });
  const pendingManualSpawnRef = useRef<number>(0);
  const resetSimFlagRef = useRef<boolean>(false);

  tagsRef.current = tags;
  objectsRef.current = objects;
  simConfigRef.current = {
    studioMode,
    simPlaying,
    targetQty,
    laserMode,
    gateByTag,
    activePathMm,
  };

  const selectedObj = objects.find((o) => o.id === selectedId) ?? null;

  /* Load scene layout from .ma SQLite */
  useEffect(() => {
    fetch(`${apiBase}/api/scene`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.objects)) {
          setObjects(data.objects);
          if (data.objects.length > 0) setSelectedId(data.objects[0].id);
        }
      })
      .catch(() => {
        onLog("alm", "Failed to load 3D scene from Core Engine.");
      });
  }, [apiBase]);

  /* Initialize Three.js Viewport */
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const wpRoot = new THREE.Group();
    scene.add(wpRoot);
    workpieceRootRef.current = wpRoot;

    const camera = new THREE.PerspectiveCamera(
      45,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      120
    );
    camera.position.set(5.4, 4.2, 5.8);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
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
    transform.setSize(0.8);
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

    tcCompat.addEventListener("dragging-changed", (event) => {
      const active = Boolean(event.value);
      isDraggingGizmoRef.current = active;
      orbit.enabled = !active;

      if (!active && transform.object) {
        const obj = transform.object;
        const id = obj.userData.sceneObjId as string | undefined;
        if (id) {
          setObjects((prev) =>
            prev.map((item) =>
              item.id === id
                ? {
                    ...item,
                    position: [round2(obj.position.x), round2(obj.position.y), round2(obj.position.z)],
                    rotationY: round2((obj.rotation.y * 180) / Math.PI),
                    scale: [
                      Math.max(0.1, round2(obj.scale.x)),
                      Math.max(0.1, round2(obj.scale.y)),
                      Math.max(0.1, round2(obj.scale.z)),
                    ],
                  }
                : item
            )
          );
          setDirty(true);
        }
      }
    });

    // Raycaster for picking 3D parts (Edit mode)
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
      if (simConfigRef.current.studioMode !== "edit") return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;

      const rect = renderer.domElement.getBoundingClientRect();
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
      const w = Math.max(100, container.clientWidth);
      const h = Math.max(100, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    const clearAllWorkpieces = () => {
      const root = workpieceRootRef.current;
      if (root) {
        for (const wp of workpiecesRef.current) {
          disposeWorkpiece(wp, root);
        }
      }
      workpiecesRef.current = [];
      simCountersRef.current = {
        spawned: 0,
        marked: 0,
        done: 0,
        oobCount: 0,
        phase: simConfigRef.current.studioMode === "edit" ? "EDIT IDLE" : "READY",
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
      const sysRun = Boolean(tagMap.get("SYS.RUN_CMD"));
      const globalSpeed = Number(tagMap.get("CONV.SPEED_HZ") ?? 30);
      const globalOverheat = Boolean(tagMap.get("ALM.OVERHEAT"));

      if (resetSimFlagRef.current) {
        resetSimFlagRef.current = false;
        clearAllWorkpieces();
      }

      const convItem = objectsRef.current.find((o) => o.type === "conveyor") ?? null;
      const laserItem = objectsRef.current.find((o) => o.type === "laser_head") ?? null;
      const convGrp = convItem ? meshMapRef.current.get(convItem.id) ?? null : null;
      const laserGrp = laserItem ? meshMapRef.current.get(laserItem.id) ?? null : null;

      /* Helper to reset laser gantry smoothly to home when idle */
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
        // Complete standstill in EDIT mode so user can build cleanly
        parkLaserHome();
        if (workpiecesRef.current.length > 0) {
          clearAllWorkpieces();
        }
        orbit.update();
        renderer.render(scene, camera);
        return;
      }

      /* SIMULATE MODE */
      let beltStoppedForMark = false;
      let activePhase = cfg.simPlaying ? "RUNNING" : "PAUSED";
      let laserFiredThisFrame = false;

      if (convItem && convGrp) {
        const beltLen = Math.max(1.2, convItem.scale[0]);
        const halfLen = beltLen / 2;
        const entryU = -halfLen + 0.22;
        const exitU = halfLen - 0.16;
        const convRotRad = (convItem.rotationY * Math.PI) / 180;
        const convPos = new THREE.Vector3(convItem.position[0], convItem.position[1], convItem.position[2]);
        const beltTopY = convItem.position[1] + 0.785 * convItem.scale[1];

        const boundConvVal = convItem.bindTag ? tagMap.get(convItem.bindTag) : undefined;
        const convHz = typeof boundConvVal === "number" ? boundConvVal : globalSpeed;
        const beltSpeedMps = Math.max(0.05, convHz * 0.025);

        // Compute Laser station position along conveyor axis (u)
        let laserStationU = 0;
        if (laserItem) {
          const relLaser = new THREE.Vector3(
            laserItem.position[0] - convPos.x,
            0,
            laserItem.position[2] - convPos.z
          ).applyAxisAngle(Y_AXIS, -convRotRad);
          laserStationU = relLaser.x;
        }

        // Handle Manual Spawn (+ Spawn 1) or Auto Batch Spawner
        const minExistingU =
          workpiecesRef.current.length > 0
            ? Math.min(...workpiecesRef.current.map((w) => w.u))
            : Infinity;
        const entryClear = minExistingU > entryU + 0.62;

        const wantManual = pendingManualSpawnRef.current > 0;
        const wantAuto =
          cfg.simPlaying &&
          simCountersRef.current.spawned < cfg.targetQty &&
          entryClear;

        if ((wantManual || wantAuto) && workpieceRootRef.current) {
          if (wantManual) pendingManualSpawnRef.current -= 1;
          const wp = createWorkpiece(wpIdCounterRef.current++);
          wp.u = entryU;
          workpieceRootRef.current.add(wp.mesh);
          workpiecesRef.current.push(wp);
          simCountersRef.current.spawned += 1;
        }

        // Check if any workpiece is currently in Stop-and-Mark state
        if (cfg.simPlaying && cfg.laserMode === "stop_mark") {
          for (const wp of workpiecesRef.current) {
            if (wp.state === "marking") {
              beltStoppedForMark = true;
              break;
            }
          }
        }

        const laserTagAllowed =
          !cfg.gateByTag ||
          !laserItem?.bindTag ||
          Boolean(tagMap.get(laserItem.bindTag));

        // Update all active workpieces
        const finishedIds = new Set<number>();

        for (const wp of workpiecesRef.current) {
          if (cfg.simPlaying) {
            if (wp.state === "travel_in") {
              if (!beltStoppedForMark) {
                wp.u += beltSpeedMps * dt;
              }
              const triggerU =
                cfg.laserMode === "stop_mark"
                  ? laserStationU
                  : laserStationU - 0.34;
              if (laserItem && wp.u >= triggerU) {
                if (cfg.laserMode === "stop_mark") {
                  wp.u = laserStationU;
                  beltStoppedForMark = true;
                }
                wp.state = "marking";
                wp.markProgress = 0;
                wp.lastPx = null;
                wp.lastPy = null;
              }
            } else if (wp.state === "marking") {
              if (cfg.laserMode === "fly_track") {
                wp.u += beltSpeedMps * dt;
              }
              if (laserTagAllowed && cfg.activePathMm.length > 0) {
                activePhase =
                  cfg.laserMode === "stop_mark"
                    ? "MARKING (BELT HALTED)"
                    : "FLY-TRACKING LASER";
                wp.markProgress = Math.min(1, wp.markProgress + dt * 0.52);

                // World position of box top center
                const boxWorldCenter = new THREE.Vector3(wp.u, beltTopY + BOX_HEIGHT_M, 0)
                  .applyAxisAngle(Y_AXIS, convRotRad)
                  .add(convPos);

                // Target pattern point in meters (box local X = along belt, Z = across belt)
                const sample = samplePathAt(cfg.activePathMm, wp.markProgress);
                const targetWorld = new THREE.Vector3(
                  wp.u + sample.x / 1000,
                  beltTopY + BOX_HEIGHT_M,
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

                  // Convert actual clamped gantry laser spot back to world -> box top canvas!
                  const actualWorldHit = laserGrp.localToWorld(
                    new THREE.Vector3(clampedX, hitLocalY, clampedZ)
                  );
                  const relToBox = actualWorldHit
                    .clone()
                    .sub(boxWorldCenter)
                    .applyAxisAngle(Y_AXIS, -convRotRad);

                  const px = ((relToBox.x / BOX_SIZE_M) + 0.5) * 256;
                  const py = ((relToBox.z / BOX_SIZE_M) + 0.5) * 256;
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
                      wp.ctx.strokeStyle = "#1c120b";
                      wp.ctx.fillStyle = "#1c120b";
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
            } else {
              // travel_out
              if (!beltStoppedForMark) {
                wp.u += beltSpeedMps * dt;
              }
            }
          }

          // Update workpiece 3D mesh transform
          const wpWorldPos = new THREE.Vector3(wp.u, beltTopY + BOX_HEIGHT_M / 2, 0)
            .applyAxisAngle(Y_AXIS, convRotRad)
            .add(convPos);
          wp.mesh.position.copy(wpWorldPos);
          wp.mesh.rotation.y = convRotRad;

          if (wp.u >= exitU) {
            finishedIds.add(wp.id);
          }
        }

        // Remove completed workpieces
        if (finishedIds.size > 0 && workpieceRootRef.current) {
          const remaining: ActiveWorkpiece[] = [];
          for (const wp of workpiecesRef.current) {
            if (finishedIds.has(wp.id)) {
              disposeWorkpiece(wp, workpieceRootRef.current);
              simCountersRef.current.done += 1;
            } else {
              remaining.push(wp);
            }
          }
          workpiecesRef.current = remaining;
        }

        // Scroll conveyor belt slats only when running and not halted for Stop-and-Mark
        const beltMoving = cfg.simPlaying && !beltStoppedForMark && workpiecesRef.current.length > 0;
        const slats = convGrp.userData.beltSlatGroup as THREE.Group | undefined;
        if (slats && beltMoving) {
          const slatDelta = (beltSpeedMps / beltLen) * dt;
          for (const slat of slats.children) {
            slat.position.x += slatDelta;
            if (slat.position.x > 0.48) slat.position.x -= 0.96;
          }
        }

        if (
          cfg.simPlaying &&
          simCountersRef.current.spawned >= cfg.targetQty &&
          workpiecesRef.current.length === 0
        ) {
          activePhase = "BATCH COMPLETE";
        }
      }

      if (!laserFiredThisFrame) {
        parkLaserHome();
      }

      // Animate auxiliary equipment (Motor, Vision LED, Pusher, Control Cabinet)
      for (const item of objectsRef.current) {
        const grp = meshMapRef.current.get(item.id);
        if (!grp) continue;
        const boundVal = item.bindTag ? tagMap.get(item.bindTag) : undefined;

        if (item.type === "motor") {
          const temp = typeof boundVal === "number" ? boundVal : Number(tagMap.get("MOTOR.TEMP_C") ?? 30);
          const bodyMat = grp.userData.motorBodyMat as THREE.MeshStandardMaterial | undefined;
          if (bodyMat) {
            if (temp >= 75) bodyMat.emissive.setHex(0xd93838);
            else if (temp >= 60) bodyMat.emissive.setHex(0xb87314);
            else bodyMat.emissive.setHex(0x000000);
          }
          const fan = grp.userData.motorFan as THREE.Group | undefined;
          if (fan && cfg.simPlaying && !beltStoppedForMark && workpiecesRef.current.length > 0) {
            fan.rotation.x += dt * globalSpeed * 0.35;
          }
        } else if (item.type === "pusher") {
          const piston = grp.userData.pistonGroup as THREE.Group | undefined;
          if (piston) {
            const targetZ = Boolean(boundVal) ? 0.36 : 0.0;
            piston.position.z += (targetZ - piston.position.z) * Math.min(1, dt * 12);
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
      if (now - lastUiSync > 120) {
        lastUiSync = now;
        setSimStats({ ...simCountersRef.current });
      }

      orbit.update();
      renderer.render(scene, camera);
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
  }, []);

  /* Sync Viewport Background & Grid with Light / Dark Theme */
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
      if (!isDraggingGizmoRef.current || transform?.object !== grp) {
        grp.position.set(item.position[0], item.position[1], item.position[2]);
        grp.rotation.y = (item.rotationY * Math.PI) / 180;
        grp.scale.set(item.scale[0], item.scale[1], item.scale[2]);
      }
    }
  }, [objects]);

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

  /* Gizmo Mode & Snap Settings */
  useEffect(() => {
    const transform = transformRef.current;
    if (!transform) return;
    transform.setMode(gizmoMode);
    transform.setTranslationSnap(snapEnabled ? 0.1 : null);
    transform.setRotationSnap(snapEnabled ? THREE.MathUtils.degToRad(15) : null);
    transform.setScaleSnap(snapEnabled ? 0.1 : null);
  }, [gizmoMode, snapEnabled]);

  /* Keyboard Shortcuts (Edit Mode Only) */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (studioMode !== "edit") return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;

      const key = e.key.toLowerCase();
      if (key === "w") setGizmoMode("translate");
      else if (key === "e") setGizmoMode("rotate");
      else if (key === "r") setGizmoMode("scale");
      else if (e.key === "Delete" && selectedId) {
        setObjects((prev) => prev.filter((o) => o.id !== selectedId));
        setSelectedId(null);
        setDirty(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [studioMode, selectedId]);

  /* Mode Switching Handlers */
  const enterEditMode = () => {
    setStudioMode("edit");
    setSimPlaying(false);
    resetSimFlagRef.current = true;
    onLog("info", "3D Studio switched to EDIT mode (Machine paused).");
  };

  const enterSimulateMode = () => {
    setStudioMode("simulate");
    setInspectorTab("laser");
    resetSimFlagRef.current = true;
    setSimPlaying(true);
    onLog("ok", `3D SIMULATION STARTED: Target Batch = ${targetQty} pcs (${laserMode})`);
  };

  const handleResetSim = () => {
    resetSimFlagRef.current = true;
    setSimPlaying(false);
    onLog("info", "3D Simulation reset. All workpieces cleared.");
  };

  const handleSpawnOne = () => {
    if (studioMode !== "simulate") {
      setStudioMode("simulate");
      setInspectorTab("laser");
    }
    setSimPlaying(true);
    pendingManualSpawnRef.current += 1;
    onLog("cmd", "3D SIM: Manual +1 workpiece spawned.");
  };

  /* 2D Interactive Laser Pattern Pad Handlers */
  const padEventToMm = (e: ReactPointerEvent<SVGSVGElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const xMm = Math.max(-HALF_BOX_MM, Math.min(HALF_BOX_MM, (nx - 0.5) * BOX_SIZE_MM));
    const yMm = Math.max(-HALF_BOX_MM, Math.min(HALF_BOX_MM, (ny - 0.5) * BOX_SIZE_MM));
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

  const onPadUp = () => {
    setIsDrawingPad(false);
  };

  /* Builder Actions */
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
    };
    setObjects((prev) => [...prev, next]);
    setSelectedId(id);
    setInspectorTab("object");
    setDirty(true);
    onLog("info", `3D PART ADDED: ${next.name} (${bp.type})`);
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
    setObjects((prev) => [...prev, copy]);
    setSelectedId(id);
    setDirty(true);
  };

  const deleteSelected = () => {
    if (!selectedObj) return;
    setObjects((prev) => prev.filter((o) => o.id !== selectedObj.id));
    setSelectedId(null);
    setDirty(true);
    onLog("cmd", `3D PART REMOVED: ${selectedObj.name}`);
  };

  const updateSelected = (patch: Partial<SceneObjectItem>) => {
    if (!selectedId) return;
    setObjects((prev) => prev.map((o) => (o.id === selectedId ? { ...o, ...patch } : o)));
    setDirty(true);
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

  const saveSceneToProject = async () => {
    setSaving(true);
    try {
      const res = await fetch(`${apiBase}/api/scene`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objects }),
      });
      if (!res.ok) throw new Error("Save failed");
      setDirty(false);
      onLog("ok", `3D LAYOUT SAVED: ${objects.length} objects written to ${projectName}`);
    } catch {
      onLog("alm", "3D SAVE ERROR: Cannot save layout to Core Engine.");
    } finally {
      setSaving(false);
    }
  };

  const resetDefaultScene = async () => {
    if (!window.confirm("รีเซ็ตผังเครื่องจักร 3D กลับเป็นค่าเริ่มต้นใช่ไหม?")) return;
    try {
      const res = await fetch(`${apiBase}/api/scene/reset`, { method: "POST" });
      const data = await res.json();
      if (Array.isArray(data?.objects)) {
        setObjects(data.objects);
        setSelectedId(data.objects[0]?.id ?? null);
        setDirty(false);
        onLog("info", "3D layout reset to default Line01 station.");
      }
    } catch {
      onLog("alm", "Failed to reset 3D scene.");
    }
  };

  /* Build SVG path string for the 2D Laser Pattern Pad (180x180) */
  const padSvgPath = useMemo(() => {
    const segs: string[] = [];
    activePathMm.forEach((p, idx) => {
      const sx = ((p.x + HALF_BOX_MM) / BOX_SIZE_MM) * 180;
      const sy = ((p.y + HALF_BOX_MM) / BOX_SIZE_MM) * 180;
      segs.push(`${idx === 0 || p.penUp ? "M" : "L"}${sx.toFixed(1)},${sy.toFixed(1)}`);
    });
    return segs.join(" ");
  }, [activePathMm]);

  const targetDotX = ((laserOffsetX + HALF_BOX_MM) / BOX_SIZE_MM) * 180;
  const targetDotY = ((laserOffsetY + HALF_BOX_MM) / BOX_SIZE_MM) * 180;

  return (
    <div className="studio3d-shell">
      {/* Row 1: Mode Switch (EDIT / SIMULATE) + Tools + Save */}
      <div className="subbar">
        <div className="subbar-group">
          <div className="mode-switch">
            <button
              className={`eng-btn sm ${studioMode === "edit" ? "primary" : ""}`}
              onClick={enterEditMode}
            >
              EDIT LAYOUT
            </button>
            <button
              className={`eng-btn sm ${studioMode === "simulate" ? "run-active" : ""}`}
              onClick={enterSimulateMode}
            >
              SIMULATE
            </button>
          </div>

          {studioMode === "edit" ? (
            <>
              <span style={{ color: "var(--border)" }}>|</span>
              <button
                className={`eng-btn sm ${gizmoMode === "translate" ? "primary" : ""}`}
                onClick={() => setGizmoMode("translate")}
                title="Move (W)"
              >
                Move (W)
              </button>
              <button
                className={`eng-btn sm ${gizmoMode === "rotate" ? "primary" : ""}`}
                onClick={() => setGizmoMode("rotate")}
                title="Rotate (E)"
              >
                Rotate (E)
              </button>
              <button
                className={`eng-btn sm ${gizmoMode === "scale" ? "primary" : ""}`}
                onClick={() => setGizmoMode("scale")}
                title="Scale (R)"
              >
                Scale (R)
              </button>
              <button
                className={`eng-btn sm ${snapEnabled ? "primary" : ""}`}
                onClick={() => setSnapEnabled((s) => !s)}
              >
                Snap 0.1m
              </button>
            </>
          ) : (
            <>
              <span style={{ color: "var(--border)" }}>|</span>
              <button
                className={`eng-btn sm ${simPlaying ? "stop-active" : "run-active"}`}
                onClick={() => setSimPlaying((p) => !p)}
              >
                {simPlaying ? "Pause Sim" : "Play Sim"}
              </button>
              <button className="eng-btn sm primary" onClick={handleSpawnOne}>
                + Spawn 1
              </button>
              <button className="eng-btn sm" onClick={handleResetSim}>
                Reset Sim
              </button>
              <span className="mono" style={{ fontSize: 11, color: "var(--text-secondary)", marginLeft: 4 }}>
                BATCH:
              </span>
              <input
                className="eng-input mono"
                type="number"
                min={0}
                max={99}
                style={{ width: 52, height: 22, fontSize: 11 }}
                value={targetQty}
                onChange={(e) => setTargetQty(Math.max(0, Math.min(99, Number(e.target.value) || 0)))}
                title="Target Batch Quantity (0 = manual spawn only)"
              />
            </>
          )}

          <span style={{ color: "var(--border)" }}>|</span>
          <button className="eng-btn sm" onClick={() => setCameraPreset("iso")}>
            Iso
          </button>
          <button className="eng-btn sm" onClick={() => setCameraPreset("top")}>
            Top
          </button>
          <button className="eng-btn sm" onClick={() => setCameraPreset("front")}>
            Front
          </button>
        </div>

        <div className="subbar-group">
          <button className="eng-btn sm" onClick={resetDefaultScene}>
            Reset
          </button>
          <button
            className={`eng-btn sm ${dirty ? "primary" : ""}`}
            onClick={saveSceneToProject}
            disabled={saving}
          >
            {saving ? "Saving..." : dirty ? "Save .ma *" : "Saved .ma"}
          </button>
        </div>
      </div>

      {/* Row 2: Parts Catalog (EDIT) OR Live Simulation Telemetry Strip (SIMULATE) */}
      {studioMode === "edit" ? (
        <div className="parts-strip">
          <span className="parts-strip-label">ADD PART:</span>
          {PART_CATALOG.map((bp) => (
            <button
              key={bp.type}
              className="eng-btn sm"
              onClick={() => addPart(bp)}
              title={`Add ${bp.defaultName}`}
            >
              + {bp.label}
            </button>
          ))}
        </div>
      ) : (
        <div className="parts-strip mono" style={{ justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 11 }}>
            <span style={{ fontWeight: 700, color: "var(--accent)" }}>PHASE: {simStats.phase}</span>
            <span>SPAWNED: {simStats.spawned}/{targetQty}</span>
            <span style={{ color: "var(--status-run)" }}>MARKED: {simStats.marked}</span>
            <span>DONE: {simStats.done}</span>
            {simStats.oobCount > 0 && (
              <span style={{ color: "var(--status-alm)", fontWeight: 700 }}>
                OUT-OF-BOUNDS: {simStats.oobCount}
              </span>
            )}
          </div>
          <span style={{ fontSize: 10, color: "var(--text-muted)" }}>
            SPEED FOLLOWS CONV.SPEED_HZ | 2-AXIS LASER ACTIVE
          </span>
        </div>
      )}

      {/* Main 3D Viewport + Docked Right Inspector */}
      <div className="studio3d-body">
        <div className="studio3d-viewport-wrap">
          <div ref={viewportRef} className="studio3d-viewport" />
          <div className="viewport-hud mono">
            {studioMode === "edit"
              ? `EDIT MODE | OBJECTS: ${objects.length} | W: MOVE | E: ROTATE | R: SCALE | DEL: REMOVE`
              : `SIMULATE MODE | LASER: ${laserMode.toUpperCase()} | PATTERN: ${patternPreset.toUpperCase()} | OFFSET (${laserOffsetX}, ${laserOffsetY}) mm`}
          </div>
        </div>

        <aside className="studio3d-inspector">
          <div className="inspector-tabs">
            <button
              className={`inspector-tab-btn ${inspectorTab === "object" ? "active" : ""}`}
              onClick={() => setInspectorTab("object")}
            >
              Object ({objects.length})
            </button>
            <button
              className={`inspector-tab-btn ${inspectorTab === "laser" ? "active" : ""}`}
              onClick={() => setInspectorTab("laser")}
            >
              Laser &amp; Sim
            </button>
          </div>

          <div className="pane-scroll" style={{ padding: 8 }}>
            {inspectorTab === "object" ? (
              <>
                {selectedObj ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div className="form-field">
                      <label>Part Name</label>
                      <input
                        className="eng-input"
                        value={selectedObj.name}
                        onChange={(e) => updateSelected({ name: e.target.value })}
                      />
                    </div>

                    <div className="form-field">
                      <label>Bind Live Tag</label>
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
                            title={`Position ${axis}`}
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
                      <label>Scale / Size (X / Y / Z)</label>
                      <div className="vec3-grid">
                        {(["X", "Y", "Z"] as const).map((axis, idx) => (
                          <input
                            key={axis}
                            className="eng-input mono"
                            type="number"
                            step="0.1"
                            min="0.1"
                            title={`Scale ${axis}`}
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
                        Duplicate
                      </button>
                      <button className="eng-btn sm danger" onClick={deleteSelected}>
                        Delete
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ color: "var(--text-muted)", fontSize: 11, padding: "6px 0" }}>
                    คลิกชิ้นส่วนในจอ 3D หรือเลือกจากรายการด้านล่าง (ต้องอยู่ในโหมด EDIT)
                  </div>
                )}

                <div className="scene-list-head">SCENE OUTLINER ({objects.length})</div>
                <div className="scene-list">
                  {objects.map((o) => (
                    <button
                      key={o.id}
                      className={`scene-list-item ${o.id === selectedId ? "active" : ""}`}
                      onClick={() => setSelectedId(o.id)}
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{o.name}</span>
                      <span className="mono" style={{ fontSize: 10, opacity: 0.7 }}>
                        {o.bindTag || "-"}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              /* LASER JOB & SIMULATION SETUP PANEL */
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="form-field">
                  <label>Laser Tracking Mode</label>
                  <div className="btn-pair">
                    <button
                      className={`eng-btn sm ${laserMode === "stop_mark" ? "primary" : ""}`}
                      onClick={() => setLaserMode("stop_mark")}
                      title="หยุดสายพานตอนเลเซอร์ยิง แล้วเดินต่อเมื่อเสร็จ"
                    >
                      Stop &amp; Mark
                    </button>
                    <button
                      className={`eng-btn sm ${laserMode === "fly_track" ? "primary" : ""}`}
                      onClick={() => setLaserMode("fly_track")}
                      title="สายพานไหลต่อเนื่อง หัวเลเซอร์วิ่งตามแกน X แล้วยิงสด"
                    >
                      Fly Track
                    </button>
                  </div>
                </div>

                <div className="form-field">
                  <label>Batch Target Qty (0 = Manual)</label>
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
                      +1 Box
                    </button>
                  </div>
                </div>

                <label className="form-checkbox-row" style={{ fontSize: 11 }}>
                  <input
                    type="checkbox"
                    checked={gateByTag}
                    onChange={(e) => setGateByTag(e.target.checked)}
                  />
                  <span>Require PLC Tag (LASER.ENABLE)</span>
                </label>

                <div className="form-field">
                  <label>Laser Pattern Preset</label>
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

                {/* 2D Interactive Laser Drawing Pad */}
                <div className="form-field">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <label>2D Box Top (280x280mm) — Draw!</label>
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
                      {/* 4x4 Grid */}
                      {[45, 90, 135].map((g) => (
                        <g key={g}>
                          <line x1={g} y1="0" x2={g} y2="180" stroke="var(--border-subtle)" strokeWidth="1" />
                          <line x1="0" y1={g} x2="180" y2={g} stroke="var(--border-subtle)" strokeWidth="1" />
                        </g>
                      ))}
                      {/* Box safe margin outline */}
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
                      {/* Target center marker */}
                      <circle cx={targetDotX} cy={targetDotY} r="3" fill="var(--accent)" />
                      {/* Active Laser Trace */}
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
                    <div className="warn-badge mono">WARNING: MARK EXCEEDS BOX EDGE!</div>
                  )}
                </div>

                <div className="form-field">
                  <label>Mark Offset X / Y (mm)</label>
                  <div className="btn-pair">
                    <input
                      className="eng-input mono"
                      type="number"
                      step="10"
                      min={-140}
                      max={140}
                      value={laserOffsetX}
                      onChange={(e) => setLaserOffsetX(Number(e.target.value) || 0)}
                      title="Offset X along belt (mm)"
                    />
                    <input
                      className="eng-input mono"
                      type="number"
                      step="10"
                      min={-140}
                      max={140}
                      value={laserOffsetY}
                      onChange={(e) => setLaserOffsetY(Number(e.target.value) || 0)}
                      title="Offset Y across belt (mm)"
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
                      max={260}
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
          </div>
        </aside>
      </div>
    </div>
  );
}
