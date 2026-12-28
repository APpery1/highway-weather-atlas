import * as T from 'three';
import { createCelMRTMaterial } from '../graphics/mrtMaterials.js';
import { sampleLane } from '../world/trackMath.js';

export function createRoadworkSystem(scene, u) {
  const root = new T.Group(), trailer = new T.Group(), props = new T.Group();
  root.add(trailer, props);
  root.visible = false;
  scene.add(root);

  const geos = [], mats = [];
  const trackGeo = g => { geos.push(g); return g; };
  const cel = (color, id, spec = .18, emission = '#000000', strength = 0) => {
    const m = createCelMRTMaterial(u, { color, id, spec, emission, strength, protect: true, speedProtect: false, pulse: 0 });
    mats.push(m);
    return m;
  };

  const steel = cel('#2a3540', .14, .22);
  const panelBlack = cel('#161b22', .14, .08);
  const rubber = cel('#1b2128', .14, .06);
  const alloy = cel('#b6c2c6', .67, .55);
  const coneMat = cel('#ff6a18', .77, .20, '#ff5610', 1.35);
  const white = cel('#f0eadb', .77, .24, '#fff6dc', .85);
  const amberChevrons = [
    cel('#ffae24', .77, .18, '#ff9810', 11),
    cel('#ffae24', .77, .18, '#ff9810', 11),
    cel('#ffae24', .77, .18, '#ff9810', 11)
  ];
  const strobeA = cel('#ffba2e', .77, .24, '#ff9d12', 12);
  const strobeB = cel('#ffba2e', .77, .24, '#ff9d12', 12);

  const add = (parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    m.layers.enable(1);
    parent.add(m);
    return m;
  };

  // --- 1. Highway Arrow Board Trailer (centered inside closed lane, facing +Z toward oncoming player) ---
  const deckGeo = trackGeo(new T.BoxGeometry(1.96, .16, 1.68));
  const tongueGeo = trackGeo(new T.BoxGeometry(.14, .10, .82));
  const legGeo = trackGeo(new T.BoxGeometry(.09, .38, .09));
  const wheelGeo = trackGeo(new T.CylinderGeometry(.28, .28, .17, 14).rotateZ(Math.PI / 2));
  const hubGeo = trackGeo(new T.CylinderGeometry(.14, .14, .19, 12).rotateZ(Math.PI / 2));
  const fenderGeo = trackGeo(new T.BoxGeometry(.22, .06, .66));
  const mastGeo = trackGeo(new T.BoxGeometry(.10, .96, .10));
  const braceGeo = trackGeo(new T.BoxGeometry(1.06, .08, .08));
  const panelGeo = trackGeo(new T.BoxGeometry(2.20, 1.28, .16));
  const frameHGeo = trackGeo(new T.BoxGeometry(2.30, .065, .18));
  const frameVGeo = trackGeo(new T.BoxGeometry(.065, 1.28, .18));
  const bumperSegGeo = trackGeo(new T.BoxGeometry(.36, .14, .06));
  const chevArmGeo = trackGeo(new T.BoxGeometry(.46, .105, .036));
  const collarGeo = trackGeo(new T.CylinderGeometry(.12, .14, .08, 10));
  const domeGeo = trackGeo(new T.CylinderGeometry(.095, .11, .14, 12));

  // Chassis, stabilizer jacks, fenders, twin side wheels & rear reflective bumper
  add(trailer, deckGeo, steel, 0, .40, -.12);
  add(trailer, tongueGeo, steel, 0, .36, -1.28);
  for (const d of [-1, 1]) {
    add(trailer, wheelGeo, rubber, d * 1.07, .28, -.12);
    add(trailer, hubGeo, alloy, d * 1.07, .28, -.12);
    add(trailer, fenderGeo, steel, d * 1.07, .60, -.12);
    add(trailer, legGeo, steel, d * .82, .19, .58);
    add(trailer, mastGeo, steel, d * .52, .92, 0);
  }
  add(trailer, braceGeo, steel, 0, .86, 0);
  for (let i = 0; i < 5; i++) {
    add(trailer, bumperSegGeo, i & 1 ? white : coneMat, -.72 + i * .36, .40, .74);
  }
  // Matte-black display cabinet (2.20m x 1.28m at y = 1.75m) with orange safety border
  add(trailer, panelGeo, panelBlack, 0, 1.75, 0);
  add(trailer, frameHGeo, coneMat, 0, 2.41, 0);
  add(trailer, frameHGeo, coneMat, 0, 1.09, 0);
  for (const d of [-1, 1]) add(trailer, frameVGeo, coneMat, d * 1.12, 1.75, 0);

  // 3 bold glowing amber chevron arrows (>>> when rotZ=0, <<< when rotZ=PI; preserves outward winding)
  const arrowGroup = new T.Group();
  arrowGroup.position.set(0, 1.75, .098);
  trailer.add(arrowGroup);
  for (let i = 0; i < 3; i++) {
    const cx = -.56 + i * .56;
    add(arrowGroup, chevArmGeo, amberChevrons[i], cx, .154, 0, 0, 0, -.74);
    add(arrowGroup, chevArmGeo, amberChevrons[i], cx, -.154, 0, 0, 0, .74);
  }
  // 2 alternating top amber strobe domes
  add(trailer, collarGeo, steel, -.78, 2.47, 0);
  add(trailer, collarGeo, steel, .78, 2.47, 0);
  add(trailer, domeGeo, strobeA, -.78, 2.57, 0);
  add(trailer, domeGeo, strobeB, .78, 2.57, 0);

  // --- 2. 14 Reflective Traffic Cones (rubber square base + orange body + twin white collars) ---
  const coneBaseGeo = trackGeo(new T.BoxGeometry(.46, .065, .46));
  const coneBodyGeo = trackGeo(new T.CylinderGeometry(.055, .195, .76, 10));
  const collarTopGeo = trackGeo(new T.CylinderGeometry(.094, .126, .17, 10));
  const collarBotGeo = trackGeo(new T.CylinderGeometry(.146, .163, .09, 10));
  const cones = [];
  for (let i = 0; i < 14; i++) {
    const g = new T.Group();
    add(g, coneBaseGeo, rubber, 0, .0325, 0);
    add(g, coneBodyGeo, coneMat, 0, .44, 0);
    add(g, collarTopGeo, white, 0, .565, 0);
    add(g, collarBotGeo, white, 0, .325, 0);
    props.add(g);
    cones.push(g);
  }

  // --- 3. 3 A-Frame Striped Highway Barricades ---
  const aLegGeo = trackGeo(new T.BoxGeometry(.075, 1.02, .075));
  const aTieGeo = trackGeo(new T.BoxGeometry(.06, .06, .48));
  const barBackGeo = trackGeo(new T.BoxGeometry(1.94, .22, .04));
  const barTopSegGeo = trackGeo(new T.BoxGeometry(.40, .24, .072));
  const barLowSegGeo = trackGeo(new T.BoxGeometry(.36, .13, .056));
  const barCapGeo = trackGeo(new T.BoxGeometry(.10, .08, .08));
  const barricades = [];
  for (let i = 0; i < 3; i++) {
    const b = new T.Group();
    for (const d of [-1, 1]) {
      add(b, aLegGeo, steel, d * .82, .49, .14, -.28, 0, 0);
      add(b, aLegGeo, steel, d * .82, .49, -.14, .28, 0, 0);
      add(b, aTieGeo, steel, d * .82, .22, 0);
      add(b, barCapGeo, strobeA, d * .82, 1.03, 0);
    }
    add(b, barBackGeo, steel, 0, .78, .02);
    for (let s = 0; s < 5; s++) {
      const mat = s & 1 ? white : coneMat;
      add(b, barTopSegGeo, mat, -.80 + s * .40, .78, .08);
      add(b, barLowSegGeo, mat, -.72 + s * .36, .40, .17);
    }
    props.add(b);
    barricades.push(b);
  }

  const frame = sampleLane(0, 0), origin = u.uOriginOffset.value;
  const poseBasis = new T.Matrix4(), poseTangent = new T.Vector3();
  let activeCycle = -1;

  // Store props in absolute track coordinates; root.position applies -origin once without double-offset.
  function pose(obj, s, lane, lateralOffset = 0) {
    const p = sampleLane(s, lane, 0, frame);
    obj.position.copy(p.pos).addScaledVector(p.right, lateralOffset);
    poseTangent.copy(p.tangent).negate();
    poseBasis.makeBasis(p.right, p.up, poseTangent);
    obj.quaternion.setFromRotationMatrix(poseBasis);
  }

  function update(distanceS, state, time) {
    root.visible = !!state?.active;
    if (!state?.active) return;
    root.position.copy(origin).negate();
    if (activeCycle !== state.cycleIndex) {
      activeCycle = state.cycleIndex;
      const inward = state.lane === 0 ? 1 : -1;
      // Rotate chevrons by PI for lane 3 (<<<), 0 for lane 0 (>>>) with positive determinant.
      arrowGroup.rotation.z = state.lane === 0 ? 0 : Math.PI;
      pose(trailer, state.startS, state.lane, 0);
      // 4 diagonal merge taper cones sweeping from outer edge (-1.35) inward (+1.42) across [startS-18, startS-2].
      for (let i = 0; i < 4; i++) {
        const t = i / 3;
        pose(cones[i], state.startS - 18 + t * 16, state.lane, inward * (-1.35 + t * 2.77));
      }
      // 10 channelizing cones along inner lane divider edge (+1.42) across [startS+4, endS].
      const span = Math.max(1, state.endS - (state.startS + 4));
      for (let i = 0; i < 10; i++) {
        pose(cones[4 + i], state.startS + 4 + (i / 9) * span, state.lane, inward * 1.42);
      }
      // 3 A-frame striped barricades spaced cleanly inside the closed lane.
      const offsets = [24, 52, 78];
      for (let i = 0; i < 3; i++) {
        pose(barricades[i], state.startS + offsets[i], state.lane, 0);
      }
    }
    // Sequential directional chevron chase + alternating top amber strobe domes.
    const phase = Math.floor(time * 4.5) % 4;
    for (let i = 0; i < 3; i++) {
      amberChevrons[i].uniforms.uGlow.value = phase === 3 || i <= phase ? 12.5 : 2.2;
    }
    const alt = (Math.floor(time * 6.0) & 1) === 0;
    strobeA.uniforms.uGlow.value = alt ? 14.0 : 1.4;
    strobeB.uniforms.uGlow.value = alt ? 1.4 : 14.0;
  }

  function recenter() {
    root.position.copy(origin).negate();
  }

  function dispose() {
    scene.remove(root);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    for (let i = 0; i < mats.length; i++) mats[i].dispose();
  }

  return { update, recenter, dispose };
}
