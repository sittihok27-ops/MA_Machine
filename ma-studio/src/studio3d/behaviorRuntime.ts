import * as THREE from "three";
import {
  CONVEYOR_TYPES,
  COUPLING_TYPES,
  MOTOR_TYPES,
  getEffectiveBehaviors,
  getPartBlueprint,
  type CarrierBehavior,
  type DespawnerBehavior,
  type FlowAxis,
  type LinearBehavior,
  type RotateBehavior,
  type SceneObjectItem,
  type SensorBehavior,
  type SpawnerBehavior,
  type ToolBehavior,
  type WorkpieceBehavior,
} from "./catalog";
import { buildPartGroup, buildWorkpieceGeometry } from "./geometry";


function readTagNumber(tagSource: unknown, tagId?: string): number {
  if (!tagId || !tagSource) return 0;
  let src: unknown = tagSource;
  if (typeof src === "object" && !(src instanceof Map) && !Array.isArray(src)) {
    const rec = src as Record<string, unknown>;
    if (!(tagId in rec)) {
      for (const fnKey of ["getTag", "readTag", "getTagValue", "getValue"]) {
        if (typeof rec[fnKey] === "function") {
          const v = (rec[fnKey] as (id: string) => unknown)(tagId);
          const n = Number(v && typeof v === "object" && "value" in v ? (v as { value: unknown }).value : v);
          return Number.isFinite(n) ? n : 0;
        }
      }
      for (const k of ["tagValues", "tags", "tagMap", "liveTags", "plcTags", "values", "tagSnapshot"]) {
        if (rec[k] && typeof rec[k] === "object") {
          src = rec[k];
          break;
        }
      }
    }
  }
  let raw: unknown;
  if (typeof src === "function") {
    raw = (src as (id: string) => unknown)(tagId);
  } else if (src instanceof Map) {
    raw = src.get(tagId);
  } else if (Array.isArray(src)) {
    raw = (src as Array<{ id?: string; name?: string; value?: unknown }>).find(
      (t) => t?.id === tagId || t?.name === tagId
    );
  } else if (src && typeof src === "object") {
    raw = (src as Record<string, unknown>)[tagId];
  }
  if (raw && typeof raw === "object") {
    if ("value" in raw) raw = (raw as { value: unknown }).value;
    else if ("val" in raw) raw = (raw as { val: unknown }).val;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const MAX_LIVE_SPAWNED = 40;
const MAX_MARKS_PER_PART = 24;

export interface ExternalWorkpieceProxy {
  position: THREE.Vector3;
  halfSize: THREE.Vector3;
  isMetal: boolean;
}

export interface RuntimeStats {
  activeParts: number;
  spawnedTotal: number;
  collectedTotal: number;
  activeSensors: string[];
  activeTools: string[];
}

export interface RuntimeStepContext {
  dt: number;
  nowMs: number;
  playing: boolean;
  objects: SceneObjectItem[];
  meshMap: Map<string, THREE.Group>;
  tagMap: Map<string, boolean | number | string | null>;
  externalWorkpieces: ExternalWorkpieceProxy[];
  pushTag: (tagId: string, value: boolean | number | string, force?: boolean) => void;
  onLog: (level: "info" | "ok" | "cmd" | "alm", message: string) => void;
}

interface UniversalWorkpiece {
  id: string;
  kind: "spawned" | "scene_part";
  sceneObjId?: string;
  spawnerKey?: string;
  mesh: THREE.Object3D;
  halfSize: THREE.Vector3;
  bottomOffsetY: number;
  topOffsetY: number;
  isMetal: boolean;
  canMark: boolean;
  allowPush: boolean;
  collide: boolean;
  friction: number;
  velocity: THREE.Vector3;
  collected: boolean;
  marks: THREE.Object3D[];
  lastMarkByTool: Map<string, number>;
}

interface SpawnerState {
  elapsed: number;
  spawnedCount: number;
  prevTagHigh: boolean;
}

interface LinearState {
  progress: number;
  dir: 1 | -1;
  dwellLeft: number;
  lastHome?: boolean;
  lastEnd?: boolean;
}

interface RotateState {
  angleDeg: number;
  dir: 1 | -1;
  dwellLeft: number;
  lastDone?: boolean;
}

interface SensorState {
  holdUntilMs: number;
  lastSent?: boolean;
}

interface ToolVisualFX {
  beam?: THREE.Mesh;
  spark?: THREE.Mesh;
  lastActiveSent?: boolean;
}

interface DespawnerPulse {
  tagId: string;
  offAtMs: number;
}

interface SolidBlockerBox {
  objectId: string;
  box: THREE.Box3;
  center: THREE.Vector3;
}

function axisToLocalVec(axis: FlowAxis): THREE.Vector3 {
  if (axis === "x+") return new THREE.Vector3(1, 0, 0);
  if (axis === "x-") return new THREE.Vector3(-1, 0, 0);
  if (axis === "z+") return new THREE.Vector3(0, 0, 1);
  return new THREE.Vector3(0, 0, -1);
}

function computeObjectBounds(obj: THREE.Object3D): {
  halfSize: THREE.Vector3;
  bottomOffsetY: number;
  topOffsetY: number;
} {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) {
    return {
      halfSize: new THREE.Vector3(0.15, 0.15, 0.15),
      bottomOffsetY: 0.15,
      topOffsetY: 0.15,
    };
  }
  const size = new THREE.Vector3();
  box.getSize(size);
  const halfSize = new THREE.Vector3(
    Math.max(0.04, size.x / 2),
    Math.max(0.04, size.y / 2),
    Math.max(0.04, size.z / 2)
  );
  const bottomOffsetY = Math.max(0, obj.position.y - box.min.y);
  const topOffsetY = Math.max(0.04, box.max.y - obj.position.y);
  return { halfSize, bottomOffsetY, topOffsetY };
}

function disposeObjectTree(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else {
        mesh.material.dispose();
      }
    }
  });
}

function createShapeWorkpieceMesh(spw: SpawnerBehavior): THREE.Mesh {
  const widthM = spw.widthMm / 1000;
  const heightM = spw.heightMm / 1000;
  const depthM = spw.depthMm / 1000;
  const geo = buildWorkpieceGeometry(spw.shape, widthM, heightM, depthM);

  const isMetal = spw.material === "aluminum" || spw.material === "steel";
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(spw.color || "#cfd6df"),
    metalness: isMetal ? 0.58 : spw.material === "plastic" ? 0.12 : 0.05,
    roughness: isMetal ? 0.34 : spw.material === "plastic" ? 0.42 : 0.78,
  });
  return new THREE.Mesh(geo, mat);
}

export class BehaviorRuntime {
  private rootGroup: THREE.Group;
  private fxGroup: THREE.Group;
  private workpieces: UniversalWorkpiece[] = [];
  private initializedSceneWorkpieces = false;
  private hiddenTemplateIds = new Set<string>();

  private spawnerStates = new Map<string, SpawnerState>();
  private linearStates = new Map<string, LinearState>();
  private rotateStates = new Map<string, RotateState>();
  private sensorStates = new Map<string, SensorState>();
  private toolFxMap = new Map<string, ToolVisualFX>();
  private despawnerPulses: DespawnerPulse[] = [];
  private manualSpawnQueue: { objectId: string; behaviorId?: string }[] = [];

  private wpSeq = 1;
  private spawnedTotal = 0;
  private collectedTotal = 0;

  constructor(scene: THREE.Scene) {
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = "UniversalBehaviorWorkpieces";
    scene.add(this.rootGroup);

    this.fxGroup = new THREE.Group();
    this.fxGroup.name = "UniversalBehaviorFX";
    scene.add(this.fxGroup);
  }

  public queueManualSpawn(objectId: string, behaviorId?: string): void {
    this.manualSpawnQueue.push({ objectId, behaviorId });
  }

  public queueSpawnAll(objects: SceneObjectItem[]): void {
    for (const item of objects) {
      const behaviors = getEffectiveBehaviors(item);
      for (const b of behaviors) {
        if (b.enabled && b.type === "spawner") {
          this.manualSpawnQueue.push({ objectId: item.id, behaviorId: b.id });
        }
      }
    }
  }

  public getActiveWorkpieceProxies(): ExternalWorkpieceProxy[] {
    const out: ExternalWorkpieceProxy[] = [];
    for (const wp of this.workpieces) {
      if (wp.collected) continue;
      out.push({
        position: wp.mesh.position.clone(),
        halfSize: wp.halfSize,
        isMetal: wp.isMetal,
      });
    }
    return out;
  }

  public reset(
    objects: SceneObjectItem[],
    meshMap: Map<string, THREE.Group>,
    pushTag?: (tagId: string, value: boolean | number | string, force?: boolean) => void
  ): void {
    for (const wp of this.workpieces) {
      for (const mark of wp.marks) {
        wp.mesh.remove(mark);
        disposeObjectTree(mark);
      }
      wp.marks = [];
      if (wp.kind === "spawned") {
        this.rootGroup.remove(wp.mesh);
        disposeObjectTree(wp.mesh);
      } else {
        wp.mesh.visible = true;
      }
    }
    this.workpieces = [];
    this.initializedSceneWorkpieces = false;

    for (const id of this.hiddenTemplateIds) {
      const grp = meshMap.get(id);
      if (grp) grp.visible = true;
    }
    this.hiddenTemplateIds.clear();

    for (const item of objects) {
      const grp = meshMap.get(item.id);
      if (!grp) continue;
      grp.visible = true;
      grp.position.set(item.position[0], item.position[1], item.position[2]);
      grp.rotation.set(0, (item.rotationY * Math.PI) / 180, 0);
      grp.scale.set(item.scale[0], item.scale[1], item.scale[2]);

      const slide = grp.userData.slideCarriage as THREE.Object3D | undefined;
      if (slide) slide.position.set(0, 0, 0);
      const drill = grp.userData.drillBit as THREE.Object3D | undefined;
      if (drill) drill.rotation.set(0, 0, 0);
      const rotTop = grp.userData.rotaryTop as THREE.Object3D | undefined;
      if (rotTop) rotTop.rotation.set(0, 0, 0);
      const robot = grp.userData.robotBase as THREE.Object3D | undefined;
      if (robot) robot.rotation.set(0, 0, 0);
      const arc = grp.userData.weldArc as THREE.Object3D | undefined;
      if (arc) arc.visible = false;
    }

    for (const fx of this.toolFxMap.values()) {
      if (fx.beam) {
        this.fxGroup.remove(fx.beam);
        disposeObjectTree(fx.beam);
      }
      if (fx.spark) {
        this.fxGroup.remove(fx.spark);
        disposeObjectTree(fx.spark);
      }
    }
    this.toolFxMap.clear();

    if (pushTag) {
      for (const item of objects) {
        for (const b of getEffectiveBehaviors(item)) {
          if (b.type === "sensor" && b.outputTag) {
            pushTag(b.outputTag, b.invertOutput, true);
          } else if (b.type === "tool" && b.activeFeedbackTag) {
            pushTag(b.activeFeedbackTag, false, true);
          }
        }
      }
    }

    this.spawnerStates.clear();
    this.linearStates.clear();
    this.rotateStates.clear();
    this.sensorStates.clear();
    this.despawnerPulses = [];
    this.manualSpawnQueue = [];
    this.spawnedTotal = 0;
    this.collectedTotal = 0;
  }

  public dispose(): void {
    for (const wp of this.workpieces) {
      if (wp.kind === "spawned") {
        this.rootGroup.remove(wp.mesh);
        disposeObjectTree(wp.mesh);
      }
    }
    this.workpieces = [];
    for (const fx of this.toolFxMap.values()) {
      if (fx.beam) {
        this.fxGroup.remove(fx.beam);
        disposeObjectTree(fx.beam);
      }
      if (fx.spark) {
        this.fxGroup.remove(fx.spark);
        disposeObjectTree(fx.spark);
      }
    }
    this.toolFxMap.clear();
    this.rootGroup.parent?.remove(this.rootGroup);
    this.fxGroup.parent?.remove(this.fxGroup);
  }

  private ensureSceneWorkpiecesRegistered(
    objects: SceneObjectItem[],
    meshMap: Map<string, THREE.Group>
  ): void {
    if (this.initializedSceneWorkpieces) return;
    this.initializedSceneWorkpieces = true;

    for (const item of objects) {
      const wpBlock = getEffectiveBehaviors(item).find(
        (b): b is WorkpieceBehavior => b.enabled && b.type === "workpiece"
      );
      if (!wpBlock) continue;

      const grp = meshMap.get(item.id);
      if (!grp) continue;

      if (wpBlock.isTemplateOnly) {
        grp.visible = false;
        this.hiddenTemplateIds.add(item.id);
        continue;
      }

      const bounds = computeObjectBounds(grp);
      this.workpieces.push({
        id: `scene-wp-${item.id}`,
        kind: "scene_part",
        sceneObjId: item.id,
        mesh: grp,
        halfSize: bounds.halfSize,
        bottomOffsetY: bounds.bottomOffsetY,
        topOffsetY: bounds.topOffsetY,
        isMetal: wpBlock.isMetal,
        canMark: wpBlock.canMark,
        allowPush: wpBlock.allowPush,
        collide: wpBlock.collide ?? true,
        friction: wpBlock.friction,
        velocity: new THREE.Vector3(),
        collected: false,
        marks: [],
        lastMarkByTool: new Map(),
      });
    }
  }

  private spawnFromBlock(
    hostItem: SceneObjectItem,
    hostGrp: THREE.Group,
    spw: SpawnerBehavior,
    objects: SceneObjectItem[]
  ): boolean {
    const liveSpawned = this.workpieces.filter((w) => w.kind === "spawned").length;
    if (liveSpawned >= MAX_LIVE_SPAWNED) return false;

    let mesh: THREE.Object3D;
    if (spw.sourceMode === "clone_part" && spw.sourceObjectId) {
      const srcItem = objects.find((o) => o.id === spw.sourceObjectId);
      if (srcItem) {
        const cloneGrp = buildPartGroup(srcItem);
        cloneGrp.scale.set(srcItem.scale[0], srcItem.scale[1], srcItem.scale[2]);
        mesh = cloneGrp;
      } else {
        mesh = createShapeWorkpieceMesh(spw);
      }
    } else {
      mesh = createShapeWorkpieceMesh(spw);
    }

    mesh.position.set(0, 0, 0);
    mesh.rotation.set(0, 0, 0);
    const bounds = computeObjectBounds(mesh);

    const jitterX =
      spw.randomPosXMm > 0 ? ((Math.random() * 2 - 1) * spw.randomPosXMm) / 1000 : 0;
    const jitterZ =
      spw.randomPosZMm > 0 ? ((Math.random() * 2 - 1) * spw.randomPosZMm) / 1000 : 0;
    const jitterYawDeg =
      spw.randomAngleDeg > 0 ? (Math.random() * 2 - 1) * spw.randomAngleDeg : 0;

    const hostPos = new THREE.Vector3();
    hostGrp.getWorldPosition(hostPos);
    const hostRotRad = (hostItem.rotationY * Math.PI) / 180;
    const localOffset = new THREE.Vector3(jitterX, spw.spawnOffsetY, jitterZ).applyAxisAngle(
      Y_AXIS,
      hostRotRad
    );

    mesh.position.copy(hostPos).add(localOffset);
    mesh.rotation.y = hostRotRad + (jitterYawDeg * Math.PI) / 180;

    this.rootGroup.add(mesh);
    this.workpieces.push({
      id: `spw-wp-${this.wpSeq++}`,
      kind: "spawned",
      spawnerKey: `${hostItem.id}:${spw.id}`,
      mesh,
      halfSize: bounds.halfSize,
      bottomOffsetY: bounds.bottomOffsetY,
      topOffsetY: bounds.topOffsetY,
      isMetal: spw.isMetal,
      canMark: spw.canMark,
      allowPush: spw.allowPush,
      collide: spw.collide ?? true,
      friction: 1.0,
      velocity: new THREE.Vector3(),
      collected: false,
      marks: [],
      lastMarkByTool: new Map(),
    });
    this.spawnedTotal += 1;
    return true;
  }

  private getOrCreateToolFx(key: string, kind: ToolBehavior["toolKind"], colorHex: string): ToolVisualFX {
    let fx = this.toolFxMap.get(key);
    if (!fx) {
      fx = {};
      if (kind === "laser") {
        const beamGeo = new THREE.CylinderGeometry(0.008, 0.008, 1, 8);
        const beamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(colorHex || "#ef4444") });
        const beam = new THREE.Mesh(beamGeo, beamMat);
        beam.visible = false;
        this.fxGroup.add(beam);
        fx.beam = beam;
      }
      if (kind === "laser" || kind === "weld" || kind === "drill") {
        const sparkGeo = new THREE.SphereGeometry(kind === "weld" ? 0.055 : 0.03, 10, 10);
        const sparkMat = new THREE.MeshBasicMaterial({
          color: kind === "weld" ? 0x7dd3fc : kind === "laser" ? 0xffcc33 : 0xf97316,
        });
        const spark = new THREE.Mesh(sparkGeo, sparkMat);
        spark.visible = false;
        this.fxGroup.add(spark);
        fx.spark = spark;
      }
      this.toolFxMap.set(key, fx);
    }
    return fx;
  }

  private stampMarkOnWorkpiece(
    wp: UniversalWorkpiece,
    toolWorldXZ: THREE.Vector3,
    tool: ToolBehavior,
    nowMs: number
  ): void {
    if (!wp.canMark) return;
    const cooldownMs = tool.toolKind === "laser" ? 160 : 420;
    const lastTs = wp.lastMarkByTool.get(tool.id) ?? 0;
    if (nowMs - lastTs < cooldownMs) return;
    if (wp.marks.length >= MAX_MARKS_PER_PART) return;
    wp.lastMarkByTool.set(tool.id, nowMs);

    wp.mesh.updateMatrixWorld(true);
    const contactWorld = new THREE.Vector3(
      toolWorldXZ.x,
      wp.mesh.position.y + wp.topOffsetY + 0.006,
      toolWorldXZ.z
    );
    const localPos = wp.mesh.worldToLocal(contactWorld);

    const radiusM = Math.max(0.008, (tool.markSizeMm / 1000) * 0.5);
    let markMesh: THREE.Mesh;

    if (tool.toolKind === "drill") {
      const holeGeo = new THREE.CylinderGeometry(radiusM, radiusM * 0.85, 0.014, 16);
      const holeMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(tool.effectColor || "#111827"),
        roughness: 0.9,
        metalness: 0.1,
      });
      markMesh = new THREE.Mesh(holeGeo, holeMat);
    } else if (tool.toolKind === "weld") {
      const beadGeo = new THREE.SphereGeometry(radiusM * 0.65, 10, 8);
      beadGeo.scale(1, 0.45, 1);
      const beadMat = new THREE.MeshStandardMaterial({
        color: 0xd97706,
        emissive: 0xb45309,
        emissiveIntensity: 0.45,
        metalness: 0.7,
        roughness: 0.35,
      });
      markMesh = new THREE.Mesh(beadGeo, beadMat);
    } else {
      const dotGeo = new THREE.CylinderGeometry(radiusM * 0.55, radiusM * 0.55, 0.008, 14);
      const dotMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(tool.effectColor || "#1f2937"),
      });
      markMesh = new THREE.Mesh(dotGeo, dotMat);
    }

    const sx = wp.mesh.scale.x || 1;
    const sy = wp.mesh.scale.y || 1;
    const sz = wp.mesh.scale.z || 1;
    markMesh.scale.set(1 / sx, 1 / sy, 1 / sz);
    markMesh.position.copy(localPos);

    wp.mesh.add(markMesh);
    wp.marks.push(markMesh);
  }

  private collectSolidBlockers(
    objects: SceneObjectItem[],
    meshMap: Map<string, THREE.Group>
  ): SolidBlockerBox[] {
    const blockers: SolidBlockerBox[] = [];
    for (const item of objects) {
      const isFlaggedSolid = Boolean((item as { solidCollider?: boolean }).solidCollider);
      const isStopper = item.type === "stopper";
      if (!isFlaggedSolid && !isStopper) continue;

      const grp = meshMap.get(item.id);
      if (!grp || !grp.visible) continue;

      // For pneumatic stopper, only block when the yellow plate is raised!
      if (isStopper && !isFlaggedSolid) {
        const plate = grp.userData.stopperPlate as THREE.Mesh | undefined;
        if (plate && plate.position.y < 0.16) continue;
      }

      grp.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(grp);
      if (box.isEmpty()) continue;
      const center = new THREE.Vector3();
      box.getCenter(center);
      blockers.push({ objectId: item.id, box, center });
    }
    return blockers;
  }

  private isMoveBlockedByCollision(
    wp: UniversalWorkpiece,
    nextPos: THREE.Vector3,
    moveDir: THREE.Vector3,
    blockers: SolidBlockerBox[]
  ): boolean {
    if (!wp.collide) return false;

    const minX = nextPos.x - wp.halfSize.x + 0.01;
    const maxX = nextPos.x + wp.halfSize.x - 0.01;
    const minY = nextPos.y - wp.bottomOffsetY + 0.025;
    const maxY = nextPos.y + wp.topOffsetY - 0.01;
    const minZ = nextPos.z - wp.halfSize.z + 0.01;
    const maxZ = nextPos.z + wp.halfSize.z - 0.01;

    // 1. Check against Solid Stoppers / Solid Colliders
    for (const blk of blockers) {
      if (blk.objectId === wp.sceneObjId) continue;
      const toBlockerX = blk.center.x - wp.mesh.position.x;
      const toBlockerZ = blk.center.z - wp.mesh.position.z;
      if (toBlockerX * moveDir.x + toBlockerZ * moveDir.z <= 0) continue;

      const overlap =
        maxX >= blk.box.min.x &&
        minX <= blk.box.max.x &&
        maxY >= blk.box.min.y &&
        minY <= blk.box.max.y &&
        maxZ >= blk.box.min.z &&
        minZ <= blk.box.max.z;
      if (overlap) return true;
    }

    // 2. Check against Other Workpieces ahead (prevents clipping / queues nicely)
    const gap = 0.015;
    for (const other of this.workpieces) {
      if (other.id === wp.id || other.collected || !other.collide) continue;
      const dxAhead = other.mesh.position.x - wp.mesh.position.x;
      const dzAhead = other.mesh.position.z - wp.mesh.position.z;
      if (dxAhead * moveDir.x + dzAhead * moveDir.z <= 0.001) continue;

      const overlapX =
        Math.abs(nextPos.x - other.mesh.position.x) < wp.halfSize.x + other.halfSize.x + gap;
      const overlapZ =
        Math.abs(nextPos.z - other.mesh.position.z) < wp.halfSize.z + other.halfSize.z + gap;
      const overlapY =
        Math.abs(nextPos.y - other.mesh.position.y) < wp.halfSize.y + other.halfSize.y;

      if (overlapX && overlapZ && overlapY) return true;
    }

    return false;
  }

  public step(ctx: RuntimeStepContext): RuntimeStats {
    const { dt, nowMs, playing, objects, meshMap, tagMap, externalWorkpieces, pushTag } = ctx;

    this.ensureSceneWorkpiecesRegistered(objects, meshMap);

    if (this.despawnerPulses.length > 0) {
      const keep: DespawnerPulse[] = [];
      for (const p of this.despawnerPulses) {
        if (nowMs >= p.offAtMs) {
          pushTag(p.tagId, false, true);
        } else {
          keep.push(p);
        }
      }
      this.despawnerPulses = keep;
    }

    const objById = new Map(objects.map((o) => [o.id, o]));
    const activeSensors: string[] = [];
    const activeTools: string[] = [];

    // ==================================================================
    // 1. LINEAR SLIDE BEHAVIORS (Tag Trigger OR Ping-Pong Loop + Dwell)
    // ==================================================================
    const linearDeltaByObj = new Map<string, THREE.Vector3>();

    for (const item of objects) {
      const linBlocks = getEffectiveBehaviors(item).filter(
        (b): b is LinearBehavior => b.enabled && b.type === "linear"
      );
      if (linBlocks.length === 0) continue;

      const totalDelta = new THREE.Vector3();
      const rotRad = (item.rotationY * Math.PI) / 180;

      for (const lin of linBlocks) {
        const key = `${item.id}:${lin.id}`;
        let st = this.linearStates.get(key);
        if (!st) {
          st = { progress: 0, dir: 1, dwellLeft: 0 };
          this.linearStates.set(key, st);
        }

        if (playing) {
          const distAbs = Math.max(0.01, Math.abs(lin.distanceM));
          const stepP = (lin.speedMps / distAbs) * dt;

          if (lin.playMode === "pingpong") {
            const rawGate = lin.triggerTag ? Boolean(tagMap.get(lin.triggerTag)) : true;
            const runLoop = lin.invert ? !rawGate : rawGate;
            if (runLoop) {
              if (st.dwellLeft > 0) {
                st.dwellLeft = Math.max(0, st.dwellLeft - dt);
              } else {
                st.progress += st.dir * stepP;
                if (st.progress >= 1) {
                  st.progress = 1;
                  st.dir = -1;
                  st.dwellLeft = Math.max(0, lin.dwellSec || 0);
                } else if (st.progress <= 0) {
                  st.progress = 0;
                  st.dir = 1;
                  st.dwellLeft = Math.max(0, lin.dwellSec || 0);
                }
              }
            } else if (lin.returnHome) {
              st.progress = Math.max(0, st.progress - stepP);
              st.dir = 1;
              st.dwellLeft = 0;
            }
          } else {
            const rawOn = lin.triggerTag ? Boolean(tagMap.get(lin.triggerTag)) : false;
            const active = lin.invert ? !rawOn : rawOn;
            const target = lin.playMode === "position"
          ? (() => {
              const __maxV = Math.max(1e-6, Number(lin.posMax) || 100);
              const __raw = readTagNumber(ctx.tagMap, lin.triggerTag);
              let __frac = Math.max(0, Math.min(1, __raw / __maxV));
              if (lin.invert) __frac = 1 - __frac;
              return __frac * (1);
            })()
          : (active ? 1 : lin.returnHome ? 0 : st.progress);
            if (st.progress < target) st.progress = Math.min(target, st.progress + stepP);
            else if (st.progress > target) st.progress = Math.max(target, st.progress - stepP);
          }

          const isHome = st.progress <= 0.01;
          const isEnd = st.progress >= 0.99;
          if (lin.atHomeTag && isHome !== st.lastHome) {
            st.lastHome = isHome;
            pushTag(lin.atHomeTag, isHome, true);
          }
          if (lin.atEndTag && isEnd !== st.lastEnd) {
            st.lastEnd = isEnd;
            pushTag(lin.atEndTag, isEnd, true);
          }
        }

        const offsetVal = lin.distanceM * st.progress;
        const localVec = new THREE.Vector3(
          lin.axis === "x" ? offsetVal : 0,
          lin.axis === "y" ? offsetVal : 0,
          lin.axis === "z" ? offsetVal : 0
        ).applyAxisAngle(Y_AXIS, rotRad);
        totalDelta.add(localVec);
      }

      linearDeltaByObj.set(item.id, totalDelta);
    }

    const activeSceneWpIds = new Set(
      this.workpieces.filter((w) => w.kind === "scene_part" && w.sceneObjId).map((w) => w.sceneObjId!)
    );

    for (const item of objects) {
      if (activeSceneWpIds.has(item.id)) continue;
      const grp = meshMap.get(item.id);
      if (!grp) continue;

      const accumulated = new THREE.Vector3();
      let cursor: SceneObjectItem | undefined = item;
      const visited = new Set<string>();
      while (cursor && !visited.has(cursor.id)) {
        visited.add(cursor.id);
        const d = linearDeltaByObj.get(cursor.id);
        if (d) accumulated.add(d);
        cursor = cursor.parentId ? objById.get(cursor.parentId) : undefined;
      }

      if (accumulated.lengthSq() > 0 || linearDeltaByObj.has(item.id)) {
        grp.position.set(
          item.position[0] + accumulated.x,
          item.position[1] + accumulated.y,
          item.position[2] + accumulated.z
        );
      }
    }

    // ==================================================================
    // 2. ROTATE BEHAVIORS (Continuous / Step / Ping-Pong Swing Loop)
    // ==================================================================
    for (const item of objects) {
      const rotBlocks = getEffectiveBehaviors(item).filter(
        (b): b is RotateBehavior => b.enabled && b.type === "rotate"
      );
      if (rotBlocks.length === 0) continue;
      const grp = meshMap.get(item.id);
      if (!grp) continue;

      for (const rot of rotBlocks) {
        const key = `${item.id}:${rot.id}`;
        let st = this.rotateStates.get(key);
        if (!st) {
          st = { angleDeg: 0, dir: 1, dwellLeft: 0 };
          this.rotateStates.set(key, st);
        }

        if (playing) {
          const triggerOn = rot.triggerTag ? Boolean(tagMap.get(rot.triggerTag)) : true;
          const speedVal = rot.speedTag ? Number(tagMap.get(rot.speedTag) ?? 0) * 10 : rot.speedDegSec;
          const effectiveSpeed = Math.max(0, Math.abs(speedVal));
          const dirSign = rot.invert ? -1 : 1;

          if (rot.mode === "continuous") {
            if (triggerOn) {
              st.angleDeg = (st.angleDeg + dirSign * effectiveSpeed * dt) % 360;
            }
          } else if (rot.mode === "pingpong") {
            const targetSpan = Math.max(5, Math.abs(rot.stepAngleDeg || 90));
            const maxAngle = targetSpan * dirSign;
            const stepDeg = effectiveSpeed * dt;

            if (triggerOn) {
              if (st.dwellLeft > 0) {
                st.dwellLeft = Math.max(0, st.dwellLeft - dt);
              } else {
                const goal = st.dir === 1 ? maxAngle : 0;
                if (st.angleDeg < goal) st.angleDeg = Math.min(goal, st.angleDeg + stepDeg);
                else if (st.angleDeg > goal) st.angleDeg = Math.max(goal, st.angleDeg - stepDeg);

                if (Math.abs(st.angleDeg - goal) < 0.25) {
                  st.angleDeg = goal;
                  st.dir = st.dir === 1 ? -1 : 1;
                  st.dwellLeft = Math.max(0, rot.dwellSec || 0);
                }
              }
            }
          } else {
            const targetDeg = triggerOn
              ? rot.stepAngleDeg * dirSign
              : rot.returnHome
              ? 0
              : st.angleDeg;
            const stepDeg = effectiveSpeed * dt;
            if (st.angleDeg < targetDeg) st.angleDeg = Math.min(targetDeg, st.angleDeg + stepDeg);
            else if (st.angleDeg > targetDeg) st.angleDeg = Math.max(targetDeg, st.angleDeg - stepDeg);

            const reached = triggerOn && Math.abs(st.angleDeg - targetDeg) < 0.6;
            if (rot.doneTag && reached !== st.lastDone) {
              st.lastDone = reached;
              pushTag(rot.doneTag, reached, true);
            }
          }
        }

        const rad = (st.angleDeg * Math.PI) / 180;
        const drillBit = grp.userData.drillBit as THREE.Object3D | undefined;
        const rotaryTop = grp.userData.rotaryTop as THREE.Object3D | undefined;
        const robotBase = grp.userData.robotBase as THREE.Object3D | undefined;

        if (item.type === "drill_spindle" && rot.axis === "y" && drillBit) {
          drillBit.rotation.y = rad;
        } else if (item.type === "rotary_table" && rot.axis === "y" && rotaryTop) {
          rotaryTop.rotation.y = rad;
        } else if (item.type === "robot_arm" && rot.axis === "y" && robotBase) {
          robotBase.rotation.y = rad;
        } else {
          const baseY = (item.rotationY * Math.PI) / 180;
          if (rot.axis === "x") grp.rotation.x = rad;
          else if (rot.axis === "z") grp.rotation.z = rad;
          else grp.rotation.y = baseY + rad;
        }
      }
    }

    // ==================================================================
    // 3. SPAWNER BEHAVIORS
    // ==================================================================
    const pendingManual = this.manualSpawnQueue.splice(0, this.manualSpawnQueue.length);

    for (const item of objects) {
      const spwBlocks = getEffectiveBehaviors(item).filter(
        (b): b is SpawnerBehavior => b.enabled && b.type === "spawner"
      );
      if (spwBlocks.length === 0) continue;
      const hostGrp = meshMap.get(item.id);
      if (!hostGrp) continue;

      for (const spw of spwBlocks) {
        const key = `${item.id}:${spw.id}`;
        let st = this.spawnerStates.get(key);
        if (!st) {
          st = { elapsed: Math.max(0, spw.intervalSec - 0.35), spawnedCount: 0, prevTagHigh: false };
          this.spawnerStates.set(key, st);
        }

        const manualReqCount = pendingManual.filter(
          (req) => req.objectId === item.id && (!req.behaviorId || req.behaviorId === spw.id)
        ).length;

        let shouldSpawn = manualReqCount > 0;
        const underLimit = spw.maxCount === 0 || st.spawnedCount < spw.maxCount;

        if (playing && underLimit) {
          if (spw.triggerMode === "auto") {
            st.elapsed += dt;
            if (st.elapsed >= spw.intervalSec) {
              st.elapsed = 0;
              shouldSpawn = true;
            }
          } else if (spw.triggerMode === "tag" && spw.triggerTag) {
            const high = Boolean(tagMap.get(spw.triggerTag));
            if (high && !st.prevTagHigh) {
              shouldSpawn = true;
            }
            st.prevTagHigh = high;
          }
        }

        if (shouldSpawn) {
          if (this.spawnFromBlock(item, hostGrp, spw, objects)) {
            st.spawnedCount += 1;
          }
        }
      }
    }

    // ==================================================================
    // 4. CARRIER BEHAVIORS + COLLISION STOP + GRAVITY
    // ==================================================================
    if (playing) {
      const supportedWpIds = new Set<string>();
      const solidBlockers = this.collectSolidBlockers(objects, meshMap);

      for (const item of objects) {
        const carrierBlocks = getEffectiveBehaviors(item).filter(
          (b): b is CarrierBehavior => b.enabled && b.type === "carrier"
        );
        if (carrierBlocks.length === 0) continue;
        const carrierGrp = meshMap.get(item.id);
        if (!carrierGrp) continue;

        const bp = getPartBlueprint(item.type);
        const baseDims = bp ? bp.baseDims : ([1, 1, 1] as [number, number, number]);
        const halfW = (baseDims[0] * item.scale[0]) / 2;
        const halfD = (baseDims[2] * item.scale[2]) / 2;
        const topLocalY = baseDims[1] * item.scale[1];
        const carrierPos = new THREE.Vector3();
        carrierGrp.getWorldPosition(carrierPos);
        const carrierRotRad = (item.rotationY * Math.PI) / 180;

        for (const carrier of carrierBlocks) {
          let coupledOk = true;
          if (carrier.requireDriveCoupling) {
            const hasMotor = Boolean(
              item.driveMotorId &&
                objects.some((o) => o.id === item.driveMotorId && MOTOR_TYPES.has(o.type))
            );
            const hasBelt = Boolean(
              item.driveCouplingId &&
                objects.some((o) => o.id === item.driveCouplingId && COUPLING_TYPES.has(o.type))
            );
            coupledOk = hasMotor && hasBelt;
          }

          const enabledByTag = carrier.enableTag ? Boolean(tagMap.get(carrier.enableTag)) : true;
          const haltedByTag = carrier.haltTag ? Boolean(tagMap.get(carrier.haltTag)) : false;
          const speedMps =
            !coupledOk || !enabledByTag || haltedByTag
              ? 0
              : carrier.speedTag
              ? Math.max(0, Number(tagMap.get(carrier.speedTag) ?? 0) * carrier.hzToMpsScale)
              : carrier.baseSpeedMps;

          const worldFlow = axisToLocalVec(carrier.axis).applyAxisAngle(Y_AXIS, carrierRotRad);

          if (CONVEYOR_TYPES.has(item.type) && speedMps > 0.001) {
            const beltLen = Math.max(1.0, baseDims[0] * item.scale[0]);
            const slats = carrierGrp.userData.beltSlatGroup as THREE.Group | undefined;
            if (slats) {
              const dirSign = carrier.axis === "x-" ? -1 : 1;
              const slatDelta = (speedMps / beltLen) * dt * dirSign;
              for (const slat of slats.children) {
                slat.position.x += slatDelta;
                if (slat.position.x > 0.48) slat.position.x -= 0.96;
                if (slat.position.x < -0.48) slat.position.x += 0.96;
              }
            }
            const rollers = carrierGrp.userData.rollerGroup as THREE.Group | undefined;
            if (rollers) {
              const dirSign = carrier.axis === "x-" ? -1 : 1;
              for (const r of rollers.children) {
                r.rotation.z -= speedMps * dt * 8 * dirSign;
              }
            }
          }

          for (const wp of this.workpieces) {
            if (wp.collected || wp.sceneObjId === item.id) continue;
            const rel = wp.mesh.position
              .clone()
              .sub(carrierPos)
              .applyAxisAngle(Y_AXIS, -carrierRotRad);

            const wpBottomLocalY = rel.y - wp.bottomOffsetY;
            const insideXZ =
              Math.abs(rel.x) <= halfW + wp.halfSize.x * 0.5 &&
              Math.abs(rel.z) <= halfD + wp.halfSize.z * 0.5;
            const nearSurface =
              wpBottomLocalY >= topLocalY - 0.25 && wpBottomLocalY <= topLocalY + 0.35;

            if (insideXZ && nearSurface) {
              supportedWpIds.add(wp.id);
              const targetY = carrierPos.y + topLocalY + wp.bottomOffsetY;
              wp.mesh.position.y += (targetY - wp.mesh.position.y) * Math.min(1, dt * 18);
              wp.velocity.y = 0;

              if (speedMps > 0) {
                const candidate = wp.mesh.position
                  .clone()
                  .addScaledVector(worldFlow, speedMps * dt * wp.friction);
                if (!this.isMoveBlockedByCollision(wp, candidate, worldFlow, solidBlockers)) {
                  wp.mesh.position.copy(candidate);
                }
              }
            }
          }
        }
      }

      for (const wp of this.workpieces) {
        if (wp.collected) continue;
        if (wp.velocity.x * wp.velocity.x + wp.velocity.z * wp.velocity.z > 0.0001) {
          const horizDir = new THREE.Vector3(wp.velocity.x, 0, wp.velocity.z).normalize();
          const candidate = wp.mesh.position
            .clone()
            .add(new THREE.Vector3(wp.velocity.x * dt, 0, wp.velocity.z * dt));
          if (!this.isMoveBlockedByCollision(wp, candidate, horizDir, solidBlockers)) {
            wp.mesh.position.x = candidate.x;
            wp.mesh.position.z = candidate.z;
          } else {
            wp.velocity.x = 0;
            wp.velocity.z = 0;
          }
          wp.velocity.x *= Math.max(0, 1 - dt * 5);
          wp.velocity.z *= Math.max(0, 1 - dt * 5);
        }
        if (!supportedWpIds.has(wp.id)) {
          const floorY = wp.bottomOffsetY;
          if (wp.mesh.position.y > floorY + 0.002) {
            wp.velocity.y = Math.max(-4.5, wp.velocity.y - 6.5 * dt);
            wp.mesh.position.y = Math.max(floorY, wp.mesh.position.y + wp.velocity.y * dt);
          } else {
            wp.mesh.position.y = floorY;
            wp.velocity.y = 0;
          }
        }
      }
    }

    // ==================================================================
    // 5. SENSOR ZONE BEHAVIORS
    // ==================================================================
    const allSenseTargets: ExternalWorkpieceProxy[] = [
      ...this.getActiveWorkpieceProxies(),
      ...externalWorkpieces,
    ];

    for (const item of objects) {
      const sensorBlocks = getEffectiveBehaviors(item).filter(
        (b): b is SensorBehavior => b.enabled && b.type === "sensor"
      );
      if (sensorBlocks.length === 0) continue;
      const grp = meshMap.get(item.id);
      if (!grp) continue;

      const hostPos = new THREE.Vector3();
      grp.getWorldPosition(hostPos);
      const rotRad = (item.rotationY * Math.PI) / 180;
      let anySensorTriggeredOnPart = false;

      for (const sens of sensorBlocks) {
        const key = `${item.id}:${sens.id}`;
        let st = this.sensorStates.get(key);
        if (!st) {
          st = { holdUntilMs: 0 };
          this.sensorStates.set(key, st);
        }

        const zoneCenterWorld = new THREE.Vector3(sens.offsetX, sens.offsetY, sens.offsetZ)
          .applyAxisAngle(Y_AXIS, rotRad)
          .add(hostPos);

        let rawHit = false;
        for (const tgt of allSenseTargets) {
          if (sens.filter === "metal" && !tgt.isMetal) continue;
          if (sens.filter === "non_metal" && tgt.isMetal) continue;

          const rel = tgt.position.clone().sub(zoneCenterWorld).applyAxisAngle(Y_AXIS, -rotRad);
          const hitX = Math.abs(rel.x) <= sens.rangeX / 2 + tgt.halfSize.x;
          const hitY = Math.abs(rel.y) <= sens.rangeY / 2 + tgt.halfSize.y;
          const hitZ = Math.abs(rel.z) <= sens.rangeZ / 2 + tgt.halfSize.z;
          if (hitX && hitY && hitZ) {
            rawHit = true;
            break;
          }
        }

        if (rawHit) {
          st.holdUntilMs = nowMs + sens.holdMs;
        }
        const effectiveHit = rawHit || nowMs < st.holdUntilMs;
        const outputVal = sens.invertOutput ? !effectiveHit : effectiveHit;

        if (effectiveHit) {
          anySensorTriggeredOnPart = true;
          activeSensors.push(sens.outputTag || item.name);
        }

        if (sens.outputTag && outputVal !== st.lastSent) {
          st.lastSent = outputVal;
          pushTag(sens.outputTag, outputVal, true);
        }
      }

      const beamMat = grp.userData.sensorBeamMat as THREE.MeshBasicMaterial | undefined;
      const ledMat = grp.userData.sensorLedMat as THREE.MeshBasicMaterial | undefined;
      if (beamMat) beamMat.color.setHex(anySensorTriggeredOnPart ? 0x22c55e : 0xff3b30);
      if (ledMat) ledMat.color.setHex(anySensorTriggeredOnPart ? 0x22c55e : 0x6b7280);
    }

    // ==================================================================
    // 6. TOOL ACTION BEHAVIORS
    // ==================================================================
    for (const item of objects) {
      const toolBlocks = getEffectiveBehaviors(item).filter(
        (b): b is ToolBehavior => b.enabled && b.type === "tool"
      );
      if (toolBlocks.length === 0) continue;
      const grp = meshMap.get(item.id);
      if (!grp) continue;

      const hostPos = new THREE.Vector3();
      grp.getWorldPosition(hostPos);
      const rotRad = (item.rotationY * Math.PI) / 180;

      const tipWorld = hostPos.clone();
      const drillBit = grp.userData.drillBit as THREE.Object3D | undefined;
      const weldArc = grp.userData.weldArc as THREE.Object3D | undefined;
      const pistonGrp = grp.userData.pistonGroup as THREE.Object3D | undefined;

      if (drillBit) {
        drillBit.getWorldPosition(tipWorld);
        tipWorld.y -= 0.28;
      } else if (weldArc) {
        weldArc.getWorldPosition(tipWorld);
      } else if (item.type === "laser_head") {
        tipWorld.y += 1.24;
      }

      for (const tool of toolBlocks) {
        const key = `${item.id}:${tool.id}`;
        const fx = this.getOrCreateToolFx(key, tool.toolKind, tool.effectColor);
        const isActive =
          playing && (tool.alwaysOn || (tool.triggerTag ? Boolean(tagMap.get(tool.triggerTag)) : false));

        if (weldArc && tool.toolKind === "weld") {
          weldArc.visible = isActive;
          if (isActive) {
            const pulse = 0.85 + Math.sin(nowMs * 0.04) * 0.35;
            weldArc.scale.setScalar(pulse);
          }
        }
        if (pistonGrp && tool.toolKind === "pusher") {
          const targetZ = isActive ? 0.36 : 0.0;
          pistonGrp.position.z += (targetZ - pistonGrp.position.z) * Math.min(1, dt * 14);
        }

        let hitWorkpiece: UniversalWorkpiece | null = null;
        if (isActive) {
          activeTools.push(`${tool.toolKind.toUpperCase()}:${item.name}`);

          for (const wp of this.workpieces) {
            if (wp.collected || wp.sceneObjId === item.id) continue;

            if (tool.toolKind === "pusher") {
              if (!wp.allowPush) continue;
              const dist = wp.mesh.position.distanceTo(tipWorld);
              if (dist <= tool.reachM + Math.max(wp.halfSize.x, wp.halfSize.z)) {
                const pushDir = axisToLocalVec(tool.pushAxis).applyAxisAngle(Y_AXIS, rotRad);
                wp.velocity.x = pushDir.x * tool.pushForceMps;
                wp.velocity.z = pushDir.z * tool.pushForceMps;
                hitWorkpiece = wp;
              }
            } else {
              const dx = Math.abs(wp.mesh.position.x - tipWorld.x);
              const dz = Math.abs(wp.mesh.position.z - tipWorld.z);
              const wpTopY = wp.mesh.position.y + wp.topOffsetY;
              const dy = tipWorld.y - wpTopY;

              const withinXZ = dx <= wp.halfSize.x + 0.08 && dz <= wp.halfSize.z + 0.08;
              const withinY = dy >= -0.22 && dy <= tool.reachM;

              if (withinXZ && withinY) {
                hitWorkpiece = wp;
                this.stampMarkOnWorkpiece(wp, tipWorld, tool, nowMs);
                break;
              }
            }
          }
        }

        if (fx.beam) {
          if (isActive) {
            const targetY = hitWorkpiece
              ? hitWorkpiece.mesh.position.y + hitWorkpiece.topOffsetY
              : Math.max(0.02, tipWorld.y - tool.reachM);
            const len = Math.max(0.05, tipWorld.y - targetY);
            fx.beam.visible = true;
            fx.beam.scale.set(1, len, 1);
            fx.beam.position.set(tipWorld.x, targetY + len / 2, tipWorld.z);
          } else {
            fx.beam.visible = false;
          }
        }
        if (fx.spark) {
          if (isActive && hitWorkpiece) {
            fx.spark.visible = true;
            fx.spark.position.set(
              tipWorld.x,
              hitWorkpiece.mesh.position.y + hitWorkpiece.topOffsetY + 0.02,
              tipWorld.z
            );
            const s = 0.8 + Math.sin(nowMs * 0.05) * 0.3;
            fx.spark.scale.setScalar(s);
          } else {
            fx.spark.visible = false;
          }
        }

        const feedbackVal = tool.toolKind === "laser" ? isActive : Boolean(isActive && hitWorkpiece);
        if (tool.activeFeedbackTag && feedbackVal !== fx.lastActiveSent) {
          fx.lastActiveSent = feedbackVal;
          pushTag(tool.activeFeedbackTag, feedbackVal, true);
        }
      }
    }

    // ==================================================================
    // 7. DESPAWNER / COLLECTOR ZONE BEHAVIORS
    // ==================================================================
    if (playing) {
      const toRemoveIds = new Set<string>();

      for (const item of objects) {
        const despawnBlocks = getEffectiveBehaviors(item).filter(
          (b): b is DespawnerBehavior => b.enabled && b.type === "despawner"
        );
        if (despawnBlocks.length === 0) continue;
        const grp = meshMap.get(item.id);
        if (!grp) continue;

        const hostPos = new THREE.Vector3();
        grp.getWorldPosition(hostPos);
        const rotRad = (item.rotationY * Math.PI) / 180;

        for (const desp of despawnBlocks) {
          const zoneCenter = new THREE.Vector3(desp.offsetX, desp.offsetY, desp.offsetZ)
            .applyAxisAngle(Y_AXIS, rotRad)
            .add(hostPos);

          for (const wp of this.workpieces) {
            if (wp.collected || toRemoveIds.has(wp.id) || wp.sceneObjId === item.id) continue;
            const rel = wp.mesh.position.clone().sub(zoneCenter).applyAxisAngle(Y_AXIS, -rotRad);
            const inZone =
              Math.abs(rel.x) <= desp.rangeX / 2 + wp.halfSize.x * 0.4 &&
              Math.abs(rel.y) <= desp.rangeY / 2 + wp.halfSize.y * 0.5 &&
              Math.abs(rel.z) <= desp.rangeZ / 2 + wp.halfSize.z * 0.4;

            if (inZone) {
              this.collectedTotal += 1;
              if (wp.kind === "spawned") {
                toRemoveIds.add(wp.id);
              } else {
                wp.collected = true;
                wp.mesh.visible = false;
              }
              if (desp.countTag) {
                const cur = Number(tagMap.get(desp.countTag) ?? 0);
                const next = cur + 1;
                tagMap.set(desp.countTag, next);
                pushTag(desp.countTag, next, true);
              }
              if (desp.pulseTag) {
                pushTag(desp.pulseTag, true, true);
                this.despawnerPulses.push({ tagId: desp.pulseTag, offAtMs: nowMs + 250 });
              }
            }
          }
        }
      }

      if (toRemoveIds.size > 0) {
        const remaining: UniversalWorkpiece[] = [];
        for (const wp of this.workpieces) {
          if (toRemoveIds.has(wp.id)) {
            this.rootGroup.remove(wp.mesh);
            disposeObjectTree(wp.mesh);
          } else {
            remaining.push(wp);
          }
        }
        this.workpieces = remaining;
      }
    }

    return {
      activeParts: this.workpieces.filter((w) => !w.collected).length,
      spawnedTotal: this.spawnedTotal,
      collectedTotal: this.collectedTotal,
      activeSensors,
      activeTools,
    };
  }
}
