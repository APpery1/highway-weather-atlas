import * as T from 'three';
import {
  createGroundPoolFXMaterial,
  createHoloGhostFXMaterial
} from '../graphics/mrtMaterials.js';
import { sampleLane } from '../world/trackMath.js';

const WHEEL_RADIUS = 0.34;
const FRONT_AXLE_Z = -0.76;
const REAR_AXLE_Z = 0.72;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function makeLoft(profile, radialSegs = 16) {
  const verts = [];
  const idx = [];
  const rings = profile.length;
  for (let i = 0; i < rings; i++) {
    const [z, y, rx, ry] = profile[i];
    for (let j = 0; j < radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      verts.push(Math.cos(a) * rx, y + Math.sin(a) * ry, z);
    }
  }
  for (let i = 0; i < rings - 1; i++) {
    const row0 = i * radialSegs;
    const row1 = (i + 1) * radialSegs;
    for (let j = 0; j < radialSegs; j++) {
      const jn = (j + 1) % radialSegs;
      idx.push(row0 + j, row1 + j, row1 + jn, row0 + j, row1 + jn, row0 + jn);
    }
  }
  // End caps with outward winding
  const frontCenter = verts.length / 3;
  verts.push(0, profile[0][1], profile[0][0]);
  const rearCenter = verts.length / 3;
  const last = profile[rings - 1];
  verts.push(0, last[1], last[0]);
  for (let j = 0; j < radialSegs; j++) {
    const jn = (j + 1) % radialSegs;
    idx.push(frontCenter, jn, j);
    const tailRow = (rings - 1) * radialSegs;
    idx.push(rearCenter, tailRow + j, tailRow + jn);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function makeBeaconChevronGeometry(width = 0.66, height = 0.46, thickness = 0.125, depth = 0.085) {
  const hw = width * 0.5;
  const shape = new T.Shape();
  shape.moveTo(-hw, height * 0.5);
  shape.lineTo(0, -height * 0.5);
  shape.lineTo(hw, height * 0.5);
  shape.lineTo(hw - thickness * 1.18, height * 0.5);
  shape.lineTo(0, -height * 0.5 + thickness * 1.32);
  shape.lineTo(-hw + thickness * 1.18, height * 0.5);
  shape.closePath();
  const geo = new T.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 1 });
  geo.translate(0, 0, -depth * 0.5);
  return geo;
}

function makeCurvedScarfGeo() {
  const geo = new T.PlaneGeometry(0.14, 0.96, 2, 14);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const t = 0.5 - y / 0.96; // 0 at neck -> 1 at trailing tail
    const taper = 1 - 0.55 * t;
    const archY = Math.sin(t * Math.PI) * 0.10 - 0.06 * t;
    pos.setXYZ(i, x * taper, archY, t * 0.96);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * High-contrast sculpted holographic Shadow Rival rider (Pelican Ghostfire silhouette).
 * Uses NormalBlending FrontSide Fresnel materials so silhouette stays razor-sharp against
 * both bright daylight/headlights and dark wet night roads without milky additive soup.
 */
export function createGhostRider(fxScene, u) {
  const root = new T.Group();
  const leanPivot = new T.Group();
  const beaconGroup = new T.Group();
  root.add(leanPivot, beaconGroup);
  root.visible = false;
  fxScene.add(root);

  const geos = [];
  const mats = [];
  const trackGeo = g => { geos.push(g); return g; };

  // Deep cyber-teal translucent core + electric cyan/mint rim + bold amber-gold accent visor & beacon
  const matHull = createHoloGhostFXMaterial(u, { color: '#042a38', edge: '#1effdc', opacity: 0.86 });
  const matTrim = createHoloGhostFXMaterial(u, { color: '#094456', edge: '#68ffec', opacity: 0.90 });
  const matGold = createHoloGhostFXMaterial(u, { color: '#452406', edge: '#ffc828', opacity: 0.95 });
  const matWake = createHoloGhostFXMaterial(u, { color: '#00c4d4', edge: '#78fff2', opacity: 0.72, additive: true });
  const matPool = createGroundPoolFXMaterial(u, { color: '#1ef5d8', intensity: 0.48, falloff: 3.6, softSpan: 0.04 });
  mats.push(matHull, matTrim, matGold, matWake, matPool);

  const add = (parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    if (sx !== 1 || sy !== 1 || sz !== 1) m.scale.set(sx, sy, sz);
    m.renderOrder = 5;
    parent.add(m);
    return m;
  };

  // --- 1. Subtle Holographic Ground Under-Glow ---
  const poolGeo = trackGeo(new T.PlaneGeometry(1.55, 2.7));
  poolGeo.rotateX(-Math.PI * 0.5);
  const poolMesh = add(root, poolGeo, matPool, 0, 0.045, 0.02);
  poolMesh.renderOrder = 3;

  // --- 2. Sculpted Sportbike Wheels (clean rings without dense overlapping inner spokes) ---
  const frontTireGeo = trackGeo(new T.TorusGeometry(0.26, 0.082, 10, 24).rotateY(Math.PI * 0.5));
  const rearTireGeo = trackGeo(new T.TorusGeometry(0.255, 0.105, 10, 24).rotateY(Math.PI * 0.5));
  const rimRingGeo = trackGeo(new T.TorusGeometry(0.185, 0.018, 8, 22).rotateY(Math.PI * 0.5));
  const hubGeo = trackGeo(new T.CylinderGeometry(0.055, 0.055, 0.16, 12).rotateZ(Math.PI * 0.5));

  function buildWheel(tireGeo, zPos) {
    const w = new T.Group();
    w.position.set(0, WHEEL_RADIUS, zPos);
    add(w, tireGeo, matHull);
    add(w, rimRingGeo, matTrim);
    add(w, hubGeo, matGold);
    leanPivot.add(w);
    return w;
  }

  const frontWheel = buildWheel(frontTireGeo, FRONT_AXLE_Z);
  const rearWheel = buildWheel(rearTireGeo, REAR_AXLE_Z);

  // --- 3. Sculpted Lofted Ghostfire Sportbike Fairing, Tail & Twin Upswept Exhausts ---
  const bikeBodyGeo = trackGeo(makeLoft([
    [-1.08, 0.68, 0.05, 0.06],
    [-0.90, 0.74, 0.22, 0.18],
    [-0.58, 0.76, 0.29, 0.28],
    [-0.22, 0.84, 0.25, 0.26],
    [0.14, 0.79, 0.19, 0.22],
    [0.52, 0.88, 0.18, 0.14],
    [0.92, 0.98, 0.12, 0.085],
    [1.10, 1.03, 0.04, 0.035]
  ], 18));
  add(leanPivot, bikeBodyGeo, matHull);

  // Sleek swept windscreen visor
  const screenGeo = trackGeo(makeLoft([
    [-0.86, 0.90, 0.15, 0.05],
    [-0.64, 1.04, 0.18, 0.08],
    [-0.44, 1.12, 0.13, 0.05]
  ], 14));
  add(leanPivot, screenGeo, matTrim);

  // Forks, clip-on bars, swingarm, twin upswept exhausts + twin glowing holo jet wakes
  const forkGeo = trackGeo(new T.CylinderGeometry(0.026, 0.022, 0.60, 8));
  const barGeo = trackGeo(new T.CylinderGeometry(0.018, 0.018, 0.68, 8).rotateZ(Math.PI * 0.5));
  const swingGeo = trackGeo(new T.BoxGeometry(0.05, 0.075, 0.62));
  const pipeGeo = trackGeo(new T.CylinderGeometry(0.045, 0.062, 0.48, 12).rotateX(Math.PI * 0.5));
  const wakeGeo = trackGeo(new T.ConeGeometry(0.062, 0.76, 12).rotateX(Math.PI * 0.5));

  add(leanPivot, barGeo, matTrim, 0, 0.89, -0.50);
  for (const side of [-1, 1]) {
    add(leanPivot, forkGeo, matTrim, side * 0.108, 0.60, -0.65, 0.38, 0, 0);
    add(leanPivot, swingGeo, matHull, side * 0.14, 0.38, 0.44, 0.10, 0, 0);
    add(leanPivot, pipeGeo, matGold, side * 0.195, 0.84, 0.85, 0.36, 0, 0);
    add(leanPivot, wakeGeo, matWake, side * 0.195, 0.99, 1.38, 0.34, 0, 0);
  }

  // --- 4. Sculpted Pelican Ghost Rider (Crouched Jacket, Iconic Pelican Bill & Helmet, Flowing Scarf) ---
  const riderTorsoGeo = trackGeo(makeLoft([
    [0.34, 0.92, 0.18, 0.14],
    [0.18, 1.06, 0.21, 0.18],
    [-0.02, 1.19, 0.22, 0.17],
    [-0.18, 1.25, 0.14, 0.12]
  ], 16));
  add(leanPivot, riderTorsoGeo, matHull);

  // Pelican helmet dome + forward sculpted pelican beak & gold goggles band
  const helmetGeo = trackGeo(new T.SphereGeometry(0.168, 16, 12));
  add(leanPivot, helmetGeo, matTrim, 0, 1.40, -0.22, 0, 0, 0, 0.94, 0.96, 1.10);

  const gogglesGeo = trackGeo(new T.TorusGeometry(0.155, 0.024, 8, 18, Math.PI * 1.1).rotateX(Math.PI * 0.5));
  add(leanPivot, gogglesGeo, matGold, 0, 1.41, -0.25, 0.15, Math.PI * 0.95, 0);

  const pelicanBillGeo = trackGeo(makeLoft([
    [-0.29, 1.35, 0.092, 0.068],
    [-0.44, 1.30, 0.088, 0.082],
    [-0.59, 1.29, 0.068, 0.066],
    [-0.69, 1.32, 0.024, 0.024]
  ], 14));
  add(leanPivot, pelicanBillGeo, matGold);

  // Sculpted arms & tucked legs
  const legGeo = trackGeo(makeLoft([
    [0.24, 0.86, 0.075, 0.075],
    [0.08, 0.72, 0.070, 0.070],
    [0.25, 0.50, 0.056, 0.056]
  ], 10));
  const armGeo = trackGeo(new T.CylinderGeometry(0.052, 0.042, 0.46, 10));
  for (const side of [-1, 1]) {
    add(leanPivot, legGeo, matHull, side * 0.20, 0, 0);
    add(leanPivot, armGeo, matTrim, side * 0.25, 1.07, -0.28, -0.96, side * 0.16, side * 0.16);
  }

  // Flowing sculpted holographic scarf ribbon trailing behind neck
  const scarfPivot = new T.Group();
  scarfPivot.position.set(0, 1.32, -0.05);
  leanPivot.add(scarfPivot);
  const scarfGeo = trackGeo(makeCurvedScarfGeo());
  const scarfMesh = add(scarfPivot, scarfGeo, matGold, -0.04, 0.02, 0, 0.06, -0.14, 0);
  scarfMesh.material = matGold;

  // --- 5. High-Visibility Rotating Golden-Cyan Overhead Shadow Beacon (y = 2.12 m) ---
  beaconGroup.position.set(0, 2.12, 0);
  const outerChevGeo = trackGeo(makeBeaconChevronGeometry(0.66, 0.44, 0.12, 0.08));
  const innerDiamondGeo = trackGeo(new T.OctahedronGeometry(0.14, 0));
  const haloRingGeo = trackGeo(new T.TorusGeometry(0.36, 0.024, 8, 24).rotateX(Math.PI * 0.5));

  add(beaconGroup, outerChevGeo, matGold, 0, 0.16, 0);
  add(beaconGroup, outerChevGeo, matGold, 0, 0.16, 0, 0, Math.PI * 0.5, 0);
  add(beaconGroup, innerDiamondGeo, matTrim, 0, -0.20, 0);
  add(beaconGroup, haloRingGeo, matTrim, 0, 0.18, 0);

  // --- Zero-GC Per-Frame Posing State ---
  const origin = u.uOriginOffset.value;
  const frame = sampleLane(0, 1);
  const basisMat = new T.Matrix4();
  const backVec = new T.Vector3();

  function update(ghostSample, runOriginS, currentRunS, visible, time) {
    if (!visible || !ghostSample || !ghostSample.active) {
      root.visible = false;
      return;
    }

    const ghostRunS = Number.isFinite(ghostSample.runDistanceS) ? ghostSample.runDistanceS : 0;
    const dist = Math.abs(ghostRunS - (Number.isFinite(currentRunS) ? currentRunS : 0));
    if (dist < 2.2 || dist > 460) {
      root.visible = false;
      return;
    }

    const t = Number.isFinite(time) ? time : 0;
    const worldS = (Number.isFinite(runOriginS) ? runOriginS : 0) + ghostRunS;
    const lane = Number.isFinite(ghostSample.lane) ? ghostSample.lane : 1;
    const lean = Number.isFinite(ghostSample.lean) ? clamp(ghostSample.lean, -0.45, 0.45) : 0;

    sampleLane(worldS, lane, 0, frame);
    root.position.copy(frame.pos).sub(origin);
    basisMat.makeBasis(frame.right, frame.up, backVec.copy(frame.tangent).negate());
    root.quaternion.setFromRotationMatrix(basisMat);

    leanPivot.rotation.z = lean;
    const spin = -(ghostRunS / WHEEL_RADIUS);
    frontWheel.rotation.x = spin;
    rearWheel.rotation.x = spin;

    scarfPivot.rotation.y = -0.14 + Math.sin(t * 12.0) * 0.16;
    scarfPivot.rotation.x = 0.04 + Math.cos(t * 9.5) * 0.06;

    beaconGroup.position.y = 2.12 + Math.sin(t * 4.4) * 0.08;
    beaconGroup.rotation.y = t * 2.2;

    // Gentle fade-in between 2.2 m and 5.0 m so overtaking the shadow rival feels seamless.
    const fade = clamp((dist - 2.2) / 2.8, 0, 1);
    matHull.uniforms.uOpacity.value = 0.86 * fade;
    matTrim.uniforms.uOpacity.value = 0.90 * fade;
    matGold.uniforms.uOpacity.value = 0.95 * fade;
    matWake.uniforms.uOpacity.value = 0.72 * fade;
    matPool.uniforms.uIntensity.value = 0.48 * fade;

    root.visible = true;
  }

  function dispose() {
    fxScene.remove(root);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    for (let i = 0; i < mats.length; i++) mats[i].dispose();
  }

  return { update, dispose };
}
