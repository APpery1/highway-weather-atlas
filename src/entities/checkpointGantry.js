import * as T from 'three';
import {
  createCelMRTMaterial,
  createGroundPoolFXMaterial
} from '../graphics/mrtMaterials.js';
import { laneOffset, sampleTrack } from '../world/trackMath.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function makeChamferColumnGeometry(w, d, h, bevel = 0.14) {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const b = Math.min(bevel, hw * 0.45, hd * 0.45);
  const shape = new T.Shape();
  shape.moveTo(-hw + b, -hd);
  shape.lineTo(hw - b, -hd);
  shape.lineTo(hw, -hd + b);
  shape.lineTo(hw, hd - b);
  shape.lineTo(hw - b, hd);
  shape.lineTo(-hw + b, hd);
  shape.lineTo(-hw, hd - b);
  shape.lineTo(-hw, -hd + b);
  shape.closePath();
  const geo = new T.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

function makeDownChevronGeometry(width = 1.24, height = 0.56, stroke = 0.16, depth = 0.12) {
  const hw = width * 0.5;
  const shape = new T.Shape();
  shape.moveTo(-hw, height * 0.5);
  shape.lineTo(0, -height * 0.5);
  shape.lineTo(hw, height * 0.5);
  shape.lineTo(hw - stroke * 1.18, height * 0.5);
  shape.lineTo(0, -height * 0.5 + stroke * 1.32);
  shape.lineTo(-hw + stroke * 1.18, height * 0.5);
  shape.closePath();
  const geo = new T.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSize: 0.015,
    bevelThickness: 0.015,
    bevelSegments: 1
  });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

function makeWingEmblemGeometry(span = 2.6, h = 0.34, depth = 0.09) {
  const shape = new T.Shape();
  shape.moveTo(0, -h * 0.5);
  shape.lineTo(span * 0.5, h * 0.5);
  shape.lineTo(span * 0.36, h * 0.5);
  shape.lineTo(0, -h * 0.12);
  shape.lineTo(-span * 0.36, h * 0.5);
  shape.lineTo(-span * 0.5, h * 0.5);
  shape.closePath();
  const geo = new T.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSize: 0.012,
    bevelThickness: 0.012,
    bevelSegments: 1
  });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

export function createCheckpointGantry(scene, fxScene, u) {
  const root = new T.Group();
  const fxRoot = new T.Group();
  root.visible = false;
  fxRoot.visible = false;
  scene.add(root);
  fxScene.add(fxRoot);

  const geos = [];
  const mats = [];
  const trackGeo = g => { geos.push(g); return g; };
  const cel = (color, id, opts = {}) => {
    const m = createCelMRTMaterial(u, {
      color,
      id,
      protect: true,
      speedProtect: false,
      pulse: 0,
      ...opts
    });
    mats.push(m);
    return m;
  };

  // Distinct celPartIDs (>= 0.06 apart) for crisp warm-dark anime outlines
  const matSteelDark = cel('#1e2a36', 0.16, { finish: 2, spec: 0.42, rimColor: '#4e7c8f' });
  const matSteelMid = cel('#2f4254', 0.28, { finish: 2, spec: 0.52, rimColor: '#669eb2' });
  const matAlloy = cel('#98b0be', 0.42, { finish: 2, spec: 0.72, rimColor: '#d0e8f2' });
  const matFascia = cel('#131b24', 0.54, { spec: 0.18, rimColor: '#3a6875' });
  const matJadeStrip = cel('#42ffd8', 0.74, { emission: '#00e5a0', strength: 4.8, pulse: 0.05, neon: true });
  const matGoldStrip = cel('#ffe26a', 0.82, { emission: '#ffd426', strength: 5.4, pulse: 0.04, neon: true });
  const matChevronTop = cel('#48ffe0', 0.88, { emission: '#00f2b0', strength: 6.2, pulse: 0.04, neon: true });
  const matChevronBot = cel('#54ffe6', 0.88, { emission: '#00f2b0', strength: 6.2, pulse: 0.04, neon: true });
  const matBeaconL = cel('#ffbf38', 0.94, { emission: '#ff9e14', strength: 8.5, pulse: 0 });
  const matBeaconR = cel('#ffbf38', 0.94, { emission: '#ff9e14', strength: 8.5, pulse: 0 });

  const matGroundGlow = createGroundPoolFXMaterial(u, {
    color: '#00e5a0',
    intensity: 0.62,
    falloff: 2.8,
    softSpan: 0.045
  });
  const matThresholdLine = cel('#76ffe4', 0.90, { emission: '#00f5b4', strength: 7.2, pulse: 0, neon: true });
  const matEdgeBeam = cel('#ffe26a', 0.92, { emission: '#ffd426', strength: 6.4, pulse: 0, neon: true });
  mats.push(matGroundGlow);

  const add = (parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, shadow = true) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    if (shadow) m.layers.enable(1);
    parent.add(m);
    return m;
  };

  // --- 1. Twin Chamfered Dark-Steel Gantry Towers (x = ±7.65 m, outside guardrails) ---
  const plinthGeo = trackGeo(makeChamferColumnGeometry(1.12, 1.64, 1.05, 0.18));
  const collarGeo = trackGeo(makeChamferColumnGeometry(0.96, 1.38, 0.24, 0.14));
  const towerGeo = trackGeo(makeChamferColumnGeometry(0.76, 1.18, 6.62, 0.14));
  const capGeo = trackGeo(makeChamferColumnGeometry(0.92, 1.34, 0.26, 0.14));
  const buttressGeo = trackGeo(new T.BoxGeometry(0.28, 4.9, 0.44));
  const haunchGeo = trackGeo(new T.BoxGeometry(1.42, 0.34, 0.56));
  const vStripFrontGeo = trackGeo(new T.BoxGeometry(0.11, 5.55, 0.06));
  const vStripInnerGeo = trackGeo(new T.BoxGeometry(0.06, 5.55, 0.14));
  const bandGeo = trackGeo(new T.BoxGeometry(0.84, 0.09, 1.24));
  const beaconBaseGeo = trackGeo(new T.CylinderGeometry(0.18, 0.22, 0.14, 12));
  const beaconDomeGeo = trackGeo(new T.CylinderGeometry(0.12, 0.16, 0.22, 12));
  const antennaGeo = trackGeo(new T.CylinderGeometry(0.018, 0.036, 0.72, 8));

  for (const side of [-1, 1]) {
    const tx = side * 7.65;
    add(root, plinthGeo, matSteelDark, tx, -0.18, 0);
    add(root, collarGeo, matSteelMid, tx, 0.87, 0);
    add(root, towerGeo, matSteelDark, tx, 0.86, 0);
    add(root, capGeo, matSteelMid, tx, 7.34, 0);

    // Angled outer structural buttress fin
    add(root, buttressGeo, matSteelMid, tx + side * 0.42, 3.25, 0, 0, 0, side * 0.085);
    // Inward structural haunch supporting the overhead truss arch
    add(root, haunchGeo, matSteelMid, tx - side * 0.62, 6.26, 0, 0, 0, side * 0.44);

    // Glowing jade vertical light strips (oncoming +Z face & inner roadway face)
    add(root, vStripFrontGeo, matJadeStrip, tx, 4.02, 0.61, 0, 0, 0, false);
    add(root, vStripInnerGeo, matJadeStrip, tx - side * 0.40, 4.02, 0.14, 0, 0, 0, false);

    // Brushed alloy structural rings along tower height
    for (let k = 0; k < 4; k++) {
      add(root, bandGeo, matAlloy, tx, 1.72 + k * 1.55, 0);
    }

    // Top amber beacon + telemetry mast
    add(root, beaconBaseGeo, matSteelDark, tx, 7.64, 0);
    add(root, beaconDomeGeo, side < 0 ? matBeaconL : matBeaconR, tx, 7.80, 0, 0, 0, 0, false);
    add(root, antennaGeo, matAlloy, tx + side * 0.26, 7.82, -0.22, 0, 0, 0, false);
  }

  // --- 2. Sculpted Overhead Truss Arch (15.6 m span at y = 6.75 m, >= 6.5 m clear height) ---
  const lowerChordGeo = trackGeo(new T.BoxGeometry(15.6, 0.34, 0.72));
  const midRailGeo = trackGeo(new T.BoxGeometry(14.8, 0.12, 0.84));
  const upperChordSegGeo = trackGeo(new T.BoxGeometry(2.68, 0.22, 0.56));
  const trussDiagGeo = trackGeo(new T.BoxGeometry(0.11, 1.05, 0.11));

  add(root, lowerChordGeo, matSteelDark, 0, 6.72, 0);
  add(root, midRailGeo, matSteelMid, 0, 6.96, 0);

  // Gently arched upper truss crown spanning 6 segments across 15.6 m
  const archSegs = 6;
  const spanW = 15.6;
  for (let i = 0; i < archSegs; i++) {
    const t0 = i / archSegs - 0.5;
    const t1 = (i + 1) / archSegs - 0.5;
    const x0 = t0 * spanW;
    const x1 = t1 * spanW;
    const y0 = 7.78 - 1.65 * t0 * t0;
    const y1 = 7.78 - 1.65 * t1 * t1;
    const xm = (x0 + x1) * 0.5;
    const ym = (y0 + y1) * 0.5;
    const tilt = Math.atan2(y1 - y0, x1 - x0);
    add(root, upperChordSegGeo, matSteelMid, xm, ym, 0, 0, 0, tilt);

    // Paired front/rear Warren truss diagonals fitted cleanly between lower and arched chords
    const diagTilt = (i & 1 ? 1 : -1) * 0.56;
    const diagY = (6.78 + ym) * 0.5;
    const diagScale = (ym - 6.72) / 0.88;
    const dFront = add(root, trussDiagGeo, matAlloy, xm, diagY, 0.26, 0, 0, diagTilt);
    const dRear = add(root, trussDiagGeo, matAlloy, xm, diagY, -0.26, 0, 0, -diagTilt);
    dFront.scale.y = diagScale;
    dRear.scale.y = diagScale;
  }

  // --- 3. Emerald / Gold Illuminated Express Header Sign Strip (+Z oncoming face) ---
  const fasciaGeo = trackGeo(new T.BoxGeometry(11.4, 0.78, 0.20));
  const headerJadeGeo = trackGeo(new T.BoxGeometry(11.1, 0.12, 0.08));
  const headerGoldGeo = trackGeo(new T.BoxGeometry(11.1, 0.12, 0.08));
  const dashBarGeo = trackGeo(new T.BoxGeometry(0.88, 0.16, 0.07));
  const wingEmblemGeo = trackGeo(makeWingEmblemGeometry(2.7, 0.36, 0.09));
  const diamondGeo = trackGeo(new T.OctahedronGeometry(0.24, 0));
  const rearBarGeo = trackGeo(new T.BoxGeometry(13.8, 0.12, 0.08));

  add(root, fasciaGeo, matFascia, 0, 7.12, 0.42);
  add(root, headerJadeGeo, matJadeStrip, 0, 7.42, 0.54, 0, 0, 0, false);
  add(root, headerGoldGeo, matGoldStrip, 0, 6.82, 0.54, 0, 0, 0, false);

  // Express speed-stripe dashes flanking the central winged diamond badge
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const dx = side * (2.35 + k * 1.18);
      add(root, dashBarGeo, k === 1 ? matGoldStrip : matJadeStrip, dx, 7.12, 0.55, 0, 0, side * -0.22, false);
    }
  }
  add(root, wingEmblemGeo, matGoldStrip, 0, 7.12, 0.56, 0, 0, 0, false);
  add(root, diamondGeo, matJadeStrip, 0, 7.16, 0.62, 0, 0, 0, false);
  // Rear-facing jade trim strip for chase/side camera continuity
  add(root, rearBarGeo, matJadeStrip, 0, 7.06, -0.44, 0, 0, 0, false);

  // --- 4. Four High Overhead Lane Chevron Arrows (clear of sightline, y >= 6.15 m) ---
  const pylonGeo = trackGeo(new T.BoxGeometry(0.10, 0.24, 0.14));
  const chevFrameGeo = trackGeo(new T.BoxGeometry(1.36, 0.58, 0.12));
  const chevGeo = trackGeo(makeDownChevronGeometry(1.06, 0.36, 0.13, 0.09));

  for (let i = 0; i < 4; i++) {
    const lx = laneOffset(i);
    add(root, pylonGeo, matSteelDark, lx, 6.52, 0.18);
    add(root, chevFrameGeo, matFascia, lx, 6.22, 0.18);
    add(root, chevGeo, i & 1 ? matChevronBot : matChevronTop, lx, 6.22, 0.28, 0, 0, 0, false);
  }

  // --- 5. Open-Sightline Road Threshold Finish Strip & Outer Rail Glow Pillars ---
  // Keep the entire 4-lane corridor (y = 0.05..6.0 m) 100% unobstructed so oncoming cars stay clearly visible.
  const thresholdGeo = trackGeo(new T.BoxGeometry(14.3, 0.032, 0.42));
  add(root, thresholdGeo, matThresholdLine, 0, 0.06, 0, 0, 0, 0, false);
  const edgeBeamGeo = trackGeo(new T.BoxGeometry(0.14, 5.8, 0.14));
  for (const side of [-1, 1]) {
    add(root, edgeBeamGeo, matEdgeBeam, side * 7.22, 3.15, 0.34, 0, 0, 0, false);
  }

  const groundGlowGeo = trackGeo(new T.PlaneGeometry(14.4, 2.2));
  groundGlowGeo.rotateX(-Math.PI * 0.5);
  const groundGlowMesh = new T.Mesh(groundGlowGeo, matGroundGlow);
  groundGlowMesh.position.set(0, 0.075, 0);
  groundGlowMesh.renderOrder = 3;
  fxRoot.add(groundGlowMesh);

  // --- Floating-Origin Safe Placement State (Zero-GC per frame) ---
  const origin = u.uOriginOffset.value;
  const frame = sampleTrack(0);
  const gatePos = new T.Vector3();
  const gateQuat = new T.Quaternion();
  const poseBasis = new T.Matrix4();
  const poseBack = new T.Vector3();

  let posedWorldS = NaN;
  let lastGateWorldS = NaN;
  let flashGateWorldS = NaN;
  let flashTimer = 0;
  let lastTime = NaN;

  function poseAtWorldS(worldS) {
    if (worldS === posedWorldS) return;
    posedWorldS = worldS;
    sampleTrack(worldS, frame);
    gatePos.copy(frame.pos);
    // det([right, up, -tangent]) = +1; local +Z faces oncoming player.
    poseBack.copy(frame.tangent).negate();
    poseBasis.makeBasis(frame.right, frame.up, poseBack);
    gateQuat.setFromRotationMatrix(poseBasis);
  }

  function applyOrigin() {
    root.position.copy(gatePos).sub(origin);
    root.quaternion.copy(gateQuat);
    fxRoot.position.copy(root.position);
    fxRoot.quaternion.copy(gateQuat);
  }

  function triggerFlash() {
    flashTimer = 0.55;
    if (Number.isFinite(lastGateWorldS)) {
      flashGateWorldS = lastGateWorldS;
    }
  }

  function update(expressState, runOriginS, currentS, time) {
    const t = Number.isFinite(time) ? time : 0;
    const dt = Number.isFinite(lastTime) && t >= lastTime ? Math.min(0.1, t - lastTime) : 0;
    lastTime = t;

    if (flashTimer > 0) {
      flashTimer = flashTimer > dt ? flashTimer - dt : 0;
    }

    if (expressState && expressState.active && expressState.deliveries === 0 && flashTimer > 0) {
      flashTimer = 0;
      flashGateWorldS = NaN;
    }

    const active = Boolean(expressState && expressState.active && !expressState.finished);
    if (!active && flashTimer <= 0) {
      root.visible = false;
      fxRoot.visible = false;
      return;
    }

    const baseOriginS = Number.isFinite(runOriginS) ? runOriginS : 0;
    const nextWorldS = active && Number.isFinite(expressState.nextCheckpointS)
      ? baseOriginS + expressState.nextCheckpointS
      : NaN;

    let gateWorldS = nextWorldS;
    if (flashTimer > 0 && Number.isFinite(flashGateWorldS)) {
      const nextInView = Number.isFinite(nextWorldS)
        && (nextWorldS - currentS) >= -40
        && (nextWorldS - currentS) <= 440;
      const flashRelS = flashGateWorldS - currentS;
      if (!nextInView && flashRelS >= -40 && flashRelS <= 440) {
        gateWorldS = flashGateWorldS;
      }
    }

    if (!Number.isFinite(gateWorldS)) {
      root.visible = false;
      fxRoot.visible = false;
      return;
    }

    const relS = gateWorldS - currentS;
    if (relS < -40 || relS > 440) {
      root.visible = false;
      fxRoot.visible = false;
      if (Number.isFinite(nextWorldS)) lastGateWorldS = nextWorldS;
      return;
    }

    if (Number.isFinite(nextWorldS)) {
      lastGateWorldS = nextWorldS;
    }

    poseAtWorldS(gateWorldS);
    applyOrigin();
    root.visible = true;
    fxRoot.visible = true;

    const proximity = clamp(1 - Math.max(0, relS) / 280, 0, 1);
    const flashBoost = clamp(flashTimer / 0.55, 0, 1);

    matGroundGlow.uniforms.uIntensity.value = 0.48 + 0.48 * proximity + 1.05 * flashBoost;
    matThresholdLine.uniforms.uGlow.value = 5.4 + 3.2 * proximity + 7.5 * flashBoost;
    matEdgeBeam.uniforms.uGlow.value = 4.6 + 2.8 * proximity + 6.8 * flashBoost;

    // Animated downward lane chevron wave + delivery golden-emerald surge
    const waveA = 0.5 + 0.5 * Math.sin(t * 7.5);
    const waveB = 0.5 + 0.5 * Math.sin(t * 7.5 - 1.55);
    const boost = 1 + 0.45 * proximity + 1.4 * flashBoost;
    matChevronTop.uniforms.uGlow.value = (3.4 + 4.4 * waveA) * boost;
    matChevronBot.uniforms.uGlow.value = (3.4 + 4.4 * waveB) * boost;
    matJadeStrip.uniforms.uGlow.value = (4.2 + 1.8 * proximity + 5.2 * flashBoost);
    matGoldStrip.uniforms.uGlow.value = (4.8 + 2.2 * proximity + 6.4 * flashBoost);

    // Alternating top amber strobes
    const alt = (Math.floor(t * 5.2) & 1) === 0;
    matBeaconL.uniforms.uGlow.value = alt ? 12.0 : 2.2;
    matBeaconR.uniforms.uGlow.value = alt ? 2.2 : 12.0;
  }

  function recenter() {
    if (Number.isFinite(posedWorldS)) {
      applyOrigin();
    }
  }

  function dispose() {
    scene.remove(root);
    fxScene.remove(fxRoot);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    for (let i = 0; i < mats.length; i++) mats[i].dispose();
  }

  return { update, triggerFlash, recenter, dispose };
}
