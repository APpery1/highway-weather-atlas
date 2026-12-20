import * as T from 'three';
import { sampleTrack, TRACK_PERIOD } from './trackMath.js';
import { cityAir, cityHorizon, fxDepth, mrtOutputs, precision, raw, screenVertex, uniform } from '../graphics/mrtMaterials.js';
import { screenTriangle } from '../graphics/postPipeline.js';

const randomGL = `
float hash(vec2 id){
  vec3 p=fract(id.xyx*vec3(.1231,.1327,.1513));p+=dot(p,p.zxy+24.6);
  return fract((p.x+p.z)*p.y);
}`;
const bakeShader=precision+randomGL+`
in vec2 vUv;out vec4 atlas;
// Evaluate all four corners of one slice together. Only the bake pays for octaves.
vec4 corners(vec3 i){
  vec4 h=fract(dot(i,vec3(.1873,.3179,.4731))+vec4(0.,.1873,.3179,.5052));
  h=h*(29.4+h*13.7);
  return fract(h*(h+7.15));
}
float noise3(vec3 p){
  vec3 i=floor(p),t=fract(p);
  t=t*t*(3.-2.*t);
  vec4 q=mix(corners(i),corners(i+vec3(0,0,1)),t.z);
  vec2 v=mix(q.xz,q.yw,t.x);
  return mix(v.x,v.y,t.y);
}
vec3 octave(vec3 p){
  return vec3(.8*p.z-.6*p.y,.6*p.z+.8*p.y,-p.x)*2.06+vec3(3.1,6.7,1.3);
}
float fbm(vec3 p){
  float n=0.,w=.52;
  for(int j=0;j<5;j++){
    n+=w*noise3(p);
    p=octave(p);w*=.5;
  }
  return n;
}
float lobes(vec3 p){
  float n=0.,w=.54;
  for(int j=0;j<5;j++){
    float ridge=1.-abs(2.*noise3(p)-1.);
    n+=w*ridge*ridge;
    p=octave(p);w*=.48;
  }
  return n;
}
float harbour(float az,float lat,vec3 dir){
  if(lat>.32)return 0.;
  // Cylindrical sampling keeps ridgelines continuous at the atlas meridian.
  vec3 coast=vec3(normalize(dir.xz),1.);
  float folds=fbm(coast*4.3),ridge=lobes(coast*10.7);
  float peak=.045+.22*folds+.058*ridge;
  float spur=.029+.145*fbm(coast*7.2+4.)+.036*ridge;
  float city=(.08+.047*ridge)*(1.-smoothstep(peak-.002,peak+.002,lat));
  city=mix(city,.17+.07*folds,1.-smoothstep(spur-.002,spur+.002,lat));
  // A few broad harbour mouths, each spanning several building lots. Cut
  // the back rows low here to leave sky between the suspension hangers.
  float bay=az*17.,span=fract(bay)-.5;
  bool crossing=hash(vec2(floor(bay),8.))>.69;
  for(int j=0;j<3;j++){
    float layer=float(j),count=209.-layer*64.;
    float a=az*count+layer*.37;
    vec2 id=vec2(mod(floor(a),count),34.+layer);
    float seed=hash(id),kind=hash(id+12.);
    float sx=fract(a)-.5,x=abs(sx);
    float width=.21+.24*hash(id+5.);
    float h=.023+(.067+.022*layer)*seed*seed+.014*hash(id+8.);
    float top=h;
    if(kind>.84){
      top+=.027*(.5+sx/(2.*width)); // folded sloping roof
    }else if(kind>.66){
      top+=.016*step(x,width*.72)+.018*step(x,width*.38);
    }else if(kind>.51){
      top+=.042*step(abs(x-width*.55),width*.32); // twin setbacks
    }else if(kind<.11){
      top+=.042*step(x,.048)+.069*step(x,.088);
      if(abs(lat-h-.057)<.008 && x<width*.78)top=h+.08;
    }
    float dx=count/2048.;
    float cover=(1.-smoothstep(-.0016,.0016,lat-top))*(1.-smoothstep(-.48*dx,.48*dx,x-width));
    if(j==2 && kind>.23 && kind<.39){
      // Dock crane: splayed legs, jib, mast and diagonal lifting stay.
      float legs=abs(x-max(.057,.23-1.85*lat))-.042;
      float jib=max(abs(lat-.087)-.004,x-.47);
      float stay=abs(lat-.124+.088*x)-.0025;
      float steel=min(max(legs,lat-.087),min(jib,max(x-.039,lat-.128)));
      cover=1.-smoothstep(-.0016,.0016,min(steel,max(stay,x-.43)));
    }
    if(crossing)cover*=1.-smoothstep(.037,.048,lat)*(1.-smoothstep(.33,.48,abs(span)));
    city=mix(city,.406+.245*layer+.078*hash(id+9.),cover);
  }
  if(crossing && abs(span)<.38){
    float x=abs(span),u=x/.226;
    float cable=u<1.?.081+.065*u*u:.146-.55*(x-.226);
    float tower=max(abs(x-.226)-.014,lat-.158);
    float deck=abs(lat-.062)-.004;
    float rod=max(abs(fract(span*26.+.5)-.5)-.07,max(lat-cable,.062-lat));
    float bridge=min(min(tower,deck),min(rod,abs(lat-cable)-.0023));
    city=mix(city,.83,1.-smoothstep(-.0016,.0016,bridge));
  }
  return city;
}
void main(){
  float lon=(vUv.x-.5)*6.2831853,lat=(vUv.y-.5)*3.14159265;
  if(lat<-.06){atlas=vec4(0.,0.,0.,1.);return;}
  vec3 dir=vec3(cos(lon)*cos(lat),sin(lat),sin(lon)*cos(lat));
  vec3 p=dir*4.1+vec3(2.1,7.2,5.8);
  vec3 warp=vec3(fbm(p),fbm(p.zxy+6.),fbm(p.yzx-5.))-.5;
  vec3 q=p+1.27*warp;
  float mass=fbm(q*1.18),detail=lobes(q*2.43);
  float base=.071+.054*noise3(vec3(p.x,1.,p.z))+.009*warp.x;
  float height=dir.y-base;
  float profile=.42+.41*max(height,0.)+.32*smoothstep(.43,.85,dir.y);
  float body=mass+.34*(detail-.47)-profile;
  float cumulus=smoothstep(-.027,.035,body)*smoothstep(-.009,.015,height);
  float silk=fbm(dir*vec3(9.,38.,4.)+warp*2.4);
  float cirrus=.31*smoothstep(.43,.78,dir.y)*smoothstep(.48,.76,silk);
  float storm=smoothstep(-.045,.055,dir.y)*smoothstep(.18,.58,mass+.21*detail);
  // Compare the relief to two windward samples: a broad self-shadow and a lit rim.
  vec3 sunward=vec3(.34,.65,-.69);
  float shade=fbm(q*1.18+sunward*.41)-mass;
  float lip=detail-lobes(q*2.43+sunward*.32);
  float light=.24+.52*smoothstep(-.04,.32,height)+.22*detail-1.56*shade+.57*lip;
  light+=.18*(1.-smoothstep(.0,.075,abs(body)))*smoothstep(.03,.13,height);
  atlas=vec4(storm,clamp(light,0.,1.),max(cumulus,cirrus),harbour(vUv.x,lat,dir));
}`;
function bake(renderer){
  const target=new T.WebGLRenderTarget(2048,1024,{depthBuffer:false});
  target.texture.wrapS=T.RepeatWrapping;
  const mat=raw(screenVertex,bakeShader,{}, {depthTest:false,depthWrite:false});
  const tri=new T.Mesh(screenTriangle(),mat);tri.frustumCulled=false;
  const scene=new T.Scene();scene.add(tri);
  const prev=renderer.getRenderTarget();
  renderer.setRenderTarget(target);renderer.render(scene,new T.Camera());renderer.setRenderTarget(prev);
  tri.geometry.dispose();mat.dispose();
  return target;
}
const domeVertex=precision+`
in vec3 position;
uniform mat4 viewMatrix,projectionMatrix;
out vec3 vDir;
void main(){
  vDir=position;
  vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
  gl_Position=p.xyww;
}`;
const domeFragment=precision+mrtOutputs+randomGL+cityAir+cityHorizon+`
in vec3 vDir;
uniform vec3 uFlashDir;
uniform float uMoon,uHaze,uFlash;
float wing(vec2 p){
  float a=abs(p.x);
  return (1.-smoothstep(.04,.18,abs(p.y-a*.54+1.15*a*a)))*(1.-smoothstep(.50,.86,a));
}
void main(){
  vec3 dir=normalize(vDir);
  vec2 uv=skyUV(dir);
  vec3 bank=cloudBank(dir,uv);
  float y=max(dir.y,0.);
  vec3 clear=clearSky(dir),sky=clear;
  float distSun=length(dir-uLight);
  sky+=vec3(1.,.80,.46)*(uDay*(3.6*(1.-smoothstep(.024,.028,distSun))+.45*exp(-distSun*12.))
    +uHaze*(.23*exp(-distSun*10.)+.19*(1.-smoothstep(.02,.055,distSun))));
  vec3 lunar=normalize(vec3(.21,.30,-1.));
  float moon=(1.-smoothstep(.031,.034,length(dir-lunar)))*smoothstep(.027,.031,length(dir-normalize(lunar+vec3(.012,.009,0.))));
  vec2 star=uv*vec2(430.,111.);
  float dotStar=(1.-smoothstep(.025,.15,length(fract(star)-.5)))*step(.964,hash(floor(star)));
  sky+=uMoon*vec3(.64,.82,1.)*(moon*2.8+dotStar*(.47+.24*sin(uTime*1.5+floor(star.x)))*smoothstep(.04,.32,y));
  vec3 silver=mix(uMid*.53+vec3(.008),uRim*.98+vec3(.02),bank.g);
  vec3 fairCloud=mix(vec3(.19,.235,.52),vec3(.36,.57,.91),smoothstep(.15,.39,bank.g));
  fairCloud=mix(fairCloud,vec3(.87,1.01,1.23),smoothstep(.4,.62,bank.g));
  fairCloud=mix(fairCloud,vec3(1.95,1.73,1.39),smoothstep(.66,.91,bank.g));
  silver=mix(silver,fairCloud,uCloudBright);
  float veil=cloudVeil(bank);
  sky=mix(sky,silver,veil);
  float edge=4.*veil*(1.-veil);
  float mie=.083/(.116+distSun*distSun);
  sky+=vec3(1.,.94,.80)*(edge*1.85+veil*bank.g*.34)*mie*uDay;
  float skyPixel=length(fwidth(dir));
  sky=weatherSky(sky,dir,uv,bank);
  if(uSunset>0.)sky=mix(sky,eveningSky(clear,dir,bank,skyPixel),uSunset);
  float strike=length(dir-uFlashDir);
  float glow=exp(-strike*2.7)*(.34+bank.r*(1.68-.83*bank.g))+1.12*exp(-strike*13.);
  sky+=vec3(.49,.69,1.04)*uFlash*glow;
  sky=harbourLight(sky,dir,uv);
  if(uMoon+uSunset>.001){
    vec2 sunUV=skyUV(uLight);
    for(int bird=0;bird<6;bird++){
      float k=float(bird),t=uTime*.12;
      vec2 night=vec2(.415+.012*k+.004*sin(2.2*k)+.015*sin(t),.595+.009*k);
      vec2 flock=sunUV+vec2(.013*(k-1.5)+.023*sin(t),.048-.009*abs(k-2.)+.008*cos(t));
      vec2 at=mix(night,flock,uSunset);
      at.y+=.004*sin(k*2.+uTime*.8);
      vec2 q=vec2((fract(uv.x-at.x+.5)-.5)*157.,(uv.y-at.y)*117.);
      q.y+=abs(q.x)*sin(uTime*3.2+k)*.38;
      float opacity=max(bird<4?uMoon*.84:0.,uSunset*.96);
      sky=mix(sky,mix(uTop*.4,vec3(.029,.009,.042),uSunset),opacity*wing(q));
    }
  }
  pc_fragColor=vec4(sky,1.);gAux=vec4(0.,0.,1.,0.);
}`;

const particleVertex=precision+`
in vec3 position;in vec4 seed;
uniform mat4 viewMatrix,projectionMatrix;
uniform vec3 cameraPosition,uTravel,uRainPhase,uMistPhase;
uniform float uDeckY,uShelter,uThunder;
uniform float uKind,uTime,uWind,uSpeedNorm,uAmount,uQualityScale;
uniform vec3 uRoad[9],uAcross[9];
uniform vec2 uStation;
out vec2 vQuad;out float vOpacity,vVariant;
void main(){
  float s=seed.w/uQualityScale, t=uTime;
  vec3 center;
  vec2 size,axis=vec2(0.,1.);
  vVariant=s;
  if(uKind>4.5){
    // A repeating strip in road metres, not camera space. The window slides
    // by whole spans; all surviving drops keep exactly the same landing site.
    float along=mod(seed.z*48.-uStation.x,48.);
    float ahead=along-uStation.y;
    float f=along/6.;
    int i=min(7,int(f));
    vec3 across=mix(uAcross[i],uAcross[i+1],fract(f));
    center=mix(uRoad[i],uRoad[i+1],fract(f));
    float x=14.2*(seed.x-.5),h;
    if(uKind<5.5){
      x=14.2*(fract(seed.x+uTravel.x*.042)-.5);
      h=.33+.19*sin(4.1*t+69.*s);
      size=vec2(.62+1.32*seed.y,.048+.084*s);
      vOpacity=(.045+.058*seed.y)*(1.-smoothstep(5.3,7.1,abs(x)));
      vec2 side=(mat3(viewMatrix)*across).xy;
      axis=normalize(vec2(-side.y,side.x)+vec2(0.,.0001));
    }else{
      float life=fract(uTime*5.6+s*17.);
      float jump=4.*life*(1.-life);
      h=.024+(.052+.15*seed.y)*jump;
      size=vec2(.041+.117*life,.039+.052*jump)*(.68+.32*seed.y);
      vVariant=life;
      vOpacity=.66*(1.-smoothstep(.31,1.,life));
    }
    center+=x*across;
    center.y+=h+.055*(1.-x*x/51.84);
    vOpacity*=smoothstep(-12.,-6.,ahead)*(1.-smoothstep(22.,30.,ahead));
  }else{
    vec3 box=vec3(44.,23.,61.),phase=uRainPhase,velocity=uTravel;
    float tilt=.16+uWind*1.12+.32*uThunder;
    bool nearSnow=uKind>2.5 && uKind<3.5;
    if(uKind<.5){
      size=vec2(.009+.012*uThunder,(.22+.24*s)*(1.+2.24*uThunder));
      vOpacity=.26+.19*uThunder;
    }else if(uKind<1.5 || nearSnow){
      if(nearSnow)box/=3.;
      float spin=t*(1.28+seed.x)+s*49.;
      velocity*=vec3(.43,.29,.62);
      velocity+=vec3(1.46*sin(spin),.57*cos(spin),.85*sin(spin*1.7));
      size=vec2(.019+.082*s*s)*vec2(.54+.46*abs(cos(spin*1.5)),1.);
      if(nearSnow)size=vec2(.045+.105*s*s);
      axis=vec2(sin(spin),cos(spin));
      vOpacity=nearSnow?.54:.88;
      vVariant=.5+.5*cos(spin);
    }else if(uKind<2.5){
      box.xz=vec2(84.,85.);phase.xz=uMistPhase.xz;
      velocity*=vec3(1.48,.93,1.2);
      tilt=1.58+.28*sin(.89*t+17.*s);
      size=vec2(.043+.118*s,2.4+3.1*s);
      vOpacity=.17;
    }else{
      box=vec3(84.,5.,85.);phase=uMistPhase;velocity*=vec3(.21,0.,.10);
      size=vec2(7.+s*6.,.9+s);
      vOpacity=.17;
    }
    center=cameraPosition+mod(seed.xyz*box+velocity-cameraPosition-phase+box*.5,box)-box*.5;
    if(uKind>3.5)center.y=uDeckY+1.8+seed.y*6.;
    vec3 edge=abs(center-cameraPosition)*2./box;
    vOpacity*=1.-smoothstep(.79,1.,max(max(edge.x,edge.z),uKind>3.5?0.:edge.y));
    vOpacity*=smoothstep(-.2,.65,center.y-uDeckY);
    if(uKind<.5 || (uKind>1.5 && uKind<2.5)){
      vec3 motion=mat3(viewMatrix)*vec3(tilt,-1.,uSpeedNorm*1.85);
      axis=normalize(motion.xy+vec2(.0001));
    }
  }
  vec4 eye=viewMatrix*vec4(center,1.);
  if(uKind>1.5 && uKind<2.5)vOpacity*=smoothstep(12.,24.,-eye.z);
  if(uKind>2.5 && uKind<3.5){
    vec4 clip=projectionMatrix*eye;
    vec2 ndc=clip.xy/max(.01,clip.w);
    vOpacity*=smoothstep(.14,.42,length(ndc));
  }
  vOpacity*=smoothstep(.85,2.5,-eye.z);
  vOpacity*=smoothstep(s-.05,s+.015,uAmount)*(1.-smoothstep(.05,.85,uShelter));
  eye.xy+=(axis*position.y*size.y+vec2(axis.y,-axis.x)*position.x*size.x);
  vQuad=position.xy;
  gl_Position=vOpacity>.002?projectionMatrix*eye:vec4(2.,2.,2.,1.);
}`;
const particleFragment=precision+fxDepth+`
in vec2 vQuad;in float vOpacity,vVariant;
uniform float uKind,uFlash;uniform vec3 uMist;
out vec4 result;
void main(){
  vec2 q=abs(vQuad);
  float r=length(q),shape=1.-smoothstep(.38,1.,r),span=.44;
  vec3 tint=vec3(.54,.71,.79);
  if(uKind>5.5){
    // A low oval crown dispersing into a few out-of-phase beads and mist.
    vec2 spray=vQuad+vec2(0.,.16+.19*vVariant);
    float rim=length(spray*vec2(1.,1.62))-.44;
    float crown=.38*exp(-18.*rim*rim);
    vec2 a=vQuad-vec2(-.49,.16+.24*vVariant);
    vec2 b=vQuad-vec2(.38,.46-.17*vVariant);
    vec2 c=vQuad-vec2(-.08,.54-.32*vVariant);
    float beads=.62*exp(-35.*dot(a,a))+.58*exp(-46.*dot(b,b))+.47*exp(-31.*dot(c,c));
    shape=(crown+beads+.42*exp(-3.8*dot(spray,spray)))*(1.-smoothstep(.55,1.,r));
    tint=vec3(.82,1.,1.14);span=.085;
  }else if(uKind>3.5){
    tint=uKind>4.5?vec3(.89,.98,1.04):uMist;
    shape=pow(max(1e-6,1.-dot(q,q)),2.);
    span=uKind>4.5?.28:1.7;
  }else if(uKind>1.5 && uKind<2.5){
    shape=exp(-2.6*q.x*q.x)*(1.-smoothstep(.60,1.,q.x))*(1.-smoothstep(.16,1.,q.y));
    tint=vec3(.51,.71,.84);span=2.;
  }else if(uKind>.5){
    tint=mix(vec3(.76,.91,1.07),vec3(1.27,1.34,1.4),vVariant);
    if(uKind>2.5)shape=exp(-3.1*r*r)*(1.-smoothstep(.64,1.,r));
  }
  float a=vOpacity*shape*softVisibility(span);
  if(a<.003)discard;result=vec4(tint*(1.+uFlash*.65),a);
}`;
function particlePool(fx,u,kind,max,rng){
  const geo=new T.InstancedBufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
  geo.setIndex([0,1,2,0,2,3]);
  const seeds=new Float32Array(max*4);
  for(let i=0;i<max;i++){for(let j=0;j<3;j++)seeds[i*4+j]=rng();seeds[i*4+3]=(i+rng())/max;}
  geo.setAttribute('seed',new T.InstancedBufferAttribute(seeds,4));
  const amount=uniform(0);
  const mat=raw(particleVertex,particleFragment,{...u,uKind:uniform(kind),uAmount:amount},
    {transparent:true,depthTest:false,depthWrite:false,side:T.DoubleSide,forceSinglePass:true});
  const obj=new T.Mesh(geo,mat);obj.frustumCulled=false;obj.renderOrder=kind>3?1:3;fx.add(obj);
  return a=>{
    amount.value=a;obj.visible=a>.002;
    geo.instanceCount=Math.ceil(max*u.uQualityScale.value*Math.min(1,a+.05));
  };
}
const boltVertex=precision+`
in vec3 position,pathTangent;in vec2 section;
uniform mat4 modelViewMatrix,projectionMatrix;
uniform vec2 uResolution;
out float vAcross;
void main(){
  vec4 eye=modelViewMatrix*vec4(position,1.);
  vec3 t=mat3(modelViewMatrix)*pathTangent;
  // Account for perspective before expanding the shared joint in the camera plane.
  vec2 dir=t.xy+t.z*eye.xy/max(.01,-eye.z);
  vec2 normal=vec2(-dir.y,dir.x)/max(.0001,length(dir));
  float pixelWidth=2.*max(0.,-eye.z)/(projectionMatrix[1][1]*uResolution.y);
  eye.xy+=normal*section.x*max(section.y,.9*pixelWidth);
  vAcross=section.x;gl_Position=projectionMatrix*eye;
}`;
const boltFragment=precision+fxDepth+`
in float vAcross;uniform float uFlash;out vec4 result;
void main(){
  float r=abs(vAcross),core=1.-smoothstep(.08,.52,r);
  vec3 light=mix(vec3(.56,.93,2.0),vec3(6.8,7.4,8.4),core);
  result=vec4(light,(1.-smoothstep(.36,1.,r))*uFlash*softVisibility(.7));
}`;

function boltGeometry(rng){
  const positions=[],tangents=[],sections=[],indices=[];
  function ribbon(points,baseWidth){
    const first=positions.length/3;
    for(let i=0;i<points.length;i++){
      const prev=points[Math.max(0,i-1)],next=points[Math.min(points.length-1,i+1)];
      const width=baseWidth*(1-.46*i/(points.length-1));
      for(const side of [-1,1]){
        positions.push(...points[i]);tangents.push(next[0]-prev[0],next[1]-prev[1],next[2]-prev[2]);
        sections.push(side,width);
      }
      if(i){const j=first+2*i;indices.push(j-2,j-1,j,j,j-1,j+1);}
    }
  }
  // All offshoots share their parent's attachment point and a single draw.
  function fork(root,side,level){
    let [x,y,z]=root;
    const points=[root],scale=1.62/level;
    for(let i=0;i<10-level*2;i++){
      x+=side*(rng()*1.97-.31)*scale;
      y-=(.32+rng())*scale;
      z+=(rng()-.5)*scale;
      points.push([x,y,z]);
      if(level<3 && i===2)fork(points[i+1],-side,level+1);
    }
    ribbon(points,.16/level);
  }
  let x=0,y=46,z=0;
  const trunk=[[x,y,z]];
  for(let j=0;j<34;j++){
    x=x*.93+(rng()-.5)*5.2;y-=.85+rng()*1.03;z+=(rng()-.5)*1.65;
    trunk.push([x,y,z]);
    if(j%5===1)fork(trunk[j+1],j%2?1:-1,1);
  }
  ribbon(trunk,.34);
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geo.setAttribute('pathTangent',new T.Float32BufferAttribute(tangents,3));
  geo.setAttribute('section',new T.Float32BufferAttribute(sections,2));
  geo.setIndex(indices);return geo;
}

export function createSkyWeather(renderer,main,fxScene,u){
  let seed=167043;
  const rng=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const panorama=bake(renderer);
  u.tAtlas.value=panorama.texture;
  const sky=new T.Mesh(new T.SphereGeometry(1,48,24),
    raw(domeVertex,domeFragment,u,
      {side:T.BackSide,depthTest:false,depthWrite:false}));
  sky.renderOrder=-100;sky.frustumCulled=false;main.add(sky);
  const fx=new T.Group();fxScene.add(fx);
  const travel=uniform(new T.Vector3()),rainPhase=new T.Vector3(),mistPhase=new T.Vector3();
  const road=Array.from({length:9},()=>new T.Vector3()),across=road.map(()=>new T.Vector3());
  const station=new T.Vector2(),frame=sampleTrack(TRACK_PERIOD),offset=new T.Vector3();
  const metresPerZ=TRACK_PERIOD/frame.pos.z;
  let start=NaN;
  const env={...u,uQualityScale:uniform(1),uTravel:travel,uRainPhase:uniform(rainPhase),uMistPhase:uniform(mistPhase),
    uRoad:uniform(road),uAcross:uniform(across),uStation:uniform(station)};
  const focus=new T.Vector3(),heading=new T.Vector3(0,0,-1),right=new T.Vector3(1,0,0);
  // follow() supplies a lane point, not mileage. Project it onto the periodic
  // centreline; only rebuild the banked deck strip on a span or origin change.
  function updateRoad(){
    const origin=u.uOriginOffset.value;
    let s=(focus.z+origin.z)*metresPerZ;
    for(let j=0;j<2;j++){
      sampleTrack(s,frame);
      s+=offset.copy(focus).add(origin).sub(frame.pos).dot(frame.tangent);
    }
    const first=Math.floor(s/6)*6-12;
    station.set(first%48,s-first);
    if(first===start)return;
    start=first;
    for(let j=0;j<road.length;j++){
      sampleTrack(start+6*j,frame);
      road[j].copy(frame.pos).sub(origin);
      across[j].copy(frame.right);
    }
  }
  const pools=[3600,4200,720,380,48,260,520].map((n,i)=>particlePool(fx,env,i,n,rng));
  const boltMat=raw(boltVertex,boltFragment,u,{transparent:true,depthTest:false,depthWrite:false,
    side:T.DoubleSide,forceSinglePass:true,blending:T.AdditiveBlending});
  const bolts=[];
  for(let i=0;i<3;i++){
    const bolt=new T.Mesh(boltGeometry(rng),boltMat);
    bolt.position.set((i-1)*53,0,-98);bolt.visible=false;bolt.renderOrder=2;fx.add(bolt);bolts.push(bolt);
  }
  let zone=1,age=Infinity,next=4.2,power=1;
  function pulse(s){
    const storm=s.thunder;
    if(storm<.02)age=Infinity;
    u.uFlash.value=age===Infinity?0:storm*power*Math.max(Math.exp(-Math.max(0,age-.025)*15),age>=.175?.78*Math.exp(-21*(age-.175)):0);
    for(let i=0;i<3;i++)bolts[i].visible=i===zone && u.uFlash.value>.065;
  }
  function strike(i=1,energy=1){
    zone=Math.max(0,Math.min(2,Math.trunc(i)||0));age=0;power=energy;
    const bolt=bolts[zone];bolt.position.copy(focus).addScaledVector(heading,98).addScaledVector(right,(zone-1)*53);
    u.uFlashDir.value.copy(bolt.position).sub(focus);u.uFlashDir.value.y+=32;u.uFlashDir.value.normalize();
  }
  return {
    setQualityScale(scale){env.uQualityScale.value=T.MathUtils.clamp(scale,.01,1);},
    triggerLightning:strike,
    follow(p,t,r){focus.copy(p);heading.copy(t);right.copy(r);},
    recenter(delta){
      focus.sub(delta);for(const bolt of bolts)bolt.position.sub(delta);
      start=NaN;
      const o=u.uOriginOffset.value;
      rainPhase.set(o.x%44,o.y%23,o.z%61);mistPhase.set(o.x%84,o.y%5,o.z%85);
    },
    step(dt,s,speed){
      const v=travel.value;
      v.x+=dt*(1.5+s.wind*19);v.y-=dt*(7.9*s.fallSpeed);v.z+=dt*1.6;
      age+=dt;next-=dt*s.thunder;
      if(next<=0){strike(Math.floor(rng()*3),s.thunder>.1?1:.38);next=2.8+rng()*4.6;}
      pulse(s);
    },
    present(s){
      pulse(s);
      if(s.flakes>.002 || s.thunder>.002)updateRoad();
      pools[0](s.rain);pools[1](s.flakes);pools[2](s.thunder);pools[3](s.flakes);
      pools[4](s.hazeBands);pools[5](s.flakes);pools[6](s.thunder);
    },
    dispose(){
      u.tAtlas.value=null;
      main.remove(sky);fxScene.remove(fx);sky.geometry.dispose();sky.material.dispose();panorama.dispose();
      fx.traverse(o=>{o.geometry?.dispose();if(o.material && o.material!==boltMat)o.material.dispose();});boltMat.dispose();
    }
  };
}
