import * as T from 'three';
import { fxDepth, mrtOutputs, precision, raw, uniform } from '../graphics/mrtMaterials.js';

// One hand-lettered sheet. The top half is a cut vinyl 5M tag, the lower half
// is a comic sound effect. Draw paths rather than relying on installed fonts.
function printSheet() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext('2d');
  const ink = '#211439', paper = '#fffce7', lemon = '#ffe518', pink = '#ff1271', mint = '#08f4ec';
  const stroke = (p, fill, edge, width) => {
    if (width) { c.lineWidth = width; c.strokeStyle = edge; c.stroke(p); }
    c.fillStyle = fill; c.fill(p, 'evenodd');
  };
  const blob = (x, y, r, color) => {
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fillStyle = color; c.fill();
  };
  const five = 'M319 109L545 88 513 162 365 173 350 212 470 188 498 231 450 367 231 401 271 318 392 305 407 259 279 278Z';
  const m = 'M554 102L628 79 657 197 765 64 847 54 751 339 653 364 715 207 613 314 595 202 554 354 464 375Z';
  const bam = `M113 172L311 112 349 144 324 219 283 238 326 266 288 356 75 401Z
    M181 209L253 182 245 209 177 234Z M166 286L242 262 232 298 158 316Z
    M291 362L442 104 534 99 543 337 463 364 462 305 414 311 386 362Z M435 253L462 188 462 249Z
    M566 351L593 115 664 76 687 195 757 66 831 56 798 331 700 374 750 202 652 315 636 220 634 340Z
    M854 98L964 73 886 252 819 264Z M806 286L884 277 867 343 786 353Z`;
  for (let row = 0; row < 2; row++) {
    c.save(); c.translate(0, row * 512);
    const splash = new Path2D('M47 343L183 247 71 130 256 172 208 43 396 132 482 34 517 92 755 54 934 86 880 232 990 290 805 324 853 417 633 368 559 440 518 389 237 416 123 452 171 349Z');
    c.lineJoin = 'round';
    stroke(splash, row ? lemon : mint, paper, 32);
    stroke(splash, row ? lemon : mint, ink, 14);
    c.save(); c.clip(splash);
    for (let i = 0; i < 32; i++) for (let j = 0; j < 18; j++) {
      blob(32*i + j%2*16, 28*j, 3 + (i+j)%7, row ? '#ef7230' : '#0e96c4');
    }
    c.restore();
    for (const [x,y,r] of [[68,235,21],[156,91,15],[99,388,17],[902,385,26],[954,174,17],[936,213,8]]) {
      blob(x,y,r+6,ink); blob(x,y,r,pink);
    }
    for (const [x,y,w] of [[233,461,15],[266,434,8],[440,464,11],[689,453,16],[745,417,8]]) {
      c.fillStyle = pink; c.fillRect(x-w,319,w*2,y-319); blob(x,y,w,pink);
    }
    const letters = new Path2D(row ? bam : five + m);
    c.save(); c.translate(-12,22); stroke(letters, pink, ink, 45); stroke(letters,pink,pink,20); c.restore();
    const shade = c.createLinearGradient(0,80,30,385);
    shade.addColorStop(0,paper); shade.addColorStop(.47,lemon); shade.addColorStop(.48,'#ffa80e'); shade.addColorStop(1,pink);
    stroke(letters, row ? paper : shade, ink, 29);
    c.lineJoin = 'bevel'; stroke(letters, row ? paper : shade, paper, 6);
    if (!row) {
      stroke(new Path2D('M111 282L198 190 180 252 253 228 134 359 165 279Z'),lemon,ink,13);
      stroke(new Path2D('M327 121L492 107 338 145 324 181Z M579 112L609 104 602 128 574 162Z M758 107L812 76 778 119Z'),paper);
    }
    stroke(new Path2D('M865 19L877 64 929 57 886 86 876 135 851 99 802 108 845 72Z'), paper, ink, 10);
    c.restore();
  }
  const sheet = new T.CanvasTexture(canvas);
  sheet.colorSpace = T.SRGBColorSpace;
  return sheet;
}

// Cut out the silhouette in the opaque pass so that the ink and speed masks
// belong to the sticker only where there is actually paint.
function vinyl(u, sheet) {
  return raw(precision + `
in vec3 position; in vec2 uv;
uniform mat4 modelViewMatrix,projectionMatrix;
out vec2 vUv;
void main(){
  vUv=vec2(uv.x,.5+.5*uv.y);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`, precision + mrtOutputs + `
uniform sampler2D tPrint;
uniform float uDay,uFlash,uShelter;
in vec2 vUv;
void main(){
  vec4 pixel=texture(tPrint,vUv);
  if(pixel.a<.42)discard;
  pc_fragColor=vec4(pixel.rgb*(.82+.48*uDay*(1.-uShelter)+.52*uFlash),1.);
  gAux=vec4(.94,0.,1.,1.);
}`, { ...u, tPrint: uniform(sheet) });
}

// Three transparent print strips: a short brush dab, a lightning arrow and a
// halftone burst. The left edge of every strip is the open end of the pipe.
function jetPrint() {
  const canvas = document.createElement('canvas');
  canvas.width = 768; canvas.height = 3 * 256;
  const c = canvas.getContext('2d');
  const ink = '#241238', pink = '#ff1269', mint = '#05faf2', yellow = '#ffdf0b';
  const strips = [
    'M0 94L202 64 448 36 365 83 718 69 491 129 608 148 279 162 368 203 0 157Z',
    'M0 101L271 50 217 93 488 76 436 25 741 118 453 228 498 163 293 184 335 145 0 156Z',
    'M0 105L217 60 182 98 344 74 295 31 459 64 531 17 535 73 681 44 619 96 745 130 602 156 645 212 521 179 460 235 421 183 269 210 321 162 0 155Z'
  ];
  const slash = (d, color, outline = 0) => {
    const path = new Path2D(d);
    if (outline) { c.lineWidth = outline; c.strokeStyle = ink; c.stroke(path); }
    c.fillStyle = color; c.fill(path);
  };
  c.lineJoin = 'round';
  strips.forEach((d, row) => {
    c.save(); c.translate(0, 256 * row);
    c.save(); c.translate(-13, 11); slash(d, mint, 16); c.restore();
    slash(d, pink, 13);
    if (row === 2) {
      c.save(); c.clip(new Path2D(d));
      for (let y = 0; y < 13; y++) for (let x = 0; x < 21; x++) {
        c.beginPath(); c.arc(287 + x*22 + y%2*11, y*20, 3 + x*.26, 0, Math.PI*2);
        c.fillStyle = ink; c.fill();
      }
      c.restore();
    }
    slash(row === 0 ? 'M0 107L267 78 207 103 483 97 272 134 302 153 0 146Z'
      : 'M0 113L363 86 326 114 537 101 506 68 663 122 493 177 528 140 236 157 284 129 0 146Z', yellow, 7);
    slash('M0 118L213 103 147 121 259 119 0 139Z', '#fffef0');
    if (row) {
      slash('M67 77L338 18 233 56Z M89 183L237 175 148 204Z', mint, 6);
      slash('M350 121L523 111 396 130Z', '#fffef0');
    }
    c.restore();
  });
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

// Sweep the centreline in nozzle space. Widen it perpendicular to its projected
// direction so the same stroke reads from both the chase and side cameras.
function paintJets(u, outlets) {
  const print = jetPrint(), geo = new T.PlaneGeometry(1, 1, 16, 1);
  const gas = uniform(0), brake = uniform(0);
  const meshes = outlets.map(({ mount, side }) => {
    const mat = raw(precision + `
in vec2 uv;
uniform mat4 modelViewMatrix, projectionMatrix;
uniform float uTime,uSpeedNorm,uOverload,uOverloadThrust,uOverloadPulse,uOverloadThrustPulse;
uniform float uSide,uGas,uBrake;
out vec2 vUv;
void main(){
  float boost=max(uOverload,uOverloadThrust)*(1.-uBrake);
  float kick=max(uOverloadPulse,uOverloadThrustPulse)*(1.-uBrake);
  float drive=max(uGas,smoothstep(.68,.96,uSpeedNorm)*.58)*(1.-uBrake);
  float beat=sin(uTime*22.+uSide*1.2)+.36*sin(uTime*39.);
  float reach=(.18+.41*uSpeedNorm+.88*drive+.68*boost+.24*kick)*(1.+.085*beat)*(1.-.72*uBrake);
  float width=.14+.13*uSpeedNorm+.15*drive+.32*boost+.14*kick;
  float t=uv.x;
  vec3 origin=modelViewMatrix[3].xyz;
  vec3 axis=mat3(modelViewMatrix)*vec3(uSide*.63,-.58,1.);
  vec2 projected=axis.xy*(-origin.z)+origin.xy*axis.z;
  // Limit projected length in the low camera: the near jet points almost
  // at the eye. Keep its tip at least 42% of the mouth's depth away.
  float depth=max(.1,-origin.z);
  float span=length(projected)*projectionMatrix[1][1]/depth;
  float limit=.72*depth/max(.01,span+.72*axis.z);
  reach=min(reach,min(limit,.58*depth/max(.01,axis.z)));
  width=min(width,.14+.30*reach);
  vec2 across=vec2(-projected.y,projected.x)/max(.001,length(projected));
  float sweep=t*smoothstep(0.,.30,t);
  vec3 p=origin+modelViewMatrix[2].xyz*(.017+reach*(t-sweep))+axis*reach*sweep;
  p.xy+=across*((uv.y-.5)*mix(.16,width,smoothstep(0.,.28,t))+.022*t*sin(12.*t-26.*uTime+uSide));
  gl_Position=projectionMatrix*vec4(p,1.);
  float row=boost>.24?2.:drive>.22?1.:0.;
  vUv=vec2(uv.x,1.-(row+uv.y)/3.);
}`, precision + fxDepth + `
in vec2 vUv;
uniform sampler2D tJet;
uniform float uOverload;
out vec4 result;
void main(){
  vec4 paint=texture(tJet,vUv);
  if(paint.a<.01)discard;
  float hot=smoothstep(.68,.95,paint.r)*smoothstep(.47,.85,paint.g);
  result=vec4(paint.rgb*(1.12+hot*(.9+uOverload)),paint.a*softVisibility(.014));
}`, { ...u, tJet:uniform(print), uSide:uniform(side), uGas:gas, uBrake:brake },
    { transparent:true, depthTest:false, depthWrite:false, side:T.DoubleSide, forceSinglePass:true });
    const mesh = new T.Mesh(geo, mat);
    mesh.frustumCulled = false; mesh.renderOrder = 8;
    mount.add(mesh);
    return mesh;
  });
  return {
    setVisible(on) {
      if (!on) gas.value = 0;
      for (const mesh of meshes) mesh.visible = on;
    },
    update(dt, throttling, braking) {
      brake.value = +braking;
      if (braking) gas.value = 0;
      else gas.value += (+throttling - gas.value) * (1 - Math.exp(-dt * (throttling ? 26 : 12)));
      return gas.value;
    },
    dispose() { print.dispose(); }
  };
}

// One draw for the paint flecks, star stamps, lightning and the ignition word.
// Quads face the viewer, but each origin is in bike space and tested against scene depth.
function sprayTrail(u, sheet) {
  const quad = new T.PlaneGeometry(1,1);
  const geo = new T.InstancedBufferGeometry().copy(quad);
  quad.dispose();
  geo.instanceCount = 39;
  const power = uniform(0);
  const mat = raw(precision + `
in vec3 position; in vec2 uv;
uniform mat4 modelViewMatrix,projectionMatrix;
uniform float uTime,uPower,uOverload,uOverloadPulse,uOverdrivePulse,uOverloadThrustPulse;
out vec2 vUv;
flat out float vShape,vFade,vHue;
void main(){
  float id=float(gl_InstanceID), side=mod(id,2.)*2.-1.;
  float rand=fract(id*.61803);
  float t=fract(id*.1137+uTime*(1.18+rand*.66));
  vec3 p=vec3(side*(.21+t*(.15+.52*rand)),.87+t*(rand-.36),.99+t*(.55+1.26*uPower));
  vShape=mod(floor(id*.5),5.);
  vHue=fract(id*.317);
  vFade=(1.-smoothstep(.54,1.,t))*smoothstep(0.,.11,t)*min(1.,uPower*1.7);
  vec2 size=vec2((.065+.14*step(2.5,vShape))*(.4+rand)*(.24+uPower+.23*uOverload));
  float angle=side*(t*.8+rand);
  if(gl_InstanceID==38){
    float pop=max(uOverdrivePulse,max(uOverloadPulse,uOverloadThrustPulse));
    vShape=5.; vFade=smoothstep(.01,.4,pop);
    size=vec2(1.12,.56)*(.79+.36*sin(3.14159*pop));
    p=vec3(-1.05,1.8-.42*pop,.44); angle=-.14;
  }
  vec4 eye=modelViewMatrix*vec4(p,1.);
  eye.xy+=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*(position.xy*size);
  gl_Position=projectionMatrix*eye;
  vUv=uv;
}`, precision + fxDepth + `
in vec2 vUv;
flat in float vShape,vFade,vHue;
uniform sampler2D tPrint;
out vec4 result;
void main(){
  if(vFade<=.001)discard;
  vec2 p=vUv*2.-1.;
  vec3 paint=vHue<.33?vec3(.012,1.8,1.6):vHue<.67?vec3(1.9,.01,.22):vec3(1.65,1.23,.02);
  float d=length(p);
  if(vShape==3.) d=abs(p.x)+abs(p.y)+2.8*abs(p.x*p.y);
  if(vShape==4.) d=max(abs(p.y),abs(p.x-.59*p.y+.23*sign(p.y))*2.5+abs(p.y));
  vec4 decal=vec4(mix(paint,vec3(.04,.008,.08),step(.72,d)),1.-smoothstep(.86,1.,d));
  if(vShape==5.)decal=texture(tPrint,vec2(vUv.x,.5*vUv.y));
  result=vec4(decal.rgb,decal.a*vFade*softVisibility(.08));
}`, { ...u, uPower:power, tPrint:uniform(sheet) }, { transparent:true, depthTest:false, depthWrite:false });
  const mesh = new T.Mesh(geo, mat);
  mesh.frustumCulled = false; mesh.renderOrder = 9;
  return mesh;
}

export function createStreetKit({ u, headGroup, bodyGroup, torsoGroup, leanPivot, fxBody, outlets, cel,
  addMesh, createLoftGeometry, createTaperedTube, bakeStaticSubtree }) {
  const group = (parent, x=0, y=0, z=0) => {
    const g = new T.Group(); g.position.set(x,y,z); parent.add(g); return g;
  };
  const head = group(headGroup), jacket = group(torsoGroup), shoes = group(bodyGroup);
  const tail = group(bodyGroup,0,.91,.38), bike = group(leanPivot);
  const parts = [head, jacket, shoes, tail, bike];
  const paint = (color,id,strength=.2) => cel({ color,id,spec:.16,emission:color,strength,rimStrength:.32 });
  const cream = paint('#fff3d4',.72), white = paint('#ffffff',.84,.42), ink = paint('#211336',.11,.04);
  const red = paint('#ff163d',.34,.36), amber = paint('#ff8e09',.55,.36), gold = paint('#ffe423',.94,.44);
  const aqua = paint('#06f4e4',.22,.42), pink = paint('#ff167f',.63,.36), violet = paint('#5725be',.45);
  const ball = new T.SphereGeometry(1,18,12);
  function oval(parent, mat, x,y,z, rx,ry,rz, pitch=0) {
    const obj = addMesh(ball,mat,parent,x,y,z);
    obj.scale.set(rx,ry,rz); obj.rotation.x = pitch; return obj;
  }
  function tube(parent,mat,points,radius,segments=10) {
    const profile = typeof radius === 'number' ? () => radius : radius;
    return addMesh(createTaperedTube(points,profile,segments,8),mat,parent);
  }
  function loft(parent,mat,profile) {
    addMesh(createLoftGeometry(profile.map(([z,y,rx,ry]) => ({z,y,rx,ry})),18),mat,parent);
  }
  const hoop = (parent,mat,r,w,x,y,z) => addMesh(new T.TorusGeometry(r,w,7,22),mat,parent,x,y,z);

  // Head: swept five-lobed comb, split hooked beak, two pendulous wattles,
  // fierce brows and layered hackles. The eyes point forward, not sideways.
  oval(head,cream,0,.005,.006,.193,.187,.196);
  oval(head,cream,0,-.105,.035,.155,.153,.155,.4);
  oval(head,red,0,.157,.012,.064,.071,.188);
  for (let i=0; i<5; i++) {
    const z = -.135+i*.079, height = [.089,.125,.146,.123,.085][i];
    const y = .161 + height*.31 - .022*Math.abs(i-2);
    oval(head,red,0,y,z,.047,height,.062,.21+i*.14);
    for (const s of [-1,1]) oval(head,pink,s*.034,y+height*.46,z+.006,.012,height*.28,.016,.53);
  }
  loft(head,amber,[[-.352,-.089,.004,.006],[-.309,-.044,.048,.032],[-.23,-.027,.087,.053],[-.146,-.025,.09,.053]]);
  loft(head,ink,[[-.335,-.088,.008,.004],[-.253,-.075,.08,.009],[-.146,-.069,.096,.012]]);
  loft(head,gold,[[-.313,-.092,.014,.004],[-.242,-.101,.071,.028],[-.137,-.09,.077,.027]]);
  for (const s of [-1,1]) {
    oval(head,red,s*.042,-.158,-.151,.046,.087,.046,-.22).rotation.z=s*.14;
    oval(head,ink,s*.075,-.021,-.249,.009,.011,.023,-.26);
    oval(head,gold,s*.064,-.008,-.241,.008,.009,.031,-.28);
    for (let i=0; i<3; i++) {
      const y = .012-i*.052;
      tube(head,cream,[[s*.12,y,-.06],[s*.15,y-.018,.067],[s*(.17-.017*i),y-.02,.236-.015*i]],
        t => .078*(1-t*t));
    }
    const eye = group(head,s*.116,.035,-.137);
    eye.rotation.y = -s*.74; eye.rotation.z = s*.22;
    oval(eye,ink,0,0,0,.082,.071,.038);
    oval(eye,white,0,-.001,-.009,.075,.063,.036);
    oval(eye,amber,-s*.014,-.003,-.039,.038,.048,.013);
    oval(eye,ink,-s*.019,0,-.047,.025,.041,.011);
    oval(eye,white,-s*.026,.016,-.058,.009,.012,.004);
    tube(eye,ink,[[-s*.082,.019,-.042],[0,.049,-.038],[s*.111,.082,.015]],t=>.025*(1.15-t*t));
    for (let i=0;i<3;i++) {
      tube(head,pink,[[s*(.167+.009*i),-.043,-.114+.023*i],[s*(.16+.008*i),-.081,-.114+.023*i]],.006,3);
    }
    // Headphones with concentric lacquer discs, bolt and a gold hoop earring.
    const phones = group(head,s*.185,.013,.064);
    phones.rotation.y = s*Math.PI/2;
    oval(phones,ink,0,0,0,.082,.093,.046);
    hoop(phones,aqua,.064,.011,0,0,.032);
    oval(phones,violet,0,0,.038,.057,.057,.014);
    tube(phones,gold,[[.02,.044,.05],[-.021,-.002,.054],[.016,.004,.054],[-.022,-.045,.05]],.009,9);
    hoop(phones,gold,0.028,.008,0,-.10,.002);
  }
  tube(head,ink,[[-.2,.045,.065],[-.156,.132,.088],[0,.16,.106],[.156,.132,.088],[.2,.045,.065]],.02,18);
  // A low hood, gold chain and contrast sleeve caps frame the back patch.
  oval(jacket,violet,0,.239,.143,.204,.176,.115);
  tube(jacket,pink,[[-.164,.35,.046],[0,.34,.195],[.164,.35,.046]],.042,16);
  for (let i=-7;i<=7;i++) {
    const t=i/7;
    const link=hoop(jacket,gold,.022,.006,t*.17,.21+.13*t*t,-.198+.084*t*t);
    link.rotation.y=(i%2)*.86;
  }
  for (const s of [-1,1]) {
    oval(jacket,pink,s*.174,.314,.02,.073,.087,.112,-.37);
    tube(jacket,aqua,[[s*.138,.08,.15],[s*.193,.19,.118],[s*.174,.334,.114]],.017);
    // Rainbow sickles sweep clear of the exhaust and fan out from the saddle.
    for (const [i,mat] of [violet,aqua,pink,gold].entries()) {
      const x = s*(.068+.047*i), h = .43-.09*i, z=.69-.059*i;
      const points = [[s*.03,0,0],[x*.68,h*.72,.19],[x,h,z*.7],[x*1.08,h-.11,z]];
      tube(tail,mat,points,t=>.067*(1-.94*t**4),18);
      tube(tail,ink,points.map(([a,b,d])=>[a+s*.044,b+.039,d]),t=>.009*(1-t),12);
    }
    const foot=group(shoes,s*.225,.383,.23);
    foot.rotation.set(.12,-s*.15,0);
    loft(foot,white,[[-.214,-.019,.02,.006],[-.182,-.021,.08,.022],[-.06,-.025,.081,.024],[.064,-.022,.066,.025]]);
    loft(foot,pink,[[-.207,-.01,.027,.014],[-.166,.008,.082,.036],[-.047,.043,.079,.071],[.057,.037,.066,.065]]);
    oval(foot,violet,0,.091,-.008,.074,.055,.075);
    for(let i=0;i<4;i++) {
      const z=-.14+i*.025, y=.045+i*.014;
      tube(foot,gold,[[-.055,y-.012,z],[0,y+.013,z-.012],[.055,y-.012,z]],.007,6);
    }
    tube(foot,aqua,[[s*.077,.041,-.135],[s*.083,.016,-.075],[s*.075,.073,.018]],.012);

    const can=group(bike,s*.185,.73,.66);
    can.rotation.set(-.44,s*.08,0);
    loft(can,s===1?pink:aqua,[[-.158,0,.06,.068],[-.13,0,.079,.079],[.236,0,.079,.079],[.275,0,.063,.072]]);
    for (const z of [-.13,-.082,.205,.248,.334]) hoop(can,z===.205?ink:gold,z===.334?.05:.08,.009,0,0,z);
    for (let i=0;i<6;i++) {
      const d = Math.PI*i/3;
      tube(can,ink,[[.078*Math.sin(d),.078*Math.cos(d),-.076],[.078*Math.sin(d),.078*Math.cos(d),.045+.064*Math.sin(2*d)]],.007,4);
    }
    // Shark fin side panels; bent vinyl follows the raised leading edge.
    const panel=group(bike,s*.244,.669,-.555);
    panel.rotation.x=.28;
    oval(panel,ink,0,0,0,.051,.167,.357);
    oval(panel,aqua,s*.01,.014,.017,.051,.144,.337);
    for(let i=0;i<3;i++) {
      tube(panel,i===1?pink:gold,[[s*.013,-.06+i*.053,-.303],[s*.044,-.09+i*.058,-.203],[s*.065,-.11+i*.059,.24]],.016);
    }
  }
  const sources = new Set();
  for (const part of parts) for (const geo of bakeStaticSubtree(part,new Set())) sources.add(geo);
  for (const geo of sources) geo.dispose();

  const sheet = printSheet(), sticker = vinyl(u,sheet);
  function tag(parent,x,y,z,side,w,h,bend) {
    const plane = new T.PlaneGeometry(w,h,16,8);
    const pos = plane.attributes.position;
    for(let i=0;i<pos.count;i++) {
      pos.setZ(i,-bend*((pos.getX(i)/w)**2+.8*(pos.getY(i)/h)**2));
    }
    const label = addMesh(plane,sticker,parent,x,y,z,false);
    label.rotation.set(.28,side*Math.PI/2,0);
  }
  tag(jacket,0,.231,.269,0,.407,.223,.2);
  for(const s of [-1,1]) tag(bike,s*.33,.669,-.555,s,.703,.36,.154);
  const trail = sprayTrail(u,sheet), jets = paintJets(u,outlets);
  fxBody.add(trail);
  return {
    setVisible(on) {
      for (const part of parts) part.visible = on;
      trail.visible = on;
      jets.setVisible(on);
    },
    update(time,tuck,firstPerson,speed,dt,throttling,braking) {
      tail.rotation.x = .12+.37*tuck+.046*Math.sin(time*8);
      tail.position.z = .38-.074*tuck;
      jets.setVisible(!firstPerson);
      const gas = jets.update(dt, throttling, braking);
      const boost = Math.max(u.uOverload.value, u.uOverloadThrust.value);
      trail.visible = !firstPerson && !braking && (speed>35 || gas>.1 || boost>.1);
      trail.material.uniforms.uPower.value = Math.min(1,speed/355 + .45*gas + .54*boost);
    },
    // Attached meshes/materials are reclaimed in the owning rig's traversal.
    dispose() { sheet.dispose(); jets.dispose(); }
  };
}
