import { attachExternalModel } from "./modelLoader";
import * as THREE from "three";
import type { SceneObjectItem, WorkpieceShape } from "./catalog";

/* =====================================================================
   Multi-Shape Workpiece Geometry Builder (Box / Cylinder / Hex / Star / Ring)
   ===================================================================== */
export function buildWorkpieceGeometry(
  shape: WorkpieceShape,
  widthM: number,
  heightM: number,
  depthM: number
): THREE.BufferGeometry {
  if (shape === "cylinder") {
    const geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 28);
    geo.scale(widthM, heightM, depthM);
    return geo;
  }

  if (shape === "hex") {
    const geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 6);
    geo.scale(widthM, heightM, depthM);
    return geo;
  }

  if (shape === "star") {
    const star = new THREE.Shape();
    const spikes = 5;
    const outerR = 0.5;
    const innerR = 0.22;
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) star.moveTo(x, y);
      else star.lineTo(x, y);
    }
    star.closePath();

    const geo = new THREE.ExtrudeGeometry(star, {
      depth: 1,
      bevelEnabled: false,
      curveSegments: 8,
    });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -0.5, 0);
    geo.scale(widthM, heightM, depthM);
    geo.computeVertexNormals();
    return geo;
  }

  if (shape === "ring") {
    const ring = new THREE.Shape();
    ring.absarc(0, 0, 0.5, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, 0.25, 0, Math.PI * 2, true);
    ring.holes.push(hole);

    const geo = new THREE.ExtrudeGeometry(ring, {
      depth: 1,
      bevelEnabled: false,
      curveSegments: 24,
    });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -0.5, 0);
    geo.scale(widthM, heightM, depthM);
    geo.computeVertexNormals();
    return geo;
  }

  return new THREE.BoxGeometry(widthM, heightM, depthM);
}

/* =====================================================================
   Modular Industrial 3D Part Builder (Realistic Mechanical Alignment)
   ===================================================================== */
export function buildPartGroup(item: SceneObjectItem, apiBase = "http://127.0.0.1:8000"): THREE.Group {
  const root = new THREE.Group();
  root.userData.sceneObjId = item.id;
  root.userData.partType = item.type;

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x7b8794,
    metalness: 0.58,
    roughness: 0.36,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x2c333b,
    metalness: 0.48,
    roughness: 0.48,
  });
  const alumMat = new THREE.MeshStandardMaterial({
    color: 0xbac4d0,
    metalness: 0.68,
    roughness: 0.26,
  });
  const accentBlueMat = new THREE.MeshStandardMaterial({
    color: 0x2563eb,
    metalness: 0.35,
    roughness: 0.4,
  });
  const accentOrangeMat = new THREE.MeshStandardMaterial({
    color: 0xd97706,
    metalness: 0.3,
    roughness: 0.42,
  });
  const yellowMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    metalness: 0.25,
    roughness: 0.45,
  });

  if (item.modelUrl) {
    attachExternalModel(root, item.modelUrl, apiBase);
  } else {
    switch (item.type) {
    /* ------------------------------------------------------------------
       1. WORKPIECE SPAWNER & DESPAWNER
       ------------------------------------------------------------------ */
    case "workpiece_spawner": {
      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.42), accentBlueMat);
      collar.position.y = 0.2;
      root.add(collar);

      const chuteMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
      });
      const zone = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.22, 0.38), chuteMat);
      zone.position.y = 0.06;
      root.add(zone);

      const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.14, 12), accentBlueMat);
      arrow.rotation.x = Math.PI;
      arrow.position.y = 0.05;
      root.add(arrow);

      const ledMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 10), ledMat);
      led.position.set(0.16, 0.26, 0.16);
      root.add(led);
      root.userData.spawnerLedMat = ledMat;
      break;
    }

    case "workpiece_despawner": {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 0.66), accentOrangeMat);
      frame.position.y = 0.03;
      root.add(frame);

      const zoneMat = new THREE.MeshStandardMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
      });
      const zone = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.26, 0.62), zoneMat);
      zone.position.y = 0.16;
      root.add(zone);
      break;
    }

    /* ------------------------------------------------------------------
       2. MODULAR MACHINING
       ------------------------------------------------------------------ */
    case "linear_slide": {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.05, 0.14), alumMat);
      rail.position.y = 0.525;
      root.add(rail);

      const topCap = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.2), darkMetalMat);
      topCap.position.y = 1.05;
      root.add(topCap);

      const botCap = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.2), darkMetalMat);
      botCap.position.y = 0.04;
      root.add(botCap);

      const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.96, 12), steelMat);
      screw.position.set(0, 0.525, 0.085);
      root.add(screw);

      const carriage = new THREE.Group();
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.2, 0.12), accentBlueMat);
      plate.position.set(0, 0.55, 0.13);
      carriage.add(plate);
      root.add(carriage);
      root.userData.slideCarriage = carriage;
      break;
    }

    case "drill_spindle": {
      const motorBox = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.3, 18), darkMetalMat);
      motorBox.position.y = 0.52;
      root.add(motorBox);

      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.26), accentBlueMat);
      collar.position.y = 0.34;
      root.add(collar);

      const bitGroup = new THREE.Group();
      bitGroup.position.y = 0.26;

      const chuck = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.055, 0.11, 16), steelMat);
      chuck.position.y = -0.04;
      bitGroup.add(chuck);

      const bit = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.018, 0.24, 10), alumMat);
      bit.position.y = -0.2;
      bitGroup.add(bit);

      const flute = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.18, 0.014), darkMetalMat);
      flute.position.y = -0.19;
      bitGroup.add(flute);

      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.04, 10), alumMat);
      tip.rotation.x = Math.PI;
      tip.position.y = -0.34;
      bitGroup.add(tip);

      root.add(bitGroup);
      root.userData.drillBit = bitGroup;
      break;
    }

    case "welding_torch": {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.28, 16), darkMetalMat);
      body.position.y = 0.4;
      root.add(body);

      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.025, 0.18, 14), accentOrangeMat);
      neck.position.y = 0.18;
      root.add(neck);

      const nozzle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.028, 0.018, 0.09, 14),
        new THREE.MeshStandardMaterial({ color: 0xb87333, metalness: 0.75, roughness: 0.25 })
      );
      nozzle.position.y = 0.05;
      root.add(nozzle);

      const arcMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc });
      const arc = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 12), arcMat);
      arc.position.y = -0.02;
      arc.visible = false;
      root.add(arc);
      root.userData.weldArc = arc;
      break;
    }

    case "rotary_table": {
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.68, 22), darkMetalMat);
      ped.position.y = 0.34;
      root.add(ped);

      const topGroup = new THREE.Group();
      topGroup.position.y = 0.72;

      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.1, 28), alumMat);
      topGroup.add(disc);

      const strip1 = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.015, 0.06), accentOrangeMat);
      strip1.position.y = 0.055;
      topGroup.add(strip1);

      const strip2 = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.015, 1.06), darkMetalMat);
      strip2.position.y = 0.055;
      topGroup.add(strip2);

      root.add(topGroup);
      root.userData.rotaryTop = topGroup;
      break;
    }

    case "robot_arm": {
      const baseFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.26, 20), darkMetalMat);
      baseFoot.position.y = 0.13;
      root.add(baseFoot);

      const turret = new THREE.Group();
      turret.position.y = 0.26;

      const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.26, 0.32), accentOrangeMat);
      shoulder.position.y = 0.13;
      turret.add(shoulder);

      const lowerArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.68, 0.18), accentOrangeMat);
      lowerArm.position.set(0, 0.5, 0.08);
      lowerArm.rotation.x = 0.22;
      turret.add(lowerArm);

      const elbow = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.24, 16), darkMetalMat);
      elbow.rotation.z = Math.PI / 2;
      elbow.position.set(0, 0.82, 0.15);
      turret.add(elbow);

      const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.14, 0.62), alumMat);
      upperArm.position.set(0, 0.84, 0.44);
      turret.add(upperArm);

      const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.16, 14), darkMetalMat);
      wrist.position.set(0, 0.74, 0.72);
      turret.add(wrist);

      root.add(turret);
      root.userData.robotBase = turret;
      break;
    }

    /* ------------------------------------------------------------------
       3. CONVEYORS (With Side Drive Shaft Stub for Timing Pulley)
       ------------------------------------------------------------------ */
    case "conveyor":
    case "roller_conveyor": {
      const isRoller = item.type === "roller_conveyor";
      const frameH = 0.11;
      const bedY = 0.73;

      for (const zSign of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(1.0, frameH, 0.06), steelMat);
        rail.position.set(0, bedY, zSign * 0.4);
        root.add(rail);
      }

      for (const xPos of [-0.42, 0.42]) {
        for (const zSign of [-1, 1]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, bedY - 0.04, 0.05), darkMetalMat);
          leg.position.set(xPos, (bedY - 0.04) / 2, zSign * 0.38);
          root.add(leg);
        }
      }

      // Pillow-block bearing housing + drive shaft protruding on +Z at left drive end
      const bearingBlock = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.08, 0.04), darkMetalMat);
      bearingBlock.position.set(-0.48, bedY + 0.02, 0.44);
      root.add(bearingBlock);

      const driveShaftGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.14, 12);
      driveShaftGeo.rotateX(Math.PI / 2);
      const driveShaft = new THREE.Mesh(driveShaftGeo, alumMat);
      driveShaft.position.set(-0.48, bedY + 0.02, 0.47);
      root.add(driveShaft);

      if (isRoller) {
        const rollerGroup = new THREE.Group();
        for (let i = 0; i < 12; i++) {
          const rx = -0.45 + (i / 11) * 0.9;
          const rollerGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.74, 12);
          rollerGeo.rotateX(Math.PI / 2);
          const roller = new THREE.Mesh(rollerGeo, alumMat);
          roller.position.set(rx, bedY + 0.02, 0);
          rollerGroup.add(roller);
        }
        root.add(rollerGroup);
        root.userData.rollerGroup = rollerGroup;
      } else {
        const beltMat = new THREE.MeshStandardMaterial({
          color: 0x22272e,
          roughness: 0.85,
          metalness: 0.1,
        });
        const belt = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.05, 0.74), beltMat);
        belt.position.set(0, bedY + 0.03, 0);
        root.add(belt);

        const slatGroup = new THREE.Group();
        const slatMat = new THREE.MeshStandardMaterial({ color: 0x3b444f, roughness: 0.7 });
        for (let i = 0; i < 12; i++) {
          const slat = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.008, 0.72), slatMat);
          slat.position.set(-0.46 + (i / 12) * 0.96, bedY + 0.057, 0);
          slatGroup.add(slat);
        }
        root.add(slatGroup);
        root.userData.beltSlatGroup = slatGroup;

        const rollerGroup = new THREE.Group();
        for (const xEnd of [-0.48, 0.48]) {
          const drumGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.76, 16);
          drumGeo.rotateX(Math.PI / 2);
          const drum = new THREE.Mesh(drumGeo, alumMat);
          drum.position.set(xEnd, bedY + 0.02, 0);
          rollerGroup.add(drum);
        }
        root.add(rollerGroup);
        root.userData.rollerGroup = rollerGroup;
      }
      break;
    }

    /* ------------------------------------------------------------------
       4. REALISTIC MOTORS & VERTICAL TIMING BELT DRIVE
       ------------------------------------------------------------------ */
    case "motor":
    case "servo_motor": {
      const isServo = item.type === "servo_motor";
      const bodyMat = new THREE.MeshStandardMaterial({
        color: isServo ? 0x1e293b : 0x2563eb,
        metalness: 0.48,
        roughness: 0.34,
      });
      root.userData.motorBodyMat = bodyMat;

      if (isServo) {
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.24), bodyMat);
        body.position.y = 0.2;
        root.add(body);
        const flange = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.26, 0.26), alumMat);
        flange.position.set(0.22, 0.2, 0);
        root.add(flange);
      } else {
        // Stator housing
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.36, 22), bodyMat);
        body.rotation.z = Math.PI / 2;
        body.position.y = 0.2;
        root.add(body);

        // Cooling fins around stator
        for (let i = -3; i <= 3; i++) {
          const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.016, 22), bodyMat);
          fin.rotation.z = Math.PI / 2;
          fin.position.set(i * 0.044, 0.2, 0);
          root.add(fin);
        }

        // Front drive endbell & rear fan cowl
        const frontBell = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.165, 0.06, 20), steelMat);
        frontBell.rotation.z = Math.PI / 2;
        frontBell.position.set(0.21, 0.2, 0);
        root.add(frontBell);

        const fanCowl = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.15, 0.1, 20), darkMetalMat);
        fanCowl.rotation.z = Math.PI / 2;
        fanCowl.position.set(-0.22, 0.2, 0);
        root.add(fanCowl);

        // Top terminal junction box
        const jbox = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.14), darkMetalMat);
        jbox.position.set(0.02, 0.38, 0);
        root.add(jbox);
      }

      // Base mounting feet touching y = 0
      const mount = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.045, 0.32), darkMetalMat);
      mount.position.y = 0.0225;
      root.add(mount);

      // Output shaft extending along +X to x = +0.39 at y = 0.20 (couples cleanly into timing pulley)
      const shaftGroup = new THREE.Group();
      shaftGroup.position.set(0.24, 0.2, 0);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.16, 14), alumMat);
      shaft.rotation.z = Math.PI / 2;
      shaft.position.x = 0.07;
      shaftGroup.add(shaft);

      const keyway = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.014, 0.014), accentOrangeMat);
      keyway.position.set(0.08, 0.026, 0);
      shaftGroup.add(keyway);

      root.add(shaftGroup);
      root.userData.motorFan = shaftGroup;
      break;
    }

    case "stepper_motor": {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.22), darkMetalMat);
      body.position.y = 0.11;
      root.add(body);

      const face = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.03), alumMat);
      face.position.set(0, 0.11, 0.115);
      root.add(face);

      const shaftGroup = new THREE.Group();
      shaftGroup.position.set(0, 0.11, 0.17);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 12), steelMat);
      shaft.rotation.x = Math.PI / 2;
      shaftGroup.add(shaft);
      const marker = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.015, 0.015), accentOrangeMat);
      marker.position.z = 0.04;
      shaftGroup.add(marker);
      root.add(shaftGroup);
      root.userData.motorFan = shaftGroup;
      break;
    }

    case "drive_belt": {
      // Realistic Vertical Timing Belt Drive (Bottom Pulley y=0.12, Top Pulley y=0.67, Axles along Z)
      const bandMat = new THREE.MeshStandardMaterial({
        color: 0x18181b,
        roughness: 0.85,
        metalness: 0.08,
      });

      const makeTimingPulley = (yPos: number, radius: number) => {
        const grp = new THREE.Group();
        grp.position.set(0, yPos, 0);

        const coreGeo = new THREE.CylinderGeometry(radius, radius, 0.052, 20);
        coreGeo.rotateX(Math.PI / 2);
        grp.add(new THREE.Mesh(coreGeo, alumMat));

        // Front & rear retaining flanges
        for (const zOff of [-0.028, 0.028]) {
          const flangeGeo = new THREE.CylinderGeometry(radius + 0.012, radius + 0.012, 0.008, 20);
          flangeGeo.rotateX(Math.PI / 2);
          const flange = new THREE.Mesh(flangeGeo, steelMat);
          flange.position.z = zOff;
          grp.add(flange);
        }

        // Hub nut + spoke bar so rotation around Z is visually obvious
        const hubGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.072, 12);
        hubGeo.rotateX(Math.PI / 2);
        grp.add(new THREE.Mesh(hubGeo, darkMetalMat));

        const spoke = new THREE.Mesh(new THREE.BoxGeometry(radius * 1.4, 0.016, 0.068), accentOrangeMat);
        grp.add(spoke);

        return grp;
      };

      const pBottom = makeTimingPulley(0.12, 0.068);
      const pTop = makeTimingPulley(0.67, 0.068);
      root.add(pBottom);
      root.add(pTop);

      // Left & right vertical timing belt runs connecting both pulleys tangentially
      const beltSpan = 0.55;
      const beltMidY = 0.395;
      for (const xSide of [-0.072, 0.072]) {
        const run = new THREE.Mesh(new THREE.BoxGeometry(0.014, beltSpan, 0.042), bandMat);
        run.position.set(xSide, beltMidY, 0);
        root.add(run);
      }

      // Belt wrap sleeves around pulleys
      for (const yPos of [0.12, 0.67]) {
        const wrapGeo = new THREE.CylinderGeometry(0.076, 0.076, 0.042, 22, 1, true);
        wrapGeo.rotateX(Math.PI / 2);
        const wrap = new THREE.Mesh(wrapGeo, bandMat);
        wrap.position.set(0, yPos, 0);
        root.add(wrap);
      }

      // Shaft coupler collars extending toward -Z (conveyor) and +Z (motor)
      const topCouplerGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.08, 14);
      topCouplerGeo.rotateX(Math.PI / 2);
      const topCoupler = new THREE.Mesh(topCouplerGeo, steelMat);
      topCoupler.position.set(0, 0.67, -0.05);
      root.add(topCoupler);

      const botCouplerGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.09, 14);
      botCouplerGeo.rotateX(Math.PI / 2);
      const botCoupler = new THREE.Mesh(botCouplerGeo, steelMat);
      botCoupler.position.set(0, 0.12, 0.05);
      root.add(botCoupler);

      // Store under drivePulleysZ so Z-axis pulley rotation spins cleanly without wobble
      root.userData.drivePulleysZ = [pBottom, pTop];
      break;
    }

    /* ------------------------------------------------------------------
       5. LASER, VISION, SENSORS, PUSHER, STOPPER, CABINET
       ------------------------------------------------------------------ */
    case "laser_head": {
      for (const xS of [-0.5, 0.5]) {
        for (const zS of [-0.55, 0.55]) {
          const col = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.55, 0.07), alumMat);
          col.position.set(xS, 0.775, zS);
          root.add(col);
        }
      }
      for (const zS of [-0.55, 0.55]) {
        const topX = new THREE.Mesh(new THREE.BoxGeometry(1.07, 0.07, 0.07), darkMetalMat);
        topX.position.set(0, 1.55, zS);
        root.add(topX);
      }

      const carriageX = new THREE.Group();
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 1.12), accentBlueMat);
      bridge.position.y = 1.48;
      carriageX.add(bridge);

      const carriageZ = new THREE.Group();
      const headBox = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.24, 0.2), darkMetalMat);
      headBox.position.y = 1.4;
      carriageZ.add(headBox);

      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.02, 0.14, 14), accentOrangeMat);
      nozzle.position.y = 1.24;
      carriageZ.add(nozzle);

      const beamMat = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 8), beamMat);
      beam.visible = false;
      carriageZ.add(beam);

      const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffcc33 });
      const spark = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 10), sparkMat);
      spark.visible = false;
      carriageZ.add(spark);

      carriageX.add(carriageZ);
      root.add(carriageX);

      root.userData.laserCarriageX = carriageX;
      root.userData.laserCarriageZ = carriageZ;
      root.userData.laserBeam = beam;
      root.userData.laserSpark = spark;
      break;
    }

    case "vision_arch": {
      for (const zS of [-0.56, 0.56]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.65, 0.08), alumMat);
        post.position.set(0, 0.825, zS);
        root.add(post);
      }
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 1.2), darkMetalMat);
      bar.position.set(0, 1.65, 0);
      root.add(bar);

      const cam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.22), accentBlueMat);
      cam.position.set(0, 1.5, 0);
      root.add(cam);

      const ledMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.4,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.02, 10, 20), ledMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 1.39, 0);
      root.add(ring);
      root.userData.visionLedMat = ledMat;
      break;
    }

    case "sensor_post": {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.96, 12), steelMat);
      post.position.y = 0.48;
      root.add(post);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.12), darkMetalMat);
      head.position.y = 0.9;
      root.add(head);

      const ledMat = new THREE.MeshBasicMaterial({ color: 0x6b7280 });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 10), ledMat);
      led.position.set(0, 0.98, 0);
      root.add(led);

      const beamMat = new THREE.MeshBasicMaterial({
        color: 0xff3b30,
        transparent: true,
        opacity: 0.65,
      });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1.05, 8), beamMat);
      beam.rotation.x = Math.PI / 2;
      beam.position.set(0, 0.88, -0.55);
      root.add(beam);

      root.userData.sensorBeamMat = beamMat;
      root.userData.sensorLedMat = ledMat;
      break;
    }

    case "inductive_sensor": {
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.08), steelMat);
      bracket.position.y = 0.08;
      root.add(bracket);

      const probe = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.24, 14), alumMat);
      probe.rotation.x = Math.PI / 2;
      probe.position.set(0, 0.12, -0.1);
      root.add(probe);

      const ledMat = new THREE.MeshBasicMaterial({ color: 0x926218 });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 10), ledMat);
      led.position.set(0, 0.18, 0);
      root.add(led);

      const beamMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.35,
      });
      const zone = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.48, 14), beamMat);
      zone.rotation.x = -Math.PI / 2;
      zone.position.set(0, 0.12, -0.44);
      root.add(zone);

      root.userData.sensorBeamMat = beamMat;
      root.userData.sensorLedMat = ledMat;
      break;
    }

    case "pusher": {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.42), alumMat);
      body.position.set(0, 0.12, -0.15);
      root.add(body);

      const pistonGroup = new THREE.Group();
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.42, 12), steelMat);
      rod.rotation.x = Math.PI / 2;
      rod.position.set(0, 0.12, 0.15);
      pistonGroup.add(rod);

      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.04), accentOrangeMat);
      pad.position.set(0, 0.12, 0.36);
      pistonGroup.add(pad);

      root.add(pistonGroup);
      root.userData.pistonGroup = pistonGroup;
      break;
    }

    case "stopper": {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.72), darkMetalMat);
      base.position.y = 0.05;
      root.add(base);

      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.2, 0.68), yellowMat);
      plate.position.y = 0.14;
      root.add(plate);
      root.userData.stopperPlate = plate;
      break;
    }

    case "control_box": {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.45, 0.5), steelMat);
      cab.position.y = 0.725;
      root.add(cab);

      const door = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.3, 0.03), alumMat);
      door.position.set(0, 0.725, 0.255);
      root.add(door);

      const hmi = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.03), darkMetalMat);
      hmi.position.set(0, 1.1, 0.27);
      root.add(hmi);

      const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.16, 12), darkMetalMat);
      towerBase.position.set(0.22, 1.52, 0);
      root.add(towerBase);

      const runLampMat = new THREE.MeshStandardMaterial({
        color: 0x22c55e,
        emissive: 0x22c55e,
        emissiveIntensity: 0.2,
      });
      const runLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.08, 14), runLampMat);
      runLamp.position.set(0.22, 1.64, 0);
      root.add(runLamp);

      const almLampMat = new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0xef4444,
        emissiveIntensity: 0.1,
      });
      const almLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.08, 14), almLampMat);
      almLamp.position.set(0.22, 1.73, 0);
      root.add(almLamp);

      root.userData.runLampMat = runLampMat;
      root.userData.almLampMat = almLampMat;
      break;
    }

    case "safety_guard": {
      for (const xS of [-0.48, 0.48]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.0, 0.06), yellowMat);
        post.position.set(xS, 0.5, 0);
        root.add(post);
      }
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.05, 0.05), yellowMat);
      topBar.position.set(0, 0.98, 0);
      root.add(topBar);

      const botBar = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.05, 0.05), yellowMat);
      botBar.position.set(0, 0.08, 0);
      root.add(botBar);

      const glassMat = new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.22,
        roughness: 0.15,
      });
      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.85, 0.015), glassMat);
      pane.position.set(0, 0.53, 0);
      root.add(pane);
      break;
    }

    case "frame_block":
    default: {
      const blk = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), steelMat);
      blk.position.y = 0.5;
      root.add(blk);
      break;
    }
  }
  }

  return root;
}
