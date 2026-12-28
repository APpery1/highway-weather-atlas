import * as T from 'three';
import {
  createGroundPoolFXMaterial,
  createHoloGhostFXMaterial,
  fxDepth,
  precision,
  raw,
  uniform
} from '../graphics/mrtMaterials.js';
import { sampleLane } from '../world/trackMath.js';
import { MULTI_MAX_PLAYERS, RIVAL_PALETTES } from '../gameplay/multiplayerExpress.js';

const WHEEL_RADIUS = 0.34;
const FRONT_AXLE_Z = -0.76;
const REAR_AXLE_Z = 0.72;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function makeLoft(profile, radialSegs = 14) {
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
    const r0 = i * radialSegs;
    const r1 = (i + 1) * radialSegs;
    for (let j = 0; j < radialSegs; j++) {
      const jn = (j + 1) % radialSegs;
      idx.push(r0 + j, r1 + j, r1 + jn, r0 + j, r1 + jn, r0 + jn);
    }
  }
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

function makeCurvedScarfGeo() {
  const geo = new T.PlaneGeometry(0.13, 0.88, 2, 10);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const t = 0.5 - y / 0.88;
    const taper = 1 - 0.55 * t;
    const archY = Math.sin(t * Math.PI) * 0.09 - 0.05 * t;
    pos.setXYZ(i, x * taper, archY, t * 0.88);
  }
  geo.computeVertexNormals();
  return geo;
}

function createNameplateFXMaterial(u, tex) {
  return raw(precision + `
in vec3 position; in vec2 uv;
uniform mat4 modelViewMatrix,projectionMatrix;
out vec2 vUv;
void main(){
  vUv=uv;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`, precision + fxDepth + `
in vec2 vUv;
uniform sampler2D tTag;
uniform float uOpacity;
out vec4 result;
void main(){
  if(uOpacity<=.01) discard;
  vec4 px=texture(tTag,vUv);
  float a=px.a*uOpacity*softVisibility(.06);
  if(a<=.01) discard;
  result=vec4(px.rgb*1.12,a);
}`, { ...u, tTag: uniform(tex), uOpacity: uniform(1) }, {
    transparent: true, depthWrite: false, depthTest: false, blending: T.NormalBlending,
    side: T.FrontSide, forceSinglePass: true
  });
}

function drawNameplateCanvas(ctx, rank, name, tips, accentHex, finished) {
  const w = 300, h = 76;
  ctx.clearRect(0, 0, w, h);

  // Comic drop shadow card
  ctx.fillStyle = 'rgba(20, 20, 24, 0.94)';
  ctx.beginPath();
  ctx.roundRect(9, 11, w - 14, h - 16, 12);
  ctx.fill();

  // Main dark badge body with colored accent edge
  ctx.fillStyle = finished ? '#24222b' : '#12151f';
  ctx.beginPath();
  ctx.roundRect(4, 6, w - 14, h - 16, 12);
  ctx.fill();
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = finished ? '#7a7582' : accentHex;
  ctx.stroke();

  // Rank pill on left
  const rankColor = rank === 1 ? '#ffd426' : rank === 2 ? '#e2eef8' : rank === 3 ? '#ff9d4a' : accentHex;
  ctx.fillStyle = finished ? '#595563' : rankColor;
  ctx.beginPath();
  ctx.roundRect(12, 13, 54, 46, 8);
  ctx.fill();

  ctx.fillStyle = '#141418';
  ctx.font = '900 25px "Arial Black", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`#${rank}`, 39, 37);

  // Player ID / Nickname
  ctx.fillStyle = finished ? '#b8b4c0' : '#fff9ed';
  ctx.font = '900 23px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, 76, 26, 206);

  // Earnings / Finished status line
  ctx.fillStyle = finished ? '#ff8b72' : '#ffd84a';
  ctx.font = '900 19px Consolas, "Microsoft YaHei", monospace';
  const sub = finished ? `已完赛 · ¥${tips.toLocaleString('en-US')}` : `¥${tips.toLocaleString('en-US')}`;
  ctx.fillText(sub, 76, 51, 206);
}

/**
 * 8-slot translucent rival pool (7 active rivals max + local slot unused) with shared geometries,
 * distinct neon holographic rim palettes, and crisp depth-aware overhead ID nameplates.
 */
export function createRivalPool(fxScene, u) {
  const poolRoot = new T.Group();
  fxScene.add(poolRoot);

  // Build shared sculpted Pelican Ghostfire geometries ONCE for all 8 slots.
  const geos = [];
  const track = g => { geos.push(g); return g; };

  const poolGeo = track(new T.PlaneGeometry(1.45, 2.55).rotateX(-Math.PI * 0.5));
  const frontTireGeo = track(new T.TorusGeometry(0.26, 0.082, 8, 20).rotateY(Math.PI * 0.5));
  const rearTireGeo = track(new T.TorusGeometry(0.255, 0.105, 8, 20).rotateY(Math.PI * 0.5));
  const rimRingGeo = track(new T.TorusGeometry(0.185, 0.018, 6, 18).rotateY(Math.PI * 0.5));
  const bikeBodyGeo = track(makeLoft([
    [-1.08, 0.68, 0.05, 0.06],
    [-0.90, 0.74, 0.22, 0.18],
    [-0.58, 0.76, 0.29, 0.28],
    [-0.22, 0.84, 0.25, 0.26],
    [0.14, 0.79, 0.19, 0.22],
    [0.52, 0.88, 0.18, 0.14],
    [0.92, 0.98, 0.12, 0.085],
    [1.10, 1.03, 0.04, 0.035]
  ], 14));
  const screenGeo = track(makeLoft([
    [-0.86, 0.90, 0.15, 0.05],
    [-0.64, 1.04, 0.18, 0.08],
    [-0.44, 1.12, 0.13, 0.05]
  ], 10));
  const forkGeo = track(new T.CylinderGeometry(0.025, 0.021, 0.60, 8));
  const barGeo = track(new T.CylinderGeometry(0.017, 0.017, 0.66, 8).rotateZ(Math.PI * 0.5));
  const pipeGeo = track(new T.CylinderGeometry(0.044, 0.060, 0.46, 10).rotateX(Math.PI * 0.5));
  const wakeGeo = track(new T.ConeGeometry(0.056, 0.68, 10).rotateX(Math.PI * 0.5));
  const riderTorsoGeo = track(makeLoft([
    [0.34, 0.92, 0.18, 0.14],
    [0.18, 1.06, 0.21, 0.18],
    [-0.02, 1.19, 0.22, 0.17],
    [-0.18, 1.25, 0.14, 0.12]
  ], 12));
  const helmetGeo = track(new T.SphereGeometry(0.166, 14, 10));
  const pelicanBillGeo = track(makeLoft([
    [-0.29, 1.35, 0.090, 0.066],
    [-0.44, 1.30, 0.085, 0.078],
    [-0.59, 1.29, 0.064, 0.062],
    [-0.69, 1.32, 0.022, 0.022]
  ], 10));
  const legGeo = track(makeLoft([
    [0.24, 0.86, 0.072, 0.072],
    [0.08, 0.72, 0.068, 0.068],
    [0.25, 0.50, 0.054, 0.054]
  ], 8));
  const armGeo = track(new T.CylinderGeometry(0.050, 0.040, 0.45, 8));
  const scarfGeo = track(makeCurvedScarfGeo());
  const deliveryBoxGeo = track(new T.BoxGeometry(0.42, 0.34, 0.42));
  const boxStripeGeo = track(new T.BoxGeometry(0.435, 0.065, 0.435));
  const tailLightGeo = track(new T.BoxGeometry(0.26, 0.065, 0.055));
  const tagGeo = track(new T.PlaneGeometry(1.94, 0.49));

  const mats = [];
  const texs = [];
  const slots = [];

  for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
    const pal = RIVAL_PALETTES[i];
    const root = new T.Group();
    const leanPivot = new T.Group();
    root.add(leanPivot);
    root.visible = false;
    poolRoot.add(root);

    const matHull = createHoloGhostFXMaterial(u, { color: pal.hull, edge: pal.edge, opacity: 0.78 });
    const matTrim = createHoloGhostFXMaterial(u, { color: pal.hull, edge: '#f0fffc', opacity: 0.86 });
    const matTail = createHoloGhostFXMaterial(u, { color: '#ff1f45', edge: '#ff96aa', opacity: 0.96, additive: true });
    const matWake = createHoloGhostFXMaterial(u, { color: pal.edge, edge: '#ffffff', opacity: 0.65, additive: true });
    const matPool = createGroundPoolFXMaterial(u, { color: pal.edge, intensity: 0.42, falloff: 3.8, softSpan: 0.04 });
    mats.push(matHull, matTrim, matTail, matWake, matPool);

    const add = (parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      const m = new T.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rx || ry || rz) m.rotation.set(rx, ry, rz);
      if (sx !== 1 || sy !== 1 || sz !== 1) m.scale.set(sx, sy, sz);
      m.renderOrder = 5;
      parent.add(m);
      return m;
    };

    const poolMesh = add(root, poolGeo, matPool, 0, 0.045, 0.02);
    poolMesh.renderOrder = 3;

    const frontWheel = new T.Group();
    frontWheel.position.set(0, WHEEL_RADIUS, FRONT_AXLE_Z);
    add(frontWheel, frontTireGeo, matHull);
    add(frontWheel, rimRingGeo, matTrim);
    leanPivot.add(frontWheel);

    const rearWheel = new T.Group();
    rearWheel.position.set(0, WHEEL_RADIUS, REAR_AXLE_Z);
    add(rearWheel, rearTireGeo, matHull);
    add(rearWheel, rimRingGeo, matTrim);
    leanPivot.add(rearWheel);

    add(leanPivot, bikeBodyGeo, matHull);
    add(leanPivot, screenGeo, matTrim);
    add(leanPivot, barGeo, matTrim, 0, 0.89, -0.50);
    // Pelican Express translucent thermal delivery box on rear rack + vivid crimson rear LED taillight bar
    add(leanPivot, deliveryBoxGeo, matHull, 0, 1.14, 0.62);
    add(leanPivot, boxStripeGeo, matTrim, 0, 1.16, 0.62);
    add(leanPivot, tailLightGeo, matTail, 0, 0.96, 1.02);

    const wakeMeshes = [];
    for (const side of [-1, 1]) {
      add(leanPivot, forkGeo, matTrim, side * 0.106, 0.60, -0.65, 0.38, 0, 0);
      add(leanPivot, pipeGeo, matTrim, side * 0.195, 0.84, 0.85, 0.36, 0, 0);
      wakeMeshes.push(add(leanPivot, wakeGeo, matWake, side * 0.195, 0.99, 1.36, 0.34, 0, 0));
      add(leanPivot, legGeo, matHull, side * 0.20, 0, 0);
      add(leanPivot, armGeo, matTrim, side * 0.25, 1.07, -0.28, -0.96, side * 0.16, side * 0.16);
    }
    add(leanPivot, riderTorsoGeo, matHull);
    add(leanPivot, helmetGeo, matTrim, 0, 1.40, -0.22, 0, 0, 0, 0.94, 0.96, 1.10);
    add(leanPivot, pelicanBillGeo, matTrim);

    const scarfPivot = new T.Group();
    scarfPivot.position.set(0, 1.32, -0.05);
    leanPivot.add(scarfPivot);
    add(scarfPivot, scarfGeo, matTrim, -0.04, 0.02, 0, 0.06, -0.14, 0);

    // Overhead ID nameplate billboard (300x76 CanvasTexture redrawn only on text/rank/tips change)
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 76;
    const ctx = canvas.getContext('2d');
    const tex = new T.CanvasTexture(canvas);
    tex.colorSpace = T.SRGBColorSpace;
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.generateMipmaps = false;
    texs.push(tex);

    const tagMat = createNameplateFXMaterial(u, tex);
    mats.push(tagMat);
    const tagMesh = new T.Mesh(tagGeo, tagMat);
    tagMesh.position.set(0, 2.18, 0);
    tagMesh.renderOrder = 9;
    root.add(tagMesh);

    slots.push({
      root, leanPivot, frontWheel, rearWheel, scarfPivot, wakeMeshes,
      tagMesh, tagMat, matHull, matTrim, matTail, matWake, matPool,
      ctx, tex, pal,
      lastKey: ''
    });
  }

  const origin = u.uOriginOffset.value;
  const frame = sampleLane(0, 1);
  const basisMat = new T.Matrix4();
  const backVec = new T.Vector3();

  function update(multiState, runOriginS, camera, visible, time) {
    const show = Boolean(visible && multiState && multiState.active);
    if (!show) {
      for (let i = 0; i < slots.length; i++) slots[i].root.visible = false;
      return;
    }

    const t = Number.isFinite(time) ? time : 0;
    const baseS = Number.isFinite(runOriginS) ? runOriginS : 0;
    const camPos = camera.position;
    const camQuat = camera.quaternion;

    for (let i = 0; i < MULTI_MAX_PLAYERS; i++) {
      const p = multiState.players[i];
      const sl = slots[i];
      if (!p || !p.active || p.isLocal) {
        sl.root.visible = false;
        continue;
      }

      const worldS = baseS + p.s;
      sampleLane(worldS, p.lane, p.airHeight || 0, frame);
      sl.root.position.copy(frame.pos).sub(origin);

      const camDist = sl.root.position.distanceTo(camPos);
      if (camDist < 1.35 || camDist > 420) {
        sl.root.visible = false;
        continue;
      }

      basisMat.makeBasis(frame.right, frame.up, backVec.copy(frame.tangent).negate());
      sl.root.quaternion.setFromRotationMatrix(basisMat);

      sl.leanPivot.rotation.z = clamp(p.lean || 0, -0.45, 0.45);
      const spin = -(p.runDistanceS / WHEEL_RADIUS);
      sl.frontWheel.rotation.x = spin;
      sl.rearWheel.rotation.x = spin;

      const moving = p.speedKmh > 8;
      sl.scarfPivot.rotation.y = moving ? (-0.14 + Math.sin(t * 12.0 + i * 1.1) * 0.16) : -0.04;
      for (let k = 0; k < sl.wakeMeshes.length; k++) {
        sl.wakeMeshes[k].visible = moving && !p.finished;
      }

      // Redraw overhead ID plate ONLY when rank, name, tips, or finished status changes.
      const key = `${p.rank}|${p.name}|${p.tips}|${p.finished ? 1 : 0}`;
      if (key !== sl.lastKey) {
        sl.lastKey = key;
        if (sl.ctx) {
          drawNameplateCanvas(sl.ctx, p.rank, p.name, p.tips, sl.pal.badge, p.finished);
          sl.tex.needsUpdate = true;
        }
      }

      // Billboard overhead nameplate cleanly toward camera + distance-compensated legible scale
      sl.tagMesh.quaternion.copy(sl.root.quaternion).invert().multiply(camQuat);
      const tagScale = clamp(0.68 + camDist * 0.015, 0.72, 2.35);
      sl.tagMesh.scale.set(tagScale, tagScale, 1);
      sl.tagMesh.position.y = 2.08 + Math.min(0.85, camDist * 0.008);

      // Gentle opacity scaling near camera / far horizon / eliminated racers
      const nearFade = clamp((camDist - 1.35) / 1.85, 0, 1);
      const farFade = 1 - clamp((camDist - 240) / 170, 0, 1);
      const finishDim = p.finished ? 0.42 : 1.0;
      const alpha = nearFade * farFade * finishDim;

      sl.matHull.uniforms.uOpacity.value = 0.74 * alpha;
      sl.matTrim.uniforms.uOpacity.value = 0.82 * alpha;
      sl.matTail.uniforms.uOpacity.value = 0.96 * alpha;
      sl.matWake.uniforms.uOpacity.value = 0.62 * alpha;
      sl.matPool.uniforms.uIntensity.value = 0.42 * alpha;
      sl.tagMat.uniforms.uOpacity.value = (0.94 * nearFade * (1 - clamp((camDist - 180) / 120, 0, 1)));

      sl.root.visible = true;
    }
  }

  function dispose() {
    fxScene.remove(poolRoot);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    for (let i = 0; i < mats.length; i++) mats[i].dispose();
    for (let i = 0; i < texs.length; i++) texs[i].dispose();
  }

  return { update, dispose };
}
