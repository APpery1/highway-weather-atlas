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
const SUN_DAY = new T.Vector3(-.73, .66, -.37).normalize();
const SUN_DUSK = new T.Vector3(-.43, .22, -.88).normalize();
const SUN_MIST = new T.Vector3(.36, .33, -.87).normalize();
const SUN_SNOW = new T.Vector3(-.52, .46, -.72).normalize();
const MOON = new T.Vector3(.24, .42, -.87).normalize();
const RAY_DAY = new T.Vector3(1.08,.98,.80), RAY_DUSK = new T.Vector3(1.88,.72,.22);
const RAY_MIST = new T.Vector3(1.92,1.36,.64), RAY_SNOW = new T.Vector3(.84,.94,1.08);

// Shared uniform cells, not cloned per mesh. All colours here are scene-linear.
export function frameUniforms() {
  const u = {}, uShadowMatrix0 = uniform(new T.Matrix4());
  for (const name of ['Graffiti','Day','Moon','Flash','Time','Wet','Snow','Fog','Rooms','Lamps','Shelter',
    'Sunset','Wind','Rain','Thunder','FallSpeed','Flakes','Haze','Clouds','CloudBright','SpeedNorm',
    'Overdrive','OverdrivePulse','Overload','OverloadPulse','OverloadExtreme','OverloadBrake','OverloadThrust','OverloadThrustPulse',
    'BeatPulse','BeatEnergy','SyncPulse','DraftCharge','SlingshotPulse']) {
    u['u'+name] = uniform(0);
  }
  for (const name of ['Top','Mid','Rim','Mist']) u['u'+name] = uniform(new T.Color());
  return Object.assign(u, {
    uOriginOffset: uniform(new T.Vector3()), uDeckY: uniform(0),
    uLocalPos: uniform(Array.from({length:12},()=>new T.Vector4(0,0,0,0))),
    uLocalColor: uniform(Array.from({length:12},()=>new T.Vector4())),
    uLocalCount: uniform(0), uValleyHaze: u.uHaze,
    uExposure: uniform(1), uRayStrength: uniform(0), uRayColor: uniform(new T.Vector3()),
    uLight: uniform(SUN_DAY.clone()),
    uFlashDir: uniform(new T.Vector3(0,.2,-1).normalize()),
    uShadowMatrix0, uShadowMatrix: uShadowMatrix0, uShadowMatrix1: uniform(new T.Matrix4()),
    uShadowLight: uniform(SUN_DAY.clone()), tShadow: uniform(null),
    uShadowStrength: uniform(1), uCloudShadow: uniform(.92),
    tSceneDepth: uniform(null), uResolution: uniform(new T.Vector2(1,1)),
    uClip: uniform(new T.Vector2(.15, 640)), tAtlas: uniform(null)
  });
}
const fields = { Day:'day', Moon:'moon', Wet:'wet', Snow:'snowCover', Fog:'fog', Rooms:'rooms',
  Lamps:'lamps', Sunset:'sunsetAmount', Wind:'wind', Rain:'rain', Thunder:'thunder', FallSpeed:'fallSpeed',
  Flakes:'flakes', Haze:'hazeBands', Clouds:'clouds', CloudBright:'cloudBright' };
const weatherKeys = Object.keys(fields).map(name => ['u'+name, fields[name]]);
export function syncWeather(u, s, time, speed, overdrivePulse = 0) {
  for (let i = 0; i < weatherKeys.length; i++) {
    const key = weatherKeys[i];
    u[key[0]].value = s[key[1]];
  }
  const light = u.uLight.value, flash = u.uFlash.value;
  const { thunder, moon, snow, hazeBands: haze } = s;
  // Day is linear even when a transition is interrupted mid-sunset. Separate
  // the brief warm sky arc from actual dusk coverage and delayed snow cover.
  const fair = Math.max(0, 1 - thunder - moon - snow - haze);
  const dusk = T.MathUtils.clamp((fair + .44*thunder + .72*snow + .56*haze - s.day)/.64, 0, fair);
  const sunny = fair - dusk;
  // Blend radiance, not just hue, through interrupted weather transitions.
  const rays = haze + .82*dusk + .24*sunny + .12*snow;
  u.uRayStrength.value = rays;
  u.uRayColor.value.copy(RAY_MIST).multiplyScalar(haze).addScaledVector(RAY_DUSK,.82*dusk)
    .addScaledVector(RAY_DAY,.24*sunny).addScaledVector(RAY_SNOW,.12*snow).divideScalar(Math.max(rays,1e-6));
  u.uShadowStrength.value = sunny + .96*dusk + .48*snow + .56*haze + .24*moon
    + thunder*Math.min(.92, .15 + .85*flash);
  u.uCloudShadow.value = .92*sunny + .45*dusk + .20*snow + .15*haze;
  light.copy(SUN_DAY).multiplyScalar(sunny + thunder).addScaledVector(SUN_DUSK, dusk)
    .addScaledVector(SUN_MIST, haze).addScaledVector(SUN_SNOW, snow).addScaledVector(MOON, moon)
    .lerp(SUN_DUSK, Math.max(0, s.sunsetAmount - dusk)).normalize();
  if (thunder > 0 && flash > .04) {
    light.copy(u.uFlashDir.value);
    // Bound the elevation *after* normalization, even for a downhill strike.
    light.y = Math.max(light.y, .22*Math.hypot(light.x,light.z)/Math.sqrt(1-.22*.22));
    light.normalize();
  }
  u.uShadowLight.value.copy(light);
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
uniform sampler2D tAtlas;
uniform vec3 uLight,uMist,cameraPosition;
uniform float uFog,uDay,uSunset,uSnow,uThunder,uTime,uValleyHaze,uDeckY;
vec3 mistColor(vec3 ray){
  float glow=max(0.,dot(ray,uLight));
  vec3 tint=mix(uMist,vec3(.96,.47,.24),uSunset*(.15+.48*glow*glow));
  if(uValleyHaze>0.)tint=mix(tint,vec3(.89,.72,.46),uValleyHaze*pow(max(1e-6,glow),12.));
  return tint;
}
vec3 airLight(vec3 c,vec3 ray,float d,float extra){
  float baseDensity=mix(.0013,.00038,uDay*(1.-uFog));
  float density=baseDensity+.042*uFog*uFog;
  if(uValleyHaze>0.){
    // Reconstruct endpoint height for both the mesh and the distant harbour.
    float height=cameraPosition.y-uDeckY+ray.y*d;
    float valley=1.-smoothstep(-12.,14.,height);
    float bank=max(valley,smoothstep(180.,370.,d));
    density=mix(density,mix(.65*baseDensity,density,bank),uValleyHaze);
    extra*=mix(1.,.18+.82*bank,uValleyHaze);
  }
  float optical=(density*d+extra)*(1.-.26*uSunset*(1.-smoothstep(90.,320.,d)));
  return mix(c,mistColor(ray),clamp(1.-exp(-optical),0.,.985));
}
float skylineFade(float d){return smoothstep(380.,615.,d);}
`;
export const cityHorizon = `
uniform vec3 uRim,uMid,uTop;
uniform float uRooms,uClouds,uCloudBright;
vec2 skyUV(vec3 ray){
  float az=dot(ray.xz,ray.xz)<1e-10?0.:atan(ray.x,-ray.z);
  return vec2(az/6.2831853,asin(clamp(ray.y,-1.,1.))/3.14159265)+.5;
}
vec3 clearSky(vec3 ray){
  vec3 sky=mix(mix(uRim,uMid,smoothstep(0.,.24,ray.y)),uTop,smoothstep(.20,.86,ray.y));
  float facing=max(0.,dot(ray.xz,normalize(uLight.xz)));
  float belt=exp(-8.*abs(ray.y-.095))*(.18+.82*facing*facing*facing);
  if(uValleyHaze>0.){
    float disc=max(0.,1.-dot(ray,uLight));
    sky+=uValleyHaze*vec3(1.35,.77,.21)*(.38*exp(-28.*disc)+exp(-210.*disc));
  }
  return sky+vec3(1.05,.245,.027)*belt*uSunset;
}
// The dome and reflected rays must see the same moving clouds, not a drifting skyline.
vec3 cloudBank(vec3 ray,vec2 uv){
  vec2 curl=sin(ray.xy*29.+ray.z*18.+uTime*vec2(.31,-.23));
  vec2 drift=vec2(.00062*uTime,0.)+curl*vec2(.00064,.0011)*(1.-abs(ray.y));
  return textureLod(tAtlas,uv+drift,0.).rgb;
}
float cloudVeil(vec3 bank){
  return mix(bank.r*clamp(.15+1.48*uClouds,0.,1.),.97*bank.b,uCloudBright);
}
// Sample the same low ceiling in the dome and on reflective cladding.
// The second sheet advects independently; the coastline (atlas alpha) stays put.
vec3 weatherSky(vec3 sky,vec3 ray,vec2 uv,vec3 bank){
  if(uSnow>0.){
    float bankTop=smoothstep(.06,.24,ray.y);
    vec3 winter=clearSky(ray)+vec3(.062,.14,.21)*exp(-24.*abs(ray.y-.125));
    vec3 silver=mix(vec3(.165,.287,.475),vec3(.94,1.06,1.18),smoothstep(.22,.84,bank.g));
    float cover=clamp(.39*bank.r+.68*bank.b,0.,1.)*bankTop;
    sky=mix(sky,mix(winter,silver,cover),uSnow);
  }
  if(uThunder>0.){
    vec2 roll=vec2(.0027*uTime,.043+.018*sin(ray.x*11.+ray.z*8.+uTime*.53));
    vec3 low=textureLod(tAtlas,vec2(uv.x,.5+(uv.y-.5)*1.47)+roll,0.).rgb;
    float relief=.56*bank.g+.44*low.g-.21*low.b;
    float slit=smoothstep(.52,.79,relief)*(1.-.74*bank.b);
    vec3 belly=mix(vec3(.013,.023,.049),vec3(.108,.171,.235),smoothstep(.12,.69,relief));
    belly+=vec3(.29,.445,.49)*slit;
    float veil=smoothstep(.028,.123,ray.y+.024*(low.r+bank.b))*(.77+.23*bank.r);
    sky=mix(sky,mix(clearSky(ray),belly,veil),uThunder);
  }
  return sky;
}
vec3 eveningSky(vec3 sky,vec3 ray,vec3 bank,float pixel){
  vec3 solar=normalize(uLight),offset=ray-solar;
  float distSun=length(offset),mie=.072/(.072+distSun*distSun);
  float forward=max(0.,dot(ray,solar));
  float halo=exp(-distSun*4.2);
  sky+=vec3(1.19,.48,.073)*halo+vec3(.59,.118,.018)*mie;

  // Let the sun graze the underside of the cumulus. The denser upper
  // lobes stay violet even when their thin windward lips transmit gold.
  float sheet=smoothstep(.68,1.,bank.r)*(1.-smoothstep(.28,.76,ray.y));
  float veil=clamp(.81*bank.b+.26*sheet,0.,1.)*min(1.,1.8*uClouds);
  float edge=4.*veil*(1.-veil);
  float base=1.-smoothstep(.095,.48,ray.y);
  float underside=base*(1.-smoothstep(.24,.78,bank.g));
  float lip=edge*smoothstep(.28,.85,bank.g);
  float burn=clamp((1.24*underside+.69*lip)*(.35+.65*forward)+.46*mie,0.,1.);
  vec3 cloud=mix(vec3(.034,.022,.105),vec3(.285,.049,.123),base*(.42+.58*forward));
  cloud=mix(cloud,vec3(1.48,.235,.032),burn);
  cloud+=vec3(1.81,.78,.104)*mie*(edge+.78*underside);
  sky=mix(sky,cloud,veil)+vec3(.89,.248,.038)*edge*mie;

  // Slight vertical compression at the lower limb from atmospheric refraction.
  offset.y*=1.035+.035*smoothstep(0.,.042,-offset.y);
  float radius=length(offset),aa=max(.0014,.6*pixel);
  float disc=1.-smoothstep(.042-aa,.042+aa,radius);
  vec3 gold=mix(vec3(5.4,3.16,1.22),vec3(2.82,.42,.037),smoothstep(.012,.042,radius));
  return mix(sky,gold,disc*(1.-.31*veil));
}
vec3 harbourLight(vec3 sky,vec3 ray,vec2 uv,vec2 footprint){
  float layer=textureLod(tAtlas,uv,0.).a;
  if(layer<=0. && ray.y>.035)return sky;
  vec2 sunDir=uLight.xz/max(length(uLight.xz),.001);
  float solar=max(0.,dot(ray.xz,sunDir));
  float warmth=solar*solar*solar*(uDay+.72*uSunset);
  float spur=smoothstep(.12,.23,layer);
  vec3 rock=mix(vec3(.028,.046,.105),mix(vec3(.21,.41,.68),vec3(.105,.202,.417),spur),uDay);
  rock+=vec3(.39,.19,.073)*warmth*smoothstep(.07,.21,ray.y);
  rock+=vec3(.46,.105,.025)*uSunset*warmth*smoothstep(.035,.19,ray.y);
  if(uSnow>0.){
    float folds=sin(37.*ray.x+52.*ray.z)+.46*sin(131.*ray.x-83.*ray.z);
    float ridge=ray.y+.016*folds-.025*spur;
    float snowline=smoothstep(.092,.164,ridge);
    vec3 crest=mix(vec3(.49,.67,.92),vec3(1.02,1.09,1.16),smoothstep(-.4,1.2,folds+solar));
    rock=mix(rock,crest,uSnow*snowline);
  }
  vec3 coast=airLight(rock,ray,600.,(.69-.38*spur)*(1.-.88*uSnow));
  if(layer>.28){
    // Quantize the lot count, not the aerial perspective. Interpolating
    // frequencies at an antialiased silhouette makes the windows swim.
    float tier=step(.56,layer)+step(.80,layer);
    float count=209.-64.*tier;
    float lot=uv.x*count+.37*tier;
    float x=fract(lot),fw=max(.001,footprint.x*count);
    float side=dot(vec2(-ray.z,ray.x),sunDir);
    float facet=(smoothstep(.54-fw,.54+fw,x)-.5)*side;
    float rim=1.-smoothstep(.018,.082+fw,abs(x-.54));
    float detail=1.-smoothstep(.12,.46,fw);
    float floors=449.-tier*59.,row=uv.y*floors;
    float dy=max(.001,footprint.y*floors);
    float band=(1.-smoothstep(.056-dy,.056+dy,abs(fract(row)-.5)))*(1.-smoothstep(.10,.42,dy));
    vec3 face=mix(vec3(.021,.036,.088),vec3(.135,.227,.386),uDay);
    face*=.82+.24*smoothstep(.01,.16,ray.y)+.52*facet*detail-.15*band;
    face+=vec3(.32,.202,.092)*(.31*warmth+uDay*detail*(.14*rim+.42*max(facet,0.)));
    if(uRooms>.001){
      float columns=4.+tier*2.;
      vec2 grid=vec2(lot*columns,row);
      vec2 cell=floor(grid);
      cell.x=mod(cell.x,count*columns);
      float key=fract(dot(fract(cell*vec2(.307,.561)),vec2(37.81,11.29)));
      float pixel=length(vec2(fw*columns,dy));
      float pin=(1.-smoothstep(.055,.34+pixel*.24,length(fract(grid)-.5)))*(1.-smoothstep(.32,.88,pixel));
      float lights=pin*smoothstep(.64,.93,key)*uRooms*uRooms;
      face+=mix(vec3(.29,.82,1.2),vec3(1.74,.81,.29),fract(key*31.))*lights*
        (.83+.17*sin(uTime*1.21+cell.x+key*23.))*(1.-uFog);
    }
    float depth=smoothstep(.38,.96,layer);
    float haze=.56-.42*depth+.21*(1.-smoothstep(.01,.083,ray.y));
    if(uSnow>0.){
      float above=textureLod(tAtlas,uv+vec2(0.,.0016),0.).a;
      float roof=smoothstep(.045,.18,layer-above);
      face=mix(face,vec3(.73,.88,1.05),uSnow*max(roof,.15+.48*band));
    }
    vec3 city=airLight(face,ray,540.-143.*depth,haze*(1.-.8*uSnow));
    coast=mix(coast,city,smoothstep(.28,.414,layer));
  }
  sky=mix(sky,coast,smoothstep(0.,.095,layer));
  return mix(mistColor(ray),sky,smoothstep(-.038,.035,ray.y));
}
vec3 harbourLight(vec3 sky,vec3 ray,vec2 uv){
  return harbourLight(sky,ray,uv,fwidth(uv));
}
`;
const surface = precision + mrtOutputs + cityAir + `
in vec3 vWorld,vNormal,vLocal;
uniform vec3 uOriginOffset;
uniform float uMoon,uFlash,uShelter,uShadowStrength,uCloudShadow;
uniform sampler2D tShadow;
uniform mat4 uShadowMatrix0,uShadowMatrix1;
uniform vec4 uLocalPos[12],uLocalColor[12];
uniform float uLocalCount;
// The optional axis broadens only the longitudinal slope of wet asphalt.
vec3 localLighting(vec3 worldPos,vec3 n,vec3 eye,vec3 albedo,float rough,float specScale,vec3 streak){
  vec3 sum=vec3(0.);
  float exponent=mix(142.,9.,rough);
  for(int i=0;i<12;i++){
    if(float(i)>=uLocalCount)break;
    float invR2=uLocalPos[i].w;
    if(invR2<=0.)continue;
    vec3 delta=uLocalPos[i].xyz-worldPos;
    float dist2=dot(delta,delta),r2=dist2*invR2;
    if(r2>=1.)continue;
    float f=max(0.,1.-r2),atten=f*f/(1.+.28*dist2);
    vec3 L=delta*inversesqrt(max(1e-8,dist2)),H=L+eye;
    H*=inversesqrt(max(1e-8,dot(H,H)));
    float nl=dot(n,L),diffuse=smoothstep(-.32,.78,nl);
    float slope=dot(H,streak),nh=max(0.,dot(n,H));
    float gloss=pow(max(1e-6,min(1.,nh*nh+slope*slope)),.5*exponent);
    float spec=gloss*smoothstep(-.03,.19,nl)*uLocalColor[i].w*specScale;
    sum+=uLocalColor[i].rgb*atten*((.055+.84*albedo)*diffuse+spec);
  }
  return clamp(sum,0.,2.6);
}
vec3 localLighting(vec3 worldPos,vec3 n,vec3 eye,vec3 albedo,float rough,float specScale){
  return localLighting(worldPos,n,eye,albedo,rough,specScale,vec3(0.));
}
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
  if(uShadowStrength<=.001)return 1.;
  vec3 p0=(uShadowMatrix0*vec4(vWorld+vNormal*.035,1.)).xyz*.5+.5;
  vec3 p1=(uShadowMatrix1*vec4(vWorld+vNormal*.22,1.)).xyz*.5+.5;
  float edge0=max(abs(p0.x-.5),abs(p0.y-.5));
  float edge1=max(abs(p1.x-.5),abs(p1.y-.5));
  float fade0=p0.z>0. && p0.z<1.?smoothstep(.38,.48,edge0):1.;
  float fade1=p1.z>0. && p1.z<1.?smoothstep(.42,.50,edge1):1.;
  if(fade0>=1. && fade1>=1.)return 1.;
  float ndotl=clamp(dot(vNormal,uLight),0.,1.);
  float bias0=.00045+.00055*(1.-ndotl);
  float bias1=.0011+.0014*(1.-ndotl);
  const vec2 disk[12]=vec2[12](
    vec2(-.13,.09),vec2(.32,.24),vec2(.12,-.37),vec2(-.45,-.26),
    vec2(-.31,.57),vec2(.12,.88),vec2(.64,.62),vec2(.89,.04),
    vec2(.65,-.53),vec2(-.18,-.90),vec2(-.78,-.58),vec2(-.88,.18));
  const vec2 cityDisk[8]=vec2[8](
    vec2(.21,-.15),vec2(-.34,.23),vec2(.24,.62),vec2(-.29,-.57),
    vec2(.83,.25),vec2(-.84,-.12),vec2(.46,-.81),vec2(-.47,.83));
  float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float angle=ign*6.2831853;
  vec2 rot=vec2(cos(angle),sin(angle));
  mat2 spin=mat2(rot,vec2(-rot.y,rot.x));
  const vec2 texel=1./vec2(2048.,1024.);
  float nearVis=1.,farVis=1.,cityVis=1.;
  if(fade0<1.){
    vec2 uv0=vec2(.5*p0.x,p0.y);
    for(int i=0;i<12;i++){
      vec2 tap=uv0+2.*texel*(spin*disk[i]);
      float depth=textureLod(tShadow,clamp(tap,vec2(.0015,.0015),vec2(.4985,.9985)),0.).r;
      nearVis-=step(depth,p0.z-bias0)/12.;
    }
  }
  if(fade1<1.){
    vec2 uv1=vec2(.5+.5*p1.x,p1.y);
    for(int i=0;i<8;i++){
      vec2 tap=uv1+2.4*texel*(spin*cityDisk[i]);
      float depth=textureLod(tShadow,clamp(tap,vec2(.5015,.0015),vec2(.9985,.9985)),0.).r;
      float block=step(depth,p1.z-bias1)*(1.-fade1)/8.;
      farVis-=block;
      // Buildings only cast into the far tile. Keep distant blockers over
      // the entire near tile, not the coarse duplicate of a tyre or rail.
      cityVis-=block*smoothstep(2.,5.,(p1.z-depth)*479.);
    }
  }
  float vis=mix(min(nearVis,cityVis),farVis,fade0);
  return mix(1.,.24+.76*vis,uShadowStrength);
}
float cloudShadow(){
  if(uCloudShadow<.001)return 1.;
  float tCloud=max(0.,(145.-vWorld.y)/max(.22,uLight.y));
  vec2 pCloud=anchored().xz+uLight.xz*tCloud;
  // Integral windings in both axes keep the 4096 m origin wrap invisible.
  vec2 p=(pCloud+vec2(.94,.39)*uTime)/4096.;
  float bend=sin(6.2831853*dot(p,vec2(3.,-5.))+.045*uTime);
  float lon=dot(p,vec2(7.,2.))+.013*bend;
  float lat=.72+.14*sin(6.2831853*dot(p,vec2(-2.,6.))+.23*bend);
  float cloud=textureLod(tAtlas,vec2(lon,lat),0.).b;
  return 1.-(.50-.07*uDay)*uCloudShadow*(1.-uShelter)*smoothstep(.04,.97,cloud);
}
float tileHash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*vec3(.127,.183,.219));
  q+=dot(q,q.yzx+19.71); return fract(q.x*q.y+q.z);
}
// Differentiate the continuous position at the call site, before cell folding.
// Crystal positions and facet normals are fixed in the world, never in screen space.
vec3 snowSurface(vec3 pos,vec3 n,vec3 eye,float direct,vec2 fwPos){
  float face=smoothstep(-.18,.64,dot(n,uLight))*direct;
  float sky=.13+.14*max(n.y,0.);
  vec3 ice=mix(vec3(.52,.69,.90),vec3(1.06,1.11,1.16),mix(sky,1.,face));
  float px=max(fwPos.x,fwPos.y)*9.;
  if(px<.86){
    vec2 plane=abs(n.y)>.45?pos.xz:(abs(n.x)>abs(n.z)?pos.zy:pos.xy);
    vec2 grid=plane*9.,cell=floor(grid);
    vec2 jitter=vec2(tileHash(cell),tileHash(cell+51.));
    vec3 grain=vec3(tileHash(cell-16.),tileHash(cell+7.),tileHash(cell+23.))*2.-1.;
    vec3 facet=n+grain*.94,h=eye+uLight;
    facet*=inversesqrt(max(dot(facet,facet),1e-8));
    h*=inversesqrt(max(dot(h,h),1e-8));
    float glint=smoothstep(.964,.998,dot(facet,h));
    float radius=length(fract(grid)-.23-.54*jitter);
    float pin=1.-smoothstep(.025,.14+.29*px,radius);
    ice+=vec3(2.7,3.35,4.1)*glint*pin*direct*(1.-smoothstep(.17,.86,px));
  }
  return ice;
}`;

export function createCelMRTMaterial(u, { color='#237c68', id=.2, protect=true, speedProtect=protect,
  emission='#000000', strength=0, lamp=false, finish=0, localFinish=false,
  spec=0, specColor='#e6fff7', rimColor='#6f8b92', rimStrength=.62, pulse=.03,
  neon=false, side=T.FrontSide }={}) {
  return raw(meshVertex, surface + `
uniform vec3 uBase,uEmission,uSpecColor,uRimColor;
uniform float uHaze;
uniform float uOverdrive,uOverdrivePulse,uNeon,uOverload,uOverloadExtreme,uBeatPulse,uBeatEnergy;
uniform float uPart,uProtect,uSpeedProtect,uGlow,uLamp,uLamps,uFinish,uLocalFinish,uSpec,uRimStrength,uPulse;
void main(){
  vec3 n=normalize(vNormal)*(gl_FrontFacing?1.:-1.);
  vec3 eye=normalize(cameraPosition-vWorld);
  float direct=1.-.65*uShelter;
  float sunFactor=shade()*cloudShadow();
  float visibility=sunFactor*direct;
  float light=dot(n,uLight);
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
  c=mix(cool,c*keyLight(),visibility);
  if(uSpec>.001){
    vec3 halfDir=(eye+uLight)/max(1e-6,length(eye+uLight));
    float glint=smoothstep(.85,.91,dot(n,halfDir))*smoothstep(-.02,.08,light);
    float broad=pow(max(dot(n,halfDir),1e-6),24.)*.28*smoothstep(-.1,.2,light);
    c+=uSpecColor*(glint*.55+broad)*uSpec*keyLight()*visibility;
  }
  float edge=1.-clamp(dot(eye,n),0.,1.);
  float sunsetRim=uSunset*visibility*smoothstep(-.12,.47,dot(n,uLight));
  c+=edge*edge*edge*(uRimColor*uRimStrength+vec3(1.64,.76,.21)*sunsetRim);
  c+=vec3(.12,.22,.28)*uShelter*(.26+edge*edge*.74);
  c+=localLighting(vWorld,n,eye,base,mix(.72,.24,clamp(uSpec,0.,1.)),.10+.76*uSpec);
  vec3 emission=uEmission;
  if(uGlow>.5 && uBase.r>uBase.g*1.6) emission*=1.+.55*uHaze;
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
  float beatNeon=1.+(uNeon>.5?.28*uBeatPulse+.14*uBeatEnergy:0.);
  c+=emission*uGlow*mix(1.,uLamps,uLamp)*(1.-uPulse+uPulse*sin(uTime*2.))*beatNeon;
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

// Architecture only. All lengths are metres; take differentials before folding
// coordinates into cells or diverging into material / coverage branches.
const architecture=surface+cityHorizon+`
uniform float uHaze,uLamps;
float skyPixel,sunFactor;
float stroke(float x,float radius,float pixel){
  float w=max(.0001,pixel);
  return min(1.,2.*radius/w)*(1.-smoothstep(max(0.,radius-.5*w),radius+.5*w,abs(x)));
}
float repeatLine(float x,float period,float radius,float pixel){
  return stroke(mod(x+.5*period,period)-.5*period,radius,pixel)*
    (1.-smoothstep(.18,.56,pixel/period));
}
float rect(vec2 p,vec2 size,vec2 pixel){
  return stroke(p.x,size.x,pixel.x)*stroke(p.y,size.y,pixel.y);
}
vec3 unitDir(vec3 v){return v*inversesqrt(max(dot(v,v),1e-12));}
mat3 surfaceFrame(vec3 n){
  // For walls B.y = length(n.xz), so positive relief along B faces the sky.
  vec3 t=abs(n.y)<.92?cross(vec3(0.,1.,0.),n):vec3(1.,0.,0.)-n*n.x;
  t=unitDir(t);
  return mat3(t,cross(n,t),n);
}
vec3 relief(mat3 basis,vec2 slope){return unitDir(basis*vec3(slope,1.));}
vec3 sampleSkyEnv(vec3 ray,float rough){
  vec3 r=unitDir(ray);
  vec2 uv=skyUV(r);
  vec3 bank=cloudBank(r,uv);
  float angle=length(r-uLight);
  vec3 clear=clearSky(r);
  float veil=cloudVeil(bank);
  vec3 fair=mix(vec3(.18,.31,.59),vec3(.85,1.02,1.23),smoothstep(.15,.62,bank.g));
  fair=mix(fair,vec3(1.55,1.43,1.24),smoothstep(.66,.91,bank.g));
  vec3 cloud=mix(mix(.52*uMid,.98*uRim,bank.g)+.014,fair,uCloudBright);
  vec3 sky=mix(clear,cloud,veil);
  sky=weatherSky(sky,r,uv,bank);
  if(uSunset>0.){
    vec3 evening=eveningSky(clear,r,bank,skyPixel+rough*.13);
    sky=mix(sky,evening*mix(vec3(.33,.46,.74),vec3(1.),sunFactor),uSunset);
  }
  // Alpha is a stationary skyline, not part of the drifting cloud bank.
  if(r.y<.24){
    float coast=textureLod(tAtlas,uv,0.).a;
    vec3 port=mix(.53*uMist,.24*uMid+.035,coast)+uLamps*vec3(.018,.04,.078);
    sky=mix(sky,port,smoothstep(.01,.19,coast)*(1.-smoothstep(.13,.24,r.y)));
    vec3 street=mix(.36*uMid+.18*uMist,vec3(.29,.215,.16)*uDay+.08*uRim,-min(r.y,0.));
    sky=mix(sky,street+uLamps*vec3(.077,.049,.043),1.-smoothstep(-.19,.012,r.y));
  }
  float blur=clamp(rough*1.72+.65*smoothstep(.006,.07,skyPixel),0.,1.);
  sky=mix(sky,mix(uMid,uRim,.5),blur);
  float corona=exp(-angle*10.)*(.44+.44*veil*(1.-veil));
  float disc=stroke(angle,.026,.008+skyPixel+rough*.13)*(1.-blur);
  sky+=vec3(1.,.86,.63)*(corona+1.94*disc)*(1.-.85*veil)*(uDay+.18*uHaze)*(1.-uSunset)*(1.-uThunder)*sunFactor;
  sky+=vec3(.33,.51,.85)*uMoon*exp(-length(r-unitDir(vec3(.21,.30,-1.)))*21.)*sunFactor;
  return sky+uFlash*vec3(.35,.47,.69)*(.4+bank.r)*sunFactor;
}

// Cubic value interpolation and its two partials share the same four samples.
vec3 noiseSlope(vec2 p){
  vec2 i=floor(p),f=fract(p),k=f*f*(3.-2.*f);
  vec2 a=vec2(tileHash(i),tileHash(i+vec2(1,0)));
  vec2 b=vec2(tileHash(i+vec2(0,1)),tileHash(i+1.));
  vec2 row=mix(a,b,k.y);
  return vec3(mix(row.x,row.y,k.x),6.*f*(1.-f)*vec2(row.y-row.x,mix(b.x-a.x,b.y-a.y,k.x)));
}
float vnoise(vec2 p){return noiseSlope(p).x;}
float bandwidth(vec2 pixel){return 1.-smoothstep(.19,.62,max(pixel.x,pixel.y));}
float windFrost(vec3 n,vec2 uv,vec2 pixel,float seam){
  float windFace=max(0.,dot(n.xz,normalize(vec2(-.84,.54))));
  float drift=vnoise(uv*vec2(.68,1.31));
  float dust=(vnoise(uv*7.2)-.5)*bandwidth(pixel*7.2);
  return windFace*smoothstep(.27,.84,drift+.42*dust)*(.38+.52*seam)*bandwidth(pixel*.53);
}
// Signed distance to the nearest joint on each axis. Return the dark trough
// and its two oppositely inclined lips, not an ink line on a flat plane.
vec3 joints(vec2 uv,vec2 pitch,vec2 pixel,float radius){
  vec2 gap=mod(uv+.5*pitch,pitch)-.5*pitch;
  vec2 fade=1.-smoothstep(radius*vec2(2.),radius*vec2(9.),pixel);
  vec2 cut=vec2(stroke(gap.x,radius,pixel.x),stroke(gap.y,radius,pixel.y))*fade;
  vec2 lip=1.-smoothstep(vec2(0.),vec2(radius*2.7)+.5*pixel,abs(gap));
  return vec3(max(cut.x,cut.y),-clamp(gap/max(pixel,vec2(radius*.55)),-1.,1.)*lip*fade);
}
vec3 diffuseLight(vec3 n,float direct){
  float light=dot(n,uLight);
  float sun=(.68*max(light,0.)+.32*smoothstep(-.12,.79,light))*direct;
  vec3 ambient=vec3(.34,.46,.64)*(.94+.39*n.y);
  vec3 fill=mix(vec3(.067,.098,.187)*(.87+.32*n.y),ambient,uDay);
  return mix(fill,vec3(.17,.137,.33)*(.93+.36*n.y),uSunset)
    +keyLight()*sun*(.78*uDay+.54*uSunset+.09*uMoon+.34*uHaze)
    +uFlash*vec3(.39,.52,.67)*direct;
}
vec3 cement(vec2 uv,vec2 pixel,vec2 pitch,mat3 basis,vec3 eye,vec3 base,float direct,float exposure){
  vec2 cell=uv/pitch;
  float batch=(tileHash(floor(cell))-.5)*bandwidth(pixel/pitch);
  float pour=(vnoise(uv*.35)-.5)*bandwidth(pixel*.35)
    +.5*(vnoise(uv*.9)-.5)*bandwidth(pixel*.9);
  vec3 joint=joints(uv,pitch,pixel,.014);
  vec2 tie=(abs(fract(cell)-.5)-vec2(.34,.31))*pitch;
  float w=max(pixel.x,pixel.y),dist=length(tie);
  float hole=stroke(dist,.038,w)*(1.-smoothstep(.025,.107,w));
  vec2 bevel=-sign(fract(cell)-.5)*tie/max(.038,dist)*hole;
  vec3 grit=vec3(0.);
  if(w<.066){
    grit=(noiseSlope(uv*9.5)-vec3(.5,0.,0.))*bandwidth(pixel*9.5)
        +(noiseSlope(uv*21.)-vec3(.5,0.,0.))*bandwidth(pixel*21.);
  }
  vec3 n=relief(basis,.39*joint.yz+.84*bevel+.113*grit.yz);
  float stains=0.;
  if(exposure>.001){
    vec2 scale=vec2(4.7,.42);
    stains=exposure*(.062+.24*smoothstep(.44,.9,vnoise(uv*scale))*bandwidth(pixel*scale));
  }
  vec3 mineral=base*(1.+.08*batch+.108*pour+.17*grit.x)
    +vec3(.018,.006,-.013)*pour;
  mineral*=max(.12,1.-.28*joint.x-.54*hole-stains);
  // Dusty grazing lift and broad retro-diffusion, no specular lobe.
  float dust=1.-clamp(dot(n,eye),0.,1.);
  float retro=max(0.,dot(eye,uLight)-dot(eye,n)*dot(uLight,n));
  return mineral*(diffuseLight(n,direct)*(1.+.13*retro)+vec3(.055,.078,.099)*dust*uDay);
}
vec3 alloySlope(vec2 uv,vec2 pixel,out vec3 finish){
  vec2 pitch=vec2(1.2,2.4);
  float batch=(tileHash(floor(uv/pitch))-.5)*bandwidth(pixel/pitch);
  vec3 joint=joints(uv,pitch,pixel,.013);
  vec2 scale=vec2(.82,38.);
  float grain=bandwidth(pixel*scale);
  if(grain>0.)grain*=vnoise(uv*scale)-.5;
  finish=vec3(batch,grain,joint.x);
  return vec3(joint.yz,grain);
}
vec3 alloyNormal(mat3 basis,vec3 slope,float bladeTilt){
  return relief(basis,.43*slope.xy+vec2(.017*slope.z,bladeTilt+.13*slope.z));
}
vec3 alloyColor(mat3 basis,vec3 eye,vec3 tint,float direct,float bladeTilt,
                vec3 n,vec3 finish,vec3 env){
  float batch=finish.x,grain=finish.y,joint=finish.z;
  vec3 h=unitDir(eye+uLight);
  float grazing=1.-clamp(dot(n,eye),0.,1.);
  vec3 f0=mix(vec3(.42),tint,.65);
  vec3 fresnel=mix(f0,vec3(1.),pow(max(1e-6,grazing),4.));
  // Narrow across the brushing, wider along it.
  float across=dot(h,basis[1])-bladeTilt*dot(h,basis[2]);
  float sheen=pow(max(1e-6,clamp(dot(n,h),0.,1.)),42.)*exp(-49.*across*across);
  float light=smoothstep(.0,.32,dot(n,uLight))*direct;
  vec3 c=tint*(.48*diffuseLight(n,direct)+sheen*light*(1.46*uDay+.77*uSunset));
  c+=env*fresnel*(.32+.68*direct)*(.48+.52*tint);
  return c*(1.+.1*batch+.16*grain)*(1.-.67*joint);
}
vec3 alloy(vec2 uv,vec2 pixel,mat3 basis,vec3 eye,vec3 tint,float direct,float bladeTilt){
  vec3 finish,slope=alloySlope(uv,pixel,finish);
  vec3 n=alloyNormal(basis,slope,bladeTilt);
  vec3 env=sampleSkyEnv(reflect(-eye,n),.34);
  return alloyColor(basis,eye,tint,direct,bladeTilt,n,finish,env);
}
`;

export function createViaductStructureMRTMaterial(u,{color,concrete=false}){
  return raw(uvVertex,architecture+`
in vec2 vUv;
uniform vec3 uBase,uGraphite;
void main(){
  vec3 n=vNormal/max(length(vNormal),1e-6)*(gl_FrontFacing?1.:-1.);
  vec3 eye=unitDir(cameraPosition-vWorld);
  float edge=1.-clamp(dot(n,eye),0.,1.);
  float direct=1.-.65*uShelter;
  sunFactor=shade()*cloudShadow();
  float key=sunFactor*direct;
  skyPixel=length(fwidth(reflect(-eye,n)));
  mat3 basis=surfaceFrame(n);
  // World axes, signed to follow the tangent frame. The wrap is an integral
  // number of both panel pitches. Differentiate the unwrapped position.
  vec3 p=mod(vWorld+mod(uOriginOffset,3840.)+1920.,3840.)-1920.;
  vec3 fw=fwidth(vWorld),axis=abs(n);
  bool horizontal=axis.y>=.92,endFace=axis.z>axis.x;
  vec2 uv=horizontal?vec2(p.x,-sign(n.y)*p.z):vec2(endFace?sign(n.z)*p.x:-sign(n.x)*p.z,p.y);
  vec2 pixel=max(vec2(.0001),horizontal?fw.xz:(endFace?fw.xy:fw.zy));
  ${concrete?`
  float drip=(1.-smoothstep(.0,.26+fwidth(vUv.y),vUv.y))*bandwidth(fwidth(vUv))*(1.-axis.y);
  vec3 c=cement(uv,pixel,vec2(4.,2.),basis,eye,uBase,key,drip);
  c+=localLighting(vWorld,n,eye,uBase,.89,.17);
  `:`
  // UV islands 0 / 2 / 4 share one steel draw and one shadow caster.
  float dark=step(1.5,vUv.x);
  vec3 base=mix(uBase,uGraphite,dark);
  vec2 bolt=abs(vUv-vec2(4.5,.5))-.33;
  float w=max(.0002,length(fwidth(vUv)));
  float head=(1.-smoothstep(.057-w,.057+w,length(bolt)))*(1.-smoothstep(.04,.16,w));
  base=mix(base,uBase,head*.78);
  vec3 c=alloy(uv,pixel,basis,eye,base,key,0.);
  c+=localLighting(vWorld,n,eye,base,.23,1.08);
  `}
  c+=vec3(.12,.22,.28)*uShelter*(.26+edge*edge*.74);
  float snow=uSnow*(1.-clamp(uShelter,0.,1.));
  if(snow>0.){
    float top=smoothstep(.25,.55,n.y);
    float frost=windFrost(n,uv,pixel,repeatLine(uv.y,2.,.044,pixel.y));
    vec3 ice=snowSurface(anchored(),n,eye,key,pixel);
    c=mix(c,ice,snow*max(top,frost));
  }
  pc_fragColor=vec4(atmosphere(c,0.),1.);
  gAux=vec4(0.,0.,1.,0.);
}`,{...u,uBase:uniform(new T.Color(color)),uGraphite:uniform(new T.Color('#233142'))},{side:T.DoubleSide});
}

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
  const vertex=uvVertex.replace('in vec2 uv;', 'in vec2 uv;in vec4 aMeta,aShade;flat out vec4 vMeta;out vec4 vShade;')
    .replace('vUv=uv;', 'vUv=uv;vMeta=aMeta;vShade=aShade;');
  return raw(vertex,architecture+`
in vec2 vUv;flat in vec4 vMeta;in vec4 vShade;
uniform vec3 uFlashDir;
vec2 ventProfile(vec2 uv,vec2 pixel){
  float blade=repeatLine(uv.y,.192,.059,pixel.y);
  float post=repeatLine(uv.x,1.36,.045,pixel.x);
  float detail=bandwidth(vec2(pixel.y/.192));
  float tilt=(.86*blade-.17*detail)*(1.-post);
  return vec2(tilt,mix(.56-.39*detail+.76*blade,1.,post));
}
vec3 porcelainNormal(vec2 uv,vec2 pixel,mat3 basis,float seed,vec2 reveal,out vec2 finish){
  vec2 pitch=vec2(.38,.155),grid=uv/pitch;
  grid.x+=.5*mod(floor(grid.y),2.);
  float footprint=max(pixel.x/pitch.x,pixel.y/pitch.y);
  float tileFade=1.-smoothstep(.18,.58,footprint);
  float kiln=(tileHash(floor(grid)+seed)-.5)*tileFade;
  vec2 p=fract(grid)-.5,gap=(.5-abs(p))*pitch;
  float grout=max(stroke(gap.x,.0055,pixel.x),stroke(gap.y,.0055,pixel.y));
  float isTile=mix(.90,1.-grout,tileFade);
  vec2 bevel=1.-smoothstep(vec2(.003),vec2(.021)+.4*pixel,gap);
  vec2 slope=(.54*sign(p)*bevel+.058*p)*tileFade;
  finish=vec2(kiln,isTile);
  return relief(basis,reveal+slope);
}
vec3 porcelainColor(mat3 basis,vec3 eye,vec3 pigment,vec2 reveal,
                    vec3 n,vec2 finish,vec3 env){
  float kiln=finish.x,isTile=finish.y;
  vec3 clay=pigment*(1.+.13*kiln)+vec3(.028,.006,-.022)*kiln;
  vec3 mortar=vec3(.25,.247,.233)*diffuseLight(relief(basis,reveal),sunFactor)*.76;
  float grazing=1.-clamp(dot(n,eye),0.,1.);
  float fresnel=.045+.955*pow(max(1e-6,grazing),4.5);
  vec3 glaze=env*fresnel*(.42+.48*uDay);
  float spec=pow(max(1e-6,clamp(dot(n,unitDir(eye+uLight)),0.,1.)),84.);
  glaze+=vec3(1.,.92,.76)*spec*.42*max(0.,dot(n,uLight))*uDay*sunFactor;
  return mix(mortar,clay*diffuseLight(n,sunFactor)+glaze,isTile);
}
float leaves(vec2 p,vec2 pixel){
  vec2 id=floor(p),q=fract(p)-.5;
  float r=tileHash(id),w=length(pixel);
  float tuft=1.-smoothstep(.19-w*.5,.49+w*.5,length(q)+.12*r);
  return mix(.46,.65*r+.35*tuft,1.-smoothstep(.27,.84,w));
}
vec3 masonry(float district,float tint,bool home){
  float swatch=fract(tint+.213*district);
  if(home){
    return swatch<.2?vec3(.72,.63,.51):swatch<.4?vec3(.57,.306,.205):
      swatch<.6?vec3(.42,.54,.49):swatch<.8?vec3(.64,.54,.38):vec3(.54,.49,.465);
  }
  return swatch<.16?vec3(.355,.425,.48):swatch<.35?vec3(.61,.54,.42):
    swatch<.52?vec3(.47,.535,.59):swatch<.67?vec3(.305,.34,.405):
    swatch<.85?vec3(.63,.59,.52):vec3(.54,.355,.297);
}

// All room coordinates point inward (+Z); the pane itself is at Z = 0.
const int WORK=0, FLAT=1, LOUNGE=2, STAIR=3;
float roomLamp(vec3 hit,vec3 inN,vec3 lightPos){
  vec3 offset=lightPos-hit;
  float d2=dot(offset,offset);
  vec3 L=offset*inversesqrt(max(d2,1e-6));
  return (.28+.72*max(dot(inN,L),0.))/(1.+4.8*d2);
}
// Keep the line's area when the period drops below a few pixels.
float roomStripe(float x,float period,float radius,float w){
  float stripe=stroke(mod(x+.5*period,period)-.5*period,radius,w);
  return mix(2.*radius/period,stripe,bandwidth(vec2(w/period)));
}
// Opaque objects on an otherwise transparent slice, lit separately from the walls.
void furnishings(int kind,vec2 p,vec2 w,float lampX,float room,bool dim,float incident,
                 inout vec3 paint,inout vec3 light){
  float solid=0.,trim=0.,glow=0.;
  if(kind==WORK){
    float x=.28+.44*fract(room*3.9);
    float divider=rect(p-vec2(.14,.23),vec2(.14,.23),w);
    float desk=rect(p-vec2(.53,.262),vec2(.40,.021),w);
    float stand=rect(p-vec2(x,.31),vec2(.018,.05),w);
    vec2 screen=p-vec2(x,.406);
    solid=max(max(stand,desk),max(divider,rect(screen,vec2(.135,.084),w)));
    trim=desk+.42*divider;
    glow=rect(screen,vec2(.117,.068),w)*(.16+.38*step(.67,room));
  }else if(kind==FLAT){
    float sofa=rect(p-vec2(.68-.36*lampX,.154),vec2(.284,.154),w);
    float stem=rect(p-vec2(lampX,.254),vec2(.012,.254),w);
    vec2 shade=p-vec2(lampX,.536);
    float silk=rect(shade,vec2(clamp(.096-.38*shade.y,.06,.13),.061),w);
    solid=max(sofa,max(stem,silk));
    trim=sofa*(.45+.55*smoothstep(.21,.31,p.y));
    glow=silk*(1.38-.52*abs(shade.x)*7.);
  }else if(kind==LOUNGE){
    vec2 pendant=p-vec2(lampX,.68);
    float wire=stroke(pendant.x,.008,w.x)*smoothstep(-w.y,w.y,pendant.y);
    float globe=stroke(length(pendant*vec2(1.,1.6)),.082,length(w));
    solid=max(globe,max(wire,stroke(p.x-.13,.057,w.x)));
    trim=stroke(p.x-.179,.009,w.x);
    glow=globe*1.65+.35*trim;
  }else{
    float rail=p.y-.23-.39*p.x;
    solid=max(stroke(rail,.019,w.y+.39*w.x),stroke(rail+.26,.047,w.y+.39*w.x));
    trim=solid;
  }
  float cover=solid*bandwidth(w*2.5);
  vec3 finish=vec3(.135,.156,.193)+vec3(.24,.195,.142)*trim;
  paint=mix(paint,finish,cover);
  light=mix(light,finish*(.21+incident)+max(0.,glow)*(dim?.56:1.),cover);
}
vec3 roomBox(int kind,bool dim,vec2 q,vec2 pitch,vec2 fw,vec3 view,vec2 slopeWidth,
             float suite,float room,out vec3 paint){
  float roomDepthM=kind==LOUNGE?mix(4.2,6.2,suite):kind==FLAT?mix(2.2,3.6,suite):mix(2.8,5.2,suite);
  vec3 ro=vec3(q,0.);
  vec3 rd=vec3(-view.xy/pitch,max(view.z,.09)/roomDepthM);
  // Exit distances are unsigned; parallel rays cannot hit the corresponding side.
  vec2 exits=mix(q,1.-q,step(vec2(0.),rd.xy))/max(abs(rd.xy),vec2(1e-5));
  exits=mix(vec2(1e5),exits,greaterThanEqual(abs(rd.xy),vec2(1e-5)));
  float tx=exits.x,ty=exits.y,tz=1./rd.z;
  float tHit=min(min(tx,ty),tz);
  vec3 hit=clamp(ro+rd*tHit,0.,1.);
  bool back=tz<=min(tx,ty),horizontal=!back&&ty<=tx;
  vec3 inN=back?vec3(0.,0.,-1.):horizontal?vec3(0.,-sign(rd.y),0.):vec3(-sign(rd.x),0.,0.);
  vec2 face=back?hit.xy:horizontal?hit.xz:hit.zy;

  // Differentiate the continuous ray before choosing a cell. Project the pixel
  // cone onto the hit plane, including the change of travel time on oblique faces.
  vec2 spread=slopeWidth*roomDepthM/pitch;
  vec3 cone=vec3(fw+hit.z*spread,0.);
  cone+=abs(rd)*(dot(cone,abs(inN))/max(1e-5,abs(dot(rd,inN))));
  vec2 w=back?cone.xy:horizontal?cone.xz:cone.zy;
  float fine=bandwidth(w*2.8);
  vec3 edges=mix(min(hit,1.-hit),vec3(1.),abs(inN));
  vec3 contact=smoothstep(vec3(0.),vec3(.205),edges);
  float ao=(.48+.52*contact.x)*(.48+.52*contact.y)*(.48+.52*contact.z);
  ao=mix(.79,ao,fine)*(1.-.13*hit.z);

  float zMid=.44+.16*fract(room*5.7);
  float lampX=fract(room*7.1)<.5?.205:.795;
  vec3 lamp=vec3(.27,.868,.39),fill=vec3(.73,.868,.65);
  if(kind==FLAT){lamp=vec3(lampX,.536,zMid);fill=vec3(.52,.91,.63);}
  if(kind==LOUNGE){lamp=vec3(lampX,.68,zMid);fill=vec3(1.-lampX,.81,.86);}
  if(kind==STAIR){lamp=vec3(.52,.74,.87);fill=vec3(.53,.21,.17);}
  if(dim)lamp=vec3(lampX,.37,.83);
  float direct=roomLamp(hit,inN,lamp),bounce=roomLamp(hit,inN,fill);
  float incident=dim?.075+1.9*direct:kind==FLAT?.19+1.94*direct+.52*bounce:.235+1.32*(direct+bounce);
  vec3 emission=vec3(0.);
  if(horizontal){
    if(inN.y<0.){
      paint=vec3(.84,.825,.775);
      if(kind==WORK){
        // Two recessed luminaires; both long edges run away from the window.
        float strip=stroke(abs(face.x-.5)-.23,.049,w.x)*stroke(face.y-.51,.402,w.y);
        float louver=roomStripe(face.y,.134,.009,w.y);
        paint*=1.-.14*roomStripe(face.x,.25,.005,w.x)-.12*louver;
        emission=vec3(1.97)*mix(.136,strip*(1.-.83*louver),fine);
      }else if(kind==FLAT){
        float disc=stroke(length((face-fill.xz)*vec2(.67,1.)),.105,length(w));
        emission=vec3(.86)*mix(.052,disc,fine);
      }else{
        emission=vec3(1.36,.96,.67)*mix(.09,stroke(abs(face.x-.5)-.405,.024,w.x),fine);
      }
    }else{
      paint=kind==FLAT?vec3(.38,.24,.15):vec3(.205,.235,.285);
      paint*=1.-.21*roomStripe(face.x,.147,.005,w.x);
      vec2 pool=face-lamp.xz;
      emission=vec3(.18)*exp(-10.*dot(pool,pool));
    }
  }else{
    paint=kind==FLAT?vec3(.82,.683,.51):mix(vec3(.695,.73,.75),vec3(.74,.601,.443),suite);
    paint*=back?1.:.82;
    paint*=1.-.46*stroke(face.y-.048,.048,w.y);
    if(kind==LOUNGE||kind==STAIR){
      float pilaster=roomStripe(face.x,.32,.028,w.x);
      paint*=.86-.43*pilaster;
      float cove=stroke(face.y-.857,.023,w.y);
      float wash=exp(-7.*abs(face.y-.857));
      emission=vec3(.83,.95,1.18)*(1.-pilaster)*(.78*wash+1.15*cove);
    }else if(back){
      vec2 panel=face-vec2(.39+.18*suite,.587);
      float frame=rect(panel,vec2(.249,.162),w);
      float picture=rect(panel,vec2(.222,.142),w);
      vec3 art=kind==FLAT?mix(vec3(.34,.23,.19),vec3(.83,.57,.27),smoothstep(-.09,.11,panel.y+.28*panel.x)):vec3(.92,.925,.90);
      paint=mix(paint,mix(vec3(.18,.15,.145),art,picture),fine*frame);
    }else{
      float shelf=rect(face-vec2(.79,.42),vec2(.163,.337),w);
      float shelves=roomStripe(face.y,.135,.012,w.y);
      float spines=roomStripe(face.x,.052,.011,w.x);
      paint*=1.-fine*shelf*(kind==FLAT?.30+.27*shelves+.21*spines:.36);
    }
  }
  vec3 light=paint*incident*ao;
  if(!dim)light+=emission;
  float tMid=zMid/rd.z;
  if(tMid<tHit){
    vec3 mid=ro+rd*tMid;
    vec2 mw=fw+spread*zMid;
    float rim=smoothstep(0.,max(mw.x,mw.y),min(min(mid.x,1.-mid.x),min(mid.y,1.-mid.y)));
    float key=roomLamp(mid,vec3(0.,0.,-1.),lamp);
    vec3 base=light,wall=paint;
    furnishings(kind,mid.xy,mw,lampX,room,dim,key,paint,light);
    paint=mix(wall,paint,rim);
    light=mix(base,light,rim);
  }
  return light;
}

// A stationary panorama in reflection space. Integer counts close the meridian;
// the angular cone comes from the unsplit facade, not the jumps between panes.
vec3 nightHarbour(vec3 sky,vec3 ray,float cone){
  vec2 angle=skyUV(ray);
  float lot=angle.x*52.,alt=(angle.y-.5)*3.14159265;
  vec2 w=max(vec2(.0001),cone*vec2(52./(6.2831853*max(length(ray.xz),.24)),1.));
  float x=fract(lot)-.5,id=mod(floor(lot),52.);
  float heightKey=tileHash(vec2(id,12.)),signKey=tileHash(vec2(id,43.));
  float h=.115+.54*heightKey*heightKey;
  float tower=stroke(x,.446,w.x)*(1.-smoothstep(h-w.y,h+w.y,alt));
  float crown=stroke(x,.27,w.x)*(1.-smoothstep(h+.057-w.y,h+.057+w.y,alt));
  float detail=bandwidth(w*vec2(1.,3.));
  float skyline=mix(.69*(1.-smoothstep(.04,.59,alt)),max(tower,crown),detail);
  skyline*=smoothstep(-.18,-.015,alt);
  vec3 env=sky+vec3(.016,.038,.092)*(.56+.44*smoothstep(-.2,.4,alt));
  env=mix(env,vec3(.015,.031,.072)+.23*sky,.79*skyline);

  // Backlit roof signs and their diffuse halos, then the lower, warmer lamps.
  vec3 colour=signKey<.36?vec3(.065,.73,1.45):signKey<.67?vec3(1.3,.145,.46):vec3(.51,.33,1.38);
  vec2 p=vec2(x,alt-h+.038);
  float signFace=rect(p,vec2(.255,.012),w);
  vec2 halo=p*vec2(3.65,18.);
  float bloom=exp(-dot(halo,halo));
  float blade=stroke(x-.31,.035,w.x)*stroke(alt-.5*h,.44*h,w.y);
  float levels=roomStripe(alt,.044,.006,w.y)*stroke(x,.34,w.x)*tower;
  vec3 signs=colour*((.63*signFace+.25*bloom+.64*blade)*(.45+signKey)+.16*levels);
  float street=lot*3.,key=tileHash(vec2(mod(floor(street),156.),9.));
  float lampX=fract(street)-.5,lampY=alt+.044-.113*key;
  float trail=exp(-abs(lampY)*(5.+6.*key));
  float filament=stroke(lampX,.052,3.*w.x)*trail;
  float aureole=exp(-32.*lampX*lampX-570.*lampY*lampY);
  vec3 gold=vec3(1.52,.71,.235);
  vec3 lamps=gold*(filament+.7*aureole)*(.24+.9*key);
  vec3 glow=mix(vec3(.047,.072,.16)*exp(-3.8*abs(alt-.08)),signs,detail);
  glow+=mix(.058*gold*exp(-6.*abs(alt)),lamps,bandwidth(3.*w));
  return env+uLamps*glow+uFlash*vec3(.78,.95,1.35)*exp(-5.*length(ray-uFlashDir))*sunFactor;
}
void main(){
  float zone=floor(vMeta.x),tint=fract(vMeta.x),style=vMeta.y,seed=vMeta.z;
  bool home=style==1.,crystal=style==5.,cap=vShade.w<0.;
  vec3 delta=cameraPosition-vWorld,n=unitDir(vNormal);
  float d=length(delta);
  vec3 eye=delta/max(d,.001);
  mat3 basis=surfaceFrame(n);
  vec3 view=transpose(basis)*eye;
  vec2 slopeWidth=fwidth(view.xy/max(.09,view.z));
  skyPixel=length(fwidth(reflect(-eye,n)));
  sunFactor=shade()*cloudShadow();
  float sun=smoothstep(.015,.64,dot(n,uLight))*sunFactor,high=smoothstep(-25.,72.,vWorld.y);
  float glance=1.-clamp(dot(n,eye),0.,1.);
  vec3 aqua=vec3(.046,.8,1.32),peach=vec3(1.38,.425,.135);
  vec3 neon=zone<1.?aqua:zone<2.?peach:zone<3.?vec3(.48,.28,1.19):vec3(.11,.54,1.14);
  vec3 pigment=masonry(zone,tint,home);
  vec3 lit=mix(pigment*vec3(.32,.43,.61)+vec3(.015,.018,.022),pigment*vec3(1.05,.955,.84),sun);
  vec3 night=mix(vec3(.016,.029,.071),vec3(.061,.042,.113),tint)*(.71+.47*high)+.026*neon;
  vec3 stone=mix(night,lit,uDay+.28*uHaze)+uFlash*vec3(.24,.31,.39)*sunFactor;
  stone+=pigment*vec3(.061,.086,.14)*uMoon*sun;
  vec3 twilight=pigment*(vec3(.16,.128,.31)+keyLight()*.79*sun);
  stone=mix(stone,twilight,uSunset);
  vec3 metal=mix(stone,vec3(.17,.225,.31)*(.22+.78*uDay),.42)*(.67+.22*glance);
  vec3 ink=vec3(.016,.013,.032)+metal*vec3(.21,.17,.17);

  vec2 pixel=max(fwidth(vUv),vec2(.0001)),local=vShade.yz;
  vec2 df=max(fwidth(local),vec2(.00001));
  vec2 edge=min(local,1.-local),edgePx=edge/df;
  float nearDetail=1.-smoothstep(92.,156.,d);
  float sideEdge=vShade.w>0.?edge.x*vShade.w:100.;
  float corner=stroke(sideEdge,.185,pixel.x)*(1.-smoothstep(.28,.86,pixel.x));
  vec3 alloyTint=mix(vec3(.21,.28,.36),pigment,.36);
  // Roof UVs are world XZ; on a top face B points toward -Z.
  vec2 uv=cap?vec2(vUv.x,-sign(n.y)*vUv.y):vUv;
  vec3 rayWidth=fwidth(eye);
  float shelf=0.,rime=0.,frostPane=0.,frostInner=0.;
  vec3 c=metal;
  bool glazing=!cap&&(style<2.||crystal),planting=style==6.;
  bool enamelFace=!cap&&(style==3.||style==4.),ventFace=!cap&&style==7.;
  bool solid=style==8.||home||style==0.;
  float span=max(0.,vShade.w),resolved=0.,room=0.,interval=0.;
  float vent=0.,service=0.,pier=0.;
  vec2 pitch,grid,fw,cell,q,detail,size,opening,inset,mask;
  if(glazing){
    pitch=home?vec2(1.55+.35*tint,2.95+.25*fract(seed)):
      crystal?vec2(1.75,3.6):vec2(1.55+.55*tint,3.2+.45*fract(seed));
    // Four compact bays on waterfront apartments. Centre complete bays on
    // wider elevations, but leave rings continuous across radial segments.
    if(home&&span>=6.1&&span<6.95)pitch.x=1.55;
    grid=vUv/pitch;fw=pixel/pitch;
    grid.x+=.5*(floor(span/pitch.x+.5)-span/pitch.x);
    cell=floor(grid);q=fract(grid);
    detail=1.-smoothstep(vec2(.16),vec2(.69),fw);
    resolved=detail.x*detail.y;
    room=tileHash(cell+seed);
    interval=9.+mod(floor(seed),4.);
    size=home?vec2(.369,.298):crystal?vec2(.479,.438):vec2(.462,.367);
    opening=abs(q-.5);inset=size-opening;
    mask=mix(2.*size,1.-smoothstep(size-fw*.5,size+fw*.5,opening),detail);
    if(home){
      vent=rect(q-vec2(.881,.095),vec2(.091,.053),fw)*step(.71,room)*resolved;
    }else{
      service=step(interval-1.,mod(cell.y,interval))*detail.y;
      if(!crystal)pier=(1.-mask.x)*(1.-step(.74,tint));
    }
  }

  // Share the cladding call sites: FXC otherwise inlines the full material
  // and its sky reflection separately for frames, louvers, and outer faces.
  bool needFlat=glazing||!(planting||enamelFace||ventFace||solid);
  bool needVent=ventFace||vent>0.||service>0.;
  vec3 flatAlloy=vec3(0.),ventAlloy=vec3(0.);
  vec2 profile=needVent?ventProfile(uv,pixel):vec2(0.);
  for(int pass=int(!needFlat);pass<1+int(needVent);pass++){
    vec3 result=alloy(uv,pixel,basis,eye,alloyTint,sunFactor,pass==0?0.:profile.x);
    if(pass==0)flatAlloy=result;
    else ventAlloy=result*profile.y+vec3(.004,.009,.019);
  }
  bool concreteFace=!glazing&&!planting&&!enamelFace&&!ventFace&&solid;
  vec3 concrete=vec3(0.);
  if(concreteFace||pier>0.){
    float exposure=concreteFace?(cap?0.:(1.-smoothstep(0.,.20+df.y,edge.y))*bandwidth(df.yy)):.24;
    vec3 base=concreteFace?mix(vec3(.39,.405,.41),pigment,.24):pigment;
    concrete=cement(uv,pixel,vec2(2.4,1.2),basis,eye,base,sunFactor,exposure);
  }

  if(glazing){
    float suite=tileHash(vec2(floor(cell.x*.25),cell.y)+seed);
    float floorKey=tileHash(vec2(seed,cell.y));
    // Office tiers share a datum. Glazed podiums and apartment blocks start
    // their own UVs, so reserve only the first row of those for reception.
    bool lobby=cell.y<=(crystal||home?0.:1.);
    bool skyBar=!home&&mod(cell.y,interval)==interval-2.;
    float shaft=floor((.24+.52*fract(seed*2.17))*span/pitch.x);
    bool stairs=span>6.&&fract(seed*4.37)<.23&&cell.x==shaft;
    int kind=stairs?STAIR:lobby||skyBar?LOUNGE:home?FLAT:WORK;

    // Neighbouring desks work late together; a few screens survive lights-out.
    float occupied=step(.56,mix(suite,room,.23));
    if(floorKey<.22)occupied=step(.945,room);
    else if(floorKey>.83)occupied=step(.13,room);
    else occupied=max(occupied,step(.925,room));
    vec3 bulb=mix(vec3(1.12,.944,.767),vec3(.79,1.01,1.18),.61*floorKey+.39*suite);
    if(kind==FLAT){
      occupied=step(.54,room);
      bulb=mix(vec3(1.46,.52,.225),vec3(1.24,.945,.61),fract(8.63*room));
    }else if(kind==LOUNGE){
      occupied=.82+.18*suite;
      bulb=floorKey<.65?vec3(1.32,.881,.483):mix(vec3(.32,.92,1.27),vec3(.83,.432,1.36),suite);
    }else if(kind==STAIR){
      occupied=.30;
      bulb=tint<.49?vec3(.47,.91,1.21):vec3(1.16,.932,.69);
    }
    bool dim=occupied==0.&&tileHash(cell.yx+vec2(31.,7.)+seed)<.31;
    if(dim){
      bulb=fract(room*13.4)<.69?vec3(.205,.68,1.25):vec3(1.18,.59,.24);
      occupied=.08+.08*fract(room*19.);
    }
    // A fixed switch-on order per bay: 0.62² of the rooms at dusk, not
    // merely the night pattern with every bulb turned down to 38%.
    float firstLights=smoothstep(room-.012,room+.012,uRooms*uRooms);
    occupied=mix(occupied,firstLights,max(uSunset,uThunder));
    if(uThunder>.5&&occupied>.5)dim=false;
    bulb=mix(bulb,mix(vec3(1.51,.61,.21),vec3(1.27,.89,.54),suite),uSunset);

    vec3 paint=vec3(.56,.55,.53),light=vec3(0.);
    if(resolved>0.&&(occupied>0.||uDay>0.)){
      light=roomBox(kind,dim,q,pitch,fw,view,slopeWidth,suite,room,paint);
      // Solar shading is fixed to the pane, not to the moving hit point.
      if(kind==WORK||kind==FLAT){
        float pull=(kind==WORK?.61:.36)*smoothstep(.32,.93,fract(room*9.37));
        float blind=smoothstep(1.-pull-fw.y,1.-pull+fw.y,q.y)*smoothstep(.04,.18,pull);
        float slat=roomStripe(vUv.y,.117,.037,pixel.y);
        float lip=roomStripe(vUv.y-.041,.117,.009,pixel.y);
        vec3 fabric=mix(vec3(.48,.57,.62),vec3(.82,.67,.47),suite);
        paint=mix(paint,fabric*(.85-.24*slat+.49*lip),.83*blind);
        light=light*(1.-.76*blind*slat)+blind*lip*(.14+.31*light);
        if(kind==FLAT){
          float drop=.27+.43*fract(suite*6.1);
          float side=fract(room*4.1)<.5?q.x:1.-q.x;
          float curtain=(1.-smoothstep(drop-fw.x,drop+fw.x,side))*step(.25,fract(room*5.2));
          float fold=roomStripe(vUv.x,.146,.039,pixel.x);
          paint=mix(paint,vec3(.89,.71,.51)*(.96-.21*fold),.68*curtain);
          vec3 silk=(.39*light+.415)*vec3(1.,.86,.72)*(1.-.29*fold);
          light=mix(light,silk,curtain);
        }
      }
    }
    vec3 decor=suite<.24?vec3(.69,.61,.48):suite<.48?vec3(.54,.387,.235):
      suite<.73?vec3(.275,.366,.46):vec3(.74,.67,.57);
    vec3 interior=mix(decor,paint,.54);
    vec3 optical=home?vec3(.82,.93,.97):tint>.77?vec3(.82,.67,.51):
      mix(vec3(.52,.80,.92),vec3(.37,.84,.72),tint);
    vec3 daylight=mix(vec3(.42,.404,.37),interior,resolved)*optical*(.38+.28*sun+.09*high);
    daylight+=uMid*optical*.13;
    vec3 lights=bulb*occupied*light;
    vec3 average=home?vec3(.291,.156,.081):vec3(.244,.24,.23);
    average=mix(average,vec3(.261,.139,.061),uSunset);
    vec3 transmitted=mix(vec3(.005,.013,.034)+.007*neon,daylight,uDay);
    transmitted+=mix(average,lights,resolved)*uRooms*uRooms*1.36*mix(optical,vec3(1.),.57);

    vec2 paneTilt=(vec2(tileHash(cell+seed*1.3),tileHash(cell*1.7+seed))-.5)*.034;
    vec3 nGlass=relief(basis,(paneTilt+(q-.5)*mix(.025,.022,uDay))*resolved);
    float ndv=clamp(dot(nGlass,eye),0.,1.);
    float f0=home?.06:crystal?.14:.10;
    float grazing=max(1e-6,1.-ndv);
    float dayFresnel=clamp(mix(f0,1.,pow(grazing,4.2))*1.15+(crystal?.12:.04),0.,.92);
    float nightFresnel=mix(f0+.082,1.,pow(grazing,5.));
    float fresnel=mix(nightFresnel,dayFresnel,uDay);
    vec3 ray=reflect(-eye,nGlass);
    vec3 env=sampleSkyEnv(ray,.02);
    float cityReflection=(1.-uDay)*(1.-uSunset)*(1.-uThunder);
    if(cityReflection>0.){
      float cone=skyPixel+.05*resolved*length(fw);
      env=mix(env,nightHarbour(env,ray,cone),cityReflection);
    }
    // At night split incident energy between reflection and transmission.
    // Retain the clear-day exposure and highlight response of the facade.
    vec3 glass=transmitted*(1.-fresnel*mix(1.,.82,uDay))+env*fresnel*mix(1.,1.08,uDay);
    float sparkle=pow(max(1e-6,clamp(dot(nGlass,unitDir(eye+uLight)),0.,1.)),240.);
    glass+=vec3(1.5,1.35,1.05)*sparkle*sun*1.1*uDay*(1.-.52*fresnel);
    glass+=vec3(1.83,.79,.183)*uSunset*sun*(1.58*sparkle+.34*grazing*grazing);

    float inner=max(stroke(inset.x,.028,fw.x),stroke(inset.y,.019,fw.y))*resolved;
    glass=glass*(1.-.24*inner)+inner*env*(.046+.24*glance);
    float sash=stroke(q.x-.5,home?.026:.014,fw.x)*detail.x;
    float crossbar=stroke(q.y-(home?.404:.714),home?.009:.014,fw.y)*detail.y;
    metal=flatAlloy;
    vec3 frame=metal*vec3(.31,.36,.41)+ink*.23;
    vec3 wall=metal;
    if(home){
      float spanMask=stroke(q.x-.5,.419,fw.x)*resolved;
      float sill=spanMask*stroke(q.y-.184,.016,fw.y);
      float lintel=spanMask*stroke(q.y-.81,.014,fw.y);
      if(uSnow>0.){
        shelf=spanMask*max(stroke(q.y-.203,.023,fw.y),stroke(q.y-.832,.014,fw.y));
        vec2 brick=uv+vec2(.19*mod(floor(uv.y/.155),2.),0.);
        rime=joints(brick,vec2(.38,.155),pixel,.01).x;
      }
      float jamb=stroke(inset.x+.015,.016,fw.x)*stroke(q.y-.5,.31,fw.y)*resolved;
      vec2 reveal=vec2(-sign(q.x-.5)*.42*jamb,.55*sill-.50*lintel);
      vec2 tileFinish;
      vec3 nTile=porcelainNormal(uv,pixel,basis,seed,reveal,tileFinish);
      vec3 tileEnv=sampleSkyEnv(reflect(-eye,nTile),.24);
      wall=porcelainColor(basis,eye,pigment,reveal,nTile,tileFinish,tileEnv);
      float drip=stroke(opening.x-.372,.022,fw.x)*resolved*stroke(q.y-.094,.081,fw.y);
      wall*=1.-.42*spanMask*stroke(q.y-.155,.016,fw.y)-.14*drip;
      wall*=1.-.41*lintel-.32*jamb;
      wall=mix(wall,ink,.38*jamb);
      glass*=1.-spanMask*.38*stroke(q.y-.775,.023,fw.y);
      crossbar*=step(.55,suite)*resolved;
      if(vent>0.)wall=mix(wall,ventAlloy,vent);
    }else{
      float reveal=stroke(q.y-(.5-size.y-.026),.015,fw.y)*detail.y;
      if(pier>0.)wall=mix(metal,concrete,.83*pier);
      wall*=1.-.45*reveal;
      float slab=stroke(q.y-(.5+size.y-.029),.028,fw.y)*detail.y;
      shelf=max(stroke(q.y-(.5+size.y),.021,fw.y),stroke(q.y-(.5-size.y-.009),.014,fw.y))*detail.y;
      glass=mix(glass,metal*.61,slab*.79);
      if(crystal&&fract(seed*3.1)>.44){
        float spread=fw.x+fw.y;
        float brace=max(repeatLine(grid.x+grid.y,4.,.057,spread),repeatLine(grid.x-grid.y,4.,.057,spread));
        glass=mix(glass,metal*1.36,brace);
      }
      if(crystal)wall+=neon*uLamps*.23*stroke(q.y-.034,.012,fw.y)*detail.y;
    }
    glass=mix(glass,frame,max(sash,crossbar));
    c=mix(wall,glass,mask.x*mask.y);
    if(!home){
      float post=repeatLine(grid.x,1.,.029,fw.x);
      c=mix(c,frame,post);
      if(service>0.){
        vec3 grill=ventAlloy+stone*.68*stroke(q.y-.92,.051,fw.y);
        c=mix(c,grill,service*stroke(q.y-.5,.465,fw.y));
        shelf=max(shelf,service*repeatLine(uv.y-.053,.192,.023,pixel.y));
      }
    }
    c=mix(c,wall,corner);
    if(uSnow>0.){
      // Only a narrow frozen lip on glass; keep the ray-box interior visible.
      frostPane=mask.x*mask.y*(1.-corner);
      frostInner=inner;
    }
  }else if(planting){
    float a=leaves(vUv*1.47,pixel*1.47),b=leaves(vUv*4.31+seed,pixel*4.31);
    float crown=(cap?1.:local.y)*.32+.45*a+.23*b;
    vec3 green=mix(vec3(.015,.065,.077),vec3(.12,.34,.135),smoothstep(.19,.74,crown));
    green+=vec3(.18,.195,.028)*smoothstep(.67,.84,crown)*sun;
    c=green*(.31+.69*uDay)*(.63+.41*sun);
    c=mix(c,mix(vec3(.008,.045,.072),vec3(.039,.191,.164),crown),uSnow);
    shelf=smoothstep(.47,.641,crown+.12*max(n.y,0.));
    if(!cap)c=mix(metal*.64,c,smoothstep(.17-df.y,.21+df.y,local.y));
  }else if(enamelFace){
    vec3 enamel=style==3.?peach:aqua;
    float cut=repeatLine(vUv.x,.84,.027,pixel.x);
    float tube=stroke(local.y-.5,.16,df.y);
    float graphic=0.;
    if(vShade.w>.8&&vShade.w<1.6&&vUv.y>4.*local.y){
      // A vertical enamel lightbox: stacked abstract strokes and inset rails.
      float row=floor(vUv.y/1.27),mark=tileHash(vec2(row,seed));
      vec2 q=vec2(local.x,fract(vUv.y/1.27)),fw=vec2(df.x,pixel.y/1.27);
      float spine=rect(q-vec2(.31+.35*mark,.5),vec2(.044,.36),fw);
      float bars=max(rect(q-vec2(.5,.68),vec2(.31,.044),fw),rect(q-vec2(.47,.39),vec2(.22,.039),fw));
      float hook=rect(q-vec2(.705,.335),vec2(.039,.175),fw)*step(.42,mark);
      graphic=max(max(spine,bars),hook)*(1.-smoothstep(.1,.41,length(fw)));
      cut=repeatLine(vUv.y,1.27,.021,pixel.y);
      tube=stroke(edge.x-.084,.022,df.x);
    }
    c=enamel*(.39+1.04*uLamps)*(.77+.28*tube)*(1.-.69*cut);
    c=mix(c,vec3(.79,.81,.71)*(1.+1.77*uLamps),graphic);
    c=mix(c,ink,.81*stroke(edge.y,.095,df.y)*(1.-smoothstep(.13,.62,df.y)));
  }else if(ventFace){
    c=ventAlloy;
    shelf=repeatLine(uv.y-.053,.192,.023,pixel.y);
  }else if(solid){
    c=concrete;
  }else{
    c=flatAlloy;
  }
  float ao=clamp(vShade.x,.35,1.);
  // Only actual outside rims, never drum segments or roof fan diagonals.
  if((abs(vShade.w)>.01||!cap)&&style!=6.){
    if(vShade.w==0.)edgePx.x=1e5;
    float rim=min(edgePx.x,edgePx.y);
    float visible=nearDetail*bandwidth(vec2(vShade.w==0.?0.:df.x,df.y))*ao;
    vec2 outward=sign(local-.5)*(1.-smoothstep(vec2(.8),vec2(2.4),edgePx));
    vec3 bevel=cap?n:relief(basis,.68*outward);
    float key=max(dot(bevel,uLight),0.)*sunFactor;
    float sky=clamp(.24+.76*bevel.y,0.,1.);
    float polish=style==2.||style==7.? .25:home||crystal? .17:.085;
    vec3 catchLight=keyLight()*key*(uDay+.61*uSunset)+uMid*sky;
    c=mix(c,ink,.18*visible*(1.-smoothstep(.08,.92,rim)));
    c+=catchLight*polish*visible*stroke(rim-1.55,.65,1.);
  }
  vec3 contact=mix(vec3(.09,.19,.405),vec3(.225,.131,.51),uSunset);
  c*=mix(contact,vec3(1.),ao);
  if(uSnow>0.){
    bool claddingFrost=!cap&&(style==2.||style==8.||style==7.);
    vec3 snowNormal=n;
    if(cap&&n.y>.35){
      // Roll the cap down slightly at the outside lip, not at triangle seams.
      vec2 lip=1.-smoothstep(vec2(.01),vec2(.24)+pixel,edgePx*pixel);
      if(abs(vShade.w)<.01)lip.x=0.;
      snowNormal=relief(basis,.48*lip*sign(local-.5));
      shelf=style==6.?max(.77,shelf):1.;
    }else if(claddingFrost){
      float top=stroke(1.-local.y,min(.36,.11*df.y/pixel.y),df.y)*bandwidth(df.yy);
      shelf=max(shelf,top);
      rime=joints(uv,vec2(2.4,1.2),pixel,.015).x;
    }
    // Evaluate the same drift field once, after choosing the seam mask.
    if(glazing||claddingFrost){
      rime=windFrost(n,uv,pixel,rime);
      if(glazing)rime=mix(rime,.24*frostInner,frostPane);
    }
    if(!cap)snowNormal=unitDir(n+vec3(0.,1.16*shelf,0.));
    vec3 snow=snowSurface(anchored(),snowNormal,eye,sunFactor,pixel);
    c=mix(c,snow*(.74+.26*ao),uSnow*max(rime,shelf));
  }
  if(d<68. && uLocalCount>.5)
    c+=localLighting(vWorld,n,eye,pigment,crystal?.26:.78,crystal?.74:.19)*(1.-smoothstep(56.,68.,d));
  float baseVeil=.24*(1.-smoothstep(-28.,8.,vWorld.y))*(1.-.85*uDay*(1.-uFog));
  float veil=vMeta.w*(1.-.65*uDay)+baseVeil;
  c=airLight(c,-eye,d,veil);
  if(d>380.){
    vec2 angular=vec2(length(rayWidth.xz)/6.2831853,rayWidth.y/3.14159265);
    vec3 backdrop=harbourLight(clearSky(-eye),-eye,skyUV(-eye),angular);
    c=mix(c,backdrop,skylineFade(d));
  }
  pc_fragColor=vec4(c,1.);gAux=vec4(0.);
}`,u);
}

export function createBillboardMRTMaterial(u,map){
  return raw(uvVertex,surface+`
in vec2 vUv;uniform sampler2D tPanel;uniform float uLamps,uBeatPulse,uBeatEnergy;
void main(){
  vec3 ink=texture(tPanel,vUv).rgb;
  float bright=max(ink.r,max(ink.g,ink.b));
  // Preserve dark keylines and keep the white paper below the signal lights.
  float sunFactor=shade()*cloudShadow();
  float lamp=.82+uDay*(.21+.16*max(dot(uLight,vNormal),0.))*sunFactor+uLamps*(.41+.37*bright);
  float resonance=1.+(.16*uBeatPulse+.10*uBeatEnergy)*(.35+.65*uLamps);
  vec3 c=ink*lamp+uFlash*vec3(.04,.06,.08)*sunFactor;
  c+=ink*max(0.,lamp-.82)*(resonance-1.);
  pc_fragColor=vec4(atmosphere(c,0.),1.);gAux=vec4(0.,0.,1.,0.);
}`,{...u,tPanel:uniform(map)});
}

export function createCityBaseMRTMaterial(u,bays){
  return raw(meshVertex,surface+`
uniform vec4 uBays[3];
uniform vec3 uRim,uMid,uTop,uFlashDir;
uniform float uLamps,uWind;
float sunFactor;
// Signed distance to the nearer quay, a per-bay seed and the cross-stream coordinate.
vec3 channel(vec2 p,vec4 ends){
  vec2 a=ends.xy,b=ends.zw,axis=(b-a)/max(length(b-a),.001);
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
float roadMark(float x,float radius,float pixel){
  float w=max(.001,pixel);
  return min(1.,2.*radius/w)*(1.-smoothstep(max(0.,radius-.5*w),radius+.5*w,abs(x)));
}
// Each avenue has two opposing streams. A constant local spacing keeps their
// velocities stable across blocks and floating-origin shifts.
vec3 street(vec2 p,vec2 fw){
  float direction=p.x<0.?-1.:1.;
  float lane=roadMark(abs(p.x)-1.62,.47,fw.x);
  float travel=p.y+direction*7.8*uTime;
  float vehicle=roadMark(mod(travel,14.)-7.,.87,fw.y)*lane;
  float lit=step(.32,tileHash(vec2(floor(travel/14.),direction)));
  return (direction<0.?vec3(1.61,.51,.185):vec3(.36,1.17,1.58))*vehicle*lit;
}
vec3 district(vec2 p,vec2 footprint,float shore,float d){
  float aa=length(footprint),detail=(1.-smoothstep(.6,4.,aa))*(1.-smoothstep(95.,365.,d));
  vec2 q=mat2(.96,.28,-.28,.96)*p;
  q+=vec2(6.8*sin(.024*q.y),3.4*sin(.029*q.x));
  vec2 fw=max(fwidth(q),vec2(.001));
  vec2 centre=mod(q+vec2(36.,28.),vec2(72.,56.))-vec2(36.,28.);
  vec2 alley=abs(mod(q+vec2(12.,14.),vec2(24.,28.))-vec2(12.,14.));
  float mainRoad=max(roadMark(centre.x,3.28,fw.x),roadMark(centre.y,3.26,fw.y));
  float secondary=max(roadMark(alley.x,1.36,fw.x),roadMark(alley.y,1.29,fw.y));
  float paint=max(roadMark(centre.x,.106,fw.x),roadMark(centre.y,.106,fw.y))*detail;
  vec2 lotSize=vec2(12.,14.);
  vec2 id=floor(q/lotSize),local=abs(mod(q,lotSize)-.5*lotSize);
  float block=tileHash(id),roofKey=tileHash(id+73.);
  vec2 inset=local-vec2(3.25+block*1.85,4.23+roofKey*1.55);
  float edge=max(inset.x,inset.y),width=max(fw.x,fw.y);
  float roof=1.-smoothstep(-width*.5,width*.5,edge);
  float parapet=roadMark(edge+.38,.19,width),hut=roadMark(local.x,1.36,fw.x)*roadMark(local.y,1.82,fw.y);
  vec3 roofs=mix(vec3(.135,.19,.26),vec3(.314,.266,.223),roofKey)*(.73+.49*block);
  roofs=roofs*(.49+.51*roof+.34*parapet+.27*hut);
  vec3 c=mix(vec3(.106,.144,.177),roofs,1.-smoothstep(1.7,7.,width));
  float canopy=mix(field(q*.052),.5,smoothstep(5.,18.,width));
  float leaf=mix(.5,field(q*.29),detail);
  float bank=1.-smoothstep(8.,19.,abs(shore));
  float park=max(bank,smoothstep(.63,.78,canopy));
  vec3 trees=mix(vec3(.019,.064,.084),vec3(.112,.318,.16),.61*canopy+.39*leaf);
  c=mix(c,trees,park);
  float roads=max(mainRoad,secondary)*(1.-smoothstep(4.,13.,width))*(1.-bank);
  c=mix(c,vec3(.045,.061,.093)+paint*vec3(.36,.295,.172),roads);
  float bankFw=max(.001,fwidth(shore));
  float walk=roadMark(shore+4.35,1.54,bankFw),wall=roadMark(shore+.63,.74,bankFw);
  c=mix(c,vec3(.29,.261,.211),walk);
  c=mix(c,vec3(.416,.426,.413),wall);
  c*=1.-.54*roadMark(shore+1.51,.217,bankFw);
  c*=mix(vec3(.32,.44,.63),keyLight(),sunFactor)*(.23+.77*uDay+.31*uSnow);
  if(uSnow>0.){
    float top=mix(.43+.39*roof,.24+.68*smoothstep(.32,.67,leaf),park);
    top=mix(top,.18+.26*paint,roads);
    float lip=max(max(parapet,hut)*(1.-park)*(1.-roads),max(wall,.8*walk));
    vec3 ice=snowSurface(anchored(),vec3(0.,1.,0.),normalize(cameraPosition-vWorld),(.6+.4*canopy)*sunFactor,footprint);
    c=mix(c,ice,uSnow*max(top,lip));
  }
  vec3 cars=street(vec2(centre.x,q.y),fw)+street(vec2(centre.y,q.x),fw.yx);
  c+=cars*detail*roads*(.16+1.22*uLamps);
  float phase=dot(p,vec2(.87,.68));
  float bollard=roadMark(mod(phase,5.4)-2.7,.32,fwidth(phase))*roadMark(shore+3.11,.34,bankFw);
  c+=vec3(1.58,.826,.311)*(.18+uLamps)*(bollard*detail+.068*walk);
  c+=vec3(.145,.36,.52)*uLamps*roads*(.12+.23*canopy);
  return c;
}
vec3 river(vec2 p,vec3 bay,vec2 footprint){
  float t=uTime*(.75+uWind),aa=1.-smoothstep(.12,1.2,length(footprint));
  // Oblique wave trains refracted by a slow current, not a product of X/Z waves.
  vec2 a=vec2(.9511,.3090),b=vec2(.3256,.9455),h=vec2(-.7314,.6820);
  float current=field(p*.094+t*.028)-.5;
  float warp=2.4*(field(p*.17+vec2(t*.18,-t*.11))-.5);
  float swell=sin(.59*dot(p,a)+t*.87+current*2.3+warp)*.039;
  float ripple=sin(3.64*dot(p,b)-t*2.13+14.*swell-current*4.1-1.13*warp)*.045*aa;
  float chop=cos(2.17*dot(p,h)+t*1.39+current*6.8+8.*ripple+.86*warp)*.032*aa;
  vec2 slope=(a*swell+b*ripple+h*chop)*(.89+.62*uWind);
  vec3 n=normalize(vec3(slope.x,1.,slope.y));
  vec3 delta=cameraPosition-vWorld;
  vec3 eye=delta/max(length(delta),.001),ray=reflect(-eye,n);
  float y=max(0.,ray.y);
  vec3 sky=mix(mix(uRim,uMid,smoothstep(0.,.26,y)),uTop,smoothstep(.22,.9,y));
  float grazing=1.-clamp(dot(eye,n),0.,1.);
  vec3 c=mix(vec3(.009,.048,.072)*(.65+uDay),sky,.23+.54*grazing*grazing);
  float sun=pow(max(dot(ray,uLight),1e-6),160.)*sunFactor;
  float moon=pow(max(dot(ray,normalize(vec3(.21,.30,-1.))),1e-6),136.);
  c+=vec3(1.,.65,.28)*1.1*uDay*sun;
  if(uSunset>0.){
    // A rough sea stretches the solar image vertically. Keep the azimuth
    // tight, with separate long swells and subpixel-filtered short glints.
    vec2 heading=ray.xz/max(.001,length(ray.xz));
    float alignment=clamp(dot(heading,normalize(uLight.xz)),1e-6,1.);
    float height=abs(ray.y-uLight.y);
    float path=pow(alignment,34.)*(1.-smoothstep(.24,.81,height))*sunFactor;
    float facets=smoothstep(-.024,.054,ripple-chop+.64*swell);
    float shards=pow(alignment,186.)*facets*(1.-smoothstep(.08,.67,height))*sunFactor;
    vec3 deep=mix(vec3(.007,.013,.057),vec3(.074,.034,.143),grazing);
    deep+=vec3(.044,.026,.089)*(.5+4.*swell+3.*ripple);
    deep+=vec3(1.39,.245,.024)*path*(.31+.92*facets);
    deep+=vec3(3.26,1.54,.238)*(shards+sun);
    c=mix(c,deep,uSunset);
  }
  c+=vec3(.52,.80,1.)*(1.45*uMoon*moon+uFlash*(.26+1.9*exp(-5.*length(ray-uFlashDir))))*sunFactor;
  // Wind breaks each coloured reflection into a broad path and a narrow core.
  // Project from the fixed river chord, independent of the floating origin.
  float column=(bay.z+ray.x*max(0.,bay.x)*.84+ripple*27.+swell*17.)*.151;
  float fw=max(.002,fwidth(column));
  float seed=tileHash(vec2(floor(column),bay.y));
  vec3 lamp=mix(vec3(1.32,.45,.17),vec3(.07,.92,1.32),smoothstep(.35,.57,seed));
  lamp=mix(lamp,vec3(.93,.13,.62),smoothstep(.82,.96,seed));
  lamp=mix(lamp,mix(vec3(.39,.21,.52),vec3(1.68,.72,.20),seed),uSunset);
  float x=abs(fract(column)-.5);
  float core=(1.-smoothstep(.052-fw,.052+fw,x))*(1.-smoothstep(.04,.23,fw));
  float halo=(1.-smoothstep(.04,.46+fw,x))*(1.-smoothstep(.21,.73,fw));
  float broken=.48+aa*(.19+7.2*ripple+4.6*chop);
  float reflection=(.45*halo+1.13*core)*broken*(.49+.63*seed);
  c+=uLamps*(lamp*reflection+vec3(.012,.017,.064))*exp(-.023*max(0.,bay.x));
  // Short wavelets fold back from the concrete lip. Filter their continuous
  // phase before wrapping it, so the receding bank never becomes a dotted line.
  float shore=max(0.,bay.x),phase=bay.x+3.7*swell+.39*t;
  float foam=roadMark(bay.x,.23,fwidth(bay.x));
  float crest=roadMark(mod(phase,1.27)-.635,.074,fwidth(phase));
  float wash=foam+.66*crest*exp(-.57*shore);
  c+=mix(vec3(.42,.63,.69),vec3(1.91,.75,.145),uSunset)*wash*aa*broken*(.29+.71*uDay);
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
  float shoreAA=max(.045,.5*fwidth(bay.x));
  float water=smoothstep(-shoreAA,shoreAA,bay.x);
  float d=length(cameraPosition-vWorld);
  sunFactor=shade()*cloudShadow();
  vec3 c=mix(district(p,fw,bay.x,d),river(p,bay,fw),water);
  float veil=.085*(1.-.65*uDay)+.64*smoothstep(150.,505.,d);
  pc_fragColor=vec4(atmosphere(c,veil),1.);gAux=vec4(0.);
}`,{...u,uBays:uniform(bays)});
}

export function createViaductDeckMRTMaterial(u,textures) {
  // The deck also retains its absolute (across, station) UV for world consumers.
  return raw(uvVertex.replace('in vec2 uv;', 'in vec2 uv1;').replace('vUv=uv;', 'vUv=uv1;'),surface+`
uniform float uWet,uLamps,uRain;
uniform sampler2D tNormal,tPuddle;
in vec2 vUv;
float stripe(float d,float halfWidth,float fw){return 1.-smoothstep(halfWidth,halfWidth+fw,d);}
// Each impact has room to finish inside its cell; a second, offset field
// breaks up the spacing. Return radial slope and foam on the moving crest.
vec3 impact(vec2 p,float speed,float pixel){
  vec2 cell=floor(p);
  vec2 q=fract(p)-.5+.21*(vec2(tileHash(cell+13.),tileHash(cell-29.))-.5);
  float life=fract(uTime*speed+tileHash(cell));
  float r=length(q),dist=r-.346*life;
  float band=1.-smoothstep(.048,.126,abs(dist));
  float fade=band*smoothstep(0.,.09,life)*(1.-smoothstep(.46,1.,life))*(1.-smoothstep(.027,.119,pixel));
  return fade*vec3(q/max(.01,r)*sin(dist*75.),.5+.5*cos(dist*75.));
}
void main(){
  vec2 p=vec2((vUv.x-.5)*14.4,vUv.y);
  vec2 fw=max(vec2(.001),fwidth(p));
  vec2 worldPixel=fwidth(vWorld.xz);
  float wheel=1.-smoothstep(.10,.43,abs(abs(mod(p.x,3.6)-1.8)-.77));
  vec4 asphalt=texture(tNormal,p/2.);
  float puddle=clamp(texture(tPuddle,p/vec2(16.,32.)).r+.12*wheel,0.,1.);
  float sheltered=clamp(uShelter,0.,1.);
  float wet=clamp(uWet*mix(.42,1.,puddle)*(1.-.62*sheltered)+.16*sheltered*puddle,0.,1.);
  vec3 n=normalize(vNormal);
  vec3 lateral=dFdx(vWorld)*dFdy(p.y)-dFdy(vWorld)*dFdx(p.y);
  lateral*=sign(dFdx(p.x)*dFdy(p.y)-dFdy(p.x)*dFdx(p.y));
  vec3 right=normalize(lateral+vec3(1e-10,0.,0.)),forward=normalize(cross(n,right));
  float snow=uSnow*(1.-sheltered);
  wet=max(wet,snow*wheel*(.34+.29*puddle));
  n=normalize(n+(right*(asphalt.r*2.-1.)+forward*(asphalt.g*2.-1.))*(.72-.61*wet)*(1.-.87*snow));
  float crest=0.;
  if(uRain>.3&&sheltered<1.){
    float px=max(fw.x,fw.y);
    vec3 drop=impact(p*1.47,2.73,px*1.47)+impact(p*2.18+37.2,4.36,px*2.18);
    drop*=smoothstep(.3,1.,uRain)*(.28+.72*uThunder)*(1.-sheltered)*(.43+.57*puddle);
    n=normalize(n+.23*(right*drop.x+forward*drop.y));
    crest=drop.z;
  }
  float sunFactor=shade()*cloudShadow();
  float light=max(0.,dot(n,uLight)),lit=mix(sunFactor,1.,sheltered);
  vec3 c=mix(vec3(.108,.129,.141),vec3(.033,.054,.064),wet)*(.65+.66*asphalt.a-.05*wheel);
  float edge=stripe(abs(abs(p.x)-6.89),.057,fw.x);
  float dash=stripe(abs(mod(p.x+1.8,3.6)-1.8),.058,fw.x)*step(abs(p.x),5.2);
  dash*=stripe(abs(mod(p.y,8.)-4.),1.65,fw.y);
  c=mix(c,vec3(.78,.81,.77),max(edge,dash)*.9);
  c=mix(c,vec3(.75,.55,.21),stripe(abs(abs(p.x)-7.09),.027,fw.x));
  float joint=abs(mod(p.y+20.,40.)-20.);
  float grooves=.5+.5*cos(joint*270.);
  c=mix(c,vec3(.13,.17,.18)+(.18*grooves+.12*asphalt.a),stripe(joint,.085,fw.y)*(1.-smoothstep(.08,.38,fw.y)));
  vec3 key=mix(keyLight(1.-sheltered),vec3(.58,.66,.74),sheltered*.68);
  c*=mix(vec3(.26,.36,.55),key,lit)*mix(.55+.51*light+.19*uDay,.85,sheltered);
  if(snow>0.){
    vec3 ice=snowSurface(anchored(),n,normalize(cameraPosition-vWorld),lit,worldPixel);
    float track=smoothstep(.04,.95,wheel+.19*(asphalt.a-.5));
    ice=mix(ice*(.88+.10*puddle),vec3(.042,.067,.098)*(.65+asphalt.a),track*.97);
    float border=stripe(abs(mod(p.x+1.8,3.6)-1.8),.113,fw.x)*step(abs(p.x),5.2);
    border*=stripe(abs(mod(p.y,8.)-4.),1.72,fw.y);
    ice=mix(ice,vec3(.19,.34,.49),.86*max(border,stripe(abs(abs(p.x)-6.89),.125,fw.x)));
    ice=mix(ice,vec3(1.23,1.29,1.32),max(edge,dash));
    ice=mix(ice,vec3(1.31,.71,.052),stripe(abs(abs(p.x)-7.09),.051,fw.x));
    c=mix(c,ice,snow);
  }
  c+=vec3(.12,.193,.245)*crest;
  float pool=sheltered*(.5+.5*cos(vUv.y*.7854));
  c+=mix(vec3(.1,.054,.019),vec3(.012,.095,.14),smoothstep(-6.,6.,p.x))*pool*(.35+wet);
  vec3 eye=normalize(cameraPosition-vWorld);
  vec3 road=mix(vec3(.114,.136,.152),vec3(.58),max(edge,dash));
  vec3 grain=forward-n*dot(forward,n);
  c+=localLighting(vWorld,n,eye,road,mix(.82,.18,wet),.12+1.25*wet,grain*(.96*sqrt(wet)));
  vec3 halfDir=eye+uLight;
  halfDir*=inversesqrt(max(dot(halfDir,halfDir),1e-8));
  c+=vec3(.75,.83,.9)*pow(max(dot(n,halfDir),1e-6),mix(20.,108.,wet))*wet*lit*(1.-sheltered);
  c+=uFlash*(1.-sheltered)*wet*vec3(.18,.23,.32)*lit;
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
  float sunFactor=shade()*cloudShadow();
  vec3 c=ink*(.75+(.3*uDay+.45*uFlash)*sunFactor+.8*uLamps*reflectance);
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
in vec2 vUv;uniform float uLamps;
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
in vec3 vTint;uniform float uLamps,uWet,uBeatPulse;
void main(){
  float beacon=step(vTint.g,.06);
  float lamps=max(uLamps,uShelter*.92);
  float power=mix(.45+1.35*lamps+.45*uWet,.35+2.5*pow(max(.5+.5*cos(uTime*4.),1e-6),6.),beacon);
  power*=1.+.22*uBeatPulse*(1.-beacon);
  pc_fragColor=vec4(atmosphere(vTint*power,0.),1.);gAux=vec4(0.,0.,1.,0.);
}`,u,{side:T.DoubleSide});
}
export function createLampHalo(u){
  return raw(precision+`
in vec3 position;in vec2 uv;out vec2 vUV;uniform mat4 modelViewMatrix,projectionMatrix;
void main(){vUV=uv;vec4 eye=modelViewMatrix*vec4(position,1.);
  eye.xy+=(uv-.5)*2.15;eye.z+=.12;gl_Position=projectionMatrix*eye;}`,
  precision+fxDepth+`in vec2 vUV;uniform float uLamps,uShelter,uBeatPulse;out vec4 result;
void main(){float r=length(vUV-.5)*2.;
  vec3 tint=mix(vec3(1.,.75,.44),vec3(.38,.91,1.),uShelter);
  result=vec4(tint,max(0.,exp(-r*r*6.)-.0025)*max(uLamps,uShelter*.92)*.38*(1.+.24*uBeatPulse)*softVisibility(.10));}`,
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
uniform float uIntensity,uFalloff,uSoftSpan,uWet,uFog,uBeatPulse;
out vec4 result;
void main(){
  if(uIntensity<=.001) discard;
  vec2 p=vUv*2.-1.;
  float r2=dot(p,p);
  if(r2>=1.) discard;
  float glow=exp(-r2*uFalloff)*(1.-smoothstep(.18,1.,sqrt(r2)));
  float wetBoost=1.+uWet*.82+uFog*.25;
  float a=clamp(glow*uIntensity*wetBoost*(1.+.22*uBeatPulse),0.,1.)*softVisibility(uSoftSpan);
  result=vec4(clamp(uColor*1.55,0.,6.),a);
}`, { ...u, uColor:uniform(new T.Color(color)), uIntensity:uniform(intensity),
    uFalloff:uniform(falloff), uSoftSpan:uniform(softSpan) },
  { transparent:true, depthWrite:false, depthTest:false, blending:T.AdditiveBlending, side:T.DoubleSide });
}

// Sleek dual-ridge aerodynamic slipstream ribbon with cyan airflow streaks & gold-cyan slingshot surge.
export function createDraftRibbonFXMaterial(u, phase=0) {
  return raw(precision+`
in vec3 position;
in vec2 uv;
uniform mat4 modelViewMatrix,projectionMatrix;
out vec2 vUv;
void main(){
  vUv=uv;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`, precision+fxDepth+`
in vec2 vUv;
uniform float uTime,uPhase,uDraftCharge,uSlingshotPulse;
out vec4 result;
void main(){
  float sling=clamp(uSlingshotPulse,0.,1.);
  float intensity=max(uDraftCharge,sling*1.25);
  if(intensity<=.01) discard;
  float ends=smoothstep(0.,.14,vUv.y)*(1.-smoothstep(.64,1.,vUv.y));
  float waveA=.5+.5*cos(vUv.y*18.-(uTime*15.+uPhase));
  float waveB=.5+.5*cos(vUv.y*34.-(uTime*26.+uPhase*1.7));
  float flow=.32+.46*waveA+.22*waveB;
  float edge=abs(vUv.x*2.-1.);
  float core=1.-smoothstep(.08,.30+.14*waveA,edge);
  float fringe=1.-smoothstep(.12,1.,edge);
  float a=ends*intensity*(.76*core+.34*fringe)*flow*softVisibility(.04);
  vec3 draftOuter=vec3(.08,1.25,1.85);
  vec3 draftCore=vec3(1.15,2.15,2.45);
  vec3 slingCol=mix(vec3(.25,1.85,2.2),vec3(2.35,1.82,.35),core);
  vec3 col=mix(mix(draftOuter,draftCore,core),slingCol,sling*.75);
  result=vec4(clamp(col,0.,4.),min(a,1.));
}`, { ...u, uPhase:uniform(phase) }, {
    transparent:true, depthWrite:false, depthTest:false, blending:T.AdditiveBlending,
    side:T.DoubleSide, forceSinglePass:true
  });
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
uniform float uTime,uTurbo,uIntensity,uPhase,uOverdrive,uOverdrivePulse,uOverload,uFlameTintCore;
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
  vec3 hueDir=outerCol/max(max(outerCol.r,max(outerCol.g,outerCol.b)),1e-4);
  vec3 customCore=hueDir*2.35+vec3(.78,.72,.68);
  vec3 coreCol=mix(vec3(2.3,3.7,4.5),customCore,uFlameTintCore);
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
  float gain=mix(.78+1.15*uIntensity,.66+.86*uIntensity,uFlameTintCore);
  vec3 col=mix(outerCol,coreCol,coreMask)*pulse*streak*gain;
  col+=vec3(2.7,1.75,.48)*uOverdrivePulse;
  float alpha=clamp(body*tongue*(.48+.48*uIntensity)*streak,0.,1.)*(1.-.88*uOverload)*softVisibility(.08);
  if(alpha<=.001) discard;
  result=vec4(clamp(col,0.,9.),alpha);
}`, { ...u, uTurbo:uniform(0), uIntensity:uniform(.4), uPhase:uniform(phase), uFlameTintCore:uniform(0),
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

// Crisp high-contrast anime hologram shader (fxScene only, NormalBlending FrontSide to avoid milky additive soup).
export function createHoloGhostFXMaterial(u, { color = '#0a5e6b', edge = '#2cffdf', opacity = .78, additive = false } = {}) {
  return raw(meshVertex, precision + fxDepth + `
in vec3 vWorld,vNormal,vLocal;
uniform vec3 cameraPosition,uColor,uEdge;
uniform float uOpacity,uTime;
out vec4 result;
void main(){
  if(uOpacity<=.001) discard;
  vec3 n=vNormal/max(length(vNormal),1e-6)*(gl_FrontFacing?1.:-1.);
  vec3 viewVec=cameraPosition-vWorld;
  vec3 eye=viewVec/max(length(viewVec),1e-6);
  float ndv=clamp(abs(dot(n,eye)),0.,1.);
  float fres=pow(max(1.-ndv,1e-6),2.15);
  float scan=.78+.22*sin(vWorld.y*38.-uTime*10.5);
  float band=smoothstep(.88,1.,sin(vWorld.y*7.5-uTime*3.6));
  vec3 bodyCol=uColor*(.62+.38*scan);
  vec3 rimCol=uEdge*(1.65+.60*band);
  vec3 col=mix(bodyCol,rimCol,smoothstep(.18,.84,fres)+band*.26);
  float alpha=clamp((.42+.58*fres+.16*band)*uOpacity*scan,0.,1.)*softVisibility(.035);
  if(alpha<=.001) discard;
  result=vec4(clamp(col,0.,4.5),alpha);
}`, { ...u, uColor: uniform(new T.Color(color)), uEdge: uniform(new T.Color(edge)), uOpacity: uniform(opacity) },
  { transparent: true, depthWrite: false, depthTest: false, blending: additive ? T.AdditiveBlending : T.NormalBlending, side: T.FrontSide, forceSinglePass: true });
}
