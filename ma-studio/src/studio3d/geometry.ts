import * as THREE from "three";
import { PART_CATALOG, type SceneObjectItem } from "./catalog";

export function buildPartGroup(item: SceneObjectItem): THREE.Group {
  const group = new THREE.Group();
  group.userData.sceneObjId = item.id;
  group.userData.partType = item.type;

  const steelMat = new THREE.MeshStandardMaterial({ color: 0x6b7785, metalness: 0.45, roughness: 0.42 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x2c333d, metalness: 0.4, roughness: 0.52 });
  const aluMat = new THREE.MeshStandardMaterial({ color: 0xc2cbd6, metalness: 0.55, roughness: 0.32 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x1d5b9b, metalness: 0.25, roughness: 0.45 });
  const hazardMat = new THREE.MeshStandardMaterial({ color: 0xd9722b, metalness: 0.2, roughness: 0.48 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xc9a34e, metalness: 0.65, roughness: 0.3 });

  if (item.type === "conveyor") {
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1, 0.12, 0.86), darkMetalMat);
    bed.position.set(0, 0.72, 0);
    group.add(bed);

    const railL = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.16, 0.06), aluMat);
    railL.position.set(0, 0.74, 0.45);
    const railR = railL.clone();
    railR.position.z = -0.45;
    group.add(railL, railR);

    const legGeo = new THREE.BoxGeometry(0.06, 0.72, 0.06);
    for (const [lx, lz] of [
      [-0.44, 0.4],
      [-0.44, -0.4],
      [0.44, 0.4],
      [0.44, -0.4],
    ] as [number, number][]) {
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
  } else if (item.type === "roller_conveyor") {
    const railL = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.14, 0.06), accentMat);
    railL.position.set(0, 0.74, 0.44);
    const railR = railL.clone();
    railR.position.z = -0.44;
    group.add(railL, railR);

    const legGeo = new THREE.BoxGeometry(0.06, 0.72, 0.06);
    for (const [lx, lz] of [
      [-0.44, 0.42],
      [-0.44, -0.42],
      [0.44, 0.42],
      [0.44, -0.42],
    ] as [number, number][]) {
      const leg = new THREE.Mesh(legGeo, steelMat);
      leg.position.set(lx, 0.36, lz);
      group.add(leg);
    }

    const rollerGroup = new THREE.Group();
    const rollerGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.82, 14);
    rollerGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const r = new THREE.Mesh(rollerGeo, aluMat);
      r.position.set(-0.45 + i * 0.1, 0.76, 0);
      rollerGroup.add(r);
    }
    group.add(rollerGroup);
    group.userData.rollerGroup = rollerGroup;
  } else if (item.type === "alu_profile") {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.08, 0.08), aluMat);
    beam.position.set(0, 0.04, 0);
    const slotTop = new THREE.Mesh(new THREE.BoxGeometry(1.004, 0.014, 0.022), darkMetalMat);
    slotTop.position.set(0, 0.076, 0);
    const slotSide1 = new THREE.Mesh(new THREE.BoxGeometry(1.004, 0.022, 0.014), darkMetalMat);
    slotSide1.position.set(0, 0.04, 0.036);
    const slotSide2 = slotSide1.clone();
    slotSide2.position.z = -0.036;
    const cap1 = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.082, 0.082), darkMetalMat);
    cap1.position.set(0.5, 0.04, 0);
    const cap2 = cap1.clone();
    cap2.position.x = -0.5;
    group.add(beam, slotTop, slotSide1, slotSide2, cap1, cap2);
  } else if (item.type === "frame_block") {
    const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), steelMat);
    cube.position.set(0, 0.5, 0);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.003, 1.003, 1.003)),
      new THREE.LineBasicMaterial({ color: 0x262c35 })
    );
    edges.position.set(0, 0.5, 0);
    group.add(cube, edges);
  } else if (item.type === "safety_guard") {
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 0.03),
      new THREE.MeshStandardMaterial({
        color: 0x94b8d7,
        transparent: true,
        opacity: 0.34,
        roughness: 0.15,
      })
    );
    glass.position.set(0, 0.5, 0);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.05, 0.06), hazardMat);
    topBar.position.set(0, 1.0, 0);
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.06, 0.06), darkMetalMat);
    botBar.position.set(0, 0.03, 0);
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.0, 0.06), darkMetalMat);
    postL.position.set(-0.49, 0.5, 0);
    const postR = postL.clone();
    postR.position.x = 0.49;
    group.add(glass, topBar, botBar, postL, postR);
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
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.5, 20), bodyMat);
    body.rotation.z = Math.PI / 2;
    body.position.set(0, 0.3, 0);
    group.add(body);
    group.userData.motorBodyMat = bodyMat;

    const termBox = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.16), darkMetalMat);
    termBox.position.set(-0.04, 0.52, 0);
    group.add(termBox);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.24, 14), aluMat);
    shaft.rotation.z = Math.PI / 2;
    shaft.position.set(-0.34, 0.3, 0);
    group.add(shaft);

    const fan = new THREE.Group();
    fan.position.set(0.28, 0.3, 0);
    const blade1 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.32, 0.06), hazardMat);
    const blade2 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, 0.32), hazardMat);
    fan.add(blade1, blade2);
    group.add(fan);
    group.userData.motorFan = fan;
  } else if (item.type === "stepper_motor") {
    const stack = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.28), darkMetalMat);
    stack.position.set(0, 0.15, 0);
    const frontCap = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.04), aluMat);
    frontCap.position.set(0, 0.15, 0.15);
    const rearCap = frontCap.clone();
    rearCap.position.z = -0.15;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.03, 18), aluMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.15, 0.18);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.14, 14), steelMat);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.set(0, 0.15, 0.25);
    group.add(stack, frontCap, rearCap, collar, shaft);
    group.userData.motorFan = shaft;
  } else if (item.type === "servo_motor") {
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x20252d,
      metalness: 0.45,
      roughness: 0.38,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.5,
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.24), bodyMat);
    body.position.set(0, 0.14, 0);
    const flange = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.3, 0.3), aluMat);
    flange.position.set(-0.19, 0.15, 0);
    const encoder = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.2), accentMat);
    encoder.position.set(0.22, 0.14, 0);
    const conn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.09, 12), hazardMat);
    conn.position.set(0.18, 0.28, 0);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.16, 14), aluMat);
    shaft.rotation.z = Math.PI / 2;
    shaft.position.set(-0.28, 0.15, 0);
    group.add(body, flange, encoder, conn, shaft);
    group.userData.motorBodyMat = bodyMat;
  } else if (item.type === "drive_belt") {
    const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.09, 20), aluMat);
    p1.rotation.x = Math.PI / 2;
    p1.position.set(-0.22, 0.12, 0);
    const p2 = p1.clone();
    p2.position.set(0.22, 0.12, 0);
    const hub1 = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.12, 12), hazardMat);
    hub1.rotation.x = Math.PI / 2;
    hub1.position.set(-0.22, 0.12, 0);
    const hub2 = hub1.clone();
    hub2.position.set(0.22, 0.12, 0);

    const beltTop = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.025, 0.08), darkMetalMat);
    beltTop.position.set(0, 0.225, 0);
    const beltBot = beltTop.clone();
    beltBot.position.y = 0.015;
    group.add(p1, p2, hub1, hub2, beltTop, beltBot);
    group.userData.drivePulleys = [p1, p2];
  } else if (item.type === "laser_head") {
    const postGeo = new THREE.BoxGeometry(0.07, 1.85, 0.07);
    for (const [px, pz] of [
      [-0.48, 0.58],
      [0.48, 0.58],
      [-0.48, -0.58],
      [0.48, -0.58],
    ] as [number, number][]) {
      const p = new THREE.Mesh(postGeo, steelMat);
      p.position.set(px, 0.925, pz);
      group.add(p);
    }

    const xRailF = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.07, 0.07), aluMat);
    xRailF.position.set(0, 1.82, 0.58);
    const xRailB = xRailF.clone();
    xRailB.position.z = -0.58;
    group.add(xRailF, xRailB);

    // Subtle travel limit boundary outline (X: ±0.42m, Z: ±0.40m)
    const limitOutline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.84, 0.02, 0.8)),
      new THREE.LineBasicMaterial({ color: 0xe03e3e, transparent: true, opacity: 0.35 })
    );
    limitOutline.position.set(0, 0.8, 0);
    group.add(limitOutline);

    const carriageX = new THREE.Group();
    const zBeam = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 1.24), darkMetalMat);
    zBeam.position.set(0, 1.74, 0);
    const sliderF = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.1), hazardMat);
    sliderF.position.set(0, 1.82, 0.58);
    const sliderB = sliderF.clone();
    sliderB.position.z = -0.58;
    carriageX.add(zBeam, sliderF, sliderB);

    const carriageZ = new THREE.Group();
    const headBody = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.3, 0.22), accentMat);
    headBody.position.set(0, 1.56, 0);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.068, 0.14, 16), darkMetalMat);
    nozzle.position.set(0, 1.35, 0);
    carriageZ.add(headBody, nozzle);

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.011, 1, 10),
      new THREE.MeshBasicMaterial({ color: 0xff2d20, transparent: true, opacity: 0.9 })
    );
    beam.position.set(0, 1.13, 0);
    beam.scale.y = 0.3;
    beam.visible = false;
    carriageZ.add(beam);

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
  } else if (item.type === "stopper") {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.48), darkMetalMat);
    housing.position.set(0, 0.09, 0);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.44), hazardMat);
    plate.position.set(0, 0.24, 0);
    group.add(housing, plate);
    group.userData.stopperPlate = plate;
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
  } else if (item.type === "sensor_post") {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.95, 12), aluMat);
    pole.position.set(0, 0.475, 0);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.04, 14), darkMetalMat);
    foot.position.set(0, 0.02, 0);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.12), hazardMat);
    head.position.set(0, 0.88, 0);

    const ledMat = new THREE.MeshBasicMaterial({ color: 0x6b7280 });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 10), ledMat);
    led.position.set(0, 0.96, 0);

    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xff3b30,
      transparent: true,
      opacity: 0.55,
    });
    const beamRay = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.96, 8), beamMat);
    beamRay.rotation.x = Math.PI / 2;
    beamRay.position.set(0, 0.88, -0.52);

    group.add(pole, foot, head, led, beamRay);
    group.userData.sensorBeamMat = beamMat;
    group.userData.sensorLedMat = ledMat;
  } else if (item.type === "inductive_sensor") {
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.04), steelMat);
    bracket.position.set(0, 0.07, 0.06);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.22, 16), brassMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.12, -0.02);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.03, 16), accentMat);
    tip.rotation.x = Math.PI / 2;
    tip.position.set(0, 0.12, -0.14);

    const ledMat = new THREE.MeshBasicMaterial({ color: 0x926218 });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 10), ledMat);
    led.position.set(0, 0.12, 0.1);

    const fieldMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    const fieldZone = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.04, 0.42, 12), fieldMat);
    fieldZone.rotation.x = Math.PI / 2;
    fieldZone.position.set(0, 0.12, -0.36);

    group.add(bracket, barrel, tip, led, fieldZone);
    group.userData.sensorLedMat = ledMat;
    group.userData.sensorBeamMat = fieldMat;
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
    const block = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, 0.28), aluMat);
    block.position.set(0, 0.1, 0);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.282, 0.202, 0.282)),
      new THREE.LineBasicMaterial({ color: 0x4b5563 })
    );
    edges.position.set(0, 0.1, 0);
    group.add(block, edges);
  }

  return group;
}

function disposeGroup(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else {
        mesh.material.dispose();
      }
    }
  });
}

const THUMB_CACHE: Partial<Record<"light" | "dark", Record<string, string>>> = {};

export function getPartThumbnails(theme: "light" | "dark"): Record<string, string> {
  const cached = THUMB_CACHE[theme];
  if (cached) return cached;

  const result: Record<string, string> = {};
  try {
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
    });
    renderer.setSize(144, 100);
    renderer.setPixelRatio(1);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(theme === "dark" ? 0x1d2127 : 0xeef1f5);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x4b5563, 1.15);
    const key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(5, 9, 7);
    const fill = new THREE.DirectionalLight(0xaac8eb, 0.45);
    fill.position.set(-5, 3, -5);
    scene.add(hemi, key, fill);

    const cam = new THREE.PerspectiveCamera(36, 144 / 100, 0.05, 50);

    for (const bp of PART_CATALOG) {
      const dummy: SceneObjectItem = {
        id: `thumb-${bp.type}`,
        type: bp.type,
        name: bp.label,
        position: [0, 0, 0],
        rotationY: 0,
        scale: [1, 1, 1],
        bindTag: "",
      };
      const mesh = buildPartGroup(dummy);
      if (bp.type === "conveyor" || bp.type === "roller_conveyor") {
        mesh.scale.set(2.2, 1, 1);
      } else if (bp.type === "alu_profile") {
        mesh.scale.set(1.4, 1, 1);
      }
      scene.add(mesh);

      const box = new THREE.Box3().setFromObject(mesh);
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);

      const maxDim = Math.max(size.x, size.y, size.z, 0.24);
      const fovRad = (cam.fov * Math.PI) / 180;
      const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.48;

      cam.position.set(
        center.x + dist * 0.72,
        center.y + dist * 0.56,
        center.z + dist * 0.72
      );
      cam.lookAt(center);

      renderer.render(scene, cam);
      result[bp.type] = renderer.domElement.toDataURL("image/png");

      scene.remove(mesh);
      disposeGroup(mesh);
    }

    renderer.dispose();
    THUMB_CACHE[theme] = result;
  } catch {
    return {};
  }
  return result;
}
