import * as T from 'three';
import { fxDepth, mrtOutputs, precision, raw, screenVertex, uniform } from '../graphics/mrtMaterials.js';
import { screenTriangle } from '../graphics/postPipeline.js';

const randomGL = `
float hash(vec2 id){
  vec3 p=fract(id.xyx*vec3(.1231,.1327,.1513));p+=dot(p,p.zxy+24.6);
  return fract((p.x+p.z)*p.y);
}`;
const bakeShader=precision+randomGL+`
in vec2 vUv;out vec4 atlas;
void main(){
  float angle=vUv.x, elev=(vUv.y-.5)*3.14159;
  float density=0.,light=0.,fair=0.;
  // Group keys wrap around the longitude seam; individual domes share a bank's base.
  for(int layer=0;layer<3;layer++){
    float layerId=float(layer), period=11.+layerId*4.;
    float a=angle*period, index=floor(a);
    for(int off=-1;off<=1;off++){
      float k=index+float(off), key=mod(k,period);
      vec2 id=vec2(key,layerId+5.);
      float floorY=.032+.24*hash(id)+layerId*.15, size=.044+.10*hash(id+3.);
      float sunnyBank=smoothstep(.35,.72,hash(id+22.));
      for(int puff=0;puff<5;puff++){
        float j=float(puff);
        float ox=.08+j*.182+.08*hash(id+j+6.);
        float swell=.63+.49*hash(id+j+2.);
        vec2 p=vec2((a-k-ox)/(.23+.21*swell),(elev-floorY-size*.22*sin(j*.8))/(size*swell));
        float r=dot(p,p),mask=1.-smoothstep(.87,1.03,r);
        float normalZ=sqrt(max(0.,1.-r));
        float gleam=clamp(.38+p.y*.45-p.x*.24+normalZ*.28,0.,1.);
        light=mix(light,gleam,mask);
        density=max(density,mask);
        fair=max(fair,sunnyBank*mask*smoothstep(-1.02,-.51,p.y));
      }
    }
  }
  float city=0.;
  for(int l=0;l<2;l++){
    float scale=113.+67.*float(l);
    float a=angle*scale;vec2 id=vec2(floor(a),float(l)+43.);
    float tower=.006+.075*pow(hash(id),2.)+.018*sin(angle*37.699);
    tower+=.012*step(.32,fract(a))*step(fract(a),.74);
    city=max(city,(1.-smoothstep(tower-.004,tower+.004,elev))*(.55+.35*float(l)));
  }
  atlas=vec4(density,light,fair,city);
}`;
function bake(renderer){
  const target=new T.WebGLRenderTarget(2048,512,{depthBuffer:false});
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
const domeFragment=precision+mrtOutputs+randomGL+`
in vec3 vDir;uniform sampler2D tAtlas;
uniform vec3 uTop,uMid,uRim,uMist,uLight,uFlashDir;
uniform float uClouds,uCloudBright,uDay,uMoon,uHaze,uTime,uSunset,uFlash,uFog,uTyphoon;
float wing(vec2 p){
  float a=abs(p.x);
  return (1.-smoothstep(.04,.18,abs(p.y-a*.54+1.15*a*a)))*(1.-smoothstep(.50,.86,a));
}
void main(){
  vec3 dir=normalize(vDir);
  vec2 uv=vec2(atan(dir.x,-dir.z)/6.283185+.5,asin(clamp(dir.y,-1.,1.))/3.141593+.5);
  vec4 bank=texture(tAtlas,uv);
  float y=max(dir.y,0.);
  vec3 sky=mix(mix(uRim,uMid,smoothstep(.0,.24,y)),uTop,smoothstep(.20,.86,y));
  sky=mix(sky,vec3(.99,.37,.10),uSunset*.82*exp(-abs(dir.y-.085)*5.));
  vec3 solar=normalize(mix(uLight,vec3(-.23,.12,-1.),uHaze));
  float distSun=length(dir-solar);
  sky+=vec3(1.,.80,.46)*(uDay*(3.6*(1.-smoothstep(.024,.028,distSun))+.45*exp(-distSun*12.))
    +uHaze*(.23*exp(-distSun*10.)+.19*(1.-smoothstep(.02,.055,distSun))));
  vec3 lunar=normalize(vec3(.21,.30,-1.));
  float moon=(1.-smoothstep(.031,.034,length(dir-lunar)))*smoothstep(.027,.031,length(dir-normalize(lunar+vec3(.012,.009,0.))));
  vec2 star=uv*vec2(430.,111.);
  float dotStar=(1.-smoothstep(.025,.15,length(fract(star)-.5)))*step(.964,hash(floor(star)));
  sky+=uMoon*vec3(.64,.82,1.)*(moon*2.8+dotStar*(.47+.24*sin(uTime*1.5+floor(star.x)))*smoothstep(.04,.32,y));
  vec3 silver=mix(uMid*.70+vec3(.008),uRim*.94+vec3(.02),bank.g);
  vec3 fairCloud=mix(vec3(.28,.43,.60),vec3(1.39,1.27,1.07),smoothstep(.30,.84,bank.g));
  silver=mix(silver,fairCloud,uCloudBright);
  silver=mix(silver,vec3(1.02,.49,.24),uSunset*.39*bank.g);
  float veil=mix(bank.r*clamp(.15+uClouds*1.48,0.,1.),bank.b*.88,uCloudBright);
  sky=mix(sky,silver,veil);
  sky+=vec3(.52,.67,.94)*uFlash*exp(-length(dir-uFlashDir)*3.6)*(.25+bank.r*(1.85-.78*bank.g));
  sky=mix(sky,mix(uMist*.61,uMid,.33),bank.a*(.78-.32*uFog));
  sky=mix(sky,uMist,.78*(1.-smoothstep(-.22,.03,dir.y)));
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
uniform float uDeckY;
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
  vOpacity*=smoothstep(s-.05,s+.015,uAmount);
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
  if(uKind>3.5){tint=uKind>4.5?vec3(.89,.98,1.04):uMist;shape=pow(max(0.,1.-dot(q,q)),2.);}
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
  const panorama=bake(renderer), sky=new T.Mesh(new T.SphereGeometry(1,48,24),
    raw(domeVertex,domeFragment,{...u,tAtlas:uniform(panorama.texture)},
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
      main.remove(sky);fxScene.remove(fx);sky.geometry.dispose();sky.material.dispose();panorama.dispose();
      fx.traverse(o=>{o.geometry?.dispose();if(o.material && o.material!==boltMat)o.material.dispose();});boltMat.dispose();
    }
  };
}
