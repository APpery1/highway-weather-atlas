import * as T from 'three';
import { LAOSJI, normalizePlate } from '../config/customization.js';
import { createStreetKit } from './laosji.js';
import {
  createAfterburnerFXMaterial,
  createBurnFXMaterial,
  createCelMRTMaterial,
  createDashScreenMRTMaterial,
  createDraftRibbonFXMaterial,
  createGhostfireFlameFXMaterial,
  createGroundPoolFXMaterial,
  createTintGlassFXMaterial,
  createVolumetricBeamFXMaterial,
  fxDepth,
  mrtOutputs,
  precision,
  raw,
  uniform
} from '../graphics/mrtMaterials.js';

const TAU = Math.PI * 2;
const WHEEL_RADIUS = 0.34;
const FRONT_AXLE_Z = -0.76;
const REAR_AXLE_Z = 0.72;
const FORK_RAKE = 0.42;
const FORK_LENGTH = (0.88 - WHEEL_RADIUS) / Math.cos(FORK_RAKE);
const STEER_HEAD_Y = 0.88;
const STEER_HEAD_Z = FRONT_AXLE_Z + FORK_LENGTH * Math.sin(FORK_RAKE);

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

// Multi-section smooth loft builder with automatic outward-winding verification and separate flat/domed caps.
function createLoftGeometry(sections, radialSegs = 20, capStart = true, capEnd = true) {
  const ringCount = sections.length;
  const stride = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  const centers = [];

  for (let r = 0; r < ringCount; r++) {
    const s = sections[r];
    const cx = s.x ?? 0;
    const cy = s.y ?? 0;
    const cz = s.z ?? 0;
    const rx = Math.max(0.002, s.rx ?? 0.1);
    const ry = Math.max(0.002, s.ry ?? rx);
    const pitch = s.pitch ?? 0;
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const vCoord = ringCount > 1 ? r / (ringCount - 1) : 0;
    centers.push([cx, cy, cz]);

    for (let i = 0; i <= radialSegs; i++) {
      const uCoord = i / radialSegs;
      const theta = i === radialSegs ? 0 : uCoord * TAU;
      let lx = Math.cos(theta) * rx;
      let ly = Math.sin(theta) * ry;
      let lz = 0;
      if (s.shape) {
        const res = s.shape(theta, lx, ly);
        lx = res[0];
        ly = res[1];
        if (res.length > 2) lz = res[2];
      }
      const wy = cy + ly * cp - lz * sp;
      const wz = cz + ly * sp + lz * cp;
      positions.push(cx + lx, wy, wz);
      uvs.push(uCoord, vCoord);
    }
  }

  // Test natural winding on a mid-span quad against outward radial vector.
  const testR = Math.floor((ringCount - 1) * 0.5);
  const a0 = testR * stride;
  const b0 = a0 + 1;
  const c0 = (testR + 1) * stride;
  const ax = positions[a0 * 3], ay = positions[a0 * 3 + 1], az = positions[a0 * 3 + 2];
  const bx = positions[b0 * 3], by = positions[b0 * 3 + 1], bz = positions[b0 * 3 + 2];
  const cxp = positions[c0 * 3], cyp = positions[c0 * 3 + 1], czp = positions[c0 * 3 + 2];
  const e1x = cxp - ax, e1y = cyp - ay, e1z = czp - az;
  const e2x = bx - ax, e2y = by - ay, e2z = bz - az;
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const ox = ax - centers[testR][0], oy = ay - centers[testR][1], oz = az - centers[testR][2];
  const flip = (nx * ox + ny * oy + nz * oz) < 0;

  for (let r = 0; r < ringCount - 1; r++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = r * stride + i;
      const b = a + 1;
      const c = (r + 1) * stride + i;
      const d = c + 1;
      if (flip) {
        indices.push(a, b, c, b, d, c);
      } else {
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  function addCap(ringIdx, outwardSign) {
    const base = positions.length / 3;
    const ctr = centers[ringIdx];
    const other = centers[ringIdx === 0 ? 1 : ringCount - 2];
    const dirX = (ctr[0] - other[0]) * outwardSign;
    const dirY = (ctr[1] - other[1]) * outwardSign;
    const dirZ = (ctr[2] - other[2]) * outwardSign;
    positions.push(ctr[0], ctr[1], ctr[2]);
    uvs.push(0.5, 0.5);
    const ringStart = ringIdx * stride;
    for (let i = 0; i <= radialSegs; i++) {
      const src = (ringStart + i) * 3;
      positions.push(positions[src], positions[src + 1], positions[src + 2]);
      uvs.push(0.5 + 0.5 * Math.cos((i / radialSegs) * TAU), 0.5 + 0.5 * Math.sin((i / radialSegs) * TAU));
    }
    const p1x = positions[(base + 1) * 3] - ctr[0];
    const p1y = positions[(base + 1) * 3 + 1] - ctr[1];
    const p1z = positions[(base + 1) * 3 + 2] - ctr[2];
    const p2x = positions[(base + 2) * 3] - ctr[0];
    const p2y = positions[(base + 2) * 3 + 1] - ctr[1];
    const p2z = positions[(base + 2) * 3 + 2] - ctr[2];
    const cnx = p1y * p2z - p1z * p2y;
    const cny = p1z * p2x - p1x * p2z;
    const cnz = p1x * p2y - p1y * p2x;
    const capFlip = (cnx * dirX + cny * dirY + cnz * dirZ) < 0;
    for (let i = 0; i < radialSegs; i++) {
      const v1 = base + 1 + i;
      const v2 = base + 2 + i;
      if (capFlip) indices.push(base, v2, v1);
      else indices.push(base, v1, v2);
    }
  }

  if (capStart) addCap(0, 1);
  if (capEnd) addCap(ringCount - 1, 1);

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // Weld longitudinal seam normals (i = 0 and i = radialSegs) so closed rings shade seamlessly.
  const normAttr = geo.attributes.normal;
  for (let r = 0; r < ringCount; r++) {
    const a = r * stride;
    const b = a + radialSegs;
    const dx = positions[a * 3] - positions[b * 3];
    const dy = positions[a * 3 + 1] - positions[b * 3 + 1];
    const dz = positions[a * 3 + 2] - positions[b * 3 + 2];
    if (dx * dx + dy * dy + dz * dz < 1e-10) {
      const nx = normAttr.getX(a) + normAttr.getX(b);
      const ny = normAttr.getY(a) + normAttr.getY(b);
      const nz = normAttr.getZ(a) + normAttr.getZ(b);
      const nl = Math.hypot(nx, ny, nz);
      if (nl > 1e-8) {
        normAttr.setXYZ(a, nx / nl, ny / nl, nz / nl);
        normAttr.setXYZ(b, nx / nl, ny / nl, nz / nl);
      }
    }
  }
  return geo;
}

// Smooth tapered tube along a 3D Catmull-Rom curve.
function createTaperedTube(points, radiusFn, tubularSegs = 20, radialSegs = 10, caps = [true, true]) {
  const curve = new T.CatmullRomCurve3(points.map(p => new T.Vector3(p[0], p[1], p[2])));
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const stride = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  const pt = new T.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const rVal = radiusFn(t);
    const rx = Math.max(0.002, Array.isArray(rVal) ? rVal[0] : rVal);
    const ry = Math.max(0.002, Array.isArray(rVal) ? rVal[1] : rVal);
    for (let j = 0; j <= radialSegs; j++) {
      const ang = (j / radialSegs) * TAU;
      const ca = Math.cos(ang) * rx;
      const sa = Math.sin(ang) * ry;
      positions.push(
        pt.x + N.x * ca + B.x * sa,
        pt.y + N.y * ca + B.y * sa,
        pt.z + N.z * ca + B.z * sa
      );
      uvs.push(j / radialSegs, t);
    }
  }
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const addEnd = (idx, reverse) => {
    const base = positions.length / 3;
    const t = idx === 0 ? 0 : 1;
    curve.getPointAt(t, pt);
    positions.push(pt.x, pt.y, pt.z);
    uvs.push(0.5, 0.5);
    const start = idx * stride;
    for (let j = 0; j <= radialSegs; j++) {
      const k = (start + j) * 3;
      positions.push(positions[k], positions[k + 1], positions[k + 2]);
      uvs.push(0.5, 0.5);
    }
    for (let j = 0; j < radialSegs; j++) {
      if (reverse) indices.push(base, base + 2 + j, base + 1 + j);
      else indices.push(base, base + 1 + j, base + 2 + j);
    }
  };
  if (caps[0]) addEnd(0, true);
  if (caps[1]) addEnd(tubularSegs, false);

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Semi-slick sportbike tire profile revolved around X axis; exact outer radius = WHEEL_RADIUS (0.34m).
function createRacingTireGeometry(width, outerR = WHEEL_RADIUS, rimR = 0.222, segs = 36) {
  const hw = width * 0.5;
  const pts = [
    new T.Vector2(rimR, -hw * 0.78),
    new T.Vector2(rimR + 0.032, -hw * 0.94),
    new T.Vector2(outerR - 0.048, -hw),
    new T.Vector2(outerR - 0.018, -hw * 0.84),
    new T.Vector2(outerR - 0.004, -hw * 0.44),
    new T.Vector2(outerR, 0),
    new T.Vector2(outerR - 0.004, hw * 0.44),
    new T.Vector2(outerR - 0.018, hw * 0.84),
    new T.Vector2(outerR - 0.048, hw),
    new T.Vector2(rimR + 0.032, hw * 0.94),
    new T.Vector2(rimR, hw * 0.78)
  ];
  const geo = new T.LatheGeometry(pts, segs);
  geo.rotateZ(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

// Forged 5-spoke Y-split wheel rim + barrel + perforated brake rotor assembly.
function createWheelRimGeometry(width, rimR = 0.224) {
  const hw = width * 0.42;
  const pts = [
    new T.Vector2(rimR - 0.022, -hw),
    new T.Vector2(rimR + 0.004, -hw * 0.96),
    new T.Vector2(rimR + 0.004, -hw * 0.78),
    new T.Vector2(rimR - 0.018, -hw * 0.68),
    new T.Vector2(rimR - 0.018, hw * 0.68),
    new T.Vector2(rimR + 0.004, hw * 0.78),
    new T.Vector2(rimR + 0.004, hw * 0.96),
    new T.Vector2(rimR - 0.022, hw)
  ];
  const geo = new T.LatheGeometry(pts, 32);
  geo.rotateZ(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

function createYSpokeGeometry(rimR = 0.212, thickness = 0.024) {
  const shape = new T.Shape();
  shape.moveTo(-0.018, 0.048);
  shape.lineTo(-0.013, 0.115);
  shape.lineTo(-0.056, rimR);
  shape.lineTo(-0.036, rimR);
  shape.lineTo(-0.004, 0.128);
  shape.lineTo(0.004, 0.128);
  shape.lineTo(0.036, rimR);
  shape.lineTo(0.056, rimR);
  shape.lineTo(0.013, 0.115);
  shape.lineTo(0.018, 0.048);
  shape.closePath();
  const geo = new T.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelSize: 0.004,
    bevelThickness: 0.005,
    bevelSegments: 2,
    curveSegments: 6
  });
  geo.translate(0, 0, -thickness * 0.5);
  geo.rotateY(Math.PI * 0.5);
  return geo;
}

function createRotorGeometry(outerR = 0.168, innerR = 0.115, thick = 0.008) {
  const shape = new T.Shape();
  shape.absarc(0, 0, outerR, 0, TAU, false);
  const hole = new T.Path();
  hole.absarc(0, 0, innerR, 0, TAU, true);
  shape.holes.push(hole);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    const vent = new T.Path();
    vent.absarc(Math.cos(a) * (innerR + outerR) * 0.5, Math.sin(a) * (innerR + outerR) * 0.5, 0.009, 0, TAU, true);
    shape.holes.push(vent);
  }
  const geo = new T.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false, curveSegments: 10 });
  geo.translate(0, 0, -thick * 0.5);
  geo.rotateY(Math.PI * 0.5);
  return geo;
}

// Bake static meshes inside a rigid group (stopping at articulated child pivots) by (material, castShadow)
// to minimize draw calls while preserving exact local coordinates, negative-scale winding, and celPartIDs.
function bakeStaticSubtree(group, stopSet) {
  group.updateMatrixWorld(true);
  const invRoot = new T.Matrix4().copy(group.matrixWorld).invert();
  const relMat = new T.Matrix4();
  const normMat = new T.Matrix3();
  const v = new T.Vector3();
  const n = new T.Vector3();
  const shadowLayer = new T.Layers();
  shadowLayer.set(1);

  const buckets = new Map();
  const toRemove = [];
  const sourceGeos = new Set();

  function collect(obj) {
    if (obj !== group && stopSet.has(obj)) return;
    if (obj.isMesh) {
      const cast = obj.layers.test(shadowLayer);
      let matMap = buckets.get(obj.material);
      if (!matMap) { matMap = [null, null]; buckets.set(obj.material, matMap); }
      const slot = cast ? 1 : 0;
      if (!matMap[slot]) matMap[slot] = { cast, meshes: [] };
      matMap[slot].meshes.push(obj);
      toRemove.push(obj);
      sourceGeos.add(obj.geometry);
    }
    for (let i = 0; i < obj.children.length; i++) collect(obj.children[i]);
  }
  collect(group);

  for (const [mat, slots] of buckets.entries()) {
    for (let s = 0; s < 2; s++) {
      const bucket = slots[s];
      if (!bucket || bucket.meshes.length === 0) continue;
      let totalVerts = 0;
      let totalIdx = 0;
      for (const m of bucket.meshes) {
        const g = m.geometry;
        totalVerts += g.attributes.position.count;
        totalIdx += g.index ? g.index.count : g.attributes.position.count;
      }
      const positions = new Float32Array(totalVerts * 3);
      const normals = new Float32Array(totalVerts * 3);
      const indices = new Uint32Array(totalIdx);
      let vOff = 0;
      let iOff = 0;

      for (const m of bucket.meshes) {
        const g = m.geometry;
        if (!g.attributes.normal) g.computeVertexNormals();
        const pAttr = g.attributes.position;
        const nAttr = g.attributes.normal;
        relMat.multiplyMatrices(invRoot, m.matrixWorld);
        normMat.getNormalMatrix(relMat);
        const negDet = relMat.determinant() < 0;

        for (let i = 0; i < pAttr.count; i++) {
          v.fromBufferAttribute(pAttr, i).applyMatrix4(relMat);
          n.fromBufferAttribute(nAttr, i).applyMatrix3(normMat);
          if (n.lengthSq() > 1e-12) n.normalize();
          else n.set(0, 1, 0);
          const k = (vOff + i) * 3;
          positions[k] = v.x; positions[k + 1] = v.y; positions[k + 2] = v.z;
          normals[k] = n.x; normals[k + 1] = n.y; normals[k + 2] = n.z;
        }
        if (g.index) {
          const idxArr = g.index.array;
          for (let i = 0; i < idxArr.length; i += 3) {
            if (negDet) {
              indices[iOff++] = vOff + idxArr[i];
              indices[iOff++] = vOff + idxArr[i + 2];
              indices[iOff++] = vOff + idxArr[i + 1];
            } else {
              indices[iOff++] = vOff + idxArr[i];
              indices[iOff++] = vOff + idxArr[i + 1];
              indices[iOff++] = vOff + idxArr[i + 2];
            }
          }
        } else {
          for (let i = 0; i < pAttr.count; i += 3) {
            if (negDet) {
              indices[iOff++] = vOff + i;
              indices[iOff++] = vOff + i + 2;
              indices[iOff++] = vOff + i + 1;
            } else {
              indices[iOff++] = vOff + i;
              indices[iOff++] = vOff + i + 1;
              indices[iOff++] = vOff + i + 2;
            }
          }
        }
        vOff += pAttr.count;
      }

      const merged = new T.BufferGeometry();
      merged.setAttribute('position', new T.BufferAttribute(positions, 3));
      merged.setAttribute('normal', new T.BufferAttribute(normals, 3));
      merged.setIndex(new T.BufferAttribute(indices, 1));
      const mergedMesh = new T.Mesh(merged, mat);
      if (bucket.cast) mergedMesh.layers.enable(1);
      group.add(mergedMesh);
    }
  }

  for (const m of toRemove) m.parent?.remove(m);
  return sourceGeos;
}

function createHelixSpringGeometry(turns = 7, radius = 0.038, height = 0.255, wireR = 0.0075) {
  const pts = [];
  const steps = turns * 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = t * turns * TAU;
    pts.push(new T.Vector3(Math.cos(a) * radius, (t - 0.5) * height, Math.sin(a) * radius));
  }
  const curve = new T.CatmullRomCurve3(pts);
  return new T.TubeGeometry(curve, steps, wireR, 7, false);
}

// Open-ended volumetric beam cone extending along -Z from z=0 to z=-length, uv.y = 0..1.
function createBeamConeGeometry(rStart, rEnd, length, segs = 24) {
  const rings = 10;
  const stride = segs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const rad = lerp(rStart, rEnd, Math.pow(t, 0.88));
    const z = -t * length;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * TAU;
      positions.push(Math.cos(a) * rad, Math.sin(a) * rad * 0.82, z);
      uvs.push(i / segs, t);
    }
  }
  for (let r = 0; r < rings; r++) {
    for (let i = 0; i < segs; i++) {
      const a = r * stride + i;
      const b = a + 1;
      const c = (r + 1) * stride + i;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Flame plume mesh along +Z (0 -> 1) with uv.y = 0 at exhaust mouth, 1 at tapered plasma tip.
function createFlamePlumeGeometry(baseR = 0.056, radialSegs = 16, lengthSegs = 16) {
  const stride = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let r = 0; r <= lengthSegs; r++) {
    const t = r / lengthSegs;
    const bulge = 1 + 0.32 * Math.sin(Math.min(1, t * 2.4) * Math.PI);
    const rad = Math.max(0.003, baseR * bulge * Math.pow(1 - t, 0.72));
    for (let i = 0; i <= radialSegs; i++) {
      const a = (i / radialSegs) * TAU;
      positions.push(Math.cos(a) * rad, Math.sin(a) * rad, t);
      uvs.push(i / radialSegs, t);
    }
  }
  for (let r = 0; r < lengthSegs; r++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = r * stride + i;
      const b = a + 1;
      const c = (r + 1) * stride + i;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// The indexed quad pool never needs a buffer upload after initialization. Simulated
// time drives each lifetime, so pausing and fixed-step replay freeze even the sparks.
function createBurnParticles(u) {
  const count = 180, geo = new T.BufferGeometry();
  const centers = new Float32Array(count * 12), seeds = new Float32Array(count * 12);
  const corners = new Float32Array(count * 8), indices = new Uint16Array(count * 6);
  for (let i = 0; i < count; i++) {
    // Paired exhausts, fairing slots, contact patch, pressure relief and hot discs.
    const group = i < 56 ? 0 : i < 88 ? 1 : i < 122 ? 2 : i < 152 ? 3 : 4;
    const side = (i & 1) ? -1 : 1;
    const x = group === 0 ? .213 : group === 1 ? .235 : group === 2 ? .048 : group === 3 ? .205 : .1;
    const y = group === 0 ? .88 : group === 1 ? .57 : group === 2 ? .055 : group === 3 ? .53 : WHEEL_RADIUS;
    const z = group === 0 ? .98 : group === 1 ? -.27 : group === 4 && (i & 2) ? FRONT_AXLE_Z : REAR_AXLE_Z;
    const a = (i * .754877 + .27) % 1, b = (i * .569841 + .49) % 1;
    const base = i * 4;
    for (let j = 0; j < 4; j++) {
      const k = (base + j) * 3;
      centers[k] = side * x; centers[k+1] = y; centers[k+2] = z;
      seeds[k] = group; seeds[k+1] = a; seeds[k+2] = b;
      corners[(base+j)*2] = j & 1; corners[(base+j)*2+1] = j >> 1;
    }
    indices.set([base, base+1, base+2, base+2, base+1, base+3], i * 6);
  }
  geo.setAttribute('position', new T.BufferAttribute(centers, 3));
  geo.setAttribute('aSeed', new T.BufferAttribute(seeds, 3));
  geo.setAttribute('uv', new T.BufferAttribute(corners, 2));
  geo.setIndex(new T.BufferAttribute(indices, 1));
  const mat = createBurnFXMaterial(u, `
flat in vec4 vSpark;
vec4 burn(){
  float t=vUv.y, tongue=vSpark.y;
  float curl=.33*tongue*sin(6.*t+vSpark.z*16.);
  float x=abs(vUv.x*2.-1.+curl*t);
  float w=.94-.78*t;
  float mask=(1.-smoothstep(.08,w,x))*smoothstep(0.,.14,t)*(1.-smoothstep(.68,1.,t));
  vec3 col=mix(gold,mix(flame,cherry,t),clamp(vSpark.z+.53*t-.34*vSpark.w,0.,1.));
  return vec4(col,mask*vSpark.x*(.88-.24*tongue));
}`, `
in vec3 aSeed;
flat out vec4 vSpark;
void main(){
  vUv=uv;
  float kind=aSeed.x, a=aSeed.y, b=aSeed.z, side=sign(position.x);
  float pressure=step(2.5,kind), blast=pressure*uOverloadBrake;
  float life=fract(a+uTime*(1.38+b*1.84+pressure*1.45));
  float tongue=kind>3.5?0.:max(step(.70,b),pressure);
  float fade=smoothstep(0.,.07,life)*(1.-smoothstep(.36,1.,life));
  float phase=life*8.+a*25.;
  float spread=kind<.5?.52:kind<1.5?.78:kind<2.5?.34:kind<3.5?1.62:1.1;
  vec3 dir=vec3(side*spread*(.42+b),.28+a*.95,1.8+b*1.75);
  if(kind<.5)dir.y+=.66;
  if(kind>1.5 && kind<2.5)dir.y*=.38;
  if(pressure>.5)dir.z*=.47;
  vec3 p=position+dir*life;
  p.x+=.13*life*sin(phase);
  p.y+=life*(.12*cos(phase)-.22*life);
  float width=mix(.009+.009*b,.048+.045*a,tongue);
  float len=mix(.08+.16*a,.34+.3*b,tongue)*(1.+.58*blast);
  vec4 viewPos=modelViewMatrix*vec4(p,1.);
  vec2 along=(modelViewMatrix*vec4(dir,0.)).xy;
  along/=max(.12,length(along));
  viewPos.xy+=(along*(uv.y-.5)*len+vec2(-along.y,along.x)*(uv.x*2.-1.)*width)*(.58+.42*fade);
  vSpark=vec4(uOverload*fade*mix(1.,blast,pressure),tongue,life,a);
  gl_Position=projectionMatrix*viewPos;
}`);
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return mesh;
}

// Curved windshield glass surface (fxBody).
function createWindshieldGeometry() {
  const cols = 14, rows = 8;
  const stride = cols + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const z = lerp(-0.84, -0.45, v);
    const yBase = lerp(0.89, 1.15, Math.pow(v, 0.92));
    const halfW = lerp(0.18, 0.145, v * v);
    const arch = lerp(0.048, 0.032, v);
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const s = u * 2 - 1;
      const x = s * halfW;
      const y = yBase + arch * (1 - s * s);
      const zCurve = z + 0.065 * s * s;
      positions.push(x, y, zCurve);
      uvs.push(u, v);
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * stride + c;
      const b = a + 1;
      const d = (r + 1) * stride + c;
      const e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Curved wraparound cyan goggle visor lenses (fxHead).
function createGoggleLensGeometry() {
  const cols = 14, rows = 6;
  const stride = cols + 1;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const y = lerp(0.012, 0.072, v);
    const bulge = Math.sin(v * Math.PI) * 0.012;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const ang = lerp(-0.92, 0.92, u);
      const radX = 0.118 + bulge;
      const radZ = 0.124 + bulge;
      positions.push(Math.sin(ang) * radX, y, -Math.cos(ang) * radZ - 0.008);
      uvs.push(u, v);
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * stride + c;
      const b = a + 1;
      const d = (r + 1) * stride + c;
      const e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// 3-toed webbed pelican foot boot blade.
function createWebbedFootGeometry() {
  const shape = new T.Shape();
  shape.moveTo(-0.044, 0.075);
  shape.lineTo(-0.052, 0.01);
  // Outer toe
  shape.quadraticCurveTo(-0.082, -0.055, -0.095, -0.135);
  shape.quadraticCurveTo(-0.082, -0.155, -0.068, -0.132);
  // Webbing between outer & center toe
  shape.quadraticCurveTo(-0.042, -0.112, -0.018, -0.152);
  // Center toe
  shape.quadraticCurveTo(0.0, -0.172, 0.018, -0.152);
  // Webbing between center & inner toe
  shape.quadraticCurveTo(0.042, -0.112, 0.068, -0.132);
  // Inner toe
  shape.quadraticCurveTo(0.082, -0.155, 0.095, -0.135);
  shape.quadraticCurveTo(0.082, -0.055, 0.052, 0.01);
  shape.lineTo(0.044, 0.075);
  shape.quadraticCurveTo(0, 0.092, -0.044, 0.075);
  shape.closePath();

  const geo = new T.ExtrudeGeometry(shape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelSize: 0.008,
    bevelThickness: 0.009,
    bevelSegments: 2,
    curveSegments: 10
  });
  geo.rotateX(Math.PI * 0.5);
  geo.translate(0, 0.022, 0);
  return geo;
}

// Tail feather plume blade.
function createFeatherPlumeGeometry(len = 0.24, width = 0.068) {
  const shape = new T.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(-width * 0.55, len * 0.25, -width * 0.62, len * 0.72, 0, len);
  shape.bezierCurveTo(width * 0.62, len * 0.72, width * 0.55, len * 0.25, 0, 0);
  shape.closePath();
  const geo = new T.ExtrudeGeometry(shape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelSize: 0.006,
    bevelThickness: 0.007,
    bevelSegments: 2,
    curveSegments: 10
  });
  geo.translate(0, 0, -0.008);
  return geo;
}

export function createPelicanBike(scene, fxScene, u) {
  const root = new T.Group();
  const leanPivot = new T.Group();
  root.add(leanPivot);
  scene.add(root);

  // Separate FX anchor groups: road-flush (no lean), bike-body (leans), head-locked (goggles).
  const fxGround = new T.Group();
  const fxBody = new T.Group();
  const fxHead = new T.Group();
  fxGround.matrixAutoUpdate = false;
  fxBody.matrixAutoUpdate = false;
  fxHead.matrixAutoUpdate = false;
  fxScene.add(fxGround, fxBody, fxHead);

  // --- Cel MRT Materials with strict >= 0.05 celPartID separation between adjacent components ---
  const cel = opts => createCelMRTMaterial(u, { protect: true, localFinish: true, ...opts });

  const matTire = cel({ color: '#1a2832', id: 0.12, spec: 0.12, rimColor: '#4c6d79', rimStrength: 0.45 });
  const matRim = cel({ color: '#2b3d47', id: 0.24, finish: 2, spec: 0.55 });
  const matRotor = cel({ color: '#83949f', emission: '#ff380e', id: 0.24, finish: 2, spec: 0.8 });
  const trim = () => cel({ color: '#e5b864', id: 0.31, spec: 0.85, specColor: '#fff5d6', rimColor: '#c9a66b', rimStrength: 0.55 });
  const matBikeAccent = trim(), matRiderTrim = trim(), matHelmetTrim = trim();
  const matCarbon = cel({ color: '#24353c', id: 0.45, finish: 1, spec: 0.32, rimColor: '#5c828a' });
  const matEngine = cel({ color: '#455760', id: 0.45, finish: 2, spec: 0.5 });
  const matFairing = cel({ color: '#1f846b', id: 0.52, spec: 0.72, specColor: '#d4fff2', rimColor: '#57bba3', rimStrength: 0.72 });
  const matTank = cel({ color: '#289c7f', id: 0.58, spec: 0.78, specColor: '#ddfff5', rimColor: '#66ccb2', rimStrength: 0.72 });
  const matTitanium = cel({ color: '#93a3ad', id: 0.64, finish: 2, spec: 0.85, specColor: '#eef8ff' });
  const matHeatBlue = cel({ color: '#4c65c9', id: 0.64, finish: 2, spec: 0.9, specColor: '#c6dbff', emission: '#3858e0', strength: 0.35 });
  const matExhaustBore = cel({ color: '#091015', id: 0.64, rimStrength: 0.08 });
  const matNeonRim = cel({ color: '#96fff0', id: 0.86, emission: '#30ffe2', strength: 2.8, pulse: 0.08, neon: true });
  const matNeonChassis = cel({ color: '#88ffee', id: 0.86, emission: '#24ffda', strength: 2.4, pulse: 0.06, neon: true });
  const matTailLight = cel({ color: '#ff8a80', id: 0.92, emission: '#ff4b42', strength: 2.2, pulse: 0.02 });
  const matHeadLamp = cel({ color: '#ecfff9', id: 0.92, emission: '#c8fff2', strength: 0.4, pulse: 0.01 });
  const matFogLamp = cel({ color: '#ffe199', id: 0.92, emission: '#ffb438', strength: 0.2, pulse: 0.01 });

  // Pelican rider materials
  const matFeatherBody = cel({ color: '#f7f2e3', id: 0.70, spec: 0.12, rimColor: '#d4e2d8', rimStrength: 0.55 });
  const matFeatherNeck = cel({ color: '#f5efdc', id: 0.76, spec: 0.12, rimColor: '#d4e2d8', rimStrength: 0.55 });
  const matFeatherWing = cel({ color: '#f6f0df', id: 0.81, spec: 0.14, rimColor: '#d4e2d8', rimStrength: 0.58 });
  const matVest = cel({ color: '#174746', id: 0.38, spec: 0.28, rimColor: '#4e8a83', rimStrength: 0.55 });
  const enamel = () => cel({ color: '#1b554e', id: 0.18, spec: 0.85, specColor: '#dcfff5', rimColor: '#5cb5a4', rimStrength: 0.75 });
  const matHelmet = enamel(), matGloveAccent = enamel();
  const matHelmetGlow = cel({ color: '#d8ffff', emission: '#38e8d8', strength: 1.85, pulse: .09, id: .86, neon: true });
  const matDashScreen = createDashScreenMRTMaterial(u);
  const matBill = cel({ color: '#eebe6e', id: 0.63, spec: 0.48, specColor: '#fff5d8', rimColor: '#cca874', rimStrength: 0.52 });
  const matBillTip = cel({ color: '#a24c1b', id: 0.63, spec: 0.42 });
  const matPouch = cel({ color: '#df8b39', id: 0.88, spec: 0.25, specColor: '#ffe2b0', rimColor: '#cf9358', rimStrength: 0.48 });
  const matScarf = cel({ color: '#e75b4e', id: 0.96, spec: 0.18, rimColor: '#e28f82', rimStrength: 0.52, side: T.DoubleSide });
  const matLegs = cel({ color: '#1b4e4a', id: 0.25, spec: 0.25, rimColor: '#4c807c' });
  const matWebBoot = cel({ color: '#d7953c', id: 0.68, spec: 0.58, specColor: '#ffecc4', rimColor: '#c9a365', rimStrength: 0.52 });
  const matEyeIris = cel({ color: '#0f1e28', id: 0.42, spec: 0.9, specColor: '#ffffff', rimStrength: 0.12 });
  const matEyeGlint = cel({ color: '#ffffff', id: 0.42, emission: '#ffffff', strength: 1.4, pulse: 0 });
  const matMirrorGlass = cel({ color: '#78b4bc', id: 0.31, spec: 0.95, emission: '#38707a', strength: 0.35 });

  function addMesh(geo, mat, parent = leanPivot, x = 0, y = 0, z = 0, castShadow = true) {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (castShadow) m.layers.enable(1);
    parent.add(m);
    return m;
  }

  // =========================================================================
  // 1. EMERALD GHOSTFIRE SUPERBIKE
  // =========================================================================

  function buildWheelAssembly(width, isFront) {
    const spinGroup = new T.Group();
    // Crowned semi-slick racing tire (outer radius = 0.34m exactly)
    addMesh(createRacingTireGeometry(width, WHEEL_RADIUS, 0.222, 36), matTire, spinGroup);
    // Forged barrel rim
    addMesh(createWheelRimGeometry(width, 0.224), matRim, spinGroup);
    // Central hub drum
    const hubGeo = new T.CylinderGeometry(0.062, 0.062, width * 0.78, 18);
    hubGeo.rotateZ(Math.PI * 0.5);
    addMesh(hubGeo, matRim, spinGroup);
    // Axle end caps in gold
    const capGeo = new T.CylinderGeometry(0.026, 0.026, width * 0.92, 12);
    capGeo.rotateZ(Math.PI * 0.5);
    addMesh(capGeo, matBikeAccent, spinGroup);

    // 5 forged Y-split spokes
    const spokeGeo = createYSpokeGeometry(0.212, Math.min(0.032, width * 0.16));
    for (let i = 0; i < 5; i++) {
      const sp = addMesh(spokeGeo, matRim, spinGroup);
      sp.rotation.x = (i / 5) * TAU;
    }

    // Ghostfire glowing neon inner rim rings on both sides
    const neonRingGeo = new T.TorusGeometry(0.212, 0.0105, 8, 40);
    neonRingGeo.rotateY(Math.PI * 0.5);
    const ringOff = width * 0.39;
    addMesh(neonRingGeo, matNeonRim, spinGroup, -ringOff, 0, 0, false);
    addMesh(neonRingGeo, matNeonRim, spinGroup, ringOff, 0, 0, false);

    // Perforated brake rotors + gold carrier rings
    const rotorGeo = createRotorGeometry(isFront ? 0.168 : 0.145, isFront ? 0.112 : 0.095, 0.008);
    const carrierGeo = new T.TorusGeometry(isFront ? 0.112 : 0.095, 0.009, 8, 28);
    carrierGeo.rotateY(Math.PI * 0.5);
    if (isFront) {
      for (const s of [-1, 1]) {
        addMesh(rotorGeo, matRotor, spinGroup, s * (width * 0.42), 0, 0, false);
        addMesh(carrierGeo, matBikeAccent, spinGroup, s * (width * 0.41), 0, 0, false);
      }
    } else {
      addMesh(rotorGeo, matRotor, spinGroup, width * 0.46, 0, 0, false);
      addMesh(carrierGeo, matBikeAccent, spinGroup, width * 0.45, 0, 0, false);
      // Left rear sprocket
      const sprocketGeo = createRotorGeometry(0.135, 0.075, 0.01);
      addMesh(sprocketGeo, matBikeAccent, spinGroup, -width * 0.47, 0, 0, false);
    }
    return spinGroup;
  }

  // --- Front Steering Head, Inverted Gold Forks, Clip-on Handlebars & Front Wheel ---
  const steerPivot = new T.Group();
  steerPivot.position.set(0, STEER_HEAD_Y, STEER_HEAD_Z);
  steerPivot.rotation.x = FORK_RAKE;
  leanPivot.add(steerPivot);

  const steerTurn = new T.Group();
  steerPivot.add(steerTurn);
  const cockpit = new T.Group();
  steerTurn.add(cockpit);

  // Upper & lower sculpted triple clamps
  const clampShape = new T.Shape();
  clampShape.moveTo(-0.135, -0.025);
  clampShape.quadraticCurveTo(0, -0.065, 0.135, -0.025);
  clampShape.quadraticCurveTo(0.15, 0.015, 0.115, 0.035);
  clampShape.lineTo(-0.115, 0.035);
  clampShape.quadraticCurveTo(-0.15, 0.015, -0.135, -0.025);
  clampShape.closePath();
  const clampGeo = new T.ExtrudeGeometry(clampShape, { depth: 0.024, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.005, bevelSegments: 2 });
  clampGeo.rotateX(Math.PI * 0.5);
  addMesh(clampGeo, matCarbon, cockpit, 0, 0.045, 0);
  addMesh(clampGeo, matCarbon, steerTurn, 0, -0.11, 0);
  // Central steering stem nut
  addMesh(new T.CylinderGeometry(0.026, 0.028, 0.032, 12), matBikeAccent, cockpit, 0, 0.056, 0.004);
  // Extend the fork tops to the raised clip-ons only in the helmet view.
  const risers = new T.Group();
  cockpit.add(risers);
  risers.visible = false;
  for (const side of [-1, 1]) {
    const x = side * .112;
    addMesh(new T.CylinderGeometry(.029, .029, .16, 16), matBikeAccent, risers, x, -.024, 0);
    addMesh(new T.CylinderGeometry(.021, .021, .009, 12), matTitanium, risers, x, .058, 0);
    addMesh(new T.CylinderGeometry(.013, .013, .008, 6), matCarbon, risers, x, .065, 0);
  }

  // Inverted Gold Front Forks (upper gold outer tube + lower chrome stanchion + radial caliper mount)
  const forkUpperGeo = new T.CylinderGeometry(0.029, 0.026, 0.36, 14);
  const forkLowerGeo = new T.CylinderGeometry(0.021, 0.022, 0.29, 14);
  const forkBootGeo = new T.CylinderGeometry(0.032, 0.028, 0.058, 12);
  for (const side of [-1, 1]) {
    addMesh(forkUpperGeo, matBikeAccent, steerTurn, side * 0.112, -0.13, 0);
    addMesh(forkLowerGeo, matTitanium, steerTurn, side * 0.112, -0.43, 0);
    addMesh(forkBootGeo, matCarbon, steerTurn, side * 0.112, -FORK_LENGTH + 0.015, 0);
  }

  // Front Wheel Axle Mount (counter-rotated by -FORK_RAKE so fender/calipers stay upright)
  const frontAxleMount = new T.Group();
  frontAxleMount.position.set(0, -FORK_LENGTH, 0);
  frontAxleMount.rotation.x = -FORK_RAKE;
  steerTurn.add(frontAxleMount);

  const frontWheel = buildWheelAssembly(0.16, true);
  frontAxleMount.add(frontWheel);

  // Radial gold front brake calipers (non-rotating)
  const caliperGeo = new T.ExtrudeGeometry((() => {
    const s = new T.Shape();
    s.moveTo(-0.028, -0.048);
    s.lineTo(0.022, -0.052);
    s.quadraticCurveTo(0.04, 0, 0.022, 0.052);
    s.lineTo(-0.028, 0.048);
    s.quadraticCurveTo(-0.038, 0, -0.028, -0.048);
    s.closePath();
    return s;
  })(), { depth: 0.034, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.005, bevelSegments: 2 });
  caliperGeo.translate(0, 0, -0.017);
  caliperGeo.rotateY(Math.PI * 0.5);
  for (const side of [-1, 1]) {
    const cal = addMesh(caliperGeo, matBikeAccent, frontAxleMount, side * 0.078, -0.02, 0.135);
    cal.rotation.x = 0.25;
  }

  // Sculpted carbon front fender hugging the front tire arc
  const fenderSections = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const ang = lerp(-1.25, 0.65, t);
    const rad = WHEEL_RADIUS + 0.032;
    fenderSections.push({
      x: 0,
      y: Math.cos(ang) * rad,
      z: Math.sin(ang) * rad,
      rx: lerp(0.072, 0.095, Math.sin(t * Math.PI)),
      ry: 0.014,
      pitch: ang,
      shape: (th, lx, ly) => [lx, ly * (Math.sin(th) < 0 ? 0.35 : 1.1) - 0.018 * (lx / 0.09) * (lx / 0.09)]
    });
  }
  addMesh(createLoftGeometry(fenderSections, 14, true, true), matCarbon, frontAxleMount);

  // Clip-on racing handlebars + grips + gold bar ends + brake levers + mirrors
  const gripTargets = [new T.Object3D(), new T.Object3D()];
  const standardLevers = new T.Group();
  cockpit.add(standardLevers);
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    const barCurve = [
      [side * 0.115, 0.025, 0.005],
      [side * 0.22, 0.012, 0.035],
      [side * 0.34, -0.005, 0.082]
    ];
    addMesh(createTaperedTube(barCurve, () => 0.014, 10, 8), matCarbon, cockpit);
    // Textured rubber grip + gold bar-end cap
    const gripCurve = [
      [side * 0.215, 0.012, 0.034],
      [side * 0.345, -0.006, 0.084]
    ];
    addMesh(createTaperedTube(gripCurve, () => 0.021, 8, 10), matTire, cockpit);
    const endCap = addMesh(new T.CylinderGeometry(0.018, 0.015, 0.028, 10), matBikeAccent, cockpit, side * 0.356, -0.008, 0.089);
    endCap.rotation.z = side * Math.PI * 0.47;
    endCap.rotation.y = -side * 0.34;
    // Curved brake / clutch lever
    const leverCurve = [
      [side * 0.20, 0.01, 0.005],
      [side * 0.27, 0.004, -0.012],
      [side * 0.335, -0.004, 0.025]
    ];
    addMesh(createTaperedTube(leverCurve, t => lerp(0.007, 0.0045, t), 10, 6), matBikeAccent, standardLevers);
    // X follows the rubber sleeve; remove the fork rake from the glove's up axis.
    const axis = new T.Vector3().fromArray(gripCurve[1]).sub(new T.Vector3().fromArray(gripCurve[0])).normalize().multiplyScalar(side);
    const aft = new T.Vector3().crossVectors(axis, new T.Vector3(0, Math.cos(FORK_RAKE), -Math.sin(FORK_RAKE))).normalize();
    const up = new T.Vector3().crossVectors(aft, axis);
    gripTargets[i].quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(axis, up, aft));
    gripTargets[i].position.set(side * 0.285, 0.004, 0.062);
    cockpit.add(gripTargets[i]);
  }
  // Fixed fairing mount. Bake the bezel, but keep the UV-bearing panel separate.
  const dashGroup = new T.Group();
  dashGroup.name = 'dashGroup';
  leanPivot.add(dashGroup);
  function bevel(shape, depth, size = .002) {
    return new T.ExtrudeGeometry(shape, { depth, bevelSize: size, bevelThickness: size, bevelSegments: 2 });
  }
  const bezel = new T.Shape();
  bezel.moveTo(-.08, .038);
  bezel.lineTo(.08, .038);
  bezel.lineTo(.085, .025);
  bezel.lineTo(.081, -.029);
  bezel.lineTo(.074, -.038);
  bezel.lineTo(-.074, -.038);
  bezel.lineTo(-.081, -.029);
  bezel.lineTo(-.085, .025);
  bezel.closePath();
  addMesh(bevel(bezel, .011), matCarbon, dashGroup, 0, 0, -.014, false);
  const hood = new T.Shape();
  hood.moveTo(-.088,.039);
  hood.lineTo(-.073,.045);
  hood.quadraticCurveTo(0,.052,.073,.045);
  hood.lineTo(.088,.039);
  hood.closePath();
  addMesh(bevel(hood, .023, .0015), matCarbon, dashGroup, 0, 0, -.01, false);
  for (const side of [-1, 1]) {
    addMesh(createTaperedTube([
      [side*.079,-.038,.001], [side*.084,-.029,.002], [side*.086,.033,.003]
    ], t => .0035-.001*t, 10, 6), matBikeAccent, dashGroup, 0, 0, 0, false);
  }
  const dashScreen = addMesh(new T.PlaneGeometry(.152, .068), matDashScreen, dashGroup, 0, 0, 0, false);
  dashScreen.name = 'dashScreen';

  // Keep the two feet on the nose (y=.8346) while lowering the cockpit lip.
  // The FX glass and opaque base arc share this transform.
  const glassScale = new T.Vector3(1, 1.22, .60);
  const glassOffset = new T.Vector3(0, .8346 - .89 * glassScale.y, -.336);
  const glassGeometry = createWindshieldGeometry();
  const baseArc = [];
  for (let i = 0; i <= 14; i++) {
    const v = new T.Vector3().fromBufferAttribute(glassGeometry.attributes.position, i);
    baseArc.push(v.multiply(glassScale).add(glassOffset).toArray());
  }
  const fpWindshieldFrame = addMesh(createTaperedTube(baseArc, () => .012, 28, 8), matCarbon, leanPivot, 0, 0, 0, false);
  fpWindshieldFrame.name = 'fpWindshieldFrame';

  // --- Rear Wheel, Sculpted Carbon Swingarm, Helical Gold Mono-Shock & Chain ---
  const rearWheel = buildWheelAssembly(0.24, false);
  rearWheel.position.set(0, WHEEL_RADIUS, REAR_AXLE_Z);
  leanPivot.add(rearWheel);

  // Rear gold brake caliper
  const rearCal = addMesh(caliperGeo, matBikeAccent, leanPivot, 0.118, WHEEL_RADIUS + 0.095, REAR_AXLE_Z - 0.065);
  rearCal.rotation.x = -0.9;
  rearCal.scale.setScalar(0.84);

  // Twin-sided sculpted carbon swingarm
  for (const side of [-1, 1]) {
    const armCurve = [
      [side * 0.125, 0.43, 0.15],
      [side * 0.155, 0.415, 0.38],
      [side * 0.158, WHEEL_RADIUS + 0.01, REAR_AXLE_Z]
    ];
    addMesh(createTaperedTube(armCurve, t => [lerp(0.028, 0.02, t), lerp(0.046, 0.032, t)], 16, 8), matCarbon, leanPivot);
    // Upper truss brace on swingarm
    const braceCurve = [
      [side * 0.128, 0.46, 0.18],
      [side * 0.148, 0.485, 0.42],
      [side * 0.155, WHEEL_RADIUS + 0.032, REAR_AXLE_Z - 0.05]
    ];
    addMesh(createTaperedTube(braceCurve, () => 0.014, 12, 6), matCarbon, leanPivot);
  }
  // Swingarm cross-bridge + chain guard + drive chain loop
  addMesh(createTaperedTube([[-0.135, 0.425, 0.24], [0, 0.435, 0.26], [0.135, 0.425, 0.24]], () => 0.028, 8, 8), matCarbon, leanPivot);
  addMesh(createTaperedTube([[-0.135, 0.47, 0.34], [-0.142, 0.485, 0.56], [-0.135, 0.445, 0.72]], () => [0.018, 0.012], 12, 6), matCarbon, leanPivot);
  addMesh(createTaperedTube([[-0.118, 0.39, 0.12], [-0.118, 0.445, 0.70]], () => [0.008, 0.012], 6, 6), matEngine, leanPivot);
  addMesh(createTaperedTube([[-0.118, 0.29, 0.12], [-0.118, 0.225, 0.70]], () => [0.008, 0.012], 6, 6), matEngine, leanPivot);

  // Iconic Gold Helical Rear Mono-Shock Spring (clearly visible beneath the saddle!)
  const shockGroup = new T.Group();
  shockGroup.position.set(0, 0.565, 0.25);
  shockGroup.rotation.x = -0.58;
  leanPivot.add(shockGroup);
  addMesh(new T.CylinderGeometry(0.016, 0.016, 0.31, 10), matEngine, shockGroup);
  addMesh(new T.CylinderGeometry(0.024, 0.024, 0.11, 10), matCarbon, shockGroup, 0, 0.095, 0);
  addMesh(createHelixSpringGeometry(7, 0.036, 0.23, 0.0078), matBikeAccent, shockGroup, 0, -0.005, 0);
  addMesh(new T.CylinderGeometry(0.042, 0.042, 0.018, 12), matBikeAccent, shockGroup, 0, 0.115, 0);
  addMesh(new T.CylinderGeometry(0.042, 0.042, 0.018, 12), matBikeAccent, shockGroup, 0, -0.122, 0);

  // --- Perimeter Frame, Ribbed Engine Block & Machined Gold Clutch Cover ---
  for (const side of [-1, 1]) {
    // Upper twin-spar frame beam
    const sparCurve = [
      [side * 0.088, 0.84, -0.49],
      [side * 0.155, 0.74, -0.22],
      [side * 0.155, 0.60, 0.04],
      [side * 0.135, 0.43, 0.16]
    ];
    addMesh(createTaperedTube(sparCurve, t => [lerp(0.024, 0.02, t), lerp(0.036, 0.028, t)], 16, 8), matCarbon, leanPivot);
    // Rear subframe rail supporting upturned tail
    const subCurve = [
      [side * 0.13, 0.64, 0.06],
      [side * 0.125, 0.78, 0.42],
      [side * 0.085, 0.96, 0.88]
    ];
    addMesh(createTaperedTube(subCurve, t => lerp(0.018, 0.012, t), 12, 7), matCarbon, leanPivot);
  }

  // Exposed sculpted engine crankcase + ribbed cylinders + prominent circular gold clutch/timing covers
  const engineBlock = createLoftGeometry([
    { x: 0, y: 0.42, z: -0.34, rx: 0.13, ry: 0.15 },
    { x: 0, y: 0.41, z: -0.15, rx: 0.165, ry: 0.19 },
    { x: 0, y: 0.40, z: 0.04, rx: 0.15, ry: 0.17 },
    { x: 0, y: 0.42, z: 0.14, rx: 0.12, ry: 0.12 }
  ], 16);
  addMesh(engineBlock, matEngine, leanPivot);

  // Ribbed cylinder cooling fins visible on both sides
  const finGeo = new T.CylinderGeometry(0.148, 0.148, 0.011, 16);
  for (let i = 0; i < 6; i++) {
    const fin = addMesh(finGeo, matEngine, leanPivot, 0, 0.44 + i * 0.028, -0.24 - i * 0.012);
    fin.rotation.x = -0.32;
    fin.scale.set(1.08, 1, 0.78);
  }

  // Prominent circular machined gold clutch/timing covers on right & left engine flanks
  const clutchRingGeo = new T.LatheGeometry([
    new T.Vector2(0.004, 0.042),
    new T.Vector2(0.055, 0.042),
    new T.Vector2(0.088, 0.036),
    new T.Vector2(0.098, 0.018),
    new T.Vector2(0.098, 0)
  ], 24);
  clutchRingGeo.rotateZ(-Math.PI * 0.5);
  addMesh(clutchRingGeo, matBikeAccent, leanPivot, 0.145, 0.36, -0.02);
  const clutchCenterGeo = new T.CylinderGeometry(0.056, 0.064, 0.025, 16);
  clutchCenterGeo.rotateZ(Math.PI * 0.5);
  addMesh(clutchCenterGeo, matCarbon, leanPivot, 0.184, 0.36, -0.02);
  addMesh(new T.TorusGeometry(0.074, 0.008, 8, 24), matBikeAccent, leanPivot, 0.188, 0.36, -0.02).rotation.y = Math.PI * 0.5;
  // Left stator gold cover
  const stator = addMesh(clutchRingGeo, matBikeAccent, leanPivot, -0.142, 0.37, -0.05);
  stator.rotation.y = Math.PI;
  stator.scale.setScalar(0.88);

  // Rearset knurled aluminum/gold footpegs & heel guards
  for (const side of [-1, 1]) {
    const peg = addMesh(new T.CylinderGeometry(0.014, 0.014, 0.095, 10), matBikeAccent, leanPivot, side * 0.215, 0.375, 0.25);
    peg.rotation.z = Math.PI * 0.5;
    addMesh(createTaperedTube([[side * 0.14, 0.43, 0.16], [side * 0.18, 0.38, 0.25]], () => 0.015, 6, 6), matCarbon, leanPivot);
  }

  // --- Sculpted Carbon Lower Belly Pan & Ghostfire Chassis Underglow LED Strips ---
  const bellyGeo = createLoftGeometry([
    { x: 0, y: 0.26, z: -0.60, rx: 0.075, ry: 0.07 },
    { x: 0, y: 0.22, z: -0.42, rx: 0.175, ry: 0.095, shape: (th, x, y) => [x, Math.sin(th) < 0 ? y * 0.62 : y * 1.15] },
    { x: 0, y: 0.20, z: -0.15, rx: 0.195, ry: 0.095, shape: (th, x, y) => [x, Math.sin(th) < 0 ? y * 0.55 : y * 1.1] },
    { x: 0, y: 0.22, z: 0.10, rx: 0.165, ry: 0.075, shape: (th, x, y) => [x, Math.sin(th) < 0 ? y * 0.55 : y] },
    { x: 0, y: 0.26, z: 0.22, rx: 0.09, ry: 0.045 }
  ], 18);
  addMesh(bellyGeo, matCarbon, leanPivot);

  // Ghostfire chassis underglow neon tubes hugging both lower flanks of the belly pan
  for (const side of [-1, 1]) {
    const neonTube = createTaperedTube([
      [side * 0.125, 0.185, -0.46],
      [side * 0.168, 0.162, -0.18],
      [side * 0.145, 0.182, 0.12]
    ], () => 0.014, 14, 8);
    addMesh(neonTube, matNeonChassis, leanPivot, 0, 0, 0, false);
  }

  // --- Sculpted Emerald Shark-Nose Fairing, Side Cowls, Aero Winglets & Gold Pinstripes ---
  const noseFairingGeo = createLoftGeometry([
    { x: 0, y: 0.72, z: -1.03, rx: 0.042, ry: 0.036, shape: (th, x, y) => [x * 1.15, y] },
    { x: 0, y: 0.74, z: -0.95, rx: 0.155, ry: 0.095, shape: (th, x, y) => [x, y + 0.025 * Math.cos(th * 2)] },
    { x: 0, y: 0.76, z: -0.78, rx: 0.235, ry: 0.165, shape: (th, x, y) => [x * (Math.sin(th) < 0 ? 0.92 : 1.05), y] },
    { x: 0, y: 0.72, z: -0.58, rx: 0.262, ry: 0.225, shape: (th, x, y) => [x * (Math.sin(th) < 0 ? 0.85 : 1.02), y] },
    { x: 0, y: 0.64, z: -0.34, rx: 0.255, ry: 0.215, shape: (th, x, y) => [x * (Math.sin(th) < 0 ? 0.78 : 0.96), y] },
    { x: 0, y: 0.56, z: -0.15, rx: 0.195, ry: 0.135 }
  ], 24);
  addMesh(noseFairingGeo, matFairing, leanPivot);

  // Side aero fairing wings / MotoGP-style carbon winglets + sweeping gold pinstripe accents
  const wingletShape = new T.Shape();
  wingletShape.moveTo(0, 0);
  wingletShape.bezierCurveTo(0.06, -0.015, 0.14, 0.005, 0.165, 0.042);
  wingletShape.lineTo(0.145, 0.056);
  wingletShape.bezierCurveTo(0.11, 0.025, 0.04, 0.025, 0, 0.032);
  wingletShape.closePath();
  const wingletGeo = new T.ExtrudeGeometry(wingletShape, { depth: 0.16, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.006, bevelSegments: 2 });
  wingletGeo.rotateY(Math.PI * 0.5);
  wingletGeo.rotateZ(0.08);
  for (const side of [-1, 1]) {
    const wl = addMesh(wingletGeo, matCarbon, leanPivot, side * 0.215, 0.67, -0.74);
    wl.scale.x = side;
    wl.rotation.y = side * -0.28;
    // Flowing gold fairing racing pinstripe
    const stripeCurve = [
      [side * 0.085, 0.765, -0.97],
      [side * 0.235, 0.805, -0.74],
      [side * 0.268, 0.725, -0.46],
      [side * 0.225, 0.59, -0.18]
    ];
    addMesh(createTaperedTube(stripeCurve, t => lerp(0.009, 0.013, Math.sin(t * Math.PI)), 16, 6), matBikeAccent, leanPivot, 0, 0, 0, false);

    // Streamlined fairing mirrors
    const mirrorStalk = createTaperedTube([
      [side * 0.165, 0.895, -0.76],
      [side * 0.295, 0.99, -0.72],
      [side * 0.34, 1.02, -0.69]
    ], () => 0.009, 8, 6);
    addMesh(mirrorStalk, matCarbon, leanPivot, 0, 0, 0, false);
    const mirrorPod = addMesh(new T.SphereGeometry(0.046, 12, 10), matFairing, leanPivot, side * 0.365, 1.025, -0.68, false);
    mirrorPod.scale.set(1.45, 0.58, 0.72);
    const mirrorFace = addMesh(new T.CircleGeometry(0.036, 12), matMirrorGlass, leanPivot, side * 0.365, 1.025, -0.648, false);
    mirrorFace.scale.set(1.35, 0.52, 1);
  }

  // Twin angry-eye LED main headlights + low-mounted amber fog lamp pods
  const headLampGeo = createLoftGeometry([
    { x: 0, y: 0, z: 0.03, rx: 0.056, ry: 0.028 },
    { x: 0, y: 0, z: -0.018, rx: 0.048, ry: 0.022 }
  ], 14);
  for (const side of [-1, 1]) {
    const hl = addMesh(headLampGeo, matHeadLamp, leanPivot, side * 0.105, 0.742, -0.962, false);
    hl.rotation.y = side * -0.26;
    hl.rotation.z = side * 0.22;
    // Low fog lamp pod housing + warm amber lens
    const pod = addMesh(new T.CylinderGeometry(0.036, 0.042, 0.085, 14), matCarbon, leanPivot, side * 0.205, 0.485, -0.74, false);
    pod.rotation.x = Math.PI * 0.5;
    pod.rotation.z = side * -0.08;
    const lens = addMesh(new T.SphereGeometry(0.032, 12, 10), matFogLamp, leanPivot, side * 0.208, 0.485, -0.782, false);
    lens.scale.set(1, 1, 0.55);
  }

  // --- Sculpted Camelback Emerald Fuel Tank + Billet Cap + Saddle + Sharp Upturned Tail ---
  const tankGeo = createLoftGeometry([
    { x: 0, y: 0.87, z: -0.52, rx: 0.145, ry: 0.095 },
    { x: 0, y: 0.92, z: -0.36, rx: 0.225, ry: 0.135, shape: (th, x, y) => [x, Math.sin(th) > 0 ? y * 1.15 : y * 0.7] },
    { x: 0, y: 0.91, z: -0.18, rx: 0.235, ry: 0.132, shape: (th, x, y) => [x * (Math.sin(th) < -0.1 ? 0.85 : 1), Math.sin(th) > 0 ? y * 1.1 : y * 0.72] },
    { x: 0, y: 0.85, z: -0.02, rx: 0.185, ry: 0.095 },
    { x: 0, y: 0.81, z: 0.10, rx: 0.132, ry: 0.062 }
  ], 22);
  addMesh(tankGeo, matTank, leanPivot);

  // Center gold tank racing stripe & billet alloy fuel cap
  addMesh(createTaperedTube([
    [0, 0.965, -0.49],
    [0, 1.055, -0.30],
    [0, 1.032, -0.12],
    [0, 0.925, 0.04]
  ], t => [0.022, 0.008], 14, 6), matBikeAccent, leanPivot, 0, 0, 0, false);
  const fuelCap = addMesh(new T.CylinderGeometry(0.042, 0.046, 0.018, 16), matBikeAccent, leanPivot, 0, 1.048, -0.25, false);
  fuelCap.rotation.x = 0.08;
  addMesh(new T.CylinderGeometry(0.026, 0.026, 0.022, 12), matCarbon, leanPivot, 0, 1.051, -0.25, false);

  // Contoured dark carbon-leather racing saddle
  const saddleGeo = createLoftGeometry([
    { x: 0, y: 0.81, z: 0.05, rx: 0.125, ry: 0.036 },
    { x: 0, y: 0.805, z: 0.22, rx: 0.148, ry: 0.042, shape: (th, x, y) => [x, Math.sin(th) > 0 ? y * 0.7 : y * 1.1] },
    { x: 0, y: 0.835, z: 0.40, rx: 0.142, ry: 0.048 }
  ], 16);
  addMesh(saddleGeo, matCarbon, leanPivot);

  // Sharp upturned supersport emerald tail cowl
  const tailGeo = createLoftGeometry([
    { x: 0, y: 0.82, z: 0.36, rx: 0.165, ry: 0.072 },
    { x: 0, y: 0.88, z: 0.56, rx: 0.158, ry: 0.088, shape: (th, x, y) => [x, y + 0.02 * Math.cos(th * 2)] },
    { x: 0, y: 0.96, z: 0.80, rx: 0.125, ry: 0.072, shape: (th, x, y) => [x, y + 0.018 * Math.cos(th * 2)] },
    { x: 0, y: 1.045, z: 1.04, rx: 0.072, ry: 0.042 },
    { x: 0, y: 1.075, z: 1.11, rx: 0.028, ry: 0.016 }
  ], 18);
  addMesh(tailGeo, matTank, leanPivot);

  // Tail gold trim stripes & bold coral-red LED taillight blade (flares intensely on brake!)
  for (const side of [-1, 1]) {
    addMesh(createTaperedTube([
      [side * 0.148, 0.87, 0.44],
      [side * 0.132, 0.945, 0.72],
      [side * 0.068, 1.03, 1.02]
    ], () => 0.0085, 10, 6), matBikeAccent, leanPivot, 0, 0, 0, false);
  }
  const tailLightBar = createTaperedTube([
    [-0.082, 1.01, 1.035],
    [-0.045, 1.032, 1.068],
    [0, 1.038, 1.078],
    [0.045, 1.032, 1.068],
    [0.082, 1.01, 1.035]
  ], t => [0.015, 0.019], 12, 8);
  addMesh(tailLightBar, matTailLight, leanPivot, 0, 0, 0, false);

  // --- High-Mount Dual Brushed-Titanium Exhausts + Heat-Blued Tips ---
  const exhaustNozzles = [];
  for (const side of [-1, 1]) {
    // Swept exhaust header pipe from engine block up to tail muffler
    const header = createTaperedTube([
      [side * 0.095, 0.30, -0.25],
      [side * 0.155, 0.24, -0.05],
      [side * 0.165, 0.36, 0.24],
      [side * 0.175, 0.65, 0.50]
    ], () => 0.024, 16, 8);
    addMesh(header, matTitanium, leanPivot);

    // Upturned dual titanium canister group (negative X rotation tilts +Z outlet skyward!)
    const canGroup = new T.Group();
    canGroup.position.set(side * 0.185, 0.73, 0.66);
    canGroup.rotation.x = -0.44;
    canGroup.rotation.y = side * 0.08;
    leanPivot.add(canGroup);

    const canGeo = createLoftGeometry([
      { x: 0, y: 0, z: -0.21, rx: 0.032, ry: 0.032 },
      { x: 0, y: 0, z: -0.15, rx: 0.052, ry: 0.062 },
      { x: 0, y: 0, z: 0.26, rx: 0.056, ry: 0.068 },
      { x: 0, y: 0, z: 0.31, rx: 0.046, ry: 0.054 }
    ], 12);
    addMesh(canGeo, matTitanium, canGroup);
    // Gold mounting band
    const band = addMesh(new T.TorusGeometry(0.062, 0.008, 6, 16), matBikeAccent, canGroup, 0, 0, 0.04, false);
    band.scale.set(0.92, 1.08, 1);
    // Heat-blued titanium outlet lip + dark inner bore
    const tipCollar = new T.CylinderGeometry(0.044, 0.049, 0.065, 14, 1, false);
    tipCollar.rotateX(Math.PI * 0.5);
    addMesh(tipCollar, matHeatBlue, canGroup, 0, 0, 0.325, false);
    const bore = new T.CylinderGeometry(0.036, 0.036, 0.04, 12);
    bore.rotateX(Math.PI * 0.5);
    addMesh(bore, matExhaustBore, canGroup, 0, 0, 0.342, false);

    // Record flame mount transform in leanPivot space
    const nozzleMount = new T.Object3D();
    nozzleMount.position.set(0, 0, 0.35);
    canGroup.add(nozzleMount);
    exhaustNozzles.push({ canGroup, nozzleMount, side });
  }

  // =========================================================================
  // 2. ARTICULATED 3D PELICAN RIDER
  // =========================================================================

  const riderGroup = new T.Group();
  leanPivot.add(riderGroup);
  const bodyGroup = new T.Group();
  riderGroup.add(bodyGroup);

  // --- Torso, Plump Feathered Body, Tail Feathers & Deep-Teal Racing Vest ---
  const torsoGroup = new T.Group();
  torsoGroup.position.set(0, 0.83, 0.24);
  bodyGroup.add(torsoGroup);

  // Plump sculpted avian body (cream-white feathers)
  const bodyGeo = createLoftGeometry([
    { x: 0, y: -0.05, z: 0.05, rx: 0.135, ry: 0.11, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.02, z: 0.04, rx: 0.195, ry: 0.165, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.16, z: 0.01, rx: 0.215, ry: 0.185, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.31, z: -0.02, rx: 0.195, ry: 0.162, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.42, z: -0.03, rx: 0.135, ry: 0.115, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.47, z: -0.035, rx: 0.082, ry: 0.075, pitch: Math.PI * 0.5 }
  ], 20);
  addMesh(bodyGeo, matFeatherBody, torsoGroup);

  // Perky 3-plume 3D white tail feather tuft streamlined cleanly below the flowing scarf across tuck 0..1.
  const tailTuftGroup = new T.Group();
  tailTuftGroup.position.set(0, 0.032, 0.172);
  tailTuftGroup.rotation.x = 1.18;
  torsoGroup.add(tailTuftGroup);
  const plumeCenter = createFeatherPlumeGeometry(0.185, 0.068);
  const plumeSide = createFeatherPlumeGeometry(0.148, 0.054);
  addMesh(plumeCenter, matFeatherBody, tailTuftGroup, 0, 0, 0);
  const plL = addMesh(plumeSide, matFeatherBody, tailTuftGroup, -0.036, -0.008, -0.008);
  plL.rotation.z = 0.30; plL.rotation.y = -0.22;
  const plR = addMesh(plumeSide, matFeatherBody, tailTuftGroup, 0.036, -0.008, -0.008);
  plR.rotation.z = -0.30; plR.rotation.y = 0.22;

  // Fitted deep-teal racing vest wrapping the torso + gold shoulder piping + zipper + carbon spine hump
  const vestGeo = createLoftGeometry([
    { x: 0, y: 0.04, z: 0.025, rx: 0.204, ry: 0.174, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.17, z: 0.008, rx: 0.224, ry: 0.194, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.32, z: -0.02, rx: 0.206, ry: 0.172, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.415, z: -0.03, rx: 0.148, ry: 0.126, pitch: Math.PI * 0.5 }
  ], 20);
  addMesh(vestGeo, matVest, torsoGroup);

  // Gold shoulder piping rings + front zipper line
  for (const side of [-1, 1]) {
    const piping = createTaperedTube([
      [side * 0.135, 0.405, -0.07],
      [side * 0.195, 0.365, -0.01],
      [side * 0.185, 0.26, 0.05]
    ], () => 0.012, 10, 6);
    addMesh(piping, matRiderTrim, torsoGroup, 0, 0, 0, false);
  }
  addMesh(createTaperedTube([[0, 0.06, -0.15], [0, 0.22, -0.185], [0, 0.39, -0.145]], () => 0.009, 10, 6), matRiderTrim, torsoGroup, 0, 0, 0, false);

  // Back carbon-fiber aero spine armor hump with gold trim (signature chase-view detail!)
  const spineGeo = createLoftGeometry([
    { x: 0, y: 0.11, z: 0.185, rx: 0.065, ry: 0.024, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.22, z: 0.198, rx: 0.098, ry: 0.044, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.34, z: 0.172, rx: 0.088, ry: 0.042, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.415, z: 0.115, rx: 0.052, ry: 0.022, pitch: Math.PI * 0.5 }
  ], 14);
  addMesh(spineGeo, matCarbon, torsoGroup);
  addMesh(createTaperedTube([[0, 0.13, 0.205], [0, 0.24, 0.242], [0, 0.36, 0.205]], () => 0.009, 10, 6), matRiderTrim, torsoGroup, 0, 0, 0, false);

  // Local torso anchors for shoulders & neck base
  const neckRootLocal = new T.Vector3(0, 0.435, -0.035);
  const shoulderLocals = [new T.Vector3(-0.185, 0.355, -0.015), new T.Vector3(0.185, 0.355, -0.015)];

  // --- Dynamic 3D Cubic Bezier Articulated Long Neck (Pre-allocated, Zero GC!) ---
  const NECK_RINGS = 13;
  const NECK_SIDES = 12;
  const neckStride = NECK_SIDES + 1;
  const neckPosArr = new Float32Array((NECK_RINGS + 1) * neckStride * 3);
  const neckNormArr = new Float32Array(neckPosArr.length);
  const neckIndices = [];
  for (let r = 0; r < NECK_RINGS; r++) {
    for (let i = 0; i < NECK_SIDES; i++) {
      const a = r * neckStride + i;
      const b = a + 1;
      const c = (r + 1) * neckStride + i;
      const d = c + 1;
      neckIndices.push(a, c, b, b, c, d);
    }
  }
  const neckGeo = new T.BufferGeometry();
  const neckPosAttr = new T.BufferAttribute(neckPosArr, 3).setUsage(T.DynamicDrawUsage);
  const neckNormAttr = new T.BufferAttribute(neckNormArr, 3).setUsage(T.DynamicDrawUsage);
  neckGeo.setAttribute('position', neckPosAttr);
  neckGeo.setAttribute('normal', neckNormAttr);
  neckGeo.setIndex(neckIndices);
  const neckMesh = addMesh(neckGeo, matFeatherNeck, bodyGroup);
  neckMesh.frustumCulled = false;

  // Precomputed cos/sin table for neck cross-section
  const neckCos = new Float32Array(neckStride);
  const neckSin = new Float32Array(neckStride);
  for (let i = 0; i <= NECK_SIDES; i++) {
    const a = (i / NECK_SIDES) * TAU;
    neckCos[i] = Math.cos(a);
    neckSin[i] = Math.sin(a);
  }

  // --- Iconic Pelican Head, Helmet, Expressive Eyes, Long Bill & Fluttering Throat Pouch ---
  const headGroup = new T.Group();
  headGroup.position.set(0, 1.48, -0.02);
  bodyGroup.add(headGroup);

  // White feathered cranium & cheeks
  const skullGeo = new T.SphereGeometry(0.112, 20, 16);
  skullGeo.scale(0.98, 0.96, 1.08);
  addMesh(skullGeo, matFeatherBody, headGroup, 0, 0.032, 0.005);

  // Sleek Deep-Teal Open-Face Moto Half-Helmet with rear spoiler lip, gold center stripe & side rivets
  const helmetGeo = createLoftGeometry([
    { x: 0, y: 0.088, z: -0.108, rx: 0.072, ry: 0.028 },
    { x: 0, y: 0.095, z: -0.068, rx: 0.118, ry: 0.062, shape: (th, x, y) => [x, Math.sin(th) < 0 ? y * 0.25 : y * 1.05] },
    { x: 0, y: 0.062, z: 0.008, rx: 0.128, ry: 0.096, shape: (th, x, y) => [x, Math.sin(th) < -0.25 ? y * 0.55 : y * 1.02] },
    { x: 0, y: 0.052, z: 0.088, rx: 0.122, ry: 0.092, shape: (th, x, y) => [x, Math.sin(th) < -0.35 ? y * 0.65 : y * 0.98] },
    { x: 0, y: 0.058, z: 0.145, rx: 0.076, ry: 0.052 },
    { x: 0, y: 0.072, z: 0.172, rx: 0.034, ry: 0.018 } // sporty rear aero tail lip
  ], 22);
  addMesh(helmetGeo, matHelmet, headGroup);

  // Bold raised gold center racing stripe over helmet crown (unmistakable in chase & side shots!)
  const helmetStripe = createTaperedTube([
    [0, 0.112, -0.105],
    [0, 0.156, -0.035],
    [0, 0.162, 0.055],
    [0, 0.132, 0.132],
    [0, 0.085, 0.168]
  ], () => [0.022, 0.0085], 16, 8);
  addMesh(helmetStripe, matHelmetTrim, headGroup, 0, 0, 0, false);

  // Detachable modules use head-local metres. Each one is baked independently,
  // so switching never creates geometry or welds the hidden shells to the head.
  const helmetAddonRoot = new T.Group();
  helmetAddonRoot.name = 'helmetAddonRoot';
  headGroup.add(helmetAddonRoot);
  const addonGroups = {
    cyberCat: new T.Group(), mechaHorn: new T.Group(), streetCrown: new T.Group(), aeroFin: new T.Group()
  };
  const addonKeys = Object.keys(addonGroups);
  for (const key of addonKeys) {
    const group = addonGroups[key];
    group.name = key;
    group.visible = false;
    helmetAddonRoot.add(group);
  }
  const { cyberCat, mechaHorn, streetCrown, aeroFin } = addonGroups;
  for (const side of [-1, 1]) {
    // Recessed luminous triangles on both faces, readable from chase and side views.
    const ear = new T.Group();
    ear.position.set(side*.081, .132, .005);
    ear.rotation.set(.23, -side*.32, -side*.23);
    cyberCat.add(ear);
    function earLayer(radius, bottom, top, depth, mat) {
      const shape = new T.Shape();
      shape.moveTo(-radius, bottom);
      shape.lineTo(side*radius*.42, top);
      shape.lineTo(radius, bottom);
      shape.closePath();
      addMesh(bevel(shape, depth, .003), mat, ear, 0, 0, -depth*.5);
    }
    earLayer(.052, -.021, .111, .038, matHelmet);
    earLayer(.042, -.009, .096, .045, matHelmetTrim);
    earLayer(.029, .002, .073, .050, matHelmetGlow);
    addMesh(createTaperedTube([
      [side*.113,.042,-.033], [side*.137,.048,.022], [side*.142,.071,.103]
    ], t => [.012*(1-t)+.002,.005], 8, 5), matHelmetTrim, cyberCat);

    // Diamond-section swept V blades socketed into the brow sensor.
    addMesh(createTaperedTube([
      [0,.123,-.106], [side*.071,.153,-.091], [side*.115,.204,-.04], [side*.154,.27,.026]
    ], t => [.021*(1-t*t)+.001,.013*(1-t)+.001], 9, 4), matHelmetTrim, mechaHorn);
  }
  addMesh(new T.OctahedronGeometry(.046), matCarbon, mechaHorn, 0, .128, -.099).scale.set(1, 1.25, .65);
  addMesh(new T.OctahedronGeometry(.021), matHelmetGlow, mechaHorn, 0, .132, -.124);

  streetCrown.position.set(.008, .146, .012);
  streetCrown.rotation.set(.07, .26, -.16);
  const band = addMesh(new T.TorusGeometry(.079,.012,6,25), matHelmetTrim, streetCrown);
  band.rotation.x = Math.PI*.5;
  addMesh(new T.CylinderGeometry(.084,.076,.026,10), matEyeIris, streetCrown, 0,.006,0);
  const point = new T.Shape();
  point.moveTo(-.048, .011);
  point.lineTo(0, .097);
  point.lineTo(.048, .011);
  point.closePath();
  const pointGeo = bevel(point, .01, .003);
  for (let i = 0; i < 5; i++) {
    const spike = new T.Group();
    spike.rotation.y = TAU*i/5;
    streetCrown.add(spike);
    addMesh(pointGeo, matHelmetTrim, spike, 0, 0, .061).rotation.x = .32;
    addMesh(new T.OctahedronGeometry(.013), matHelmetGlow, spike, 0, .093, .097);
  }

  // Draw the swept profile in (z,y), then turn its extrusion across the helmet.
  const fin = new T.Shape();
  fin.moveTo(-.075, .139);
  fin.bezierCurveTo(.008, .208, .086, .259, .19, .266);
  fin.quadraticCurveTo(.138, .196, .193, .097);
  fin.lineTo(.035, .133);
  fin.closePath();
  addMesh(bevel(fin,.021,.004), matCarbon, aeroFin, .0105).rotation.y = -Math.PI*.5;
  addMesh(createTaperedTube([
    [0,.14,-.075], [0,.205,.013], [0,.25,.107], [0,.266,.19]
  ], t => .012-.007*t, 16, 7), matHelmetTrim, aeroFin);
  addMesh(createTaperedTube([
    [0,.251,.181], [0,.192,.165], [0,.111,.189], [0,.085,.16]
  ], () => .009, 14, 7), matHelmetGlow, aeroFin);

  // Helmet side vent ridges, goggle strap & gold hinge rivets
  for (const side of [-1, 1]) {
    const rivet = addMesh(new T.CylinderGeometry(0.017, 0.017, 0.014, 12), matHelmetTrim, headGroup, side * 0.126, 0.052, 0.012, false);
    rivet.rotation.z = Math.PI * 0.5;
    // Side intake vent trim
    addMesh(createTaperedTube([
      [side * 0.118, 0.082, -0.035],
      [side * 0.126, 0.088, 0.045],
      [side * 0.105, 0.084, 0.112]
    ], () => [0.006, 0.011], 8, 6), matHelmetTrim, headGroup, 0, 0, 0, false);
  }
  // Dark carbon goggle strap wrapping around rear of helmet
  const strapCurve = [
    [-0.125, 0.046, -0.015],
    [-0.129, 0.048, 0.068],
    [0, 0.052, 0.152],
    [0.129, 0.048, 0.068],
    [0.125, 0.046, -0.015]
  ];
  addMesh(createTaperedTube(strapCurve, () => [0.008, 0.016], 16, 6), matCarbon, headGroup, 0, 0, 0, false);

  // Goggle gold frame rims (opaque gold border framing the translucent FX cyan visor)
  const goggleTopRim = createTaperedTube([
    [-0.114, 0.072, -0.045],
    [-0.068, 0.076, -0.112],
    [0, 0.074, -0.132],
    [0.068, 0.076, -0.112],
    [0.114, 0.072, -0.045]
  ], () => 0.0085, 16, 7);
  const goggleBotRim = createTaperedTube([
    [-0.114, 0.016, -0.045],
    [-0.068, 0.012, -0.112],
    [0, 0.022, -0.128],
    [0.068, 0.012, -0.112],
    [0.114, 0.016, -0.045]
  ], () => 0.0085, 16, 7);
  addMesh(goggleTopRim, matHelmetTrim, headGroup, 0, 0, 0, false);
  addMesh(goggleBotRim, matHelmetTrim, headGroup, 0, 0, 0, false);

  // Expressive heroic pelican eyes visible right behind the cyan goggles!
  for (const side of [-1, 1]) {
    // Gold orbital eye ring
    const ring = addMesh(new T.TorusGeometry(0.028, 0.0055, 8, 16), matHelmetTrim, headGroup, side * 0.064, 0.044, -0.082, false);
    ring.rotation.y = side * 0.42;
    // Sharp dark pupil/iris + crisp anime white glint
    const iris = addMesh(new T.SphereGeometry(0.021, 12, 10), matEyeIris, headGroup, side * 0.068, 0.044, -0.088, false);
    iris.scale.set(0.85, 1.0, 0.72);
    addMesh(new T.SphereGeometry(0.007, 8, 8), matEyeGlint, headGroup, side * 0.074, 0.052, -0.101, false);
    // Determined slightly angled brow ridge
    const brow = createTaperedTube([
      [side * 0.032, 0.062, -0.104],
      [side * 0.068, 0.072, -0.090],
      [side * 0.098, 0.068, -0.058]
    ], () => 0.008, 8, 6);
    addMesh(brow, matFeatherBody, headGroup, 0, 0, 0, false);
  }

  // --- THE SIGNATURE 0.48m PELICAN BILL & FULL GOLDEN-ORANGE THROAT POUCH ---
  const billGroup = new T.Group();
  billGroup.position.set(0, 0.002, -0.085);
  headGroup.add(billGroup);

  // Upper Mandible (0.48m long sculpted spooned pelican bill with proud dorsal ridge!)
  const upperBillGeo = createLoftGeometry([
    { x: 0, y: 0.026, z: 0.02, rx: 0.066, ry: 0.042, shape: (th, x, y) => [x, Math.sin(th) < 0 ? y * 0.22 : y * 1.05] },
    { x: 0, y: 0.024, z: -0.08, rx: 0.058, ry: 0.036, shape: (th, x, y) => [x, Math.sin(th) < 0 ? y * 0.18 : y * (1 + 0.18 * Math.pow(Math.max(0, Math.sin(th)), 3))] },
    { x: 0, y: 0.018, z: -0.22, rx: 0.050, ry: 0.028, shape: (th, x, y) => [x, Math.sin(th) < 0 ? y * 0.16 : y * (1 + 0.22 * Math.pow(Math.max(0, Math.sin(th)), 3))] },
    { x: 0, y: 0.012, z: -0.36, rx: 0.054, ry: 0.023, shape: (th, x, y) => [x, Math.sin(th) < 0 ? y * 0.16 : y * 1.1] },
    { x: 0, y: 0.006, z: -0.45, rx: 0.046, ry: 0.017, shape: (th, x, y) => [x, Math.sin(th) < 0 ? y * 0.2 : y] },
    { x: 0, y: -0.004, z: -0.48, rx: 0.024, ry: 0.012 }
  ], 18);
  addMesh(upperBillGeo, matBill, billGroup);

  // Iconic dark-amber downward hooked pelican beak nail tip!
  const hookGeo = createTaperedTube([
    [0, 0.006, -0.452],
    [0, -0.004, -0.485],
    [0, -0.028, -0.496],
    [0, -0.044, -0.478]
  ], t => [lerp(0.021, 0.006, t), lerp(0.014, 0.007, t)], 10, 8);
  addMesh(hookGeo, matBillTip, billGroup);

  // Expansive, sculptural golden-orange throat pouch (gular sac) with C-infinity smooth pear sections & zero-GC flutter!
  const POUCH_RINGS = 13;
  const POUCH_RAD_SEGS = 24;
  const pouchStride = POUCH_RAD_SEGS + 1;
  const pouchCurveA = new T.CatmullRomCurve3([
    new T.Vector3(0.065, -0.028, 0.060),
    new T.Vector3(-0.030, -0.072, 0.074),
    new T.Vector3(-0.150, -0.095, 0.078),
    new T.Vector3(-0.290, -0.078, 0.064),
    new T.Vector3(-0.410, -0.038, 0.044),
    new T.Vector3(-0.474, -0.011, 0.015)
  ]); // x = z, y = cy, z = rx
  const pouchCurveB = new T.CatmullRomCurve3([
    new T.Vector3(0.044, 0.04, 0.04),
    new T.Vector3(0.088, 0.09, 0.11),
    new T.Vector3(0.104, 0.12, 0.12),
    new T.Vector3(0.082, 0.07, 0.08),
    new T.Vector3(0.042, 0.03, 0.04),
    new T.Vector3(0.011, 0.00, 0.00)
  ]); // x = ry, y = taperX, z = sagY
  const pouchSections = [];
  for (let r = 0; r < POUCH_RINGS; r++) {
    const t = r / (POUCH_RINGS - 1);
    const pa = pouchCurveA.getPoint(t);
    const pb = pouchCurveB.getPoint(t);
    const taperX = clamp(pb.y, 0, 0.16);
    const sagY = clamp(pb.z, 0, 0.16);
    pouchSections.push({
      x: 0,
      y: pa.y,
      z: pa.x,
      rx: Math.max(0.010, pa.z),
      ry: Math.max(0.008, pb.x),
      shape: (th, lx, ly) => {
        const s = Math.sin(th);
        return [lx * (1 - taperX * s), ly * (1 - sagY * s)];
      }
    });
  }
  const pouchGeo = createLoftGeometry(pouchSections, POUCH_RAD_SEGS, true, true);
  const pouchPosAttr = pouchGeo.attributes.position;
  const pouchNormAttr = pouchGeo.attributes.normal;
  pouchPosAttr.setUsage(T.DynamicDrawUsage);
  pouchNormAttr.setUsage(T.DynamicDrawUsage);
  const pouchRestPos = new Float32Array(pouchPosAttr.array);
  const pouchMesh = addMesh(pouchGeo, matPouch, billGroup);

  // Subtle golden lower jaw rim reinforcing top edge of the pouch
  for (const side of [-1, 1]) {
    addMesh(createTaperedTube([
      [side * 0.056, 0.008, 0.01],
      [side * 0.054, 0.004, -0.18],
      [side * 0.046, -0.002, -0.38],
      [side * 0.016, -0.008, -0.47]
    ], () => 0.0075, 10, 6), matBill, billGroup, 0, 0, 0, false);
  }

  // --- Coral-Red Flowing Silk Scarf (3D Collar + Dual Physics Ribbons, Pre-allocated!) ---
  const scarfCollarGroup = new T.Group();
  bodyGroup.add(scarfCollarGroup);
  const collarRing = new T.TorusGeometry(0.105, 0.036, 12, 24);
  collarRing.rotateX(Math.PI * 0.5);
  collarRing.scale(1.05, 0.95, 1.18);
  addMesh(collarRing, matScarf, scarfCollarGroup);
  // Decorative side knot & gold clasp
  const knot = addMesh(new T.SphereGeometry(0.044, 12, 10), matScarf, scarfCollarGroup, -0.095, -0.005, 0.085);
  knot.scale.set(1.1, 0.85, 1.15);
  addMesh(new T.TorusGeometry(0.028, 0.007, 8, 16), matRiderTrim, scarfCollarGroup, -0.098, -0.005, 0.092, false);

  function createScarfTail(segs = 14) {
    const pos = new Float32Array((segs + 1) * 6);
    const norm = new Float32Array((segs + 1) * 6);
    const idx = [];
    for (let i = 0; i < segs; i++) {
      const j = i * 2;
      idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2);
    }
    const geo = new T.BufferGeometry();
    const pAttr = new T.BufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage);
    const nAttr = new T.BufferAttribute(norm, 3).setUsage(T.DynamicDrawUsage);
    geo.setAttribute('position', pAttr);
    geo.setAttribute('normal', nAttr);
    geo.setIndex(idx);
    const mesh = addMesh(geo, matScarf, bodyGroup);
    mesh.frustumCulled = false;
    return {
      mesh, geo, pAttr, nAttr, pos, norm, segs,
      cx: new Float32Array(segs + 1),
      cy: new Float32Array(segs + 1),
      cz: new Float32Array(segs + 1),
      tx: new Float32Array(segs + 1),
      ty: new Float32Array(segs + 1),
      tz: new Float32Array(segs + 1)
    };
  }
  const scarfTailLong = createScarfTail(14);
  const scarfTailShort = createScarfTail(14);

  // --- Articulated 2-Bone IK Feathered Wings + Moto Gloves (Locked to Handlebars!) ---
  const WING_L1 = 0.36;
  const WING_L2 = 0.34;
  // Upper wing loft along +Z (0 -> WING_L1)
  const upperWingGeo = createLoftGeometry([
    { x: 0, y: 0, z: 0.0, rx: 0.068, ry: 0.072 },
    { x: 0, y: 0.008, z: WING_L1 * 0.42, rx: 0.074, ry: 0.064, shape: (th, x, y) => [x * 1.1, Math.sin(th) < 0 ? y * 0.72 : y * 1.12] },
    { x: 0, y: 0.004, z: WING_L1 * 0.85, rx: 0.056, ry: 0.052 },
    { x: 0, y: 0, z: WING_L1, rx: 0.044, ry: 0.044 }
  ], 14);
  // Forearm wing loft along +Z (0 -> WING_L2) with aerodynamic trailing wing blade
  const forearmWingGeo = createLoftGeometry([
    { x: 0, y: 0, z: 0.0, rx: 0.046, ry: 0.048 },
    { x: 0, y: -0.012, z: WING_L2 * 0.38, rx: 0.052, ry: 0.068, shape: (th, x, y) => [x * 0.88, Math.sin(th) < 0 ? y * 1.38 : y * 0.78] },
    { x: 0, y: -0.010, z: WING_L2 * 0.74, rx: 0.042, ry: 0.054, shape: (th, x, y) => [x * 0.88, Math.sin(th) < 0 ? y * 1.25 : y * 0.78] },
    { x: 0, y: 0, z: WING_L2, rx: 0.032, ry: 0.032 }
  ], 14);
  // Moto glove gripping handlebar
  const gloveGeo = createLoftGeometry([
    { x: 0, y: 0, z: -0.055, rx: 0.038, ry: 0.036 },
    { x: 0, y: 0.004, z: 0.0, rx: 0.045, ry: 0.042 },
    { x: 0, y: -0.006, z: 0.048, rx: 0.036, ry: 0.034 }
  ], 12);

  // Helmet view: build in sleeve coordinates. The palm turns about X, while the
  // brake and the two fingers hooked around it pivot together at the perch.
  function buildGripHand(grip, forearm, side) {
    const palm = new T.Group(), lever = new T.Group(), wrist = new T.Object3D();
    const gauntlet = new T.Group();
    grip.add(palm, lever);
    forearm.add(gauntlet);
    grip.visible = gauntlet.visible = false;
    palm.add(wrist);
    wrist.position.set(side * .033, .006, .076);
    const pad = new T.SphereGeometry(1, 16, 10);
    function cushion(parent, material, x, y, z, rx, ry, rz) {
      const m = addMesh(pad, material, parent, x, y, z);
      m.scale.set(rx, ry, rz);
      return m;
    }

    // Raised back of the glove and the opposable, under-slung thumb.
    addMesh(createLoftGeometry([
      { z: -.018, y: .033, rx: .039, ry: .009 },
      { z: .003, y: .039, rx: .055, ry: .018 },
      { z: .023, y: .029, rx: .056, ry: .026 },
      { z: .041, y: .014, x: side * .009, rx: .052, ry: .035 },
      { z: .065, y: .007, x: side * .024, rx: .044, ry: .037 },
      { z: .083, y: .005, x: side * .033, rx: .034, ry: .030 }
    ]), matVest, palm);
    addMesh(createTaperedTube([
      [-side * .022, .015, .046], [-side * .047, .006, .035],
      [-side * .052, -.022, .027], [-side * .041, -.036, .005], [-side * .031, -.033, -.009]
    ], t => lerp(.019, .012, t), 16, 12), matGloveAccent, palm);
    cushion(palm, matTank, side * .009, .047, .031, .038, .009, .022).rotation.x = .29;
    for (const s of [-1, 1]) {
      addMesh(createTaperedTube([
        [.009 * side + s * .021, .058, .021], [.012 * side + s * .011, .056, .032],
        [.014 * side, .052, .041]
      ], () => .0026, 6, 6), matRiderTrim, palm);
    }

    // Perch clamps the inboard end of the rubber. A short dogleg puts the
    // lever in front of the curled fingers, clear of the throttle's travel.
    const pivotX = -side * .080;
    lever.position.set(pivotX, 0, -.055);
    cushion(grip, matCarbon, pivotX, 0, -.021, .016, .018, .044);
    addMesh(new T.CylinderGeometry(.009, .009, .039, 8), matBikeAccent, grip, pivotX, 0, -.055);
    addMesh(createTaperedTube([
      [0, 0, 0], [side * .035, 0, -.011], [side * .084, 0, -.011], [side * .144, .002, -.007]
    ], t => lerp(.007, .005, t), 16, 10), matBikeAccent, lever);
    cushion(lever, matBikeAccent, side * .144, .002, -.007, .009, .009, .009);

    for (let f = 0; f < 4; f++) {
      const hook = side < 0 && f < 2;
      const x = side * (f - 1.5) * .025;
      const path = hook ? [
        [x, .039, .008], [x, .036, -.022], [x, .020, -.064],
        [x, .005, -.082], [x, -.012, -.075], [x, -.016, -.065]
      ] : [
        [x, .038, .008], [x, .032, -.017], [x, .008, -.033],
        [x, -.017, -.029], [x, -.032, -.011], [x, -.032, .005]
      ];
      const finger = createTaperedTube(path, t => lerp(.013, .010, t), 18, 12);
      if (hook) finger.translate(-pivotX, 0, .055);
      addMesh(finger, matGloveAccent, hook ? lever : palm);
      cushion(palm, matCarbon, x, .049, -.005, .0125, .010, .019);
      cushion(palm, matRiderTrim, x, .055, -.006, .009, .006, .013);
    }

    // Layered feather vanes emerging from a flared, double-bound wrist guard.
    const vane = createLoftGeometry([
      { z: 0, rx: .004, ry: .003 }, { z: .065, rx: .020, ry: .011 },
      { z: .113, rx: .017, ry: .012 }, { z: .138, rx: .009, ry: .006 }
    ], 10);
    for (let i = -1; i <= 1; i++) {
      const plume = addMesh(vane, i ? matFeatherBody : matFeatherWing, gauntlet,
        i * .032, .034 - Math.abs(i) * .009, .152 + Math.abs(i) * .009);
      plume.rotation.y = -i * .07;
      plume.rotation.z = -i * .46;
    }
    addMesh(createLoftGeometry([
      { z: .263, rx: .048, ry: .061, y: -.009 }, { z: .280, rx: .050, ry: .060, y: -.008 },
      { z: .319, rx: .045, ry: .045 }, { z: .346, rx: .039, ry: .039 }
    ]), matGloveAccent, gauntlet);
    for (const z of [.276, .324]) {
      const binding = addMesh(new T.TorusGeometry(.045, .004, 8, 24), matRiderTrim, gauntlet, 0, z < .3 ? -.008 : 0, z);
      if (z < .3) binding.scale.set(1.1, 1.34, 1);
    }
    return { palm, lever, wrist, gauntlet };
  }

  const wings = [];
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    const upperGroup = new T.Group();
    const forearmGroup = new T.Group();
    const gloveGroup = new T.Group();
    riderGroup.add(upperGroup, forearmGroup, gloveGroup);
    addMesh(upperWingGeo, matFeatherWing, upperGroup);
    // Vest shoulder cap
    addMesh(new T.SphereGeometry(0.072, 12, 10), matVest, upperGroup, 0, 0, 0.025);
    addMesh(forearmWingGeo, matFeatherWing, forearmGroup);
    // Primary wing-feather fan accents tucked along the forearm trailing edge
    const wingPlume = createFeatherPlumeGeometry(0.145, 0.042);
    for (let f = 0; f < 3; f++) {
      const pf = addMesh(wingPlume, matFeatherWing, forearmGroup, side * 0.015, -0.042, 0.09 + f * 0.065, false);
      pf.rotation.x = -1.78;
      pf.rotation.y = side * 0.25;
    }
    // Deep-teal moto glove + gold knuckle armor guard
    addMesh(gloveGeo, matVest, gloveGroup);
    const knuckle = addMesh(new T.BoxGeometry(0.058, 0.016, 0.034), matRiderTrim, gloveGroup, 0, 0.038, 0.01, false);
    knuckle.rotation.x = 0.22;
    const cuff = addMesh(new T.TorusGeometry(0.036, 0.007, 6, 14), matRiderTrim, gloveGroup, 0, 0, -0.045, false);
    cuff.scale.set(1.05, 0.95, 1);
    const hand = buildGripHand(gripTargets[i], forearmGroup, side);
    wings.push({ side, upperGroup, forearmGroup, gloveGroup, ...hand });
  }

  // --- Racing Bent Legs, Gold Knee Armor & Iconic 3-Toed Gold-Armored Webbed Boots ---
  const legsGroup = new T.Group();
  bodyGroup.add(legsGroup);
  const boots = new T.Group();
  legsGroup.add(boots);
  const webbedFootGeo = createWebbedFootGeometry();
  const shinGuardGeo = createLoftGeometry([
    { x: 0, y: 0, z: 0, rx: 0.052, ry: 0.054, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.09, z: 0.005, rx: 0.058, ry: 0.058, pitch: Math.PI * 0.5 },
    { x: 0, y: 0.145, z: 0.01, rx: 0.062, ry: 0.052, pitch: Math.PI * 0.5 }
  ], 12);

  for (const side of [-1, 1]) {
    // Thigh + calf sweeping smoothly from hip -> forward knee -> rearset footpeg
    const legCurve = [
      [side * 0.155, 0.80, 0.22],
      [side * 0.235, 0.70, 0.08],
      [side * 0.252, 0.585, -0.02],
      [side * 0.232, 0.49, 0.11],
      [side * 0.215, 0.415, 0.23]
    ];
    addMesh(createTaperedTube(legCurve, t => {
      if (t < 0.45) return lerp(0.082, 0.064, t / 0.45);
      return lerp(0.062, 0.044, (t - 0.45) / 0.55);
    }, 18, 10), matLegs, legsGroup);

    // Sculpted gold racing knee slider / armor guard
    const knee = addMesh(new T.SphereGeometry(0.058, 12, 10), matRiderTrim, legsGroup, side * 0.268, 0.585, -0.032);
    knee.scale.set(0.75, 1.05, 1.18);
    knee.rotation.y = side * -0.25;

    // Iconic 3-Toed Gold-Armored Webbed Pelican Boot planted squarely on footpeg!
    const bootGroup = new T.Group();
    bootGroup.position.set(side * 0.218, 0.388, 0.242);
    bootGroup.rotation.y = side * -0.14;
    bootGroup.rotation.x = 0.12;
    boots.add(bootGroup);
    addMesh(webbedFootGeo, matWebBoot, bootGroup, 0, -0.012, -0.025);
    const cuff = addMesh(shinGuardGeo, matWebBoot, bootGroup, 0, 0.005, 0.015);
    cuff.rotation.x = -0.38;
    // Gold ankle armor strap & toe claw accents
    const ankleBand = addMesh(new T.TorusGeometry(0.054, 0.0085, 6, 16), matRiderTrim, bootGroup, 0, 0.048, 0.002, false);
    ankleBand.rotation.x = Math.PI * 0.5 - 0.35;
    for (const toeX of [-0.082, 0, 0.082]) {
      const toeZ = toeX === 0 ? -0.185 : -0.16;
      const claw = addMesh(new T.ConeGeometry(0.011, 0.032, 6), matRiderTrim, bootGroup, toeX, 0.012, toeZ, false);
      claw.rotation.x = -Math.PI * 0.55;
    }
  }

  // Bake static meshes within each rigid articulated sub-group into minimal draw calls & dispose temp geos!
  const rigidGroups = [
    leanPivot, dashGroup, ...Object.values(addonGroups), steerTurn, cockpit, risers, standardLevers, frontAxleMount, frontWheel, rearWheel,
    bodyGroup, boots, torsoGroup, tailTuftGroup, headGroup, scarfCollarGroup, ...gripTargets,
    ...wings.flatMap(w => [w.upperGroup, w.forearmGroup, w.gloveGroup, w.gauntlet, w.palm, w.lever])
  ];
  const articulatedStops = new Set([
    ...rigidGroups, helmetAddonRoot, dashScreen, fpWindshieldFrame, steerPivot, riderGroup, scarfTailLong.mesh, scarfTailShort.mesh, neckMesh, pouchMesh
  ]);
  const tempSourceGeos = new Set();
  for (const grp of rigidGroups) {
    for (const g of bakeStaticSubtree(grp, articulatedStops)) tempSourceGeos.add(g);
  }
  tempSourceGeos.forEach(g => g.dispose());

  // --- Custom 6-Char Rear License Plate (256x128 crisp procedural canvas, speed-blur protected MRT) ---
  const plateCanvas = document.createElement('canvas');
  plateCanvas.width = 256;
  plateCanvas.height = 128;
  const plateCtx = plateCanvas.getContext('2d');
  const plateTex = new T.CanvasTexture(plateCanvas);
  plateTex.colorSpace = T.SRGBColorSpace;
  plateTex.minFilter = T.LinearFilter;
  plateTex.magFilter = T.LinearFilter;
  plateTex.generateMipmaps = false;
  let plateText = '';

  function setPlateText(rawText) {
    const next = normalizePlate(rawText);
    if (next === plateText) return;
    plateText = next;
    if (!plateCtx) return;
    const c = plateCtx;
    c.fillStyle = '#ffe548';
    c.fillRect(0, 0, 256, 128);
    c.fillStyle = '#fff7d6';
    c.fillRect(12, 40, 232, 76);
    // Top micro header stripe: ATLAS · 01
    c.fillStyle = '#141418';
    c.fillRect(8, 8, 240, 32);
    c.fillStyle = '#00e5a0';
    c.fillRect(12, 12, 32, 24);
    c.fillStyle = '#ff6b1a';
    c.fillRect(212, 12, 32, 24);
    c.fillStyle = '#fff9ed';
    c.font = '900 18px Consolas, "Courier New", monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('ATLAS · 01', 128, 25);
    // Bold dark ink border, inset hairline & 4 corner mounting rivets
    c.strokeStyle = '#141418';
    c.lineWidth = 9;
    c.strokeRect(4.5, 4.5, 247, 119);
    c.strokeStyle = '#e5a41e';
    c.lineWidth = 2;
    c.strokeRect(14, 42, 228, 72);
    c.fillStyle = '#141418';
    for (const [bx, by] of [[22, 50], [234, 50], [22, 106], [234, 106]]) {
      c.beginPath();
      c.arc(bx, by, 4, 0, Math.PI * 2);
      c.fill();
    }
    // Bold centered 6-char tag
    c.fillStyle = '#141418';
    c.font = '900 54px Consolas, "Courier New", monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(plateText, 128, 82, 212);
    plateTex.needsUpdate = true;
  }
  setPlateText('GHOST1');

  const matPlate = raw(precision + `
in vec3 position; in vec2 uv;
uniform mat4 modelViewMatrix,projectionMatrix;
out vec2 vUv;
void main(){
  vUv=uv;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`, precision + mrtOutputs + `
uniform sampler2D tPlate;
uniform float uDay,uFlash,uShelter,uLamps;
in vec2 vUv;
void main(){
  vec3 ink=texture(tPlate,vUv).rgb;
  float lit=.78+.44*uDay*(1.-.65*uShelter)+.42*uFlash+.34*max(uLamps,uShelter*.9);
  pc_fragColor=vec4(ink*lit,1.);
  gAux=vec4(.86,0.,1.,1.);
}`, { ...u, tPlate: uniform(plateTex) });

  const plateGroup = new T.Group();
  plateGroup.name = 'rearLicensePlate';
  plateGroup.position.set(0, 0.855, 1.068);
  plateGroup.rotation.x = -0.20;
  leanPivot.add(plateGroup);
  const plateStalk = addMesh(new T.BoxGeometry(0.052, 0.11, 0.018), matCarbon, plateGroup, 0, 0.075, -0.042, false);
  plateStalk.rotation.x = 0.65;
  addMesh(new T.BoxGeometry(0.228, 0.118, 0.010), matCarbon, plateGroup, 0, 0, -0.006, false);
  const plateFace = addMesh(new T.PlaneGeometry(0.216, 0.108), matPlate, plateGroup, 0, 0, 0.0005, false);
  plateFace.name = 'rearLicensePlateFace';

  // =========================================================================
  // 3. TRANSLUCENT GLASS, LIGHT CONES, FLAMES & HIGH-SPEED / WEATHER FX (fxScene)
  // =========================================================================

  // --- A. Windshield & Helmet Goggles Reflective Glass (fxBody / fxHead) ---
  const matWindshield = createTintGlassFXMaterial(u, { tint: '#28bfa8', edge: '#c6fff6', opacity: 0.24, fresnelPower: 2.3, streak: 0.48, softSpan: 0.018 });
  const windshieldGroup = new T.Group();
  windshieldGroup.name = 'windshieldGroup';
  fxBody.add(windshieldGroup);
  const windshieldFX = new T.Mesh(glassGeometry, matWindshield);
  windshieldFX.renderOrder = 3;
  windshieldGroup.add(windshieldFX);

  const matGoggles = createTintGlassFXMaterial(u, { tint: '#38e8d8', edge: '#d8ffff', opacity: 0.26, fresnelPower: 2.1, streak: 0.58, softSpan: 0.014 });
  const gogglesFX = new T.Mesh(createGoggleLensGeometry(), matGoggles);
  gogglesFX.renderOrder = 3;
  fxHead.add(gogglesFX);

  // --- B. Chassis Ground Underglow Pool & Forward Headlight/Fog Road Illumination (fxGround) ---
  const groundQuadGeo = new T.PlaneGeometry(1, 1);
  groundQuadGeo.rotateX(-Math.PI * 0.5);

  const matUnderglowPool = createGroundPoolFXMaterial(u, { color: '#24ffda', intensity: 0.55, falloff: 3.4, softSpan: 0.035 });
  const emberPool = new T.Color(2.7, .145, .014);
  const jadePool = matUnderglowPool.uniforms.uColor.value.clone();
  const violetPool = new T.Color('#a343ff'), cyanPool = new T.Color('#13dfff');
  const underglowPool = new T.Mesh(groundQuadGeo, matUnderglowPool);
  underglowPool.position.set(0, 0.045, -0.05);
  underglowPool.scale.set(1.85, 1, 2.75);
  underglowPool.renderOrder = 1;
  fxGround.add(underglowPool);

  const scorch = new T.Mesh(groundQuadGeo, createBurnFXMaterial(u, `
vec4 burn(){
  float t=1.-vUv.y, x=vUv.x*2.-1.;
  float slip=sin(29.*t-23.*uTime+5.*x)+.43*cos(53.*t-31.*uTime);
  float d=abs(x+.06*t*slip);
  float track=abs(d-(.11+t*.37+.045*slip));
  float core=exp(-track*20.);
  float tongues=.5+.5*sin(24.*x+slip+12.*t);
  float plume=(1.-smoothstep(.03,.24+.28*t+.12*tongues,track))*(.16+.36*tongues);
  float ends=smoothstep(0.,.036,t)*(1.-smoothstep(.18,1.,t));
  return vec4(mix(cherry,gold,core*.78),uOverload*ends*(core*.66+plume));
}`));
  scorch.renderOrder = 2;
  fxGround.add(scorch);

  const matRoadHeadSpot = createGroundPoolFXMaterial(u, { color: '#d8fff6', intensity: 0, falloff: 3.1, softSpan: 0.07 });
  const roadHeadSpot = new T.Mesh(groundQuadGeo, matRoadHeadSpot);
  roadHeadSpot.position.set(0, 0.085, -8.5);
  roadHeadSpot.scale.set(5.4, 1, 14.5);
  roadHeadSpot.renderOrder = 1;
  fxGround.add(roadHeadSpot);

  const matRoadFogSpot = createGroundPoolFXMaterial(u, { color: '#ffb942', intensity: 0, falloff: 2.9, softSpan: 0.07 });
  const roadFogSpot = new T.Mesh(groundQuadGeo, matRoadFogSpot);
  roadFogSpot.position.set(0, 0.078, -5.8);
  roadFogSpot.scale.set(6.2, 1, 9.2);
  roadFogSpot.renderOrder = 1;
  fxGround.add(roadFogSpot);

  // --- C. Soft Volumetric Headlight & Low Amber Fog Light Cones (fxBody) ---
  const matMainBeam = createVolumetricBeamFXMaterial(u, { color: '#dcfff7', intensity: 0, softSpan: 0.28 });
  const matFogBeam = createVolumetricBeamFXMaterial(u, { color: '#ffbe4a', intensity: 0, softSpan: 0.28 });
  const mainConeGeo = createBeamConeGeometry(0.052, 1.35, 11.5, 22);
  const fogConeGeo = createBeamConeGeometry(0.042, 1.25, 7.6, 20);
  const mainBeamMeshes = [];
  const fogBeamMeshes = [];
  for (const side of [-1, 1]) {
    const mb = new T.Mesh(mainConeGeo, matMainBeam);
    mb.position.set(side * 0.105, 0.735, -0.98);
    mb.rotation.x = -0.085;
    mb.rotation.y = side * -0.035;
    mb.renderOrder = 2;
    mb.frustumCulled = false;
    fxBody.add(mb);
    mainBeamMeshes.push(mb);

    const fb = new T.Mesh(fogConeGeo, matFogBeam);
    fb.position.set(side * 0.208, 0.482, -0.80);
    fb.rotation.x = -0.105;
    fb.rotation.y = side * -0.095;
    fb.renderOrder = 2;
    fb.frustumCulled = false;
    fxBody.add(fb);
    fogBeamMeshes.push(fb);
  }

  // --- D. Dual 3D Pulsing Ghostfire Exhaust Flames (fxBody) ---
  const flameGeo = createFlamePlumeGeometry(0.056, 16, 48);
  const flameEntries = exhaustNozzles.map((entry, idx) => {
    const mat = createGhostfireFlameFXMaterial(u, idx * 3.14159);
    const mesh = new T.Mesh(flameGeo, mat);
    mesh.renderOrder = 4;
    mesh.frustumCulled = false;
    const burner = new T.Mesh(flameGeo, createAfterburnerFXMaterial(u, idx * Math.PI));
    burner.renderOrder = 4;
    burner.frustumCulled = false;
    // The exhaust is rigid. Mirror its local transform once into the FX scene;
    // fxBody already follows the lean pivot on every pose and recenter.
    const mount = new T.Group();
    mount.matrixAutoUpdate = false;
    mount.matrix.multiplyMatrices(entry.canGroup.matrix, entry.nozzleMount.matrix);
    mount.add(mesh, burner);
    fxBody.add(mount);
    return { mesh, mat, burner, mount, side: entry.side };
  });

  const embers = createBurnParticles(u);
  const cyclone = new T.Mesh(createBeamConeGeometry(.27, 1.14, -1.65, 72), createBurnFXMaterial(u, `
vec4 burn(){
  float t=vUv.y, a=vUv.x*6.2831853;
  float turn=3.*a-13.*t+uTime*9.;
  float spiral=.5+.5*sin(turn+.42*sin(5.*a+14.*t-uTime*13.));
  float lip=abs(t-.62-.073*sin(turn));
  float arc=exp(-lip*48.);
  float heat=smoothstep(.1,.4,t)*(1.-smoothstep(.57,1.,t));
  float veil=.024+.21*smoothstep(.80,1.,spiral)+.33*arc;
  return vec4(mix(cherry,flame,spiral*arc),uOverload*heat*veil*(.65+.35*uOverloadExtreme));
}`));
  cyclone.position.set(0, .9, .62);
  cyclone.renderOrder = 5;
  const shock = new T.Mesh(new T.PlaneGeometry(2, 2), createBurnFXMaterial(u, `
vec4 burn(){
  vec2 p=vUv*2.-1.;
  float d=abs(length(p)-.8);
  float wave=exp(-d*21.)+.47*exp(-abs(d-.086)*68.);
  float redA=wave*uOverloadPulse*.84;
  float airA=wave*uOverloadThrustPulse*.58;
  vec3 redCol=mix(flame,gold,exp(-d*90.));
  vec3 airCol=mix(vec3(.52,1.65,2.2),vec3(2.4,2.8,3.),exp(-d*80.));
  return vec4(redA>=airA?redCol:airCol,max(redA,airA));
}`));
  shock.renderOrder = 6;
  fxBody.add(cyclone, shock, embers);

  // An open, rear-facing shell. Its compression lip follows the roll of the fairing.
  const vaporMaterial = raw(precision + `
in vec3 position,normal;in vec2 uv;
uniform mat4 modelViewMatrix,projectionMatrix;
uniform mat3 normalMatrix;
out vec2 vUv;out vec3 vEye,vNormal;
void main(){
  vec4 p=modelViewMatrix*vec4(position,1.);
  vEye=-p.xyz;vNormal=normalMatrix*normal;vUv=uv;
  gl_Position=projectionMatrix*p;
}`, precision + fxDepth + `
in vec2 vUv;in vec3 vEye,vNormal;
uniform float uTime,uOverdrive,uOverdrivePulse,uOverload;
out vec4 result;
void main(){
  float t=vUv.y,angle=vUv.x*6.2831853;
  float fade=smoothstep(40./130.,62./130.,uOverdrive);
  float peak=smoothstep(95./130.,1.,uOverdrive);
  float fres=1.-clamp(abs(dot(normalize(vNormal),normalize(vEye))),0.,1.);
  float swirl=sin(5.*angle+uTime*6.+t*4.)+.36*sin(13.*angle-uTime*9.);
  float ripple=.5+.5*sin(37.*t-uTime*42.+swirl*1.8);
  float lip=abs(t-.78-.028*swirl);
  float crest=exp(-lip*36.)+.36*exp(-abs(lip-.092)*65.);
  float mist=smoothstep(.04,.52,t)*(1.-smoothstep(.76,1.,t));
  float flicker=.85+.15*sin(21.*uTime+swirl)+peak*(.48+.25*sin(33.*uTime));
  float a=fade*flicker*mist*(.045+.17*fres*fres+.33*crest)*(.56+.44*ripple);
  vec3 tint=mix(vec3(.29,1.24,1.62),vec3(.92,.65,1.55),.5+.48*sin(angle*3.+swirl));
  tint+=crest*vec3(.58,.74,.62)+uOverdrivePulse*vec3(1.25,.84,.14);
  result=vec4(clamp(tint,0.,12.),min(.68,a)*(1.-uOverload)*softVisibility(.16));
}`, u, { transparent:true, depthWrite:false, depthTest:false, blending:T.AdditiveBlending,
    side:T.DoubleSide, forceSinglePass:true });
  const vapor = new T.Mesh(createBeamConeGeometry(.18, 1.18, -1.75, 72), vaporMaterial);
  vapor.position.set(0, .96, -1.18);
  vapor.renderOrder = 5;
  fxBody.add(vapor);

  // --- E. Wet Tire Water Spray / Blizzard Snow Wake Pool (96 Billboards, fxGround, Zero GC!) ---
  const SPRAY_COUNT = 96;
  const sprayQuadPos = new Float32Array(SPRAY_COUNT * 4 * 3);
  const sprayUv = new Float32Array(SPRAY_COUNT * 4 * 2);
  const sprayMeta = new Float32Array(SPRAY_COUNT * 4 * 3); // size, alpha, snowMix
  const sprayIdx = [];
  for (let i = 0; i < SPRAY_COUNT; i++) {
    const v = i * 4;
    sprayIdx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    sprayUv.set([-1, -1, 1, -1, -1, 1, 1, 1], v * 2);
  }
  const sprayGeo = new T.BufferGeometry();
  const sprayPosAttr = new T.BufferAttribute(sprayQuadPos, 3).setUsage(T.DynamicDrawUsage);
  const sprayMetaAttr = new T.BufferAttribute(sprayMeta, 3).setUsage(T.DynamicDrawUsage);
  sprayGeo.setAttribute('position', sprayPosAttr);
  sprayGeo.setAttribute('uv', new T.BufferAttribute(sprayUv, 2));
  sprayGeo.setAttribute('aMeta', sprayMetaAttr);
  sprayGeo.setIndex(sprayIdx);

  const matSpray = raw(precision + `
in vec3 position,aMeta;in vec2 uv;
uniform mat4 modelViewMatrix,projectionMatrix;
out vec2 vQuad;out float vAlpha,vSnow;
void main(){
  vQuad=uv; vAlpha=aMeta.y; vSnow=aMeta.z;
  vec4 eye=modelViewMatrix*vec4(position,1.);
  eye.xy+=uv*aMeta.x;
  gl_Position=projectionMatrix*eye;
}`, precision + fxDepth + `
in vec2 vQuad;in float vAlpha,vSnow;
uniform vec3 uMist;uniform float uDay,uLamps,uFlash;
out vec4 result;
void main(){
  if(vAlpha<=.002) discard;
  float r2=dot(vQuad,vQuad);
  if(r2>=1.) discard;
  float soft=exp(-r2*3.1)*(1.-smoothstep(.12,1.,sqrt(r2)));
  float grain=.78+.22*sin(vQuad.x*14.+vQuad.y*17.);
  vec3 waterCol=mix(vec3(.52,.68,.76),uMist*1.15+vec3(.24,.38,.44),.55)*(.48+.52*uDay+.32*uLamps+.25*uFlash);
  vec3 snowCol=mix(vec3(.86,.93,.98),uMist*1.15+vec3(.32,.36,.40),.32)*(.72+.35*uDay+.22*uLamps);
  vec3 col=mix(waterCol*grain,snowCol,vSnow);
  float a=clamp(soft*vAlpha*mix(.46,.66,vSnow),0.,.85)*softVisibility(.18);
  if(a<=.001) discard;
  result=vec4(clamp(col,0.,4.),a);
}`, u, { transparent: true, depthWrite: false, depthTest: false, side: T.DoubleSide });
  const sprayMesh = new T.Mesh(sprayGeo, matSpray);
  sprayMesh.renderOrder = 5;
  sprayMesh.frustumCulled = false;
  fxGround.add(sprayMesh);

  // Pre-allocated spray particle state arrays
  const spX = new Float32Array(SPRAY_COUNT);
  const spY = new Float32Array(SPRAY_COUNT);
  const spZ = new Float32Array(SPRAY_COUNT);
  const spVx = new Float32Array(SPRAY_COUNT);
  const spVy = new Float32Array(SPRAY_COUNT);
  const spVz = new Float32Array(SPRAY_COUNT);
  const spAge = new Float32Array(SPRAY_COUNT);
  const spLife = new Float32Array(SPRAY_COUNT);
  const spSize = new Float32Array(SPRAY_COUNT);
  const spSnow = new Float32Array(SPRAY_COUNT);
  let sprayCursor = 0;
  let spraySpawnAcc = 0;

  // --- F. High-Speed >160 km/h 3D Aerodynamic Airflow Streaks (6 Ribbons, fxBody, 1 Draw Call) ---
  const STREAK_COUNT = 6;
  const STREAK_SEGS = 10;
  const streakVertsPerRibbon = (STREAK_SEGS + 1) * 2;
  const streakPos = new Float32Array(STREAK_COUNT * streakVertsPerRibbon * 3);
  const streakUv = new Float32Array(STREAK_COUNT * streakVertsPerRibbon * 2);
  const streakPhase = new Float32Array(STREAK_COUNT * streakVertsPerRibbon);
  const streakIdx = [];
  for (let s = 0; s < STREAK_COUNT; s++) {
    const base = s * streakVertsPerRibbon;
    const ph = s * 1.17;
    for (let i = 0; i <= STREAK_SEGS; i++) {
      const t = i / STREAK_SEGS;
      const v = base + i * 2;
      streakUv[v * 2] = t; streakUv[v * 2 + 1] = 0;
      streakUv[(v + 1) * 2] = t; streakUv[(v + 1) * 2 + 1] = 1;
      streakPhase[v] = ph;
      streakPhase[v + 1] = ph;
      if (i < STREAK_SEGS) {
        streakIdx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
  }
  const streakGeo = new T.BufferGeometry();
  const streakPosAttr = new T.BufferAttribute(streakPos, 3).setUsage(T.DynamicDrawUsage);
  streakGeo.setAttribute('position', streakPosAttr);
  streakGeo.setAttribute('uv', new T.BufferAttribute(streakUv, 2));
  streakGeo.setAttribute('aPhase', new T.BufferAttribute(streakPhase, 1));
  streakGeo.setIndex(streakIdx);

  const matAirflow = raw(precision + `
in vec3 position;in vec2 uv;in float aPhase;
uniform mat4 modelViewMatrix,projectionMatrix;
out vec2 vUv;out float vPhase;
void main(){
  vUv=uv; vPhase=aPhase;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`, precision + fxDepth + `
in vec2 vUv;in float vPhase;
uniform float uTime,uAirStrength,uOverdrive,uOverdrivePulse,uOverload;
out vec4 result;
void main(){
  if(uAirStrength<=.002) discard;
  float edge=sin(vUv.y*3.14159265);
  float ends=smoothstep(0.,.14,vUv.x)*pow(max(1.-vUv.x,1e-6),1.25);
  float wave=.42+.58*pow(max(.5+.5*sin(vUv.x*10.-uTime*30.+vPhase),1e-6),2.);
  float a=edge*ends*wave*uAirStrength*.46*softVisibility(.10);
  if(a<=.001) discard;
  vec3 col=mix(vec3(.55,1.45,1.55),vec3(1.55,2.25,2.45),wave);
  col+=vec3(.03,.48,.96)*uOverdrive+vec3(1.6,.89,.12)*uOverdrivePulse;
  col=mix(col,vec3(3.7,.18+.72*wave,.025),uOverload);
  result=vec4(clamp(col,0.,4.),clamp(a,0.,1.));
}`, { ...u, uAirStrength: uniform(0) }, {
    transparent: true, depthWrite: false, depthTest: false, blending: T.AdditiveBlending, side: T.DoubleSide
  });
  const airflowMesh = new T.Mesh(streakGeo, matAirflow);
  airflowMesh.renderOrder = 6;
  airflowMesh.frustumCulled = false;
  fxBody.add(airflowMesh);

  // Dual-tier aerodynamic slipstream ribbons (upper fairing-to-shoulder + lower fairing-to-tail)
  // angled cleanly so they read from chase, side, and low cameras without clipping the rider.
  function makeDraftArcGeo(x0, xSpan, y0, ySpan, yArch, zStart, zLen, wBase, wPeak, tiltX, tiltY) {
    const geo = new T.PlaneGeometry(1, 1, 1, 24);
    const { position: pos, uv } = geo.attributes;
    for (let i = 0; i < pos.count; i++) {
      const t = uv.getY(i);
      const sideU = uv.getX(i) * 2 - 1;
      const lift = 1 - (1 - t) ** 2.6;
      const halfW = (wBase + wPeak * Math.sin(Math.PI * t)) * (1 - 0.55 * t * t);
      const cx = x0 + xSpan * lift + 0.08 * t;
      const cy = y0 + ySpan * lift + yArch * Math.sin(Math.PI * t);
      const cz = zStart + zLen * t;
      pos.setXYZ(i, cx + sideU * halfW * tiltX, cy + sideU * halfW * tiltY, cz);
    }
    return geo;
  }
  const upperRibbonGeo = makeDraftArcGeo(0.29, 0.28, 0.84, 0.34, 0.09, -0.82, 2.38, 0.036, 0.068, 0.78, -0.62);
  const lowerRibbonGeo = makeDraftArcGeo(0.32, 0.22, 0.50, 0.24, 0.06, -0.76, 2.24, 0.030, 0.056, 0.84, 0.54);
  const draftRibbons = [
    new T.Mesh(upperRibbonGeo, createDraftRibbonFXMaterial(u, 0)),
    new T.Mesh(upperRibbonGeo, createDraftRibbonFXMaterial(u, Math.PI)),
    new T.Mesh(lowerRibbonGeo, createDraftRibbonFXMaterial(u, 1.55)),
    new T.Mesh(lowerRibbonGeo, createDraftRibbonFXMaterial(u, 4.70))
  ];
  draftRibbons[0].scale.x = -1;
  draftRibbons[2].scale.x = -1;
  for (let i = 0; i < draftRibbons.length; i++) {
    draftRibbons[i].visible = false;
    draftRibbons[i].renderOrder = 6;
    fxBody.add(draftRibbons[i]);
  }

  // --- G. Golden sparks and the denser OD plasma halo share one quad pool. ---
  const SPARK_COUNT = 320;
  const sparkHeadArr = new Float32Array(SPARK_COUNT * 4 * 3);
  const sparkTailArr = new Float32Array(SPARK_COUNT * 4 * 3);
  const sparkMetaArr = new Float32Array(SPARK_COUNT * 4 * 2); // width, heat
  const sparkUvArr = new Float32Array(SPARK_COUNT * 4 * 2);
  const sparkIdx = [];
  for (let i = 0; i < SPARK_COUNT; i++) {
    const v = i * 4;
    sparkIdx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    sparkUvArr.set([0, -1, 0, 1, 1, -1, 1, 1], v * 2);
  }
  const sparkGeo = new T.BufferGeometry();
  const sparkHeadAttr = new T.BufferAttribute(sparkHeadArr, 3).setUsage(T.DynamicDrawUsage);
  const sparkTailAttr = new T.BufferAttribute(sparkTailArr, 3).setUsage(T.DynamicDrawUsage);
  const sparkMetaAttr = new T.BufferAttribute(sparkMetaArr, 2).setUsage(T.DynamicDrawUsage);
  sparkGeo.setAttribute('position', sparkHeadAttr);
  sparkGeo.setAttribute('aTail', sparkTailAttr);
  sparkGeo.setAttribute('aMeta', sparkMetaAttr);
  sparkGeo.setAttribute('uv', new T.BufferAttribute(sparkUvArr, 2));
  sparkGeo.setIndex(sparkIdx);

  const matSparks = raw(precision + `
in vec3 position,aTail;in vec2 uv,aMeta;
uniform mat4 modelViewMatrix,projectionMatrix;
out vec2 vUv;out float vHeat;flat out float vIon;
void main(){
  vUv=uv; vHeat=aMeta.y;
  vIon=float((gl_VertexID/16)%2);
  vec4 eyeH=modelViewMatrix*vec4(position,1.);
  vec4 eyeT=modelViewMatrix*vec4(aTail,1.);
  vec2 diff=eyeH.xy-eyeT.xy;
  float len=length(diff);
  vec2 dir=len>1e-4?diff/len:vec2(1.,0.);
  vec2 perp=vec2(-dir.y,dir.x);
  vec4 eye=mix(eyeT,eyeH,uv.x);
  float taper=mix(.45,1.15,uv.x);
  eye.xy+=perp*uv.y*aMeta.x*taper;
  gl_Position=projectionMatrix*eye;
}`, precision + fxDepth + `
in vec2 vUv;in float vHeat;flat in float vIon;
uniform float uOverdrive,uOverdrivePulse,uOverload;
out vec4 result;
void main(){
  if(vHeat<=.002) discard;
  float across=1.-vUv.y*vUv.y;
  float along=smoothstep(0.,.22,vUv.x)*(1.-smoothstep(.88,1.,vUv.x)*.35);
  float core=pow(max(across,1e-6),1.35)*along;
  vec3 tailCol=vec3(2.9,.95,.14);
  vec3 hotCol=vec3(4.6,3.4,1.35);
  float plasma=smoothstep(20./130.,60./130.,uOverdrive);
  tailCol=mix(tailCol,mix(vec3(3.7,1.58,.26),vec3(.03,1.38,3.4),vIon),plasma);
  hotCol=mix(hotCol,mix(vec3(4.9,4.45,3.6),vec3(.64,3.6,5.2),vIon),plasma);
  hotCol+=uOverdrivePulse*vec3(1.6,1.4,.75);
  hotCol=mix(hotCol,vec3(5.7,1.87,.24),uOverload);
  tailCol=mix(tailCol,vec3(3.4,.16,.01),uOverload);
  vec3 col=mix(tailCol,hotCol,smoothstep(.25,.95,vUv.x)*across)*(.65+1.25*vHeat);
  float a=clamp(core*vHeat,0.,1.)*softVisibility(.06);
  if(a<=.001) discard;
  result=vec4(clamp(col,0.,9.),a);
}`, u, { transparent: true, depthWrite: false, depthTest: false, blending: T.AdditiveBlending, side: T.DoubleSide });
  const sparksMesh = new T.Mesh(sparkGeo, matSparks);
  sparksMesh.renderOrder = 7;
  sparksMesh.frustumCulled = false;
  fxBody.add(sparksMesh);

  // Pre-allocated spark particle state arrays
  const skX = new Float32Array(SPARK_COUNT);
  const skY = new Float32Array(SPARK_COUNT);
  const skZ = new Float32Array(SPARK_COUNT);
  const skVx = new Float32Array(SPARK_COUNT);
  const skVy = new Float32Array(SPARK_COUNT);
  const skVz = new Float32Array(SPARK_COUNT);
  const skAge = new Float32Array(SPARK_COUNT);
  const skLife = new Float32Array(SPARK_COUNT);
  const skWidth = new Float32Array(SPARK_COUNT);
  const skStreak = new Float32Array(SPARK_COUNT);
  let sparkCursor = 0;
  let sparkSpawnAcc = 0;

  // Deterministic fast PRNG for particle emission (zero GC, stable across runs)
  let rngState = 0x51a7c3d1;
  function rand() {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  }

  // =========================================================================
  // 4. PRE-ALLOCATED SCRATCH OBJECTS & SIMULATION STATE (ZERO GC!)
  // =========================================================================
  const basisMat = new T.Matrix4();
  const invLeanMat = new T.Matrix4();
  const tmpBack = new T.Vector3();
  const tmpP0 = new T.Vector3();
  const tmpP1 = new T.Vector3();
  const tmpP2 = new T.Vector3();
  const tmpP3 = new T.Vector3();
  const tmpPt = new T.Vector3();
  const tmpTan = new T.Vector3();
  const tmpUp = new T.Vector3();
  const tmpRight = new T.Vector3();
  const tmpShoulder = new T.Vector3();
  const tmpHand = new T.Vector3();
  const tmpDiff = new T.Vector3();
  const tmpDir = new T.Vector3();
  const tmpPole = new T.Vector3();
  const tmpOrtho = new T.Vector3();
  const tmpElbow = new T.Vector3();
  const tmpAcross = new T.Vector3();
  const tmpAlong = new T.Vector3();
  const tmpPrevPt = new T.Vector3();
  const tmpMat = new T.Matrix4();
  const tmpScarfAnchor = new T.Vector3();
  const SCARF_LONG_LOCAL = new T.Vector3(-0.098, 0.018, 0.105);
  const SCARF_SHORT_LOCAL = new T.Vector3(-0.072, 0.012, 0.112);
  const X_AXIS = new T.Vector3(1, 0, 0);
  const Y_AXIS = new T.Vector3(0, 1, 0);

  let wheelSpinRad = 0;
  let tuck = 0;
  let sparkMode = 'off';
  let headlightMode = 'low';
  let mainBeamLevel = 0.65;
  let highBeamMix = 0;
  let fogBeamLevel = 0;
  let scarfWavePhase = 0;
  let smoothLaneVel = 0;
  let lastSpeed = 0;
  let currentSteer = 0;
  let currentRoll = 0;
  let firstPerson = false;
  let brakePull = 0, throttleTwist = 0;

  function syncFXMatrices() {
    root.updateMatrixWorld(true);
    fxGround.matrix.copy(root.matrixWorld);
    fxGround.matrixWorldNeedsUpdate = true;
    fxBody.matrix.copy(leanPivot.matrixWorld);
    fxBody.matrixWorldNeedsUpdate = true;
    fxHead.matrix.copy(headGroup.matrixWorld);
    fxHead.matrixWorldNeedsUpdate = true;
  }

  // Rebuild dynamic 3D cubic Bezier neck in-place (zero GC, guaranteed singularity-free frame).
  function updateNeckGeometry(tuckVal, yawBias) {
    // P0: neck socket at top of torso in leanPivot local space
    torsoGroup.updateMatrix();
    tmpP0.copy(neckRootLocal).applyMatrix4(torsoGroup.matrix);

    // P3: head base smoothly transitions from proud upright (y=1.48, z=-0.02) to aero tuck (y=1.21, z=-0.34)
    tmpP3.set(
      yawBias * 0.045,
      lerp(1.48, 1.21, tuckVal),
      lerp(-0.02, -0.34, tuckVal)
    );

    // Iconic S-curve when upright -> smooth sleek aero arch when tucked
    tmpP1.set(
      yawBias * 0.015,
      tmpP0.y + lerp(0.14, 0.06, tuckVal),
      tmpP0.z + lerp(-0.08, -0.14, tuckVal)
    );
    tmpP2.set(
      yawBias * 0.035,
      tmpP3.y - lerp(0.11, -0.02, tuckVal),
      tmpP3.z + lerp(0.06, 0.14, tuckVal)
    );

    headGroup.position.copy(tmpP3);
    headGroup.rotation.set(lerp(-0.02, 0.11, tuckVal), yawBias * 0.24, -yawBias * 0.08);

    // Scarf collar follows lower neck cleanly
    scarfCollarGroup.position.set(
      lerp(tmpP0.x, tmpP1.x, 0.28),
      lerp(tmpP0.y, tmpP1.y, 0.28) - 0.01,
      lerp(tmpP0.z, tmpP1.z, 0.28)
    );
    scarfCollarGroup.rotation.set(lerp(-0.22, -0.78, tuckVal), 0, 0);

    for (let r = 0; r <= NECK_RINGS; r++) {
      const t = r / NECK_RINGS;
      const it = 1 - t;
      const b0 = it * it * it;
      const b1 = 3 * it * it * t;
      const b2 = 3 * it * t * t;
      const b3 = t * t * t;

      tmpPt.set(
        b0 * tmpP0.x + b1 * tmpP1.x + b2 * tmpP2.x + b3 * tmpP3.x,
        b0 * tmpP0.y + b1 * tmpP1.y + b2 * tmpP2.y + b3 * tmpP3.y,
        b0 * tmpP0.z + b1 * tmpP1.z + b2 * tmpP2.z + b3 * tmpP3.z
      );

      // Exact derivative for Bezier tangent
      const d0 = -3 * it * it;
      const d1 = 3 * it * it - 6 * it * t;
      const d2 = 6 * it * t - 3 * t * t;
      const d3 = 3 * t * t;
      tmpTan.set(
        d0 * tmpP0.x + d1 * tmpP1.x + d2 * tmpP2.x + d3 * tmpP3.x,
        d0 * tmpP0.y + d1 * tmpP1.y + d2 * tmpP2.y + d3 * tmpP3.y,
        d0 * tmpP0.z + d1 * tmpP1.z + d2 * tmpP2.z + d3 * tmpP3.z
      );
      if (tmpTan.lengthSq() < 1e-8) tmpTan.set(0, 1, 0);
      else tmpTan.normalize();

      // X_AXIS is always nearly orthogonal to neck bend in YZ plane -> zero gimbal flip!
      tmpUp.crossVectors(X_AXIS, tmpTan);
      if (tmpUp.lengthSq() < 1e-8) tmpUp.set(0, 0, 1);
      else tmpUp.normalize();
      tmpRight.crossVectors(tmpTan, tmpUp).normalize();

      const rx = lerp(0.088, 0.068, t) - 0.012 * Math.sin(t * Math.PI);
      const ry = lerp(0.084, 0.072, t) - 0.008 * Math.sin(t * Math.PI);

      for (let i = 0; i <= NECK_SIDES; i++) {
        const ca = neckCos[i];
        const sa = neckSin[i];
        const idx = (r * neckStride + i) * 3;
        neckPosArr[idx] = tmpPt.x + tmpRight.x * (ca * rx) + tmpUp.x * (sa * ry);
        neckPosArr[idx + 1] = tmpPt.y + tmpRight.y * (ca * rx) + tmpUp.y * (sa * ry);
        neckPosArr[idx + 2] = tmpPt.z + tmpRight.z * (ca * rx) + tmpUp.z * (sa * ry);

        const nx = tmpRight.x * ca + tmpUp.x * sa;
        const ny = tmpRight.y * ca + tmpUp.y * sa;
        const nz = tmpRight.z * ca + tmpUp.z * sa;
        const nl = Math.hypot(nx, ny, nz) || 1;
        neckNormArr[idx] = nx / nl;
        neckNormArr[idx + 1] = ny / nl;
        neckNormArr[idx + 2] = nz / nl;
      }
    }
    neckPosAttr.needsUpdate = true;
    neckNormAttr.needsUpdate = true;
  }

  // Update dual coral-red silk scarf ribbons in-place with strict arc-length conservation & analytic normals.
  function updateScarfRibbon(
    ribbon, anchorX, anchorY, anchorZ, length, widthBase, phaseOff,
    speedKmh, latSlip, windVal, droop, tuckVal, spreadYaw, baseRoll
  ) {
    const { segs, pos, norm, pAttr, nAttr, cx, cy, cz, tx, ty, tz } = ribbon;
    const speedNorm = clamp(speedKmh / 220, 0, 1);
    const safeWind = clamp(windVal, 0, 1);
    const segLen = length / segs;

    // Nonlinear saturation bounds lateral whip cleanly even on rapid multi-lane swaps.
    const satSlip = Math.tanh(latSlip * 0.42);
    const latDrive = clamp(-satSlip + safeWind * 0.22, -1.06, 1.06);
    const waveAmp = lerp(0.11, 0.23, speedNorm) + safeWind * 0.06;
    const pitchWaveAmp = lerp(0.055, 0.11, speedNorm) + safeWind * 0.025;

    // Integrate ribbon spine with constant segment length so total fabric length is strictly conserved.
    cx[0] = anchorX;
    cy[0] = anchorY;
    cz[0] = anchorZ;
    for (let i = 1; i <= segs; i++) {
      const s = (i - 0.5) / segs;
      const dist = (i - 0.5) * segLen;
      const ph = s * 6.8 - scarfWavePhase + phaseOff;
      const ph2 = s * 11.8 - scarfWavePhase * 1.46 + phaseOff * 1.65;

      // Graceful S-curve lateral whip envelope peaking mid-ribbon and softening toward the tip.
      const whipEnv = 0.22 + 0.78 * Math.sin(s * Math.PI * 0.78);
      const baseYaw = latDrive * 0.54 * whipEnv + spreadYaw * (1 - 0.45 * s);
      const flutterYaw = (Math.sin(ph) * 0.72 + Math.cos(ph2) * 0.28) * waveAmp * (0.28 + 0.72 * s);
      const yaw = clamp(baseYaw + flutterYaw, -1.02, 1.02);

      // Smooth upward aerodynamic arch clears the crouched back & tail feathers across tuck 0..1.
      const archPitch = (0.14 + 0.86 * tuckVal) * Math.exp(-dist * 4.2);
      const droopPitch = -droop * (1 - speedNorm * 0.84) * smoothstep(0.12, 0.92, s);
      const flutterPitch = Math.cos(ph * 0.92) * pitchWaveAmp * smoothstep(0.08, 0.75, s);
      const pitch = clamp(archPitch + droopPitch + flutterPitch, -0.42, 0.82);

      const cp = Math.cos(pitch);
      const dx = Math.sin(yaw) * cp;
      const dy = Math.sin(pitch);
      const dz = Math.cos(yaw) * cp;
      tx[i] = dx;
      ty[i] = dy;
      tz[i] = dz;

      cx[i] = cx[i - 1] + dx * segLen;
      cy[i] = cy[i - 1] + dy * segLen;
      cz[i] = cz[i - 1] + dz * segLen;
    }
    tx[0] = tx[1];
    ty[0] = ty[1];
    tz[0] = tz[1];

    // Sweep ribbon cross-section using an exact orthonormal frame around each spine tangent.
    for (let i = 0; i <= segs; i++) {
      const s = i / segs;
      const ph = s * 6.8 - scarfWavePhase + phaseOff;
      let tdx, tdy, tdz;
      if (i === 0) {
        tdx = tx[1]; tdy = ty[1]; tdz = tz[1];
      } else if (i === segs) {
        tdx = tx[segs]; tdy = ty[segs]; tdz = tz[segs];
      } else {
        tdx = tx[i] + tx[i + 1];
        tdy = ty[i] + ty[i + 1];
        tdz = tz[i] + tz[i + 1];
        const tl = Math.hypot(tdx, tdy, tdz) || 1;
        tdx /= tl; tdy /= tl; tdz /= tl;
      }

      // side = normalize(Y_AXIS x T) = normalize((tdz, 0, -tdx))
      let sx = tdz;
      let sz = -tdx;
      const sl = Math.hypot(sx, sz) || 1;
      sx /= sl; sz /= sl;

      // up = T x side
      const ux = tdy * sz;
      const uy = tdz * sx - tdx * sz;
      const uz = -tdy * sx;

      const rootTaper = smoothstep(0.0, 0.16, s);
      const halfW = widthBase * lerp(0.42, 1.0, rootTaper)
        * (0.66 + 0.44 * Math.sin(s * Math.PI * 0.85))
        * (1 - s * 0.34);

      const roll = lerp(baseRoll * 1.08, baseRoll, smoothstep(0.0, 0.35, s))
        + Math.sin(ph * 0.84) * 0.32 * s;
      const cr = Math.cos(roll);
      const sr = Math.sin(roll);
      const wx = ux * cr + sx * sr;
      const wy = uy * cr;
      const wz = uz * cr + sz * sr;

      // Analytical ribbon surface normal = normalize(T x widthVec)
      let nx = tdy * wz - tdz * wy;
      let ny = tdz * wx - tdx * wz;
      let nz = tdx * wy - tdy * wx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;

      const j = i * 6;
      pos[j]     = cx[i] - wx * halfW;
      pos[j + 1] = cy[i] - wy * halfW;
      pos[j + 2] = cz[i] - wz * halfW;
      pos[j + 3] = cx[i] + wx * halfW;
      pos[j + 4] = cy[i] + wy * halfW;
      pos[j + 5] = cz[i] + wz * halfW;

      norm[j]     = nx; norm[j + 1] = ny; norm[j + 2] = nz;
      norm[j + 3] = nx; norm[j + 4] = ny; norm[j + 5] = nz;
    }
    pAttr.needsUpdate = true;
    nAttr.needsUpdate = true;
  }

  // Real-time 2-bone analytical IK keeping gloved wing-hands 100% locked onto moving handlebar grips!
  function updateWingsIK() {
    // Refresh the whole chain, including the root after a pose change or recenter.
    leanPivot.updateWorldMatrix(true, true);
    invLeanMat.copy(leanPivot.matrixWorld).invert();

    for (let i = 0; i < 2; i++) {
      const w = wings[i];
      if (firstPerson) {
        tmpShoulder.set(w.side * .29, 1.20 - .035 * tuck, .215);
        tmpHand.setFromMatrixPosition(w.wrist.matrixWorld);
        tmpPole.set(w.side * .64, -.83, .14);
      } else {
        tmpShoulder.copy(shoulderLocals[i]).applyMatrix4(torsoGroup.matrix);
        tmpHand.setFromMatrixPosition(gripTargets[i].matrixWorld);
        tmpPole.set(w.side * .88, -.45, .14);
      }
      tmpHand.applyMatrix4(invLeanMat);

      tmpDiff.subVectors(tmpHand, tmpShoulder);
      const rawDist = tmpDiff.length();
      const d = clamp(rawDist, Math.abs(WING_L1 - WING_L2) + 0.02, WING_L1 + WING_L2 - 0.005);
      if (rawDist > 1e-6) tmpDir.copy(tmpDiff).divideScalar(rawDist);
      else tmpDir.set(0, 0, -1);

      // Sportbike elbow-out & slightly downward pole vector
      tmpPole.normalize();
      tmpOrtho.copy(tmpPole).addScaledVector(tmpDir, -tmpPole.dot(tmpDir));
      if (tmpOrtho.lengthSq() < 1e-6) tmpOrtho.set(w.side, 0, 0);
      else tmpOrtho.normalize();

      const cosA = clamp((WING_L1 * WING_L1 + d * d - WING_L2 * WING_L2) / (2 * WING_L1 * d), -1, 1);
      const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
      tmpElbow.copy(tmpShoulder)
        .addScaledVector(tmpDir, WING_L1 * cosA)
        .addScaledVector(tmpOrtho, WING_L1 * sinA);

      // Orient upper wing S -> E
      w.upperGroup.position.copy(tmpShoulder);
      tmpMat.lookAt(tmpElbow, tmpShoulder, Y_AXIS);
      w.upperGroup.quaternion.setFromRotationMatrix(tmpMat);

      // Orient forearm wing E -> H
      w.forearmGroup.position.copy(tmpElbow);
      tmpMat.lookAt(tmpHand, tmpElbow, Y_AXIS);
      w.forearmGroup.quaternion.setFromRotationMatrix(tmpMat);

      if (firstPerson) {
        w.forearmGroup.scale.z = tmpElbow.distanceTo(tmpHand) / WING_L2;
      } else {
        w.gloveGroup.position.copy(tmpHand);
        w.gloveGroup.quaternion.copy(w.forearmGroup.quaternion);
      }
    }
  }

  // Subtle high-speed aerodynamic flutter on the pelican's golden-orange throat pouch with zero-GC smooth normals.
  function updatePouchFlutter(time, speedKmh, windVal) {
    const arr = pouchPosAttr.array;
    const normArr = pouchNormAttr.array;
    const speedFactor = smoothstep(55, 210, speedKmh);
    const flutterAmp = (0.004 + 0.011 * speedFactor + 0.0045 * windVal) * (0.25 + 0.75 * speedFactor);
    const freq = 22 + 28 * speedFactor;
    const ringVertCount = POUCH_RINGS * pouchStride;
    for (let v = 0; v < ringVertCount; v++) {
      const i = v * 3;
      const rx = pouchRestPos[i];
      const ry = pouchRestPos[i + 1];
      const rz = pouchRestPos[i + 2];
      const bellyMask = smoothstep(-0.02, -0.14, ry)
        * smoothstep(-0.455, -0.25, rz)
        * smoothstep(0.045, -0.05, rz);
      const wave = Math.sin(rz * 24 - time * freq) * Math.cos(rx * 18 + time * (freq * 0.73));
      arr[i] = rx + Math.sin(rz * 19 + time * (freq * 0.8)) * flutterAmp * 0.42 * bellyMask;
      arr[i + 1] = ry + wave * flutterAmp * bellyMask;
      arr[i + 2] = rz;
    }
    // Recompute seamless central-difference ring normals in-place (zero allocations, periodic across u-seam).
    for (let r = 0; r < POUCH_RINGS; r++) {
      const rPrev = r > 0 ? r - 1 : 0;
      const rNext = r < POUCH_RINGS - 1 ? r + 1 : POUCH_RINGS - 1;
      for (let c = 0; c <= POUCH_RAD_SEGS; c++) {
        const cWrap = c === POUCH_RAD_SEGS ? 0 : c;
        const cPrev = (cWrap + POUCH_RAD_SEGS - 1) % POUCH_RAD_SEGS;
        const cNext = (cWrap + 1) % POUCH_RAD_SEGS;

        const u0 = (r * pouchStride + cPrev) * 3;
        const u1 = (r * pouchStride + cNext) * 3;
        const v0 = (rPrev * pouchStride + cWrap) * 3;
        const v1 = (rNext * pouchStride + cWrap) * 3;

        const dux = arr[u1] - arr[u0];
        const duy = arr[u1 + 1] - arr[u0 + 1];
        const duz = arr[u1 + 2] - arr[u0 + 2];

        const dvx = arr[v1] - arr[v0];
        const dvy = arr[v1 + 1] - arr[v0 + 1];
        const dvz = arr[v1 + 2] - arr[v0 + 2];

        // Pouch rings advance along -Z while theta runs CCW around +Z, so dV x dU points strictly outward.
        const nx = dvy * duz - dvz * duy;
        const ny = dvz * dux - dvx * duz;
        const nz = dvx * duy - dvy * dux;
        const nl = Math.hypot(nx, ny, nz);
        const dst = (r * pouchStride + c) * 3;
        if (nl > 1e-8) {
          normArr[dst] = nx / nl;
          normArr[dst + 1] = ny / nl;
          normArr[dst + 2] = nz / nl;
        }
      }
    }
    pouchPosAttr.needsUpdate = true;
    pouchNormAttr.needsUpdate = true;
  }

  // Update 6 translucent 3D aerodynamic airflow ribbons (>160 km/h or Overload airflow thrust) in-place.
  function updateAirflowStreaks(time, speedKmh, latSlip) {
    const thrust = u.uOverloadThrust.value;
    const thrustPulse = u.uOverloadThrustPulse.value;
    const speedStr = smoothstep(158, 205, speedKmh);
    const strength = Math.max(speedStr, clamp(thrust * .75 + thrustPulse * .55, 0, 1));
    const rush = smoothstep(160, 220, speedKmh);
    const phantom = smoothstep(310, 350, speedKmh);
    matAirflow.uniforms.uAirStrength.value = strength * (1 + .26 * rush + .65 * phantom) + thrustPulse * .55;
    airflowMesh.visible = strength > 0.003;
    if (!airflowMesh.visible) return;

    const headY = headGroup.position.y + 0.08;
    const headZ = headGroup.position.z + 0.04;
    const ribbonLen = lerp(1.55, 2.75, strength) + .48 * rush + 1.42 * phantom + thrust * 1.15 + thrustPulse * .95;

    for (let s = 0; s < STREAK_COUNT; s++) {
      const side = (s % 2 === 0) ? -1 : 1;
      const pair = Math.floor(s / 2);
      let ox, oy, oz, width;
      if (pair === 0) { // Helmet aero trails
        ox = side * 0.165; oy = headY; oz = headZ; width = 0.017;
      } else if (pair === 1) { // Fairing winglet tip vortices
        ox = side * 0.355; oy = 0.69; oz = -0.62; width = 0.022;
      } else { // Rear tail cowl aero trails
        ox = side * 0.145; oy = 1.03; oz = 0.94; width = 0.018;
      }
      const flare = pair === 0 ? 0 : rush;
      width *= 1 + .28 * flare;
      const base = s * streakVertsPerRibbon;
      for (let i = 0; i <= STREAK_SEGS; i++) {
        const t = i / STREAK_SEGS;
        const ripple = Math.sin(t * (7.5 + 3 * flare) - time * 29 + s * 1.3) * 0.035 * t;
        const cx = ox + side * (.06 + .18 * flare) * t - latSlip * 0.16 * t * t + ripple;
        const cy = oy + (pair === 0 ? -0.06 * t : 0.04 * t) + Math.cos(t * 6 - time * 22 + s) * 0.022 * t;
        const cz = oz + t * ribbonLen;
        const hw = width * (1 - t * 0.45);
        const v0 = (base + i * 2) * 3;
        const v1 = v0 + 3;
        streakPos[v0] = cx; streakPos[v0 + 1] = cy - hw; streakPos[v0 + 2] = cz;
        streakPos[v1] = cx; streakPos[v1 + 1] = cy + hw; streakPos[v1 + 2] = cz;
      }
    }
    streakPosAttr.needsUpdate = true;
  }

  // Update wet road water spray / blizzard snow powder wake pool (fxGround).
  function updateSprayPool(dt, speedKmh, latSlip, weatherState) {
    const exposure = 1 - u.uShelter.value;
    const wet = (weatherState?.wet ?? 0) * exposure;
    const snow = (weatherState?.snowCover ?? 0) * exposure;
    const windVal = weatherState?.wind ?? 0;
    const surface = Math.max(wet, snow);
    const active = speedKmh > 18 && surface > 0.15;
    const snowRatio = snow > 0.12 ? clamp(snow / Math.max(0.01, snow + wet * 0.8), 0, 1) : 0;

    if (active && dt > 0) {
      const rate = lerp(22, 165, clamp((speedKmh - 18) / 202, 0, 1)) * clamp(surface, 0.2, 1);
      spraySpawnAcc = Math.min(spraySpawnAcc + rate * dt, 16);
      const speedMps = Math.min(120, speedKmh / 3.6);
      while (spraySpawnAcc >= 1) {
        spraySpawnAcc -= 1;
        const idx = sprayCursor;
        sprayCursor = (sprayCursor + 1) % SPRAY_COUNT;
        const rear = rand() < 0.74;
        const sideJitter = (rand() - 0.5) * (rear ? 0.22 : 0.15);
        spX[idx] = sideJitter;
        spY[idx] = 0.03 + rand() * 0.05;
        spZ[idx] = (rear ? REAR_AXLE_Z + 0.08 : FRONT_AXLE_Z + 0.10) + (rand() - 0.5) * 0.12;
        spVx[idx] = sideJitter * 3.8 + (rand() - 0.5) * 0.9 - latSlip * 0.75 + windVal * 1.1;
        spVy[idx] = (rear ? 1.15 : 0.65) + rand() * (rear ? 1.85 : 0.95) * clamp(speedKmh / 140, 0.4, 1.3);
        spVz[idx] = 2.6 + speedMps * (rear ? 0.26 : 0.22) * (0.75 + rand() * 0.5);
        spAge[idx] = 0;
        spLife[idx] = 0.26 + rand() * 0.34;
        spSize[idx] = (rear ? 0.13 : 0.09) + rand() * 0.14;
        spSnow[idx] = snowRatio;
      }
    }

    let anyAlive = false;
    for (let i = 0; i < SPRAY_COUNT; i++) {
      let alpha = 0;
      let sz = 0;
      if (spLife[i] > 0 && spAge[i] < spLife[i]) {
        if (dt > 0) {
          spAge[i] += dt;
          spVy[i] -= 4.2 * dt;
          spVx[i] *= Math.max(0, 1 - 1.8 * dt);
          spX[i] += spVx[i] * dt;
          spY[i] = Math.max(0.02, spY[i] + spVy[i] * dt);
          spZ[i] += spVz[i] * dt;
        }
        const t = clamp(spAge[i] / spLife[i], 0, 1);
        if (t < 1) {
          anyAlive = true;
          alpha = Math.sin(t * Math.PI) * (1 - t * 0.35);
          sz = spSize[i] * (0.75 + 2.25 * t);
        }
      }
      const v = i * 4;
      for (let k = 0; k < 4; k++) {
        const p3 = (v + k) * 3;
        sprayQuadPos[p3] = spX[i];
        sprayQuadPos[p3 + 1] = spY[i];
        sprayQuadPos[p3 + 2] = spZ[i];
        sprayMeta[p3] = sz;
        sprayMeta[p3 + 1] = alpha * exposure;
        sprayMeta[p3 + 2] = spSnow[i];
      }
    }
    sprayMesh.visible = anyAlive;
    if (anyAlive || active) {
      sprayPosAttr.needsUpdate = true;
      sprayMetaAttr.needsUpdate = true;
    }
  }

  // Keep the original ring budget below 240 km/h.
  function updateSparksPool(dt, time, speedKmh, latSlip) {
    const capacity = speedKmh > 240 ? SPARK_COUNT : 180;
    sparkCursor %= capacity;
    sparkGeo.setDrawRange(0, capacity * 6);
    if (speedKmh > 200) sparkMode = 'continuous';
    else if (speedKmh > 160) sparkMode = 'burst';
    else sparkMode = 'off';

    const speedMps = Math.min(115, speedKmh / 3.6);

    if (sparkMode !== 'off' && dt > 0) {
      if (sparkMode === 'burst') {
        // Dramatic intermittent golden bursts from rear tire contact patch (160–200 km/h)
        const burstWave = Math.sin(time * 8.4) * Math.sin(time * 3.1 + 0.7);
        const burstOn = burstWave > 0.12 || Math.abs(latSlip) > 0.35;
        if (burstOn) {
          const rate = lerp(95, 220, clamp((speedKmh - 160) / 40, 0, 1));
          sparkSpawnAcc = Math.min(sparkSpawnAcc + rate * dt, 18);
          while (sparkSpawnAcc >= 1) {
            sparkSpawnAcc -= 1;
            const idx = sparkCursor;
            sparkCursor = (sparkCursor + 1) % capacity;
            skX[idx] = (rand() - 0.5) * 0.16;
            skY[idx] = 0.025 + rand() * 0.04;
            skZ[idx] = REAR_AXLE_Z + 0.06 + (rand() - 0.5) * 0.14;
            skVx[idx] = (rand() - 0.5) * 2.4 - latSlip * 0.9;
            skVy[idx] = 1.2 + rand() * 3.4;
            skVz[idx] = 7.5 + speedMps * 0.28 + rand() * 5.5;
            skAge[idx] = 0;
            skLife[idx] = 0.16 + rand() * 0.24;
            skWidth[idx] = 0.0085 + rand() * 0.0085;
            skStreak[idx] = 0.032 + rand() * 0.028;
          }
        }
      } else {
        // >200 km/h: 4 rotating emitters (front rim, front tire edge, rear rim, rear tire edge) 360° golden spark halo!
        const spray = smoothstep(200, 220, speedKmh);
        const rate = lerp(445, 740, spray) + 625 * smoothstep(240, 335, speedKmh);
        sparkSpawnAcc = Math.min(sparkSpawnAcc + rate * dt, 24);
        while (sparkSpawnAcc >= 1) {
          sparkSpawnAcc -= 1;
          const idx = sparkCursor;
          sparkCursor = (sparkCursor + 1) % capacity;
          const emitter = idx & 3; // 0: front rim, 1: front tire, 2: rear rim, 3: rear tire
          const isFront = emitter < 2;
          const isRim = (emitter & 1) === 0;
          const axleZ = isFront ? FRONT_AXLE_Z : REAR_AXLE_Z;
          const rad = isRim ? 0.228 : WHEEL_RADIUS + 0.006;
          // 4 staggered rotating phases spinning around the wheel circumference for full 360° spark ring
          const phi = wheelSpinRad * 1.15 + emitter * (Math.PI * 0.5) + (rand() - 0.5) * 0.85;
          const sideSign = rand() < 0.5 ? -1 : 1;
          const latWidth = isFront ? (isRim ? 0.072 : 0.078) : (isRim ? 0.105 : 0.118);

          skX[idx] = sideSign * (latWidth * (0.72 + rand() * 0.35));
          skY[idx] = WHEEL_RADIUS + Math.sin(phi) * rad;
          skZ[idx] = axleZ + Math.cos(phi) * rad;

          // Tangential launch velocity + centrifugal flair + backward slipstream arc
          const tanSpeed = 5.4 + rand() * 4.2;
          const radKick = 1.1 + rand() * 1.4;
          const tanY = Math.cos(phi) * tanSpeed + Math.sin(phi) * radKick;
          const tanZ = -Math.sin(phi) * tanSpeed + Math.cos(phi) * radKick;

          skVx[idx] = sideSign * (0.65 + rand() * 1.35) * (1 + .46 * spray) - latSlip * 0.8;
          skVy[idx] = tanY * (1 + .14 * spray);
          skVz[idx] = tanZ + 6.5 + speedMps * (0.15 + .05 * spray);
          skAge[idx] = 0;
          skLife[idx] = 0.11 + rand() * 0.17;
          skWidth[idx] = 0.009 + rand() * 0.0095;
          skStreak[idx] = (0.026 + rand() * 0.024) * (1 + .18 * spray);
        }
      }
    }

    let anyAlive = false;
    for (let i = 0; i < SPARK_COUNT; i++) {
      let heat = 0;
      let width = 0;
      let hx = 0, hy = 0, hz = 0, tx = 0, ty = 0, tz = 0;
      if (skLife[i] > 0 && skAge[i] < skLife[i]) {
        if (dt > 0) {
          skAge[i] += dt;
          skVy[i] -= 11.5 * dt;
          skVz[i] += 18.0 * dt; // Aerodynamic slipstream sweeps ring sparks gracefully rearward
          skX[i] += skVx[i] * dt;
          skY[i] += skVy[i] * dt;
          skZ[i] += skVz[i] * dt;
          if (skY[i] < 0.018) {
            skY[i] = 0.018;
            skVy[i] = Math.abs(skVy[i]) * 0.45;
          }
        }
        const t = clamp(skAge[i] / skLife[i], 0, 1);
        if (t < 1) {
          anyAlive = true;
          heat = (1 - t) * (1 - t * 0.35);
          width = skWidth[i] * (0.65 + 0.55 * (1 - t));
          hx = skX[i]; hy = skY[i]; hz = skZ[i];
          const dtStreak = skStreak[i];
          tx = hx - skVx[i] * dtStreak;
          ty = Math.max(0.01, hy - skVy[i] * dtStreak);
          tz = hz - skVz[i] * dtStreak;
        }
      }
      const v = i * 4;
      for (let k = 0; k < 4; k++) {
        const p3 = (v + k) * 3;
        const p2 = (v + k) * 2;
        sparkHeadArr[p3] = hx; sparkHeadArr[p3 + 1] = hy; sparkHeadArr[p3 + 2] = hz;
        sparkTailArr[p3] = tx; sparkTailArr[p3 + 1] = ty; sparkTailArr[p3 + 2] = tz;
        sparkMetaArr[p2] = width;
        sparkMetaArr[p2 + 1] = heat;
      }
    }
    sparksMesh.visible = anyAlive;
    if (anyAlive || sparkMode !== 'off') {
      sparkHeadAttr.needsUpdate = true;
      sparkTailAttr.needsUpdate = true;
      sparkMetaAttr.needsUpdate = true;
    }
  }

  // Update smart 4-mode headlight/fog-light system & volumetric cones.
  function updateHeadlights(dt, weatherState) {
    let mode = weatherState?.headlight || 'daytime';
    if (u.uShelter.value > .25) {
      if (mode === 'daytime') mode = 'low';
      else if (mode === 'fog') mode = 'low-fog';
    }
    headlightMode = mode;

    let targetMain = 0;
    let targetHigh = 0;
    let targetFog = 0;
    if (mode === 'low') {
      targetMain = 0.78;
    } else if (mode === 'high') {
      targetMain = 1.25;
      targetHigh = 1.0;
    } else if (mode === 'fog') {
      targetMain = 0.18;
      targetFog = 1.15;
    } else if (mode === 'fog-low' || mode === 'low-fog') {
      targetMain = 0.72;
      targetFog = 1.05;
    }

    const alpha = dt > 0 ? 1 - Math.exp(-dt * 7.5) : 1;
    mainBeamLevel = lerp(mainBeamLevel, targetMain, alpha);
    highBeamMix = lerp(highBeamMix, targetHigh, alpha);
    fogBeamLevel = lerp(fogBeamLevel, targetFog, alpha);

    // Opaque headlamp & fog lamp lenses
    matHeadLamp.uniforms.uGlow.value = 0.35 + mainBeamLevel * 3.1;
    matFogLamp.uniforms.uGlow.value = 0.12 + fogBeamLevel * 3.4;

    // Volumetric main headlight cones (scale & pitch adjust seamlessly between low and high beam!)
    const mainActive = mainBeamLevel > 0.02;
    matMainBeam.uniforms.uIntensity.value = mainBeamLevel;
    const lenScale = lerp(0.88, 1.65, highBeamMix);
    const pitchAngle = lerp(-0.095, -0.025, highBeamMix);
    for (let i = 0; i < mainBeamMeshes.length; i++) {
      const m = mainBeamMeshes[i];
      m.visible = mainActive;
      m.scale.set(lerp(0.95, 1.25, highBeamMix), lerp(0.85, 1.15, highBeamMix), lenScale);
      m.rotation.x = pitchAngle;
    }

    // Volumetric low amber fog lamp cones
    const fogActive = fogBeamLevel > 0.02;
    matFogBeam.uniforms.uIntensity.value = fogBeamLevel;
    for (let i = 0; i < fogBeamMeshes.length; i++) {
      fogBeamMeshes[i].visible = fogActive;
    }

    // Road illumination pools in fxGround
    matRoadHeadSpot.uniforms.uIntensity.value = mainBeamLevel * 0.44;
    roadHeadSpot.visible = mainActive;
    roadHeadSpot.position.z = lerp(-7.8, -13.5, highBeamMix);
    roadHeadSpot.scale.set(lerp(4.8, 6.8, highBeamMix), 1, lerp(12.5, 22.0, highBeamMix));

    matRoadFogSpot.uniforms.uIntensity.value = fogBeamLevel * 0.56;
    roadFogSpot.visible = fogActive;
  }

  // Update exhaust ghostfire flames, wheel/chassis neon breathing & brake light surge.
  function updateLightsAndFlames(time, speedKmh, braking, weatherState) {
    const speedNorm = clamp(speedKmh / 220, 0, 1);
    const od = clamp((speedKmh - 220) / 130, 0, 1);
    const ion = smoothstep(220, 270, speedKmh);
    const vaporScale = smoothstep(260, 350, speedKmh);
    const burn = u.uOverload.value, pulseLeft = u.uOverloadPulse.value;
    const thrust = u.uOverloadThrust.value, thrustPulse = u.uOverloadThrustPulse.value;
    const lit = burn > .001;
    const ringLeft = Math.max(pulseLeft, thrustPulse);
    const classic = pelicanHead.visible;
    vapor.visible = classic && !firstPerson && speedKmh > 260 && burn < .999;
    cyclone.visible = embers.visible = classic && lit && !firstPerson;
    shock.visible = classic && ringLeft > .001 && !firstPerson;
    shock.position.set(0, .89, .94 + (1 - ringLeft) * (pulseLeft >= thrustPulse ? 1.15 : 1.45));
    shock.scale.setScalar(.32 + (1 - ringLeft) * (pulseLeft >= thrustPulse ? 2.22 : 1.75));
    matRotor.uniforms.uGlow.value = 3.6 * u.uOverloadBrake.value * burn;
    scorch.visible = lit;
    const trailLength = .9 + 2.9 * speedNorm + 1.55 * od;
    scorch.scale.set(1.24, 1, trailLength);
    scorch.position.set(0, .052, REAR_AXLE_Z + .5 * trailLength);
    const span = .86 + .46 * vaporScale + .026 * Math.sin(time * 23);
    vapor.scale.set(span, span, 1 + .33 * vaporScale);
    const turbo = smoothstep(155, 212, speedKmh);
    const wet = weatherState?.wet ?? 0;
    const lamps = Math.max(weatherState?.lamps ?? 0.5, .92 * u.uShelter.value);
    const day = clamp(weatherState?.day ?? u.uDay?.value ?? 0, 0, 1) * (1 - u.uShelter.value);

    // Ghostfire wheel rim & chassis underglow neon pulse accelerates with speed!
    const neonFreq = 3.2 + speedNorm * 14.0;
    const neonWave = 0.85 + 0.15 * Math.sin(time * neonFreq) + ion * (.26 + .10 * Math.sin(time * 31));
    const nightBoost = 0.72 + 0.48 * lamps + 0.22 * wet;
    const dayGroundAtten = lerp(1.0, 0.25, day);
    matNeonRim.uniforms.uGlow.value = (2.1 + 2.5 * speedNorm + 0.9 * turbo) * neonWave * nightBoost;
    matNeonChassis.uniforms.uGlow.value = (1.7 + 1.8 * speedNorm) * neonWave * nightBoost;
    matUnderglowPool.uniforms.uIntensity.value = (0.34 + 0.34 * speedNorm + 0.24 * lamps) * neonWave * dayGroundAtten + burn * .46;
    matUnderglowPool.uniforms.uColor.value.lerpColors(violetPool, cyanPool, .5 + .5 * Math.sin(time * 10)).lerp(jadePool, 1 - ion).lerp(emberPool, burn);

    // Taillight glows steady coral-red and rockets into intense HDR brake flare when braking!
    matTailLight.uniforms.uGlow.value = braking ? 7.8 : (2.1 + 1.1 * lamps + 0.6 * turbo);

    // Street jets are animated independently in the kit's FX material.
    if (!classic) return;
    const cruise = clamp(speedKmh / 160, 0, 1);
    const spool = smoothstep(146, 172, speedKmh);
    const rush = smoothstep(160, 220, speedKmh);
    const pulse = lerp(.90 + .14 * Math.sin(time * 21),
      .96 + .13 * Math.sin(time * 32) + .055 * Math.sin(time * 47), spool);
    // Keep the brightness pulse, but damp its axial travel at full boost (peak 3.26 m).
    const flameLen = (lerp(.18, .52, cruise) + spool * 1.14 + rush * 1.06 + .14 * ion + .34 * od)
      * lerp(pulse, .96, .68 * od) * (1 + thrustPulse * .34 + thrust * .14);
    const flameRad = lerp(.75, 1.46, turbo) + .24 * ion + .21 * od;
    const flameIntensity = (lerp(.28, .62, cruise) + .44 * spool + .68 * rush) * (1 + rush * (pulse - .96) * .63);

    for (let i = 0; i < flameEntries.length; i++) {
      const f = flameEntries[i];
      f.mesh.scale.set(flameRad, flameRad, Math.max(0.08, flameLen));
      f.mat.uniforms.uTurbo.value = turbo;
      f.mat.uniforms.uIntensity.value = flameIntensity * (1 - burn * .88);
      f.burner.visible = lit;
      if (lit) {
        const radius = 1.55 + .55 * burn + .4 * pulseLeft;
        const plume = 1.15 + 1.14 * speedNorm + .54 * od + .31 * pulseLeft;
        f.burner.scale.set(radius, radius, plume * (1 - .47 * u.uOverloadBrake.value));
      }
    }
  }

  // =========================================================================
  // 5. PUBLIC API: setPose, update, recenter, getState, dispose
  // =========================================================================

  let liveryId = 'emerald', helmetSkinId = 'classic';
  let activeFlameTheme = null;
  let currentLivery = null;
  let currentEquipped = false;
  const dash = matDashScreen.uniforms;
  let streetKit = null;
  const pelicanHead = new T.Group();
  pelicanHead.add(...headGroup.children);
  headGroup.add(pelicanHead);

  const tmpOuter = new T.Color(), tmpTurbo = new T.Color();
  function boostSaturation(col, strip, scale) {
    const lo = Math.min(col.r, col.g, col.b);
    col.setRGB(
      Math.max(0.015, col.r - lo * strip),
      Math.max(0.015, col.g - lo * strip),
      Math.max(0.015, col.b - lo * strip)
    );
    const peak = Math.max(col.r, col.g, col.b, 0.001);
    col.multiplyScalar(scale / peak);
  }

  function applyFlameColors() {
    const equipped = currentEquipped;
    const paint = equipped ? LAOSJI : currentLivery;
    const stock = !paint || paint.id === 'emerald';
    const custom = activeFlameTheme && activeFlameTheme.outer && activeFlameTheme.turbo ? activeFlameTheme : null;
    for (let i = 0; i < flameEntries.length; i++) {
      const entry = flameEntries[i];
      entry.mesh.visible = !equipped;
      entry.burner.visible = !equipped && u.uOverload.value > .001;
      if (equipped) continue;
      const { uFlameOuter, uFlameTurbo, uFlameTintCore } = entry.mat.uniforms;
      if (custom) {
        tmpOuter.set(custom.outer);
        tmpTurbo.set(custom.turbo).lerp(tmpOuter, 0.64);
        boostSaturation(tmpOuter, 0.78, 1.55);
        boostSaturation(tmpTurbo, 0.68, 2.25);
        uFlameOuter.value.copy(tmpOuter);
        uFlameTurbo.value.copy(tmpTurbo);
        uFlameTintCore.value = 1;
      } else if (stock) {
        // Factory plasma was authored directly in linear HDR rather than sRGB.
        uFlameOuter.value.setRGB(.04, 1.35, 1.15);
        uFlameTurbo.value.setRGB(.12, 2.45, 2.15);
        uFlameTintCore.value = 0;
      } else {
        uFlameOuter.value.set(paint.flameOuter).multiplyScalar(1.35);
        uFlameTurbo.value.set(paint.flameTurbo).multiplyScalar(2.45);
        uFlameTintCore.value = 0;
      }
    }
  }

  function setFlameTheme(theme) {
    activeFlameTheme = theme && theme.outer && theme.turbo ? theme : null;
    applyFlameColors();
  }

  function setCustomization(base, skin, equipped) {
    if (equipped && !streetKit) {
      streetKit = createStreetKit({ u, headGroup, bodyGroup, torsoGroup, leanPivot, fxBody, outlets: flameEntries, cel,
        addMesh, createLoftGeometry, createTaperedTube, bakeStaticSubtree });
    }
    streetKit?.setVisible(equipped);
    boots.visible = pelicanHead.visible = tailTuftGroup.visible = gogglesFX.visible = !equipped;
    currentLivery = base;
    currentEquipped = !!equipped;
    liveryId = base.id;
    helmetSkinId = skin.id;
    const paint = equipped ? LAOSJI : base;
    const stock = paint.id === 'emerald';
    matFairing.uniforms.uBase.value.set(paint.fairing);
    matTank.uniforms.uBase.value.set(paint.tank);
    matBikeAccent.uniforms.uBase.value.set(paint.accent);
    matRim.uniforms.uBase.value.set(paint.rim);
    matNeonRim.uniforms.uBase.value.set(paint.neonBase);
    matNeonRim.uniforms.uEmission.value.set(stock ? '#30ffe2' : paint.neon);
    matNeonChassis.uniforms.uBase.value.set(stock ? '#88ffee' : paint.neonBase);
    matNeonChassis.uniforms.uEmission.value.set(paint.neon);
    dash.uPrimary.value.set(paint.neon);
    dash.uSecondary.value.set(paint.accent);
    matWindshield.uniforms.uTint.value.set(paint.windshieldTint);
    matWindshield.uniforms.uEdge.value.set(paint.windshieldEdge);
    matVest.uniforms.uBase.value.set(paint.vest);
    matLegs.uniforms.uBase.value.set(paint.legs);
    matGloveAccent.uniforms.uBase.value.set(paint.glove);
    matRiderTrim.uniforms.uBase.value.set(paint.accent);
    jadePool.set(paint.neon);
    applyFlameColors();
    matHelmet.uniforms.uBase.value.set(skin.shell);
    matHelmetTrim.uniforms.uBase.value.set(skin.trim);
    matHelmetGlow.uniforms.uBase.value.set(skin.edge);
    matHelmetGlow.uniforms.uEmission.value.set(skin.goggles);
    matGoggles.uniforms.uTint.value.set(skin.goggles);
    matGoggles.uniforms.uEdge.value.set(skin.edge);
    matScarf.uniforms.uBase.value.set(equipped ? LAOSJI.scarf : skin.scarf);
    for (let i = 0; i < addonKeys.length; i++) {
      const key = addonKeys[i];
      addonGroups[key].visible = key === skin.addon;
    }
  }

  function setVisible(visible, garageOpen = false) {
    root.visible = fxGround.visible = fxBody.visible = visible;
    fxHead.visible = visible && !firstPerson;
    const showDraft = visible && !garageOpen && !firstPerson &&
      (u.uDraftCharge.value > .01 || u.uSlingshotPulse.value > .01);
    for (let i = 0; i < draftRibbons.length; i++) draftRibbons[i].visible = showDraft;
  }

  function setFirstPerson(enabled) {
    firstPerson = !!enabled;
    bodyGroup.visible = standardLevers.visible = !enabled;
    fxHead.visible = root.visible && !enabled;
    for (let i = 0; i < wings.length; i++) {
      const w = wings[i];
      w.gloveGroup.visible = !enabled;
      w.gauntlet.visible = gripTargets[i].visible = firstPerson;
      w.forearmGroup.scale.z = 1;
      // Use the exact sleeve midpoint in close-up and the original IK mark outside.
      if (enabled) gripTargets[i].position.set(w.side * .280, .003, .059);
      else gripTargets[i].position.set(w.side * .285, .004, .062);
    }
    // The first two ribbons trail the helmet; the remaining four belong to the bike.
    const start = enabled ? 2 * STREAK_SEGS * 6 : 0;
    streakGeo.setDrawRange(start, streakIdx.length - start);
    risers.visible = !!enabled;
    // Lift the clip-ons clear of the tank without moving the steering axis or wheel.
    cockpit.position.set(0, enabled ? .115 : 0, 0);
    fpWindshieldFrame.visible = firstPerson;
    if (enabled) {
      dashGroup.position.set(0, 1.105, -.466);
      dashGroup.rotation.x = -.28;
      windshieldGroup.position.copy(glassOffset);
      windshieldGroup.scale.copy(glassScale);
    } else {
      dashGroup.position.set(0, 1.007, -.545);
      dashGroup.rotation.x = -.36;
      windshieldGroup.position.set(0, 0, 0);
      windshieldGroup.scale.set(1, 1, 1);
    }
    updateWingsIK();
    syncFXMatrices();
  }

  function setPose(pos, tangent, right, up, roll = 0, steerAngle = 0, airPitch = 0) {
    currentRoll = Number.isFinite(roll) ? roll : 0;
    currentSteer = Number.isFinite(steerAngle) ? clamp(steerAngle, -0.32, 0.32) : 0;

    root.position.copy(pos);
    basisMat.makeBasis(right, up, tmpBack.copy(tangent).negate());
    root.quaternion.setFromRotationMatrix(basisMat);

    // Lean around ground contact patch (y = 0) -> tires stay flush on deck with zero floating/sinking!
    leanPivot.rotation.z = currentRoll;
    leanPivot.rotation.x = Number.isFinite(airPitch) ? clamp(airPitch, -.32, .32) : 0;
    steerTurn.rotation.y = currentSteer;

    updateWingsIK();
    syncFXMatrices();
  }

  function update(dt, time, speedKmh, laneVelocity = 0, braking = false, weatherState = null, throttling = false, telemetry = null) {
    const safeDt = Math.max(0, Number.isFinite(dt) ? dt : 0);
    const safeSpeed = clamp(Number.isFinite(speedKmh) ? speedKmh : 0, 0, 1200);
    const safeLat = Number.isFinite(laneVelocity) ? laneVelocity : 0;
    const windVal = weatherState?.wind ?? 0.2;
    lastSpeed = safeSpeed;
    const rpm = Number.isFinite(telemetry?.rpmNorm) ? telemetry.rpmNorm : .12 + safeSpeed / 250;
    const gear = Number.isFinite(telemetry?.gear) ? telemetry.gear : 1 + Math.floor(safeSpeed / 36);
    const stacks = Number.isFinite(telemetry?.overdriveStacks) ? telemetry.overdriveStacks : (safeSpeed - 220) / 10;
    const response = safeDt ? 1 - Math.exp(-safeDt * 18) : 1;
    dash.uKmh.value = safeSpeed;
    dash.uBrake.value = braking ? 1 : 0;
    dash.uRpmNorm.value = lerp(dash.uRpmNorm.value, clamp(rpm, 0, 1), response);
    dash.uGearNorm.value = clamp((gear - 1) / 6, 0, 1);
    dash.uOdStacks.value = lerp(dash.uOdStacks.value, clamp(stacks / 13, 0, 1), response);

    // 1. Wheel spin strictly matches road linear speed v / R
    if (safeDt > 0) {
      const omega = (safeSpeed / 3.6) / WHEEL_RADIUS;
      wheelSpinRad += omega * safeDt;
      scarfWavePhase += (3.2 + Math.min(450, safeSpeed) * 0.145 + windVal * 5.2) * safeDt;
      smoothLaneVel = lerp(smoothLaneVel, safeLat, 1 - Math.exp(-safeDt * 11));
    } else {
      smoothLaneVel = safeLat;
    }
    frontWheel.rotation.x = -wheelSpinRad;
    rearWheel.rotation.x = -wheelSpinRad;

    // 2. Stage 1 Metamorphosis (>80 km/h): smooth monotonic tuck into aerodynamic crouch
    tuck = smoothstep(80, 145, safeSpeed);

    // Torso pitches forward onto tank + subtle mechanical engine hum; tail feathers streamline back.
    const engineBuzz = Math.sin(time * (28 + Math.min(400, safeSpeed) * 0.22)) * 0.003;
    torsoGroup.rotation.x = lerp(-0.31, -0.94, tuck) + engineBuzz;
    torsoGroup.position.y = lerp(0.83, 0.805, tuck);
    torsoGroup.position.z = lerp(0.24, 0.18, tuck);
    tailTuftGroup.rotation.x = lerp(1.18, 1.86, tuck);

    // 3. Dynamic 3D cubic Bezier neck + head alignment + wind-fluttering throat pouch
    const lookYaw = clamp(-smoothLaneVel * 0.45, -0.55, 0.55);
    updateNeckGeometry(tuck, lookYaw);
    if (pelicanHead.visible) updatePouchFlutter(time, safeSpeed, windVal);
    else streetKit.update(time, tuck, firstPerson, safeSpeed, safeDt, throttling, braking);

    // 4. Dual coral-red silk scarf ribbons anchored cleanly on the rotated collar knot
    scarfCollarGroup.updateMatrix();
    tmpScarfAnchor.copy(SCARF_LONG_LOCAL).applyMatrix4(scarfCollarGroup.matrix);
    updateScarfRibbon(
      scarfTailLong,
      tmpScarfAnchor.x, tmpScarfAnchor.y + 0.014 * tuck, tmpScarfAnchor.z + 0.018 * tuck,
      1.38, 0.080, 0.0, safeSpeed, smoothLaneVel, windVal, 0.22, tuck, -0.055, 0.96
    );
    tmpScarfAnchor.copy(SCARF_SHORT_LOCAL).applyMatrix4(scarfCollarGroup.matrix);
    updateScarfRibbon(
      scarfTailShort,
      tmpScarfAnchor.x, tmpScarfAnchor.y + 0.022 * tuck, tmpScarfAnchor.z + 0.022 * tuck,
      0.88, 0.062, 1.85, safeSpeed, smoothLaneVel, windVal, 0.28, tuck, 0.055, -0.88
    );

    // 5. Articulate the controls before solving to the moving wrist sockets.
    if (safeDt > 0) {
      brakePull = lerp(brakePull, braking ? .145 : 0, response);
      throttleTwist = lerp(throttleTwist, throttling && !braking ? .19 : 0, response);
      wings[0].lever.rotation.y = brakePull;
      wings[1].palm.rotation.x = throttleTwist;
    }
    updateWingsIK();

    // 6. Smart headlights, dual ghostfire flames, airflow streaks, wet/snow wake & sparks
    updateHeadlights(safeDt, weatherState);
    updateLightsAndFlames(time, safeSpeed, !!braking, weatherState);
    updateAirflowStreaks(time, safeSpeed, smoothLaneVel);
    updateSprayPool(safeDt, safeSpeed, smoothLaneVel, weatherState);
    updateSparksPool(safeDt, time, safeSpeed, smoothLaneVel);

    // 7. Keep all FX anchors synchronized with opaque rig (especially head-locked goggles!)
    syncFXMatrices();
  }

  function recenter(delta) {
    root.position.sub(delta);
    syncFXMatrices();
  }

  function getState() {
    return {
      liveryId, helmetSkinId,
      tuck,
      sparkMode,
      headlightMode,
      wheelSpinRad,
      speedKmh: lastSpeed,
      roll: currentRoll,
      steerAngle: currentSteer
    };
  }

  function dispose() {
    streetKit?.dispose();
    plateTex.dispose();
    scene.remove(root);
    fxScene.remove(fxGround, fxBody, fxHead);
    const geos = new Set();
    const mats = new Set();
    for (const grp of [root, fxGround, fxBody, fxHead]) {
      grp.traverse(o => {
        if (o.isMesh) {
          if (o.geometry) geos.add(o.geometry);
          if (o.material) {
            if (Array.isArray(o.material)) o.material.forEach(m => mats.add(m));
            else mats.add(o.material);
          }
        }
      });
    }
    geos.forEach(g => g.dispose());
    mats.forEach(m => m.dispose());
  }

  // Initialize dynamic geometry once so frame 0 has valid finite vertices & normals.
  setFirstPerson(false);
  update(0, 0, 90, 0, false, null);

  return {
    root,
    fxGround,
    fxBody,
    fxHead,
    setFirstPerson,
    setCustomization,
    setFlameTheme,
    setPlateText,
    setVisible,
    setPose,
    update,
    recenter,
    getState,
    dispose
  };
}
