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
  for (const name of ['Graffiti','Day','Moon','Flash','Time','Wet','Snow','Fog','Rooms','Lamps','Shelter',
    'Sunset','Wind','Rain','FallSpeed','Flakes','Typhoon','Haze','Clouds','CloudBright','SpeedNorm',
    'Overdrive','OverdrivePulse','Overload','OverloadPulse','OverloadExtreme','OverloadBrake','OverloadThrust','OverloadThrustPulse']) {
    u['u'+name] = uniform(0);
  }
  for (const name of ['Top','Mid','Rim','Mist']) u['u'+name] = uniform(new T.Color());
  return Object.assign(u, {
    uOriginOffset: uniform(new T.Vector3()), uDeckY: uniform(0),
    uLight: uniform(new T.Vector3(-.73, .66, -.37).normalize()),
    uFlashDir: uniform(new T.Vector3(0,.2,-1).normalize()),
    uShadowMatrix: uniform(new T.Matrix4()), tShadow: uniform(null),
    tSceneDepth: uniform(null), uResolution: uniform(new T.Vector2(1,1)),
    uClip: uniform(new T.Vector2(.15, 640)), tAtlas: uniform(null)
  });
}
const fields = { Day:'day', Moon:'moon', Wet:'wet', Snow:'snowCover', Fog:'fog', Rooms:'rooms',
  Lamps:'lamps', Sunset:'sunsetAmount', Wind:'wind', Rain:'rain', FallSpeed:'fallSpeed',
  Flakes:'flakes', Typhoon:'typhoon', Haze:'hazeBands', Clouds:'clouds', CloudBright:'cloudBright' };
const weatherKeys = Object.keys(fields).map(name => ['u'+name, fields[name]]);
export function syncWeather(u, s, time, speed, overdrivePulse = 0) {
  for (let i = 0; i < weatherKeys.length; i++) {
    const key = weatherKeys[i];
    u[key[0]].value = s[key[1]];
  }
  u.uTop.value.setRGB(s.topR,s.topG,s.topB);
  u.uMid.value.setRGB(s.midR,s.midG,s.midB);
  u.uRim.value.setRGB(s.rimR,s.rimG,s.rimB);
  u.uMist.value.setRGB(s.mistR,s.mistG,s.mistB);
  u.uTime.value = time;
  u.uSpeedNorm.value = T.MathUtils.clamp(speed/220,0,1);
  u.uOverdrive.value = T.MathUtils.clamp((speed-220)/130,0,1);
  u.uOverdrivePulse.value = T.MathUtils.clamp(overdrivePulse,0,1);
}
const meshVertex = precision + `
in vec3 position,normal;
uniform mat4 modelMatrix,viewMatrix,projectionMatrix;
out vec3 vWorld,vNormal,vLocal;
void main(){
  vLocal=position;
  vec4 w=modelMatrix*vec4(position,1.);
  vWorld=w.xyz; vNormal=normalize(transpose(inverse(mat3(modelMatrix)))*normal);
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
// A common optical depth and sunset tint for the mesh city and the baked harbour.
export const cityAir = `
uniform vec3 uLight,uMist;
uniform float uFog,uDay,uSunset;
vec3 mistColor(vec3 ray){
  float glow=clamp(.5-.46*ray.z-.12*ray.x,0.,1.);
  return mix(uMist,vec3(.96,.47,.24),uSunset*(.15+.48*glow*glow));
}
vec3 airLight(vec3 c,vec3 ray,float d,float extra){
  float baseDensity=mix(.0013,.00038,uDay*(1.-uFog));
  float density=baseDensity+.042*uFog*uFog;
  return mix(c,mistColor(ray),clamp(1.-exp(-density*d-extra),0.,.985));
}
float skylineFade(float d){return smoothstep(380.,615.,d);}
`;
export const cityHorizon = `
uniform sampler2D tAtlas;
uniform vec3 uRim,uMid,uTop;
uniform float uRooms,uTime;
vec2 skyUV(vec3 ray){
  return vec2(atan(ray.x,-ray.z)/6.2831853,asin(clamp(ray.y,-1.,1.))/3.14159265)+.5;
}
vec3 clearSky(vec3 ray){
  vec3 sky=mix(mix(uRim,uMid,smoothstep(0.,.24,ray.y)),uTop,smoothstep(.20,.86,ray.y));
  return mix(sky,vec3(.99,.37,.10),uSunset*.82*exp(-abs(ray.y-.085)*5.));
}
vec3 harbourLight(vec3 sky,vec3 ray,vec2 uv){
  float layer=textureLod(tAtlas,uv,0.0).a;
  float d=mix(592.,411.,layer);
  float sun=max(0.,dot(ray,-uLight));
  vec3 face=mix(uMid*.51,uMid*.58+vec3(.086,.116,.16),uDay);
  face+=vec3(.28,.18,.075)*sun*(uDay+.74*uSunset);
  vec3 city=mix(airLight(face,ray,d,.28),mistColor(ray),skylineFade(d));
  vec2 grid=uv*vec2(960.,430.);
  vec2 cell=floor(grid);
  float key=fract(dot(fract(cell*vec2(.307,.561)),vec2(37.81,11.29)));
  float pin=1.-smoothstep(.04,.38,length(fract(grid)-.5));
  float lights=pin*smoothstep(.84,.98,key)*smoothstep(.36,.81,layer)*uRooms*uRooms;
  city+=mix(vec3(.18,.49,.56),vec3(.73,.42,.15),fract(key*31.))*lights*
    (.39+.11*sin(uTime*1.21+cell.x))*(1.-uFog);
  sky=mix(sky,city,smoothstep(.0,.31,layer));
  return mix(mistColor(ray),sky,smoothstep(-.038,.035,ray.y));
}
`;
const surface = precision + mrtOutputs + cityAir + `
in vec3 vWorld,vNormal,vLocal;
uniform vec3 cameraPosition,uOriginOffset;
uniform float uMoon,uFlash,uSnow,uShelter;
uniform sampler2D tShadow;
uniform mat4 uShadowMatrix;
vec3 anchored(){return mod(vWorld+mod(uOriginOffset,4096.),4096.);}
vec3 atmosphere(vec3 c,float extra){
  vec3 delta=vWorld-cameraPosition;
  float d=length(delta);
  vec3 ray=delta/max(d,.001);
  return mix(airLight(c,ray,d,extra),mistColor(ray),skylineFade(d));
}
vec3 keyLight(float flashScale){
  return mix(mix(vec3(.85,.95,1.07),vec3(1.18,1.04,.83),uDay),
    vec3(1.53,.75,.37),uSunset)+uFlash*flashScale*vec3(.78,.85,1.1);
}
vec3 keyLight(){return keyLight(1.);}
float shade(){
  if(uDay<.001) return 1.;
  vec4 h=uShadowMatrix*vec4(vWorld,1.);
  vec3 p=h.xyz/h.w*.5+.5;
  if(any(lessThan(p,vec3(0.)))||any(greaterThan(p,vec3(1.))))return 1.;
  const vec2 disk[12]=vec2[12](
    vec2(-.13,.09),vec2(.32,.24),vec2(.12,-.37),vec2(-.45,-.26),
    vec2(-.31,.57),vec2(.12,.88),vec2(.64,.62),vec2(.89,.04),
    vec2(.65,-.53),vec2(-.18,-.90),vec2(-.78,-.58),vec2(-.88,.18));
  float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float angle=ign*6.2831853;
  vec2 rot=vec2(cos(angle),sin(angle));
  mat2 spin=mat2(rot,vec2(-rot.y,rot.x));
  vec2 radius=2.15/vec2(textureSize(tShadow,0));
  float lit=0.;
  for(int i=0;i<12;i++){
    vec2 tap=p.xy+radius*(spin*disk[i]);
    lit+=step(p.z-.00052,textureLod(tShadow,tap,0.0).r);
  }
  vec2 rim=abs(p.xy-.5);
  return mix(1.,.32+.68*lit/12.,uDay*(1.-smoothstep(.42,.5,max(rim.x,rim.y))));
}
float tileHash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*vec3(.127,.183,.219));
  q+=dot(q,q.yzx+19.71); return fract(q.x*q.y+q.z);
}`;

export function createCelMRTMaterial(u, { color='#237c68', id=.2, protect=true, speedProtect=protect,
  emission='#000000', strength=0, lamp=false, finish=0, localFinish=false,
  spec=0, specColor='#e6fff7', rimColor='#6f8b92', rimStrength=.62, pulse=.03,
  neon=false, side=T.FrontSide }={}) {
  return raw(meshVertex, surface + `
uniform vec3 uBase,uEmission,uSpecColor,uRimColor;
uniform float uOverdrive,uOverdrivePulse,uNeon,uOverload,uOverloadExtreme;
uniform float uPart,uProtect,uSpeedProtect,uGlow,uLamp,uLamps,uFinish,uLocalFinish,uSpec,uRimStrength,uPulse,uTime;
void main(){
  vec3 n=normalize(vNormal)*(gl_FrontFacing?1.:-1.);
  vec3 eye=normalize(cameraPosition-vWorld);
  float direct=1.-.65*uShelter;
  float light=dot(n,uLight)*shade()*direct;
  vec3 base=uBase;
  // Finish 1: graphite carbon twill. Finish 2: brushed alloy/titanium.
  vec3 coord=mix(anchored(),vLocal,uLocalFinish);
  vec3 derivPos=mix(vWorld,vLocal,uLocalFinish);
  float aa=1.-smoothstep(.12,.8,length(fwidth(derivPos)));
  if(uFinish>.5){
    float localTwill=sin((coord.x+coord.z)*138.)*sin((coord.y-coord.z)*138.);
    float worldTwill=sin(dot(coord,vec3(6.2831853*16.)))*sin(coord.y*94.24778);
    float twill=mix(worldTwill,localTwill,uLocalFinish);
    float brush=mix(sin(coord.y*131.94689),sin(coord.y*220.+coord.x*150.),uLocalFinish);
    base*=1.+aa*(uFinish<1.5?.13*twill:.095*brush);
  }
  vec3 cool=mix(base*vec3(.42,.60,.79),vec3(.037,.080,.12),.33);
  vec3 c=mix(cool,base*.85,smoothstep(-.065,-.035,light));
  c=mix(c,base*1.45,smoothstep(.47,.50,light));
  c=mix(base*.58,c,direct)*keyLight(direct);
  if(uSpec>.001){
    vec3 halfDir=normalize(eye+uLight);
    float glint=smoothstep(.85,.91,dot(n,halfDir))*smoothstep(-.02,.08,light);
    float broad=pow(max(dot(n,halfDir),1e-6),24.)*.28*smoothstep(-.1,.2,light);
    c+=uSpecColor*(glint*.55+broad)*uSpec*keyLight(direct)*direct;
  }
  float edge=1.-clamp(dot(eye,n),0.,1.);
  c+=uRimColor*edge*edge*edge*uRimStrength;
  c+=vec3(.12,.22,.28)*uShelter*(.26+edge*edge*.74);
  vec3 emission=uEmission;
  if(uNeon>.5 && uOverdrive>0.){
    float flow=.5+.5*sin(vLocal.y*14.+vLocal.z*9.-uTime*17.);
    emission=mix(emission,mix(vec3(.46,.07,1.4),vec3(.02,1.2,1.7),flow),smoothstep(0.,.38,uOverdrive));
  }
  if(uSpeedProtect>.5 && uOverload>.001){
    if(uNeon>.5){
      float flare=.5+.5*sin(vLocal.y*22.+vLocal.z*16.-uTime*21.);
      emission=mix(emission,vec3(1.42,.045+.23*flare,.008),uOverload);
      c=mix(c,vec3(.45,.018,.003),uOverload);
    }
    c+=vec3(1.15,.125,.012)*uOverload*edge*edge*(.62+.38*uOverloadExtreme);
  }
  c+=emission*uGlow*mix(1.,uLamps,uLamp)*(1.-uPulse+uPulse*sin(uTime*2.));
  if(uSpeedProtect>.5 && uOverdrivePulse>.001){
    c+=mix(vec3(.09,.68,.95),vec3(1.3,.79,.16),smoothstep(.2,.9,n.y))
       *(.10+.96*edge*edge)*uOverdrivePulse*(1.-uOverload);
  }
  pc_fragColor=vec4(atmosphere(c,0.),1.);
  gAux=vec4(uPart,0.,uProtect,uSpeedProtect);
}`, { ...u, uBase:uniform(new T.Color(color)), uEmission:uniform(new T.Color(emission)),
    uSpecColor:uniform(new T.Color(specColor)), uRimColor:uniform(new T.Color(rimColor)),
    uPart:uniform(id), uProtect:uniform(+protect), uSpeedProtect:uniform(+speedProtect), uGlow:uniform(strength),
    uLamp:uniform(+lamp), uFinish:uniform(finish), uLocalFinish:uniform(+localFinish),
    uSpec:uniform(spec), uRimStrength:uniform(rimStrength), uPulse:uniform(pulse), uNeon:uniform(+neon) }, { side });
}
const uvVertex=meshVertex.replace('out vec3 vWorld','in vec2 uv;out vec2 vUv;out vec3 vWorld')
  .replace('vWorld=w.xyz','vUv=uv;vWorld=w.xyz');

// Emissive instrument face in panel UV space, independent of the rotating bars.
export function createDashScreenMRTMaterial(u) {
  return raw(uvVertex,precision+mrtOutputs+`
in vec2 vUv;
uniform vec3 uPrimary,uSecondary;
uniform float uTime,uRpmNorm,uGearNorm,uOdStacks,uKmh,uBrake,uOverload,uOverloadBrake;
float band(float d,float radius,float aa){float w=max(aa,1e-5);return 1.-smoothstep(radius-w,radius+w,abs(d));}
float blocks(float x,float n,float aa){
  return band(x-.5,.5,aa)*band(fract(x*n)-.5,.407,min(aa*n,.4));
}
// Seven strokes, clockwise from the top, then the centre crossbar.
float digit(vec2 p,int number,float aa){
  const int masks[10]=int[10](63,6,91,79,102,109,125,7,127,111);
  int mask=masks[clamp(number,0,9)];
  vec2 q=abs(p);
  int horizontal=q.y<.5?64:(p.y>0.?1:8);
  int vertical=p.x>0.?(p.y>0.?2:4):(p.y>0.?32:16);
  float h=length(vec2(max(q.x-.37,0.),min(q.y,abs(q.y-1.))));
  float v=length(vec2(q.x-.5,max(abs(q.y-.5)-.36,0.)));
  return band(min((mask&horizontal)!=0?h:4.,(mask&vertical)!=0?v:4.),.14,aa);
}
void main(){
  vec2 uv=vUv,px=max(fwidth(uv),vec2(.00001));
  vec2 grid=uv*vec2(20.,9.);
  vec2 lines=(1.-smoothstep(vec2(.01),vec2(.12),abs(fract(grid)-.5)))*(1.-smoothstep(.12,.5,fwidth(grid)));
  float scan=sin(uv.y*201.06)*(1.-smoothstep(.2,.5,px.y*32.));
  vec3 c=vec3(.004,.012,.023)+uPrimary*(.011+.02*max(lines.x,lines.y)+.005*scan);
  c+=.042*smoothstep(.58,.61,uv.y+.23*uv.x);
  float blink=.5+.5*sin(uTime*23.);
  float hot=step(.1,uOverload);
  vec3 red=vec3(1.,.018,.044);
  vec3 ink=mix(uPrimary,red,hot);
  float x=(uv.x-.045)/.91;
  float bend=max(1.-2.45*x,0.);
  float arc=uv.y-.88+.29*bend*bend;
  float rev=blocks(x,25.,px.x)*band(arc,.065,fwidth(arc));
  vec3 ramp=mix(uPrimary,vec3(1.,.52,.025),smoothstep(.55,.78,x));
  ramp=mix(ramp,red*(1.+blink*step(.91,uRpmNorm)),smoothstep(.8,.92,x));
  c+=rev*mix(ramp,red*(1.6+blink),hot)*(.12+1.08*(1.-smoothstep(uRpmNorm-.01,uRpmNorm+.01,x)));
  float charge=clamp(uOdStacks*13.-floor(x*13.),0.,1.);
  c+=blocks(x,13.,px.x)*band(uv.y-.103,.047,px.y)*mix(uSecondary,red,hot)*(.14+1.5*charge);

  vec2 p=(uv-vec2(.50,.482))*vec2(11.8,5.35);
  p.x-=.13*p.y;
  float aa=max(px.x*11.8,px.y*5.35)*.66;
  int kmh=max(0,int(uKmh+.5));
  // Centre the active digits between the waveform and the gear indicator.
  if(kmh<10) p.x+=1.56;
  else if(kmh<100) p.x+=.78;
  else if(kmh>=1000) p.x-=.78;
  float speed=digit(p-vec2(1.56,0.),kmh%10,aa);
  if(kmh>=10) speed+=digit(p,(kmh/10)%10,aa);
  if(kmh>=100) speed+=digit(p+vec2(1.56,0.),(kmh/100)%10,aa);
  if(kmh>=1000) speed+=digit(p+vec2(3.12,0.),(kmh/1000)%10,aa);
  c+=speed*(vec3(1.1,1.27,1.36)+.35*ink);
  vec2 gear=(uv-vec2(.846,.49))*vec2(17.,8.);
  c+=uSecondary*digit(gear,1+int(6.*uGearNorm+.5),aa*1.45)*1.55;
  c+=ink*band(abs(gear.y)-1.61,.09,px.y*8.)*band(gear.x,.92,px.x*17.);
  float pulse=uv.x-.155;
  float wave=uv.y-.32-.105*sin(103.*pulse)*exp(-700.*pulse*pulse);
  c+=ink*band(wave,.014,fwidth(wave)) * band(pulse,.102,px.x);
  float chase=uv.x+.19*abs(uv.y-.504);
  c+=ink*blocks((chase-.11)*8.,3.,8.*px.x)*band(uv.y-.504,.073,px.y)*(.6+.4*sin(uTime*9.));
  float edge=min(min(uv.x,1.-uv.x)*2.2,min(uv.y,1.-uv.y));
  c+=band(edge,.029,px.y)*mix(.26*ink,red*(.85+1.3*blink),max(uBrake,uOverloadBrake));
  pc_fragColor=vec4(clamp(c,0.,2.2+hot),1.);
  gAux=vec4(.86,0.,1.,1.);
}`, { ...u, uPrimary:uniform(new T.Color('#24ffda')), uSecondary:uniform(new T.Color('#e5b864')),
    uRpmNorm:uniform(0), uGearNorm:uniform(0), uOdStacks:uniform(0), uKmh:uniform(0), uBrake:uniform(0) });
}
export function createPainterlyBuildingMRTMaterial(u){
  const vertex=uvVertex.replace('in vec2 uv;', 'in vec2 uv;in vec4 aMeta;flat out vec4 vMeta;')
    .replace('vUv=uv;', 'vUv=uv;vMeta=aMeta;');
  return raw(vertex,surface+cityHorizon+`
in vec2 vUv;flat in vec4 vMeta;
uniform float uLamps;
void main(){
  // Palette and pattern are fixed for each building, never derived from screen position.
  float zone=floor(vMeta.x),tint=fract(vMeta.x),style=vMeta.y,seed=vMeta.z;
  bool home=style==1.;
  vec3 n=normalize(vNormal),eye=normalize(cameraPosition-vWorld);
  float sun=max(0.,dot(n,uLight)),glance=1.-clamp(dot(n,eye),0.,1.);
  float high=smoothstep(-25.,72.,vWorld.y);
  vec3 aqua=vec3(.055,.85,1.24),peach=vec3(1.26,.46,.19),iris=vec3(.32,.24,.94);
  vec3 base=zone<1.?aqua:zone<2.?peach:zone<3.?iris:vec3(.09,.61,.81);
  vec3 tip=zone<1.?vec3(.42,.31,1.08):zone<2.?vec3(1.13,.83,.41):zone<3.?aqua:peach;
  vec3 districtLight=mix(base,tip,smoothstep(-8.,92.,vWorld.y+25.*tint));
  vec3 stone=mix(vec3(.082,.16,.22),vec3(.29,.265,.26),tint);
  vec3 wash=mix(uMid,uRim,.35+.28*glance);
  vec3 cool=stone*vec3(.45,.67,.94)+uMid*(.09+.14*high);
  vec3 warm=stone*vec3(1.35,1.18,1.07)+vec3(.22,.17,.11)+.13*uRim;
  vec3 dusk=mix(vec3(.011,.021,.073),vec3(.056,.031,.123),tint);
  vec3 face=mix(dusk*(.61+.61*high)+wash*.12,mix(cool,warm,smoothstep(.02,.78,sun)),uDay);
  vec3 glazing=mix(face*.53,wash,.16+.24*glance+.17*high)+.04*districtLight*uLamps;
  vec3 reflection=reflect(-eye,n);
  vec3 blue=mix(uMid,uTop,smoothstep(.04,.61,reflection.y));
  float glint=pow(max(1e-6,dot(reflection,uLight)),26.);
  glazing=mix(glazing,blue*vec3(.68,.91,1.28),uDay*(.12+.34*glance+.16*high));
  glazing+=vec3(1.18,.95,.62)*glint*uDay;
  glazing+=vec3(.91,.32,.10)*uSunset*(.08+.41*sun)*(.4+high);

  // Metre-space grids, including the tapered observation decks. As a cell becomes
  // subpixel both its occupancy and its silhouette converge to the district mean.
  float motif=mod(floor(seed),4.);
  vec2 pitch=home?vec2(2.55+.53*tint,3.1):vec2(1.38+.95*tint,3.05+.87*fract(seed));
  vec2 grid=vUv/pitch,cell=floor(grid),q=abs(fract(grid)-.5);
  vec2 fw=max(fwidth(grid),vec2(.002)),detail=1.-smoothstep(vec2(.11),vec2(.72),fw);
  float resolved=detail.x*detail.y;
  vec2 extent=home?vec2(.31,.285):motif==2.?vec2(.367,.44):vec2(.462,.34+.065*tint);
  vec2 pane=mix(2.*extent,1.-smoothstep(extent-fw*.5,extent+fw*.5,q),detail);
  float phase=seed+(motif<1.?grid.y:motif<2.?grid.y+.68*grid.x:motif<3.?grid.x:grid.y-.41*grid.x);
  float footprint=max(.002,fwidth(phase));
  float stripe=abs(fract(phase*.125)-.5)*8.;
  float ribbon=(1.-smoothstep(.48-footprint,.48+footprint,stripe))*(1.-smoothstep(.4,2.,footprint));
  float seam=abs(fract(phase*.125+.25)-.5)*8.;
  float thread=(1.-smoothstep(.065-footprint,.065+footprint,seam))*(1.-smoothstep(.07,.46,footprint));
  vec3 accent=mix(districtLight,vec3(1.,.095,.47),step(.82,tint)*.68);
  vec3 c=face;
  if(style<2.){
    float floorLight=tileHash(vec2(seed,cell.y));
    float room=tileHash(cell+seed);
    float suite=tileHash(vec2(floor(cell.x*.25),cell.y)+seed);
    float service=home?0.:step(10.,mod(cell.y+floor(seed),11.));
    float occupied=smoothstep(.97-uRooms*.4,1.-uRooms*.4,home?room:mix(suite,room,.27));
    if(!home)occupied=max(occupied,step(.91,floorLight)*.94);
    occupied*=1.-service;
    vec3 bulb=home?mix(peach,vec3(1.,.83,.52),suite):mix(districtLight,vec3(.87,.93,1.),.45*floorLight);
    vec3 lights=mix((home?vec3(.35,.18,.073):districtLight*.24)*uRooms,
      bulb*occupied*(.41+.68*room),resolved);
    float shadow=home?smoothstep(.29,.43,q.y)*detail.y:service*detail.y;
    vec3 glass=glazing*(.86+.24*room*resolved);
    c=mix(face*(.72-.38*shadow),glass*(1.-.62*shadow),pane.x*pane.y)*keyLight();
    c+=lights*(.08+1.08*uRooms)*pane.x*pane.y;
    if(!home)c+=accent*(.055+.85*uLamps)*(.45*ribbon*pane.x*pane.y+.34*thread);
  }else if(style==3.||style==4.){
    vec3 light=style==3.?peach:aqua;
    c=glazing*.54+light*(.19+1.12*uLamps)*(.58+.42*pane.x);
  }else if(style==5.){
    c=glazing*keyLight()*1.29+districtLight*(.075+.23*uLamps)*pane.x;
    c+=accent*(.08+uLamps)*(.54*thread+.24*ribbon);
  }else{
    c=(style==6.?vec3(.035,.11,.082)*(.37+uDay):face*.74)*keyLight();
  }
  float cap=smoothstep(.36,.94,n.y);
  c=mix(c,mix(face*.86,vec3(.74,.86,.96),uSnow)*keyLight(),cap);
  c=mix(c,face*.44,smoothstep(.42,.95,-n.y));
  float d=length(cameraPosition-vWorld);
  float baseVeil=.24*(1.-smoothstep(-28.,8.,vWorld.y))*(1.-.85*uDay*(1.-uFog));
  float veil=vMeta.w*(1.-.65*uDay)+baseVeil;
  c=airLight(c,-eye,d,veil);
  if(d>380.){
    vec3 backdrop=harbourLight(clearSky(-eye),-eye,skyUV(-eye));
    c=mix(c,backdrop,skylineFade(d));
  }
  pc_fragColor=vec4(c,1.);gAux=vec4(0.);
}`,u);
}

export function createBillboardMRTMaterial(u,map){
  return raw(uvVertex,surface+`
in vec2 vUv;uniform sampler2D tPanel;uniform float uLamps;
void main(){
  vec3 ink=texture(tPanel,vUv).rgb;
  float bright=max(ink.r,max(ink.g,ink.b));
  // Preserve dark keylines and keep the white paper below the signal lights.
  float lamp=.82+uDay*(.21+.16*max(dot(uLight,vNormal),0.))+uLamps*(.41+.37*bright);
  vec3 c=ink*lamp+uFlash*vec3(.04,.06,.08);
  pc_fragColor=vec4(atmosphere(c,0.),1.);gAux=vec4(0.,0.,1.,0.);
}`,{...u,tPanel:uniform(map)});
}

export function createCityBaseMRTMaterial(u,bays){
  return raw(meshVertex,surface+`
uniform vec4 uBays[3];
uniform vec3 uRim,uMid,uTop,uFlashDir;
uniform float uLamps,uTime,uWind;
// Signed distance to the nearer quay, a per-bay seed and the cross-stream coordinate.
vec3 channel(vec2 p,vec4 ends){
  vec2 a=ends.xy,b=ends.zw,axis=normalize(b-a);
  float s=dot(p-a,axis),x=dot(p-a,vec2(-axis.y,axis.x));
  float edge=min(s,length(b-a)-s)+4.*sin(x*.093)+2.*cos(x*.18);
  // Leave a strip of embankment under the riverside skyline on both sides.
  edge=min(edge,46.+2.*sin(s*.12)-abs(x));
  return vec3(edge,tileHash(a)*89.,x);
}
float field(vec2 p){
  vec2 i=floor(p),t=fract(p);
  t=t*t*(3.-2.*t);
  return mix(mix(tileHash(i),tileHash(i+vec2(1,0)),t.x),
    mix(tileHash(i+vec2(0,1)),tileHash(i+1.),t.x),t.y);
}
vec3 district(vec2 p,vec2 footprint,float shore,float d){
  float aa=length(footprint),detail=(1.-smoothstep(.6,4.,aa))*(1.-smoothstep(95.,365.,d));
  vec2 bend=vec2(field(p*.012),field(p*.016+91.))-.5;
  vec2 q=p+36.*bend+5.*sin(p.yx*.074+4.*bend);
  float canopy=field(q*.037),block=field(q*.074+13.);
  float roof=field(mat2(.19,.09,-.09,.19)*q+2.4*block);
  float bank=1.-smoothstep(4.,21.,abs(shore));
  float park=smoothstep(.49,.73,canopy+.29*bank+.06*bend.y);
  vec3 roofs=mix(vec3(.037,.068,.096),vec3(.154,.157,.16),block);
  roofs*=1.+detail*(smoothstep(.34,.68,roof)-.5)*.59;
  vec3 trees=mix(vec3(.013,.044,.051),vec3(.053,.154,.105),roof*.46+canopy*.54);
  vec3 c=mix(roofs,trees,park)*(.40+.89*uDay+.24*uSnow)*keyLight();
  // Isolines of a warped field and a winding embankment promenade, not lot borders.
  float avenue=abs(sin(dot(q,vec2(.043,-.026))+2.7*canopy))*17.;
  float lane=min(avenue,abs(shore+9.));
  float pool=smoothstep(.42,.88,block*.52+roof*.48)*(1.-park*.8);
  vec3 glow=mix(vec3(.15,.62,.75),vec3(1.,.50,.16),canopy);
  float ribbon=.42*(1.-smoothstep(.27,.98+aa,lane))+.17*exp(-.42*lane);
  c+=glow*(.09+uLamps)*detail*(ribbon*(.44+.6*roof)+.39*pool);
  return mix(c,mistColor(normalize(vWorld-cameraPosition)),(.035+.066*canopy)*(1.-.58*uDay));
}
vec3 river(vec2 p,vec3 bay,vec2 footprint){
  float t=uTime*(.75+uWind),aa=1.-smoothstep(.12,1.2,length(footprint));
  float swell=sin(dot(p,vec2(.49,.24))+t)*.036+cos(dot(p,vec2(.16,-.82))-t*1.23)*.027;
  float ripple=sin(dot(p,vec2(.57,3.9))+t*1.8+10.*swell)*.043*aa;
  float chop=cos(dot(p,vec2(2.6,-1.3))-t*1.57)*.025*aa;
  vec3 n=normalize(vec3((swell+chop)*(.72+.62*uWind),1.,swell+ripple));
  vec3 eye=normalize(cameraPosition-vWorld),ray=reflect(-eye,n);
  float y=max(0.,ray.y);
  vec3 sky=mix(mix(uRim,uMid,smoothstep(0.,.26,y)),uTop,smoothstep(.22,.9,y));
  float grazing=1.-clamp(dot(eye,n),0.,1.);
  vec3 c=mix(vec3(.009,.048,.072)*(.65+uDay),sky,.23+.54*grazing*grazing);
  float sun=pow(max(dot(ray,uLight),1e-6),160.);
  float gold=pow(max(dot(ray,normalize(vec3(-.23,.12,-1.))),1e-6),64.);
  float moon=pow(max(dot(ray,normalize(vec3(.21,.30,-1.))),1e-6),136.);
  c+=vec3(1.,.65,.28)*(1.1*uDay*sun+uSunset*(.14+2.1*gold));
  c+=vec3(.52,.80,1.)*(1.45*uMoon*moon+uFlash*(.26+1.9*exp(-5.*length(ray-uFlashDir))));
  // Wind breaks each coloured reflection into a broad path and a narrow core.
  // Project from the fixed river chord, independent of the floating origin.
  float column=(bay.z+ray.x*max(0.,bay.x)*.84+ripple*27.+swell*17.)*.151;
  float fw=max(.002,fwidth(column));
  float seed=tileHash(vec2(floor(column),bay.y));
  vec3 lamp=mix(vec3(1.32,.45,.17),vec3(.07,.92,1.32),smoothstep(.35,.57,seed));
  lamp=mix(lamp,vec3(.93,.13,.62),smoothstep(.82,.96,seed));
  float x=abs(fract(column)-.5);
  float core=(1.-smoothstep(.052-fw,.052+fw,x))*(1.-smoothstep(.04,.23,fw));
  float halo=(1.-smoothstep(.04,.46+fw,x))*(1.-smoothstep(.21,.73,fw));
  float broken=.48+aa*(.19+7.2*ripple+4.6*chop);
  float reflection=(.45*halo+1.13*core)*broken*(.49+.63*seed);
  c+=uLamps*(lamp*reflection+vec3(.012,.017,.064))*exp(-.023*max(0.,bay.x));
  return c;
}
void main(){
  vec2 p=vWorld.xz+uOriginOffset.xz;
  vec2 fw=max(fwidth(p),vec2(.001));
  vec3 bay=channel(p,uBays[0]);
  for(int i=1;i<3;i++){
    vec3 candidate=channel(p,uBays[i]);
    if(candidate.x>bay.x)bay=candidate;
  }
  float water=smoothstep(-11.,7.,bay.x);
  float d=length(cameraPosition-vWorld);
  vec3 c=mix(district(p,fw,bay.x,d),river(p,bay,fw),water);
  float veil=.085*(1.-.65*uDay)+.64*smoothstep(150.,505.,d);
  pc_fragColor=vec4(atmosphere(c,veil),1.);gAux=vec4(0.);
}`,{...u,uBays:uniform(bays)});
}

export function createViaductDeckMRTMaterial(u,textures) {
  // The deck also retains its absolute (across, station) UV for world consumers.
  return raw(uvVertex.replace('in vec2 uv;', 'in vec2 uv1;').replace('vUv=uv;', 'vUv=uv1;'),surface+`
uniform float uWet,uLamps;
uniform sampler2D tNormal,tPuddle;
in vec2 vUv;
float stripe(float d,float halfWidth,float fw){return 1.-smoothstep(halfWidth,halfWidth+fw,d);}
void main(){
  vec2 p=vec2((vUv.x-.5)*14.4,vUv.y);
  vec2 fw=max(vec2(.001),fwidth(p));
  float wheel=1.-smoothstep(.10,.43,abs(abs(mod(p.x,3.6)-1.8)-.77));
  vec4 asphalt=texture(tNormal,p/2.);
  float puddle=clamp(texture(tPuddle,p/vec2(16.,32.)).r+.12*wheel,0.,1.);
  float sheltered=clamp(uShelter,0.,1.);
  float wet=clamp(uWet*mix(.42,1.,puddle)*(1.-.62*sheltered)+.16*sheltered*puddle,0.,1.);
  vec3 n=normalize(vNormal);
  vec3 lateral=dFdx(vWorld)*dFdy(p.y)-dFdy(vWorld)*dFdx(p.y);
  lateral*=sign(dFdx(p.x)*dFdy(p.y)-dFdy(p.x)*dFdx(p.y));
  vec3 right=normalize(lateral+vec3(1e-10,0.,0.)),forward=normalize(cross(n,right));
  n=normalize(n+(right*(asphalt.r*2.-1.)+forward*(asphalt.g*2.-1.))*(.72-.61*wet));
  float light=max(0.,dot(n,uLight)),lit=mix(shade(),1.,sheltered);
  vec3 c=mix(vec3(.108,.129,.141),vec3(.033,.054,.064),wet)*(.65+.66*asphalt.a-.05*wheel);
  float edge=stripe(abs(abs(p.x)-6.89),.057,fw.x);
  float dash=stripe(abs(mod(p.x+1.8,3.6)-1.8),.058,fw.x)*step(abs(p.x),5.2);
  dash*=stripe(abs(mod(p.y,8.)-4.),1.65,fw.y);
  c=mix(c,vec3(.78,.81,.77),max(edge,dash)*.9);
  c=mix(c,vec3(.75,.55,.21),stripe(abs(abs(p.x)-7.09),.027,fw.x));
  float joint=abs(mod(p.y+20.,40.)-20.);
  float grooves=.5+.5*cos(joint*270.);
  c=mix(c,vec3(.13,.17,.18)+(.18*grooves+.12*asphalt.a),stripe(joint,.085,fw.y)*(1.-smoothstep(.08,.38,fw.y)));
  c=mix(c,vec3(.75,.85,.90),uSnow*(1.-sheltered)*(.90-.64*wheel+.06*puddle));
  c*=mix(keyLight(1.-sheltered),vec3(.58,.66,.74),sheltered*.68)*mix(.55+.51*light+.19*uDay,.85,sheltered)*lit;
  float pool=sheltered*(.5+.5*cos(vUv.y*.7854));
  c+=mix(vec3(.1,.054,.019),vec3(.012,.095,.14),smoothstep(-6.,6.,p.x))*pool*(.35+wet);
  vec3 halfDir=normalize(normalize(cameraPosition-vWorld)+uLight);
  c+=vec3(.75,.83,.9)*pow(max(dot(n,halfDir),1e-6),mix(20.,108.,wet))*wet*lit*(1.-sheltered);
  c+=uFlash*(1.-sheltered)*wet*vec3(.18,.23,.32);
  pc_fragColor=vec4(atmosphere(c,0.),1.);
  gAux=vec4(0.,wet,1.,0.);
}`,{...u,tNormal:uniform(textures.normal),tPuddle:uniform(textures.puddle)});
}
// FX always render into a separate, single-colour framebuffer without a depth attachment.
export const fxDepth = `
uniform sampler2D tSceneDepth;
uniform vec2 uResolution,uClip;
float eyeZ(float z){return uClip.x*uClip.y/max(1e-6,uClip.y-z*(uClip.y-uClip.x));}
float softVisibility(float span){
  float gap=eyeZ(textureLod(tSceneDepth,gl_FragCoord.xy/max(uResolution,vec2(1.)),0.0).r)-eyeZ(gl_FragCoord.z);
  if(gap<=0.) discard;
  return smoothstep(0.,max(1e-5,span),gap);
}`;

export function createObstructionLights(u){
  return raw(precision+`
in vec3 position;in vec2 uv;in float aPhase;
uniform mat4 modelViewMatrix,projectionMatrix;
uniform float uTime,uLamps,uFog;
out vec2 vQuad;out float vPower;
void main(){
  vec4 eye=modelViewMatrix*vec4(position,1.);
  float d=length(eye.xyz);
  float pulse=.12+1.88*pow(max(.5+.5*cos(uTime*2.54+aPhase),1e-6),4.);
  vPower=pulse*(.34+uLamps)*exp(-d*(.0018+.019*uFog*uFog))*(1.-smoothstep(380.,615.,d));
  vQuad=uv*2.-1.;
  eye.xy+=vQuad*(1.2+.011*d);eye.z+=.16;
  gl_Position=projectionMatrix*eye;
}`,precision+fxDepth+`
in vec2 vQuad;in float vPower;out vec4 result;
void main(){
  float r2=dot(vQuad,vQuad);
  float beam=2.6*exp(-r2*88.)+.48*exp(-r2*6.);
  result=vec4(vec3(1.,.042,.017)*beam*vPower,softVisibility(.23));
}`,u,{transparent:true,depthWrite:false,depthTest:false,blending:T.AdditiveBlending});
}

export function createSignMRTMaterial(u,map){
  return raw(uvVertex,surface+`
in vec2 vUv;uniform sampler2D tSign;uniform float uLamps;
void main(){
  vec3 ink=texture(tSign,vUv).rgb;
  float reflectance=max(ink.r,max(ink.g,ink.b));
  vec3 c=ink*(.75+.3*uDay+.8*uLamps*reflectance);
  pc_fragColor=vec4(atmosphere(c,0.),1.);gAux=vec4(0.,0.,1.,0.);
}`,{...u,tSign:uniform(map)});
}
export function createBarrierGlass(u){
  return raw(uvVertex,precision+fxDepth+`
in vec2 vUv;in vec3 vWorld,vNormal;uniform vec3 cameraPosition,uMist;
out vec4 result;
void main(){
  float f=pow(max(1e-6,1.-abs(dot(normalize(vNormal),normalize(cameraPosition-vWorld)))),3.);
  float band=abs(fract(vUv.x*17.)-.5);
  float footprint=max(.00001,fwidth(vUv.x));
  float line=(1.-smoothstep(.018,.018+footprint*17.,band))*(1.-smoothstep(.002,.04,footprint));
  vec3 c=mix(vec3(.08,.29,.34),uMist*.8+vec3(.12,.24,.22),f);
  vec4 pane=vec4(c+line*.25,.16+.29*f+.18*line);
  if(vUv.y>1.5){
    float trace=1.-smoothstep(.01,.095,abs(vUv.x-.4*(vUv.y-2.)-.25));
    pane=vec4(mix(vec3(.008,.11,.23),vec3(.015,.51,.57),vUv.y-2.)+.12*trace,.5+.23*f);
  }
  result=vec4(pane.rgb,pane.a*softVisibility(.06));
}`,u,{transparent:true,depthWrite:false,depthTest:false,side:T.DoubleSide,forceSinglePass:true});
}
export function createLowerTrafficMaterial(u){
  return raw(uvVertex,surface+`
in vec2 vUv;uniform float uTime,uLamps;
void main(){
  float side=step(.5,vUv.x),lane=floor(vUv.x*6.);
  float trail=fract(vUv.y*.071+(side-.5)*uTime*(.64+.08*lane)+lane*.341);
  float pair=abs(abs(fract(vUv.x*6.)-.5)-.21);
  float glow=exp(-pair*13.)*exp(-trail*8.);
  vec3 lamps=mix(vec3(2.2,1.64,1.04),vec3(2.1,.18,.085),side);
  float fade=smoothstep(320.,530.,abs(vUv.y));
  vec2 footprint=fwidth(vUv);
  float detail=1.-smoothstep(.04,.46,footprint.x*6.+footprint.y*.071);
  if(vUv.x>1.5){
    float direction=step(3.,vUv.x);
    float head=fract(vUv.y*.048+(direction-.5)*uTime*1.58);
    glow=exp(-head*5.4)*smoothstep(0.,.022,head)*(1.-smoothstep(.15,.5,abs(fract(vUv.x)-.5)));
    lamps=mix(vec3(2.8,2.,1.15),vec3(3.,.26,.08),direction);
    detail=1.-smoothstep(.08,.55,footprint.y*.048);
  }
  vec3 c=vec3(.064,.091,.095)+lamps*glow*(.55+1.45*uLamps)*detail*(1.-fade);
  pc_fragColor=vec4(atmosphere(c,.06+1.2*fade),1.);gAux=vec4(0.,0.,1.,0.);
}`,u,{side:T.DoubleSide});
}
export function createMarkerMaterial(u){
  return raw(meshVertex.replace('out vec3 vWorld','in vec3 color; out vec3 vTint; out vec3 vWorld')
    .replace('vWorld=w.xyz','vTint=color;vWorld=w.xyz'),surface+`
in vec3 vTint;uniform float uLamps,uWet,uTime;
void main(){
  float beacon=step(vTint.g,.06);
  float lamps=max(uLamps,uShelter*.92);
  float power=mix(.45+1.35*lamps+.45*uWet,.35+2.5*pow(max(.5+.5*cos(uTime*4.),1e-6),6.),beacon);
  pc_fragColor=vec4(atmosphere(vTint*power,0.),1.);gAux=vec4(0.,0.,1.,0.);
}`,u,{side:T.DoubleSide});
}
export function createLampHalo(u){
  return raw(precision+`
in vec3 position;in vec2 uv;out vec2 vUV;uniform mat4 modelViewMatrix,projectionMatrix;
void main(){vUV=uv;vec4 eye=modelViewMatrix*vec4(position,1.);
  eye.xy+=(uv-.5)*2.15;eye.z+=.12;gl_Position=projectionMatrix*eye;}`,
  precision+fxDepth+`in vec2 vUV;uniform float uLamps,uShelter;out vec4 result;
void main(){float r=length(vUV-.5)*2.;
  vec3 tint=mix(vec3(1.,.75,.44),vec3(.38,.91,1.),uShelter);
  result=vec4(tint,max(0.,exp(-r*r*6.)-.0025)*max(uLamps,uShelter*.92)*.38*softVisibility(.10));}`,
  u,{transparent:true,depthTest:false,depthWrite:false,blending:T.AdditiveBlending});
}

// Translucent tinted glass for hero windshield & helmet goggles (fxScene only, never writes RT1).
export function createTintGlassFXMaterial(u, { tint='#3bd6c2', edge='#b8fff4',
  opacity=.26, fresnelPower=2.5, streak=.42, softSpan=.016 }={}) {
  return raw(uvVertex, precision+fxDepth+`
in vec2 vUv;in vec3 vWorld,vNormal,vLocal;
uniform vec3 cameraPosition,uLight,uMist,uRim,uTint,uEdge;
uniform float uOpacity,uFresnel,uStreak,uSoftSpan,uDay,uLamps,uTime;
out vec4 result;
void main(){
  vec3 n=normalize(vNormal)*(gl_FrontFacing?1.:-1.);
  vec3 eye=normalize(cameraPosition-vWorld);
  float ndv=clamp(abs(dot(n,eye)),0.,1.);
  float fres=pow(max(1.-ndv,1e-6),uFresnel);
  vec3 halfDir=normalize(eye+uLight);
  float spec=smoothstep(.86,.94,dot(n,halfDir))*1.15+pow(max(dot(n,halfDir),1e-6),42.)*.55;
  // Diagonal anime specular band gliding softly across the curved visor/windshield.
  float diag=vUv.x*1.35+vUv.y*.75-sin(uTime*.35)*.06;
  float gloss=(smoothstep(.44,.52,diag)-smoothstep(.56,.64,diag))*.72
             +(smoothstep(.69,.73,diag)-smoothstep(.75,.79,diag))*.38;
  vec3 env=mix(uTint,uEdge,.35+.55*fres)+uMist*.24+uRim*(.16+.24*fres);
  vec3 c=env*(.65+.45*uDay+.35*uLamps)+uEdge*(spec+gloss*uStreak);
  float a=clamp(uOpacity+.52*fres+gloss*uStreak*.38+spec*.28,0.,.88)*softVisibility(uSoftSpan);
  result=vec4(clamp(c,0.,6.),a);
}`, { ...u, uTint:uniform(new T.Color(tint)), uEdge:uniform(new T.Color(edge)),
    uOpacity:uniform(opacity), uFresnel:uniform(fresnelPower),
    uStreak:uniform(streak), uSoftSpan:uniform(softSpan) },
  { transparent:true, depthWrite:false, depthTest:false, side:T.DoubleSide });
}

// Soft volumetric headlight / fog-lamp cone (fxScene, additive, edge-softened to zero silhouette seams).
export function createVolumetricBeamFXMaterial(u, { color='#d8fff5', intensity=0, softSpan=.28 }={}) {
  return raw(uvVertex, precision+fxDepth+`
in vec2 vUv;in vec3 vWorld,vNormal,vLocal;
uniform vec3 cameraPosition,uColor;
uniform float uIntensity,uFog,uRain,uSnow,uSoftSpan;
out vec4 result;
void main(){
  if(uIntensity<=.001) discard;
  vec3 n=normalize(vNormal);
  vec3 eye=normalize(cameraPosition-vWorld);
  float edge=pow(max(min(abs(dot(n,eye)),1.),1e-6),1.75);
  float along=smoothstep(0.,.075,vUv.y)*pow(max(min(1.-vUv.y,1.),1e-6),1.85);
  float medium=1.+uFog*1.35+uRain*.42+uSnow*.55;
  float alpha=clamp(edge*along*uIntensity*medium*.32,0.,1.)*softVisibility(uSoftSpan);
  if(alpha<=.0005) discard;
  result=vec4(clamp(uColor*1.55,0.,6.),alpha);
}`, { ...u, uColor:uniform(new T.Color(color)), uIntensity:uniform(intensity), uSoftSpan:uniform(softSpan) },
  { transparent:true, depthWrite:false, depthTest:false, blending:T.AdditiveBlending, side:T.DoubleSide });
}

// Soft additive road-surface light pool (chassis underglow & headlight/fog ground projection).
export function createGroundPoolFXMaterial(u, { color='#22ffd8', intensity=.5, falloff=4.2, softSpan=.04 }={}) {
  return raw(uvVertex, precision+fxDepth+`
in vec2 vUv;in vec3 vWorld,vNormal,vLocal;
uniform vec3 uColor;
uniform float uIntensity,uFalloff,uSoftSpan,uWet,uFog;
out vec4 result;
void main(){
  if(uIntensity<=.001) discard;
  vec2 p=vUv*2.-1.;
  float r2=dot(p,p);
  if(r2>=1.) discard;
  float glow=exp(-r2*uFalloff)*(1.-smoothstep(.18,1.,sqrt(r2)));
  float wetBoost=1.+uWet*.82+uFog*.25;
  float a=clamp(glow*uIntensity*wetBoost,0.,1.)*softVisibility(uSoftSpan);
  result=vec4(clamp(uColor*1.55,0.,6.),a);
}`, { ...u, uColor:uniform(new T.Color(color)), uIntensity:uniform(intensity),
    uFalloff:uniform(falloff), uSoftSpan:uniform(softSpan) },
  { transparent:true, depthWrite:false, depthTest:false, blending:T.AdditiveBlending, side:T.DoubleSide });
}

// 3D pulsing ghostfire exhaust plasma flame (fxScene, additive, blue-white core + pulsing jade outer flame).
export function createGhostfireFlameFXMaterial(u, phase=0) {
  return raw(precision+`
in vec3 position,normal;in vec2 uv;
uniform mat4 modelMatrix,viewMatrix,projectionMatrix;
uniform float uTime,uTurbo,uIntensity,uPhase,uOverdrive;
out vec2 vUv;out vec3 vWorld,vNormal;
void main(){
  vUv=uv;
  float tip=uv.y;
  float freq=22.+16.*uTurbo;
  float sway=(.018+.052*uTurbo)*tip*tip;
  float flutter=1.+.16*sin(tip*13.-uTime*freq+uPhase)+.08*cos(tip*25.-uTime*(freq*1.4)-uPhase);
  vec3 pos=position;
  // Periodic necks stay anchored to the nozzle as the pulse moves through the jet.
  float stage=smoothstep(0.,.38,uOverdrive);
  float cell=tip*(4.+2.*uOverdrive);
  pos.xy*=1.-stage*.48*(1.-abs(fract(cell)-.5)*2.);
  flutter+=stage*.075*sin(43.*tip-uTime*78.+uPhase);
  pos.x=pos.x*flutter+sin(tip*10.-uTime*freq+uPhase)*sway;
  pos.y=pos.y*flutter+cos(tip*12.-uTime*(freq*1.15)+uPhase)*sway*.85;
  vec4 w=modelMatrix*vec4(pos,1.);
  vWorld=w.xyz;
  vNormal=normalize(transpose(inverse(mat3(modelMatrix)))*normal);
  gl_Position=projectionMatrix*viewMatrix*w;
}`, precision+fxDepth+`
in vec2 vUv;in vec3 vWorld,vNormal;
uniform vec3 cameraPosition;
uniform float uTime,uTurbo,uIntensity,uPhase,uOverdrive,uOverdrivePulse,uOverload;
uniform vec3 uFlameOuter,uFlameTurbo;
out vec4 result;
void main(){
  if(uIntensity<=.01) discard;
  float t=vUv.y;
  vec3 n=normalize(vNormal);
  vec3 eye=normalize(cameraPosition-vWorld);
  float body=pow(max(abs(dot(n,eye)),1e-6),.65);
  float pulse=.84+.16*sin(uTime*(26.+18.*uTurbo)-t*14.+uPhase);
  float streak=.72+.28*sin(vUv.x*18.84956+sin(t*11.-uTime*29.+uPhase)*1.8);
  float tongue=smoothstep(0.,.06,t)*pow(max(1.-t,1e-6),1.25-.35*uTurbo);
  float coreMask=(1.-smoothstep(.04,.65,t))*pow(max(body,1e-6),1.3);
  vec3 outerCol=mix(uFlameOuter,uFlameTurbo,uTurbo);
  vec3 coreCol=vec3(2.3,3.7,4.5);
  float stage=smoothstep(0.,.38,uOverdrive);
  float cell=t*(4.+2.*uOverdrive);
  float throat=abs(fract(cell)-.5);
  float ring=1.-smoothstep(.024,.095,throat);
  float arc=.5+.5*cos(6.2831853*cell+vUv.x*6.2831853);
  outerCol=mix(outerCol,mix(vec3(.09,2.3,3.45),vec3(1.26,.16,3.6),arc),stage);
  coreCol=mix(coreCol,vec3(5.1,5.4,5.7),stage);
  coreMask=max(coreMask,stage*max(ring,.68*body*(1.-t)));
  pulse+=stage*(.12+.11*sin(uTime*84.-t*24.+uPhase)+.5*ring);
  tongue*=1.+stage*(t+.36*ring);
  vec3 col=mix(outerCol,coreCol,coreMask)*pulse*streak*(.78+1.15*uIntensity);
  col+=vec3(2.7,1.75,.48)*uOverdrivePulse;
  float alpha=clamp(body*tongue*(.48+.48*uIntensity)*streak,0.,1.)*(1.-.88*uOverload)*softVisibility(.08);
  if(alpha<=.001) discard;
  result=vec4(clamp(col,0.,9.),alpha);
}`, { ...u, uTurbo:uniform(0), uIntensity:uniform(.4), uPhase:uniform(phase),
    uFlameOuter:uniform(new T.Color(.04,1.35,1.15)), uFlameTurbo:uniform(new T.Color(.12,2.45,2.15)) },
  { transparent:true, depthWrite:false, depthTest:false, blending:T.AdditiveBlending, side:T.DoubleSide });
}

// Single-target additive fire, composited only after the MRT stylization pass.
// Geometry-specific kernels return a linear radiance and a coverage, never an aux value.
const burnFrame = `
uniform float uTime,uOverload,uOverloadPulse,uOverloadExtreme,uOverloadBrake,uOverloadThrust,uOverloadThrustPulse;
`;
const burnVertex = `
void main(){
  vUv=uv;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
export function createBurnFXMaterial(u, kernel, vertex=burnVertex) {
  return raw(precision+burnFrame+`
in vec3 position;in vec2 uv;
uniform mat4 modelViewMatrix,projectionMatrix;
out vec2 vUv;
`+vertex, precision+fxDepth+burnFrame+`
in vec2 vUv;
out vec4 result;
const vec3 cherry=vec3(2.9,.044,.008), flame=vec3(4.5,.45,.06), gold=vec3(6.5,2.2,.35);
`+kernel+`
void main(){
  vec4 fire=burn();
  if(fire.a<.001)discard;
  result=vec4(clamp(fire.rgb,0.,12.),clamp(fire.a,0.,1.)*softVisibility(.065));
}`, u, { transparent:true, depthTest:false, depthWrite:false, blending:T.AdditiveBlending,
    side:T.DoubleSide, forceSinglePass:true });
}

export function createAfterburnerFXMaterial(u, phase) {
  return createBurnFXMaterial({ ...u, uPhase:uniform(phase) }, `
uniform float uPhase;
in float vFacing;
vec4 burn(){
  float t=vUv.y, a=vUv.x*6.2831853;
  float curl=.5+.5*sin(3.*a-20.*t+11.*uTime+uPhase+sin(10.*t-18.*uTime));
  float ridge=1.-smoothstep(.02,.15,abs(fract(t*5.5-.06*sin(uTime*22.))-.5));
  float flicker=.75+.25*cos(t*35.-uTime*32.+uPhase);
  float core=smoothstep(.1,.76,abs(vFacing))*(1.-smoothstep(.06,.7,t));
  vec3 col=mix(cherry,flame,clamp(curl*(1.-t)+ridge*.55,0.,1.));
  col=mix(col,gold,core)+vec3(1.4,1.35,.86)*core*core;
  col+=flame*ridge*flicker;
  float fade=1.-smoothstep(.37,1.,t+.15*(1.-curl));
  float aFire=(.17+.21*curl+.32*core+.21*ridge)*fade*flicker;
  return vec4(col,aFire*uOverload*(gl_FrontFacing?1.:.44));
}`, `
in vec3 normal;
uniform mat3 normalMatrix;
uniform float uPhase;
out float vFacing;
void main(){
  vUv=uv;
  float t=uv.y, angle=uv.x*18.84956-20.*t+11.*uTime+uPhase;
  float wave=6.2831853*(t*5.5-.06*sin(uTime*22.));
  vec3 p=position;
  p.xy*=1.+.21*cos(wave)+.16*sin(angle)+.09*sin(32.*t-uTime*25.);
  p.xy+=t*t*.088*vec2(cos(12.*t-uTime*19.+uPhase),sin(9.*t-uTime*22.));
  vec4 viewPos=modelViewMatrix*vec4(p,1.);
  vec3 viewN=normalMatrix*normal;
  vFacing=dot(viewN/max(length(viewN),1e-6),-viewPos.xyz/max(length(viewPos.xyz),1e-6));
  gl_Position=projectionMatrix*viewPos;
}`);
}
