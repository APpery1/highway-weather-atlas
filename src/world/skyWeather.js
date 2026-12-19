import * as T from 'three';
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
  vec3 coast=vec3(dir.x,0.,dir.z);
  float hill=.024+.19*fbm(coast*4.3)+.043*lobes(coast*12.);
  float city=.23*(1.-smoothstep(hill-.005,hill+.005,lat));
  // Periodic lots of different widths. The tall tier has terraces, sloped
  // crowns, observation decks and occasional needles above the lower quays.
  for(int j=0;j<3;j++){
    float layer=float(j),count=209.-layer*64.;
    float a=az*count+layer*.37;
    vec2 id=vec2(mod(floor(a),count),34.+layer);
    float seed=hash(id),kind=hash(id+12.);
    float x=abs(fract(a)-.5+(hash(id+3.)-.5)*.13);
    float width=.23+.26*hash(id+5.);
    float h=.027+(.062+.027*layer)*seed*seed+.014*hash(id+8.);
    float top=h*(1.-.29*step(width*.72,x));
    if(kind>.82){
      top+=.037*(1.-smoothstep(0.,width,x));
      top+=.046*(1.-smoothstep(.015,.13,x));
    }else if(kind>.59){
      top+=.022*step(x,width*.37)+.012*step(x,width*.59);
    }else if(kind<.12){
      top=h*.61+.087*step(x,.13)+.026*step(x,.053);
      if(abs(lat-h*.61-.062)<.009 && x<width*.71)top+=.08;
    }
    float cover=(1.-smoothstep(top-.002,top+.002,lat))*(1.-smoothstep(width-.033,width+.025,x));
    city=max(city,cover*(.44+.23*layer+.09*hash(id+9.)));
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
uniform float uClouds,uCloudBright,uMoon,uHaze,uFlash;
float wing(vec2 p){
  float a=abs(p.x);
  return (1.-smoothstep(.04,.18,abs(p.y-a*.54+1.15*a*a)))*(1.-smoothstep(.50,.86,a));
}
void main(){
  vec3 dir=normalize(vDir);
  vec2 uv=skyUV(dir);
  // Displace only the weather channels. The harbour stays fixed in world azimuth.
  vec2 curl=sin(dir.xy*29.+dir.z*18.+uTime*vec2(.31,-.23));
  vec2 drift=vec2(.00062*uTime,0.)+curl*vec2(.00064,.0011)*(1.-abs(dir.y));
  vec3 bank=textureLod(tAtlas,uv+drift,0.0).rgb;
  float y=max(dir.y,0.);
  vec3 sky=clearSky(dir);
  vec3 solar=normalize(mix(uLight,vec3(-.23,.12,-1.),max(uHaze,uSunset)));
  float distSun=length(dir-solar);
  sky+=vec3(1.,.80,.46)*(uDay*(3.6*(1.-smoothstep(.024,.028,distSun))+.45*exp(-distSun*12.))
    +uHaze*(.23*exp(-distSun*10.)+.19*(1.-smoothstep(.02,.055,distSun))));
  vec3 lunar=normalize(vec3(.21,.30,-1.));
  float moon=(1.-smoothstep(.031,.034,length(dir-lunar)))*smoothstep(.027,.031,length(dir-normalize(lunar+vec3(.012,.009,0.))));
  vec2 star=uv*vec2(430.,111.);
  float dotStar=(1.-smoothstep(.025,.15,length(fract(star)-.5)))*step(.964,hash(floor(star)));
  sky+=uMoon*vec3(.64,.82,1.)*(moon*2.8+dotStar*(.47+.24*sin(uTime*1.5+floor(star.x)))*smoothstep(.04,.32,y));
  vec3 silver=mix(uMid*.53+vec3(.008),uRim*.98+vec3(.02),bank.g);
  vec3 fairCloud=mix(vec3(.22,.31,.58),vec3(.69,.83,1.06),smoothstep(.12,.61,bank.g));
  fairCloud=mix(fairCloud,vec3(1.86,1.68,1.37),smoothstep(.52,.94,bank.g));
  silver=mix(silver,fairCloud,uCloudBright);
  silver=mix(silver,mix(vec3(.27,.16,.34),vec3(1.76,.68,.23),bank.g),uSunset*.64);
  float veil=mix(bank.r*clamp(.15+uClouds*1.48,0.,1.),bank.b*.97,uCloudBright);
  sky=mix(sky,silver,veil);
  float edge=4.*veil*(1.-veil);
  float mie=.083/(.116+distSun*distSun);
  vec3 halo=mix(vec3(1.,.94,.80),vec3(1.,.52,.17),uSunset);
  sky+=halo*(edge*1.85+veil*bank.g*.34)*mie*max(uDay,uSunset);
  sky+=vec3(.52,.67,.94)*uFlash*exp(-length(dir-uFlashDir)*3.6)*(.25+bank.r*(1.85-.78*bank.g));
  sky=harbourLight(sky,dir,uv);
  for(int bird=0;bird<4;bird++){
    float k=float(bird),az=.415+.012*k+.004*sin(2.2*k)+.015*sin(uTime*.12);
    float altitude=.595+.009*k+.004*sin(k*2.+uTime*.8);
    vec2 q=vec2((fract(uv.x-az+.5)-.5)*157.,(uv.y-altitude)*117.);
    q.y+=abs(q.x)*sin(uTime*3.2+k)*.38;
    sky=mix(sky,uTop*.4,uMoon*.84*wing(q));
  }
  pc_fragColor=vec4(sky,1.);gAux=vec4(0.,0.,1.,0.);
}`;

const particleVertex=precision+`
in vec3 position;in vec4 seed;
uniform mat4 viewMatrix,projectionMatrix;
uniform vec3 cameraPosition,uTravel,uRainPhase,uMistPhase;
uniform float uDeckY,uShelter;
uniform float uKind,uTime,uWind,uSpeedNorm,uAmount;
out vec2 vQuad;out float vOpacity,vVariant;
void main(){
  float s=seed.w, t=uTime;
  vec3 box=vec3(44.,23.,61.);
  vec3 velocity=uTravel;
  vec2 size=vec2(.013,.39+.39*s);
  float tilt=.25+uWind*1.6;
  vOpacity=.33;vVariant=s;
  if(uKind>.5 && uKind<1.5){
    velocity*=vec3(.51,.16,.40);velocity.x+=sin(t*(.8+s)+s*43.)*1.3;
    size=vec2(.027+.042*s)*vec2(.38+.62*abs(cos(t*2.+s*18.)),1.);
    tilt=sin(t+s*19.);vOpacity=.84;
  } else if(uKind>1.5 && uKind<2.5){
    velocity*=vec3(1.75,.03,.8);size=vec2(.018,1.8+s*1.4);tilt=5.;vOpacity=.28;
  } else if(uKind>2.5 && uKind<3.5){
    velocity*=vec3(.8,.09,.26);size=vec2(.053,.11)*(.4+s);
    tilt=4.*sin(t*3.+s*34.);vOpacity=.87;
  } else if(uKind>3.5){
    box=vec3(84.,5.,85.);velocity*=vec3(.21,0.,.10);
    size=uKind>4.5?vec2(2.+s*3.,.14):vec2(7.+s*6.,.9+s);
    tilt=0.;vOpacity=uKind>4.5?.21:.17;
  }
  vec3 phase=uKind>3.5?uMistPhase:uRainPhase;
  vec3 center=cameraPosition+mod(seed.xyz*box+velocity-cameraPosition-phase+box*.5,box)-box*.5;
  if(uKind>3.5)center.y=uDeckY+(uKind>4.5?.24+s*.42:1.8+seed.y*6.);
  vOpacity*=smoothstep(0.,2.,center.y-uDeckY+1.)*(1.-smoothstep(.78,1.,max(abs(center.x-cameraPosition.x)*2./box.x,abs(center.z-cameraPosition.z)*2./box.z)));
  vec4 eye=viewMatrix*vec4(center,1.);
  vec2 axis=normalize(vec2(tilt,1.));
  if(uKind<.5 || (uKind>1.5 && uKind<2.5)){
    vec3 motion=mat3(viewMatrix)*vec3(tilt,-1.,uSpeedNorm*1.85);
    axis=normalize(motion.xy+vec2(.0001));
  }
  eye.xy+=(axis*position.y*size.y+vec2(axis.y,-axis.x)*position.x*size.x);
  vQuad=position.xy;
  gl_Position=projectionMatrix*eye;
  vOpacity*=smoothstep(s-.05,s+.015,uAmount)*(1.-smoothstep(.05,.85,uShelter));
}`;
const particleFragment=precision+fxDepth+`
in vec2 vQuad;in float vOpacity,vVariant;
uniform float uKind,uFlash,uHaze;uniform vec3 uMist;
out vec4 result;
void main(){
  vec2 q=abs(vQuad);float shape=1.-smoothstep(.56,1.,length(q));
  vec3 tint=vec3(.54,.71,.79);
  if(uKind>.5 && uKind<1.5)tint=vec3(.91,1.02,1.13);
  if(uKind>1.5 && uKind<2.5)tint=vec3(.85,.93,.93);
  if(uKind>2.5 && uKind<3.5)tint=mix(vec3(.16,.13,.055),vec3(.52,.36,.21),vVariant);
  if(uKind>3.5){tint=uKind>4.5?vec3(.89,.98,1.04):uMist;shape=pow(max(1e-6,1.-dot(q,q)),2.);}
  float a=vOpacity*shape*softVisibility(uKind>3.5?1.7:.44);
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
  return a=>{amount.value=a;obj.visible=a>.002;geo.instanceCount=Math.min(max,Math.ceil(max*(a+.05)));};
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
  eye.xy+=normal*section.x*max(section.y,1.35*pixelWidth);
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
  let x=0,y=43,z=0;
  const trunk=[[x,y,z]];
  for(let j=0;j<18;j++){
    x+=(rng()-.47)*4.8;y-=1.6+rng()*1.2;z+=(rng()-.5)*2.;
    trunk.push([x,y,z]);
    if(j%4===1)ribbon([[x,y,z],[x+3,y-1,z+.4],[x+4.7,y-4,z]],.17);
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
  const env={...u,uTravel:travel,uRainPhase:uniform(rainPhase),uMistPhase:uniform(mistPhase)};
  const focus=new T.Vector3(),heading=new T.Vector3(0,0,-1),right=new T.Vector3(1,0,0);
  const pools=[2400,1600,170,100,36,94].map((n,i)=>particlePool(fx,env,i,n,rng));
  const boltMat=raw(boltVertex,boltFragment,u,{transparent:true,depthTest:false,depthWrite:false,
    side:T.DoubleSide,forceSinglePass:true,blending:T.AdditiveBlending});
  const bolts=[];
  for(let i=0;i<3;i++){
    const bolt=new T.Mesh(boltGeometry(rng),boltMat);
    bolt.position.set((i-1)*53,0,-98);bolt.visible=false;bolt.renderOrder=2;fx.add(bolt);bolts.push(bolt);
  }
  let zone=1,age=Infinity,next=4.2,power=1;
  function pulse(s){
    const storm=Math.max(s.thunder,s.typhoon);
    if(storm<.02)age=Infinity;
    u.uFlash.value=age===Infinity?0:storm*power*Math.max(Math.exp(-age*15),age>=.175?.78*Math.exp(-21*(age-.175)):0);
    for(let i=0;i<3;i++)bolts[i].visible=i===zone && u.uFlash.value>.065;
  }
  function strike(i=1,energy=1){
    zone=Math.max(0,Math.min(2,Math.trunc(i)||0));age=0;power=energy;
    const bolt=bolts[zone];bolt.position.copy(focus).addScaledVector(heading,98).addScaledVector(right,(zone-1)*53);
    u.uFlashDir.value.copy(bolt.position).sub(focus);u.uFlashDir.value.y+=32;u.uFlashDir.value.normalize();
  }
  return {
    triggerLightning:strike,
    follow(p,t,r){focus.copy(p);heading.copy(t);right.copy(r);},
    recenter(delta){
      focus.sub(delta);for(const bolt of bolts)bolt.position.sub(delta);
      const o=u.uOriginOffset.value;
      rainPhase.set(o.x%44,o.y%23,o.z%61);mistPhase.set(o.x%84,o.y%5,o.z%85);
    },
    step(dt,s,speed){
      const v=travel.value;
      v.x+=dt*(1.5+s.wind*19);v.y-=dt*(7.9*s.fallSpeed);v.z+=dt*1.6;
      age+=dt;next-=dt*(s.thunder+s.typhoon*.28);
      if(next<=0){strike(Math.floor(rng()*3),s.thunder>.1?1:.38);next=4.4+rng()*7.3;}
      pulse(s);
    },
    present(s){
      pulse(s);
      pools[0](s.rain);pools[1](s.flakes);pools[2](s.typhoon);pools[3](s.typhoon);
      pools[4](Math.max(s.hazeBands,s.typhoon*.72));pools[5](s.flakes);
    },
    dispose(){
      u.tAtlas.value=null;
      main.remove(sky);fxScene.remove(fx);sky.geometry.dispose();sky.material.dispose();panorama.dispose();
      fx.traverse(o=>{o.geometry?.dispose();if(o.material && o.material!==boltMat)o.material.dispose();});boltMat.dispose();
    }
  };
}
