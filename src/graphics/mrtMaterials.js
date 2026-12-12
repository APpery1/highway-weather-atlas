import * as T from 'three';

export const uniform = value => ({ value });
export const precision = 'precision highp float;\nprecision highp int;\nprecision highp sampler2D;\n';
export const mrtOutputs = `
layout(location=0) out vec4 pc_fragColor;
layout(location=1) out vec4 gAux;`;
export const screenVertex = precision + `
in vec3 position;
out vec2 vUv;
void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`;
export function raw(vertex, fragment, uniforms = {}, options = {}) {
  return new T.RawShaderMaterial({
    vertexShader: vertex, fragmentShader: fragment, glslVersion: T.GLSL3,
    uniforms, toneMapped: false, ...options
  });
}
// Shared uniform cells, not cloned per mesh. All colours here are scene-linear.
export function frameUniforms() {
  const u = {};
  for (const name of ['Day','Moon','Flash','Time','Wet','Snow','Fog','Rooms','Lamps',
    'Sunset','Wind','Rain','FallSpeed','Flakes','Typhoon','Haze','Clouds','CloudBright','SpeedNorm']) {
    u['u'+name] = uniform(0);
  }
  for (const name of ['Top','Mid','Rim','Mist']) u['u'+name] = uniform(new T.Color());
  return Object.assign(u, {
    uLight: uniform(new T.Vector3(-.73, .66, -.37).normalize()),
    uFlashDir: uniform(new T.Vector3(0,.2,-1).normalize()),
    uShadowMatrix: uniform(new T.Matrix4()), tShadow: uniform(null),
    tSceneDepth: uniform(null), uResolution: uniform(new T.Vector2(1,1)),
    uClip: uniform(new T.Vector2(.15, 430))
  });
}
const fields = { Day:'day', Moon:'moon', Wet:'wet', Snow:'snowCover', Fog:'fog', Rooms:'rooms',
  Lamps:'lamps', Sunset:'sunsetAmount', Wind:'wind', Rain:'rain', FallSpeed:'fallSpeed',
  Flakes:'flakes', Typhoon:'typhoon', Haze:'hazeBands', Clouds:'clouds', CloudBright:'cloudBright' };
export function syncWeather(u, s, time, speed) {
  for (const name in fields) u['u'+name].value = s[fields[name]];
  for (const name of ['Top','Mid','Rim','Mist']) {
    const k = name.toLowerCase();
    u['u'+name].value.setRGB(s[k+'R'], s[k+'G'], s[k+'B']);
  }
  u.uTime.value = time;
  u.uSpeedNorm.value = speed/220;
}
const meshVertex = precision + `
in vec3 position,normal;
uniform mat4 modelMatrix,viewMatrix,projectionMatrix;
out vec3 vWorld,vNormal;
void main(){
  vec4 w=modelMatrix*vec4(position,1.);
  vWorld=w.xyz; vNormal=normalize(transpose(inverse(mat3(modelMatrix)))*normal);
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
const surface = precision + mrtOutputs + `
in vec3 vWorld,vNormal;
uniform vec3 cameraPosition,uLight,uMist;
uniform float uFog,uDay,uMoon,uFlash,uSunset,uSnow;
uniform sampler2D tShadow;
uniform mat4 uShadowMatrix;
vec3 atmosphere(vec3 c,float extra){
  float d=length(vWorld-cameraPosition);
  float density=.0013+.042*uFog*uFog;
  return mix(c,uMist,clamp(1.-exp(-density*d-extra),0.,.985));
}
vec3 keyLight(){
  return mix(mix(vec3(.85,.95,1.07),vec3(1.18,1.04,.83),uDay),
    vec3(1.53,.75,.37),uSunset)+uFlash*vec3(.78,.85,1.1);
}
float shade(){
  if(uDay<.001) return 1.;
  vec4 h=uShadowMatrix*vec4(vWorld,1.);
  vec3 p=h.xyz/h.w*.5+.5;
  if(any(lessThan(p,vec3(0.)))||any(greaterThan(p,vec3(1.))))return 1.;
  float lit=0.;
  vec2 texel=1./vec2(textureSize(tShadow,0));
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++)
    lit+=step(p.z-.00065,textureLod(tShadow,p.xy+texel*vec2(i,j),0.0).r);
  return mix(1.,.32+.68*lit/9.,uDay);
}
float tileHash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*vec3(.127,.183,.219));
  q+=dot(q,q.yzx+19.71); return fract(q.x*q.y+q.z);
}`;

export function createCelMRTMaterial(u, { color='#237c68', id=.2, protect=true,
  emission='#000000', strength=0, lamp=false, finish=0, side=T.FrontSide }={}) {
  return raw(meshVertex, surface + `
uniform vec3 uBase,uEmission;
uniform float uPart,uProtect,uGlow,uLamp,uLamps,uFinish,uTime;
void main(){
  vec3 n=normalize(vNormal)*(gl_FrontFacing?1.:-1.);
  vec3 eye=normalize(cameraPosition-vWorld);
  float light=dot(n,uLight)*shade();
  vec3 base=uBase;
  // Finish 1: graphite twill. Finish 2: lengthwise brushed alloy.
  float strand=sin((vWorld.x+vWorld.z+vWorld.y)*104.);
  float aa=1.-smoothstep(.12,.8,length(fwidth(vWorld)));
  if(uFinish>.5) base*=1.+aa*(uFinish<1.5?.13*strand*sin(vWorld.y*93.):.09*sin(vWorld.y*135.));
  vec3 cool=mix(base*vec3(.42,.60,.79),vec3(.037,.080,.12),.33);
  vec3 c=mix(cool,base*.85,smoothstep(-.065,-.035,light));
  c=mix(c,base*1.45,smoothstep(.47,.50,light))*keyLight();
  c+=vec3(.16,.26,.29)*pow(1.-max(0.,dot(eye,n)),3.)*.62;
  c+=uEmission*uGlow*mix(1.,uLamps,uLamp)*(.97+.03*sin(uTime*2.));
  pc_fragColor=vec4(atmosphere(c,0.),1.);
  gAux=vec4(uPart,0.,uProtect,uProtect);
}`, { ...u, uBase:uniform(new T.Color(color)), uEmission:uniform(new T.Color(emission)),
    uPart:uniform(id), uProtect:uniform(+protect), uGlow:uniform(strength),
    uLamp:uniform(+lamp), uFinish:uniform(finish) }, { side });
}
export function createPainterlyBuildingMRTMaterial(u, {color, seed=0}) {
  return raw(meshVertex, surface + `
uniform vec3 uBase,uRim;
uniform float uRooms,uSeed;
void main(){
  vec3 n=normalize(vNormal);
  vec2 metre=vec2(abs(n.x)>.65?vWorld.z:vWorld.x,vWorld.y);
  vec2 cells=metre/vec2(1.66,2.72)+vec2(uSeed,.17);
  vec2 cell=floor(cells), q=abs(fract(cells)-.5), footprint=max(fwidth(cells),vec2(.005));
  vec2 glass=1.-smoothstep(vec2(.415,.34)-footprint*.5,vec2(.415,.34)+footprint*.5,q);
  float fidelity=1.-smoothstep(.18,.86,max(footprint.x,footprint.y));
  float pane=glass.x*glass.y;
  float suite=tileHash(vec2(floor(cell.x*.34),cell.y)+uSeed);
  float room=tileHash(cell+13.);
  float terrace=.5+.5*sin(vWorld.y*.18+floor(metre.x*.16)*.53+uSeed);
  vec3 face=uBase*(.54+.48*max(dot(n,uLight),0.)+.21*terrace);
  face+=uRim*(.06+.16*clamp(vWorld.y/55.,0.,1.));
  vec3 glassColor=face*(.84+room*.36);
  vec3 bulbs=mix(vec3(1.13,.61,.24),vec3(.35,.71,.89),smoothstep(.42,.78,suite));
  float occupied=smoothstep(.95-uRooms*.60,.99-uRooms*.60,suite*.65+room*.35);
  vec3 facade=mix(face*.67,glassColor+bulbs*(.20+1.8*uRooms)*occupied,pane);
  facade=mix(face+bulbs*uRooms*.10,facade,fidelity);
  float cap=smoothstep(.46,.85,n.y);
  vec3 c=mix(facade,mix(face*.78,vec3(.81,.91,.98),uSnow),cap);
  c*=keyLight()*(.88+.18*uDay);
  pc_fragColor=vec4(atmosphere(c,.17*(1.-smoothstep(-19.,6.,vWorld.y))),1.);
  gAux=vec4(0.);
}`, {...u,uBase:uniform(new T.Color(color)),uSeed:uniform(seed)});
}
export function createWetDeckMRTMaterial(u) {
  return raw(meshVertex,surface+`
uniform float uWet,uLamps;
void main(){
  vec2 p=vWorld.xz;
  float top=smoothstep(.6,.95,normalize(vNormal).y);
  float track=abs(abs(mod(p.x,3.6)-1.8)-.76);
  float wheelPath=(1.-smoothstep(.08,.46,track))*top;
  vec2 aggregate=p*40.;
  float grain=(tileHash(floor(aggregate))-.5)*(1.-smoothstep(.28,1.,length(fwidth(aggregate))));
  vec3 c=mix(vec3(.103,.126,.14),vec3(.032,.052,.061),uWet)*(.94-.065*wheelPath+.085*grain);
  float lane=abs(mod(p.x+1.8,3.6)-1.8), fw=max(.012,fwidth(p.x));
  float dash=(1.-smoothstep(.042,.042+fw,lane))*step(2.8,mod(-p.y,7.2));
  float edge=1.-smoothstep(.045,.045+fw,abs(abs(p.x)-6.93));
  c=mix(c,vec3(.73,.77,.72),top*max(dash,edge)*.84);
  c=mix(c,vec3(.73,.83,.87),top*uSnow*(.40+.57*smoothstep(.13,.37,track)));
  c*=keyLight()*(.67+.55*uDay)*shade();
  c+=top*uFlash*uWet*vec3(.18,.23,.32);
  pc_fragColor=vec4(atmosphere(c,0.),1.);
  gAux=vec4(0.,uWet*top,top,0.);
}`,u);
}
// FX always render into a separate, single-colour framebuffer without a depth attachment.
export const fxDepth = `
uniform sampler2D tSceneDepth;
uniform vec2 uResolution,uClip;
float eyeZ(float z){return uClip.x*uClip.y/(uClip.y-z*(uClip.y-uClip.x));}
float softVisibility(float span){
  float gap=eyeZ(textureLod(tSceneDepth,gl_FragCoord.xy/uResolution,0.0).r)-eyeZ(gl_FragCoord.z);
  if(gap<=0.) discard;
  return smoothstep(0.,span,gap);
}`;
