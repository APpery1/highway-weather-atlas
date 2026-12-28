import * as T from 'three';
import { precision, raw, screenVertex, uniform } from './mrtMaterials.js';

const head = precision + `
in vec2 vUv;
layout(location=0) out vec4 result;
uniform sampler2D tInput;
uniform vec2 uPixel;
`;
const sceneDepth = `
uniform sampler2D tSceneDepth;
uniform vec2 uClip;
float zAt(vec2 q){
  return uClip.x*uClip.y/(uClip.y-textureLod(tSceneDepth,q,0.0).r*(uClip.y-uClip.x));
}
// Map a post-process texel to one stable full-resolution depth texel. Even
// dimensions otherwise put half-resolution pixel centres on depth boundaries.
vec2 gridDepthCenter(vec2 uv,vec2 gridSize){
  vec2 fullSize=vec2(textureSize(tSceneDepth,0));
  vec2 pixel=clamp(floor(uv*gridSize),vec2(0.),gridSize-1.);
  vec2 source=min(floor((pixel+.5)*fullSize/gridSize),fullSize-1.);
  return (source+.5)/fullSize;
}
`;
const jitter = `
float ign(){return fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));}
`;
const gtao = head + sceneDepth + jitter + `
uniform mat4 uInvProj,uProj,uView;
uniform vec3 uShadowLight;
uniform float uShadowStrength;
vec3 positionAt(vec2 uv,float rawDepth){
  vec4 p=uInvProj*vec4(uv*2.-1.,rawDepth*2.-1.,1.);
  return p.xyz/max(p.w,1e-6);
}
vec3 neighbour(vec2 uv){
  return positionAt(uv,textureLod(tSceneDepth,uv,0.0).r);
}
vec3 derivativeAt(vec3 p,vec2 uv,vec2 axis){
  vec3 left=p-neighbour(uv-axis),right=neighbour(uv+axis)-p;
  return abs(left.z)<abs(right.z)?left:right;
}
// Integrate the missing cosine-weighted arc from the horizon to the
// projected tangent. A tilted plane with no blockers loses no light.
float horizon(vec3 p,vec3 eye,vec2 center,vec2 axis,float phase,float cosN,float sinN){
  float limit=-sinN,top=limit;
  for(int i=0;i<4;i++){
    vec2 q=center+axis*((float(i)+phase)*.25);
    if(any(lessThan(q,vec2(0.)))||any(greaterThan(q,vec2(1.))))break;
    vec3 delta=neighbour(gridDepthCenter(q,ceil(vec2(textureSize(tSceneDepth,0))*.5)))-p;
    float d2=dot(delta,delta);
    if(d2<1e-8)continue;
    float height=dot(delta,eye)*inversesqrt(max(d2,1e-8))-.035;
    top=max(top,mix(height,limit,smoothstep(.08,.95*.95,d2)));
  }
  if(top<=limit)return 0.;
  top=clamp(top,-1.,1.);
  float arc=acos(clamp(limit,-1.,1.))-acos(top);
  return .5*(cosN*top*top+sinN*(arc+top*sqrt(max(0.,1.-top*top))));
}
float contactShadow(vec3 p,vec3 n,float phase){
  vec3 light=normalize(mat3(uView)*uShadowLight);
  float occlusion=0.;
  for(int i=0;i<4;i++){
    vec3 q=p+n*.012+light*(.07+.12*(float(i)+phase));
    vec4 clip=uProj*vec4(q,1.);
    if(clip.w<=0.)break;
    vec2 tap=.5+.5*clip.xy/clip.w;
    if(any(lessThan(tap,vec2(0.)))||any(greaterThan(tap,vec2(1.))))break;
    float behind=-q.z-zAt(tap);
    if(behind>.018 && behind<.36){
      occlusion=max(occlusion,(1.-smoothstep(.20,.36,behind))*(1.-.16*float(i)));
    }
  }
  return 1.-occlusion*(1.-smoothstep(40.,55.,-p.z))*smoothstep(-.08,.12,dot(n,light));
}
void main(){
  vec2 center=gridDepthCenter(vUv,ceil(vec2(textureSize(tSceneDepth,0))*.5));
  float depth=textureLod(tSceneDepth,center,0.0).r;
  vec3 p=positionAt(center,depth);
  if(depth>=.999999 || -p.z>340.){result=vec4(1.);return;}
  vec3 eye=normalize(-p);
  vec3 n=cross(derivativeAt(p,center,vec2(uPixel.x,0.)),derivativeAt(p,center,vec2(0.,uPixel.y)));
  n=dot(n,n)>1e-18?normalize(n):eye;
  float phase=ign(),angle=phase*1.57079633;
  vec2 dir=vec2(cos(angle),sin(angle));
  float radius=clamp(.95*uProj[1][1]/(-2.*p.z*uPixel.y),3.,42.);
  float loss=0.;
  for(int i=0;i<2;i++){
    vec3 tangent=normalize(cross(cross(eye,vec3(dir,0.)),eye));
    vec2 projected=vec2(max(0.,dot(n,eye)),dot(n,tangent));
    float weight=max(length(projected),1e-6);
    projected/=weight;
    vec2 axis=dir*uPixel*radius;
    float stepPhase=.36+.64*fract(phase*7.13+float(i)*.5);
    loss+=weight*(horizon(p,eye,center,axis,stepPhase,projected.x,projected.y)
                 +horizon(p,eye,center,-axis,stepPhase,projected.x,-projected.y));
    dir=vec2(-dir.y,dir.x);
  }
  float ao=mix(clamp(1.-.5*loss,0.,1.),1.,smoothstep(135.,310.,-p.z));
  float contact=1.;
  if(uShadowStrength>.05 && -p.z<55.)contact=contactShadow(p,n,phase);
  result=vec4(ao,contact,0.,1.);
}`;
const aoBlur = head + sceneDepth + `
uniform vec2 uAxis;
void main(){
  vec2 gridSize=vec2(textureSize(tInput,0));
  float center=zAt(gridDepthCenter(vUv,gridSize)),sigma=max(.08,.035*center);
  vec2 sum=vec2(0.);float total=0.;
  for(int i=-2;i<=2;i++){
    vec2 tap=vUv+uAxis*uPixel*float(i);
    float z=i==0?center:zAt(gridDepthCenter(tap,gridSize));
    float w=exp(-.32*float(i*i)-abs(z-center)/sigma);
    sum+=textureLod(tInput,tap,0.0).rg*w;
    total+=w;
  }
  result=vec4(sum/total,0.,1.);
}`;
const stylize = head + sceneDepth + `
uniform sampler2D tAux,tAO;
uniform mat4 uInvProj,uProj,uView;
uniform float uTime,uFlash,uShelter,uRain,uThunder,uSunset,uShadowStrength;
uniform float uSsrSteps,uSsrRefine;
uniform vec3 uRim;
vec2 readAO(float depth){
  if(depth>310.)return vec2(1.);
  ivec2 size=textureSize(tAO,0);
  if(size.x==1)return vec2(1.);
  vec2 xy=vUv*vec2(size)-.5,f=fract(xy);
  ivec2 origin=ivec2(floor(xy));
  vec2 sum=vec2(0.);float total=0.;
  for(int j=0;j<2;j++)for(int i=0;i<2;i++){
    ivec2 pixel=clamp(origin+ivec2(i,j),ivec2(0),size-1);
    vec4 tap=texelFetch(tAO,pixel,0);
    float z=zAt(gridDepthCenter((vec2(pixel)+.5)/vec2(size),vec2(size)));
    vec2 w=mix(1.-f,f,vec2(i,j));
    float weight=w.x*w.y*(1.-smoothstep(.5,2.,abs(z-depth)/max(.08,.035*depth)));
    sum+=weight*tap.rg;total+=weight;
  }
  return total>.001?sum/total:vec2(1.);
}
vec3 reflection(vec3 p,vec3 n,float wetness){
  vec3 ray=reflect(normalize(p),n);
  float fres=.085+.40*pow(max(1e-6,1.-abs(dot(n,normalize(p)))),3.);
  float wave=.44*sin(p.z*1.7+uTime*1.45)+.21*cos(p.z*3.4-p.x*.52-uTime);
  float storm=uThunder*smoothstep(.3,.95,uRain)*(1.-uShelter);
  if(storm>.001){
    float beat=sin(dot(p.xz,vec2(15.8,8.3))-uTime*13.);
    wave+=storm*(1.-smoothstep(7.,26.,-p.z))*(1.12*beat+.83*sin(19.*p.x-6.1*p.z+uTime*17.+beat));
  }
  vec2 ripple=uPixel*vec2(wave,0.)*(1.-smoothstep(4.,62.,-p.z));
  float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float travel=.08+.14*ign, prev=travel;
  float growth=uSsrSteps<20.?.30:.175;
  vec3 mirror=mix(uRim*.64,vec3(.07,.13,.17),uShelter);
  for(int i=0;i<28;i++){
    if(float(i)>=uSsrSteps)break;
    prev=travel; travel+=.13+travel*growth;
    vec3 v=p+ray*travel;
    vec4 clip=uProj*vec4(v,1.);
    if(clip.w<=0.)break;
    vec2 uv=.5+.5*clip.xy/clip.w;
    if(any(lessThan(uv,vec2(.002)))||any(greaterThan(uv,vec2(.998))))break;
    float depth=zAt(uv),behind=-v.z-depth;
    if(behind>=0. && textureLod(tAux,uv,0.0).g<.02){
      float lo=prev,hi=travel;
      for(int j=0;j<4;j++){
        if(float(j)>=uSsrRefine)break;
        float m=(lo+hi)*.5;
        vec3 vm=p+ray*m;
        vec4 cm=uProj*vec4(vm,1.);
        vec2 um=.5+.5*cm.xy/cm.w;
        if(-vm.z>zAt(um))hi=m;else lo=m;
      }
      float hitDist=hi;
      float rough=clamp(1.-wetness,.04,.78);
      float spread=clamp(hitDist*(.16+.52*rough),.12,3.6);
      // Protect the contact patch even on a barely wet shoulder.
      spread=min(spread,.39+3.21*smoothstep(1.2,6.,hitDist));
      vec4 hit=uProj*vec4(p+ray*hitDist,1.);
      uv=.5+.5*hit.xy/hit.w+ripple*mix(.04,1.15,smoothstep(.6,9.,hitDist));
      mirror=vec3(0.);
      for(int k=-2;k<=2;k++){
        float side=abs(k)==1?-float(k):sign(float(k));
        vec2 tap=uv+vec2(.18*side,float(k))*spread*uPixel;
        float weight=k==0?.375:(abs(k)==1?.25:.0625);
        mirror+=weight*textureLod(tInput,clamp(tap,vec2(.002),vec2(.998)),0.0).rgb;
      }
      break;
    }
    if(depth>uClip.y*.97) mirror=mix(textureLod(tInput,uv+ripple,0.0).rgb,vec3(.07,.13,.17),uShelter);
  }
  return fres*(mirror+uFlash*(1.-uShelter)*vec3(.13,.17,.25));
}
void main(){
  vec4 a=textureLod(tAux,vUv,0.0); float d=zAt(vUv);
  vec3 base=textureLod(tInput,vUv,0.0).rgb;
  vec2 aoTap=readAO(d);
  float luma=dot(base,vec3(.2126,.7152,.0722));
  float emissiveGuard=max(smoothstep(.95,1.55,luma),smoothstep(1.25,2.,max(base.r,max(base.g,base.b))));
  vec3 shadowCol=mix(vec3(.46,.58,.80),vec3(.50,.40,.66),uSunset);
  vec3 aoTint=mix(shadowCol,vec3(1.),mix(1.,aoTap.r,(a.a>.5?.62:.86)*(1.-emissiveGuard)));
  float contact=mix(1.,.64+.36*aoTap.g,uShadowStrength*(1.-emissiveGuard)*(1.-uShelter*.7));
  vec3 c=base*aoTint*contact;
  vec4 h=uInvProj*vec4(vUv*2.-1.,1.,1.);
  vec3 p=h.xyz*(-d/h.z), up=mat3(uView)*vec3(0.,1.,0.);
  vec3 plane=cross(dFdx(p),dFdy(p));
  plane*=inversesqrt(max(dot(plane,plane),1e-16));
  if(a.g>.02)c+=a.g*reflection(p,dot(plane,up)>.94?plane:up,a.g);
  vec3 pigment=base; float edge=0., closest=d;
  const vec2 axis[4]=vec2[4](vec2(1,0),vec2(-1,0),vec2(0,1),vec2(0,-1));
  for(int k=0;k<4;k++){
    vec2 uv=vUv+axis[k]*uPixel*1.17;
    float id=textureLod(tAux,uv,0.0).r, other=zAt(uv);
    bool split=abs(id-a.r)>.025 || abs(d-other)>max(.075,.035*d);
    if(!split)continue;
    if(a.r>.02 && d<=other+.025)edge=1.;
    if(id>.02 && other<=closest+.007){
      pigment=textureLod(tInput,uv,0.0).rgb;closest=other;edge=1.;
    }
  }
  vec3 ink=min(pigment,vec3(.85))*vec3(.24,.19,.17)+vec3(.026,.012,.009);
  result=vec4(mix(max(c,vec3(0.)),ink,edge*.92),1.);
}`;
const downsample = head + `
uniform float uExtract;
vec3 tap(vec2 p){
  vec3 c=textureLod(tInput,p,0.0).rgb;
  if(!(all(greaterThanEqual(c,vec3(-1e6))) && all(lessThanEqual(c,vec3(1e6)))))return vec3(0.);
  c=clamp(c,0.,32.);
  if(uExtract>.5){
    float b=max(c.r,max(c.g,c.b)), knee=clamp(b-.64,0.,.72);
    c*=max(b-1.,knee*knee/1.44)/max(b,.0001);
  }
  return c;
}
void main(){
  vec2 h=uPixel*.5;
  result=vec4(.25*(tap(vUv+h)+tap(vUv-h)+tap(vUv+vec2(h.x,-h.y))+tap(vUv+vec2(-h.x,h.y))),1.);
}`;
const tent = head + `
uniform sampler2D tDetail;
void main(){
  vec3 blur=vec3(0.);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++)
    blur+=textureLod(tInput,vUv+vec2(i,j)*uPixel,0.0).rgb*float((2-abs(i))*(2-abs(j)));
  result=vec4(textureLod(tDetail,vUv,0.0).rgb+blur*(.67/16.),1.);
}`;
const godRays = head + jitter + `
uniform sampler2D tSceneDepth;
uniform mat4 uInvProj,uView;
uniform vec4 uSunScreen;
uniform vec3 uLight,uRayColor;
uniform float uRayStrength,uShelter,uRaySteps;
void main(){
  vec2 span=uSunScreen.xy-vUv;
  float radius=length(span*vec2(uPixel.y/uPixel.x,1.));
  vec2 stride=span*min(1./uRaySteps,.056/max(radius,1e-6));
  float stepScale=16./uRaySteps,decay=pow(.91,stepScale);
  float phase=ign(),light=0.,weight=pow(.91,.5*(stepScale-1.));
  for(int i=0;i<16;i++){
    if(float(i)>=uRaySteps)break;
    vec2 tap=vUv+stride*(float(i)+phase);
    if(any(lessThan(tap,vec2(0.)))||any(greaterThan(tap,vec2(1.))))break;
    float rawDepth=textureLod(tSceneDepth,tap,0.0).r;
    float open=smoothstep(.9984,.99996,rawDepth);
    // Keep distant silhouettes legible even in the compressed end of Depth24.
    light+=open*mix(.24,1.,smoothstep(.99955,.999999,rawDepth))*weight;
    weight*=decay;
  }
  vec3 ray=normalize((uInvProj*vec4(vUv*2.-1.,1.,1.)).xyz);
  float mie=pow(max(1e-6,dot(ray,mat3(uView)*uLight)),4.);
  float scatter=(.22+.78*mie)*exp(-.88*radius)*(1.-smoothstep(.40,.96,uShelter));
  result=vec4(uRayColor*(.105*stepScale*light*scatter*uRayStrength*uSunScreen.z),1.);
}`;
const raysBlur = head + `
void main(){
  vec3 sum=vec3(0.);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
    float w=float((2-abs(i))*(2-abs(j)));
    sum+=textureLod(tInput,vUv+vec2(i,j)*uPixel,0.0).rgb*w;
  }
  result=vec4(sum/16.,1.);
}`;
const composite = head + `
uniform sampler2D tAux,tBloom,tSceneDepth,tGodRays;
uniform vec4 uSunScreen;
uniform float uTime,uRainLens,uThunder,uSpeedNorm,uOverdrive,uOverdrivePulse,uShelter;
uniform float uExposure;
uniform float uOverload,uOverloadExtreme,uOverloadPulse,uOverloadBrake,uOverloadThrust,uOverloadThrustPulse;
uniform float uBeatPulse,uBeatEnergy,uSyncPulse;
uniform float uSlingshotPulse;
float hash(vec2 p){return fract(sin(dot(p,vec2(49.7,87.3)))*21346.1);}
vec3 slipstream(vec2 radial,float r){
  // Angular bins close at +/- pi. Width in pixels stays legible on narrow screens.
  float angle=(atan(radial.y,radial.x)/6.2831853+.5)*232.;
  float id=floor(angle),seed=hash(vec2(id,4.));
  float phase=fract(uTime*(2.8+2.1*seed)+hash(vec2(id,6.)));
  float head=.28+.61*phase;
  float tail=(head-r)/((.052+.18*seed)*(1.+1.12*uOverdrive));
  float envelope=smoothstep(-.09,.05,tail)*(1.-smoothstep(.08,1.,tail));
  float offset=abs(fract(angle)-.5);
  float pixel=36.925*length(radial.yx*uPixel)/max(r*r,.0001);
  float filament=1.-smoothstep(.009,.032+.72*pixel,offset);
  float goldMask=step(.58,hash(vec2(id,9.)));
  vec3 hue=mix(vec3(.58,.92,1.),mix(vec3(.42,.96,1.),vec3(1.,.78,.28),goldMask),uOverdrive);
  hue=mix(hue,mix(vec3(3.8,.105,.012),vec3(4.4,1.43,.095),goldMask),uOverload);
  return hue*filament*envelope*smoothstep(.27,.58,r)*smoothstep(.24,.86,seed);
}
void main(){
  vec2 uv=vUv; float glint=0.;
  vec4 aux=textureLod(tAux,vUv,0.0);
  bool hero=aux.a>.5;
  float rainLens=uRainLens*(1.-smoothstep(.05,.75,uShelter));
  if(!hero && rainLens>.01){
    vec2 grid=uv*vec2(12.*uPixel.y/uPixel.x,12.);
    grid.y+=uTime*(.17+.23*uThunder);
    vec2 cell=floor(grid);
    vec2 at=vec2(.25+.5*hash(cell),.27+.4*hash(cell+1.));
    float size=hash(cell+7.);
    float radius=(.044+.12*size*size)*(1.+.27*uThunder);
    vec2 q=(fract(grid)-at)*vec2(1.,mix(.96,.75,size))/radius;
    float r2=dot(q,q);
    if(r2<1. && hash(cell+3.)<(.31+.42*uThunder)*rainLens){
      vec3 normal=vec3(q,sqrt(max(0.,1.-r2)));
      float strength=(1.-smoothstep(.55,1.,r2))*rainLens;
      uv+=normal.xy*normal.z*(.008+.014*uThunder)*strength;
      float lowerArc=exp(-54.*(r2-.57)*(r2-.57))*smoothstep(.04,.64,-q.y);
      float sparkle=pow(max(1e-6,dot(normal,normalize(vec3(-.38,.46,.80)))),34.);
      glint=(.10*lowerArc+.32*sparkle)*strength;
      if(textureLod(tAux,uv,0.0).a>.5){uv=vUv;glint=0.;}
    }
  }
  vec3 c=textureLod(tInput,uv,0.0).rgb;
  vec2 radial=vUv-vec2(.5,.46);
  float r=length(radial);
  float heat=uOverload*(.72+.28*uOverloadExtreme);
  float gust=clamp(.28*uOverloadThrust+.34*uOverloadThrustPulse,0.,.52);
  float speed=max(max(.56*heat,gust),smoothstep(135./220.,1.,uSpeedNorm))*smoothstep(.17,.58,r);
  if(!hero && speed>.001){
    float w=1.;
    vec2 split=radial*speed*min(.011,mix(.0044,.0075,uOverdrive)+heat*.004+gust*.002);
    float stride=min(.032,mix(.0165,.024,uOverdrive)+heat*.009+gust*.004);
    for(int k=1;k<=7;k++){
      vec2 tap=uv-radial*(float(k)*speed*stride);
      if(max(textureLod(tAux,tap,0.0).a,max(textureLod(tAux,tap+split,0.0).a,textureLod(tAux,tap-split,0.0).a))>.5)continue;
      c+=vec3(textureLod(tInput,tap+split,0.0).r,textureLod(tInput,tap,0.0).g,textureLod(tInput,tap-split,0.0).b);
      w++;
    }
    c/=w;
  }
  // Bloom is already low frequency. Composite it once, outside the 7-tap loop.
  float gain=.39+(hero?0.:min(.08,.045*heat+.035*uOverloadPulse));
  c=max(c+gain*textureLod(tBloom,uv,0.0).rgb+glint,0.);
  if(uSunScreen.z>.001 && !hero){
    vec3 shafts=textureLod(tGodRays,vUv,0.0).rgb;
    if(!(all(greaterThanEqual(shafts,vec3(0.))) && all(lessThanEqual(shafts,vec3(1e6)))))shafts=vec3(0.);
    float road=(1.-smoothstep(.15,.26,abs(vUv.x-.5)))*(1.-smoothstep(.22,.36,vUv.y));
    float guard=max(smoothstep(.88,1.6,max(c.r,max(c.g,c.b))),aux.r>.02?.90:0.);
    // Compress the peak as a unit so the golden core does not clip to white.
    shafts/=max(1.,shafts.r/.82);
    c+=clamp(shafts,vec3(0.),vec3(.82))*(1.-.84*road)*(1.-guard);
  }
  bool sling=uSlingshotPulse>.001 && uSlingshotPulse<=1.;
  if(!hero && r>.27 && (uSpeedNorm>158./220. || heat>.001 || gust>.001 || uBeatEnergy>.45 || sling)){
    float rush=max(max(.75*heat,clamp(.46*uOverloadThrust+.48*uOverloadThrustPulse,0.,1.)),smoothstep(158./220.,1.,uSpeedNorm));
    rush=max(rush,.24*smoothstep(.45,.9,uBeatEnergy)*(.45+.55*uBeatPulse));
    if(sling) rush=max(rush,.62*uSlingshotPulse);
    float sky=step(.999999,textureLod(tSceneDepth,vUv,0.0).r);
    float visibility=aux.r>.02?.08:mix(1.,.28,aux.b*(1.-sky));
    c+=slipstream(radial,r)*rush*visibility*(.67+.68*uOverdrive);
  }
  if(!hero && sling){
    c+=vec3(.45,1.35,1.55)*uSlingshotPulse*smoothstep(.58,1.,r)*.16;
  }
  if(!hero && (uBeatPulse>.001 || uBeatEnergy>.001)){
    float frameEdge=smoothstep(.68,1.,max(abs(vUv.x*2.-1.),abs(vUv.y*2.-1.)));
    c+=vec3(.12,.88,.78)*frameEdge*(.055*uBeatPulse+.028*uBeatEnergy)*(1.-.65*uOverload);
  }
  if(!hero && uSyncPulse>.001){
    vec2 lens=radial*uPixel.yx/max(max(uPixel.x,uPixel.y),1e-6);
    float wave=abs(length(lens)-(.09+.57*(1.-uSyncPulse)));
    c+=vec3(.14,1.55,1.48)*(.32*exp(-wave*115.)+.07*exp(-wave*30.))*uSyncPulse;
    c+=vec3(1.45,1.15,.28)*(.32*exp(-(wave+.018)*115.)+.07*exp(-(wave+.018)*30.))*uSyncPulse;
  }
  if(!hero && uOverloadThrustPulse>.001 && heat<.5){
    vec2 lens=radial*uPixel.yx/max(max(uPixel.x,uPixel.y),1e-6);
    float wave=abs(length(lens)-(.08+.52*(1.-uOverloadThrustPulse)));
    c+=vec3(.78,1.35,1.75)*uOverloadThrustPulse*(1.-heat)*(.24*exp(-wave*95.)+.06*exp(-wave*24.));
  }
  if(!hero && uOverdrivePulse>.001){
    vec2 p=abs(vUv*2.-1.);
    float rim=pow(max(dot(p*p*p,p*p*p),1e-6),1./6.);
    float wave=abs(rim-(1.09-.31*uOverdrivePulse));
    float halo=.24*exp(-wave*48.)+.12*smoothstep(.76,1.,rim);
    vec3 tint=mix(vec3(.08,.85,1.),vec3(1.,.68,.14),smoothstep(.13,.92,p.y));
    c+=tint*halo*uOverdrivePulse*(1.-uOverload);
  }
  if(!hero && heat>.001){
    vec2 p=abs(2.*vUv-1.);
    float rim=max(p.x,p.y);
    float phase=dot(p,vec2(18.,24.))-uTime*6.;
    float curl=sin(phase+1.4*sin(p.x*35.+p.y*12.-uTime*4.));
    float flicker=.5+.5*sin(2.3*phase+curl*1.6);
    float front=.87+.064*curl+.043*flicker;
    float tongues=smoothstep(front,front+.13,rim);
    float shade=smoothstep(.63,1.,rim)*heat;
    c*=1.-vec3(.14,.46,.52)*shade;
    c+=vec3(4.5,.32,.022)*heat*(.032*shade+(.14+.15*flicker+.07*uOverloadBrake)*tongues);
    if(uOverloadPulse>.001){
      vec2 lens=radial*uPixel.yx/max(max(uPixel.x,uPixel.y),1e-6);
      float wave=abs(length(lens)-(.07+.55*(1.-uOverloadPulse)));
      c+=vec3(4.5,.45,.06)*uOverloadPulse*(.56*exp(-wave*108.)+.13*exp(-wave*23.));
    }
  }
  c=clamp(c*clamp(uExposure,.72,1.38),vec3(0.),vec3(64.));
  c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);
  c*=1.-.13*smoothstep(.16,.72,r);
  c=mix(12.92*c,1.055*pow(max(c,vec3(1e-6)),vec3(1./2.4))-.055,step(vec3(.0031308),c));
  float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  result=vec4(c+(ign-.5)/255.,1.);
}`;
const fxaa = head + `
vec3 sampleColor(vec2 q){return textureLod(tInput,q,0.0).rgb;}
float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
void main(){
  vec3 c=sampleColor(vUv);
  float m=luma(c);
  vec2 h=uPixel;
  float a=luma(sampleColor(vUv-h)), b=luma(sampleColor(vUv+vec2(h.x,-h.y)));
  float d=luma(sampleColor(vUv+vec2(-h.x,h.y))),e=luma(sampleColor(vUv+h));
  float lo=min(m,min(min(a,b),min(d,e))),hi=max(m,max(max(a,b),max(d,e)));
  if(hi-lo>max(.035,.11*hi)){
    vec2 dir=vec2(d+e-a-b,a+d-b-e);
    dir=clamp(dir/(min(abs(dir.x),abs(dir.y))+.025),-5.,5.)*h;
    vec3 narrow=.5*(sampleColor(vUv-dir/6.)+sampleColor(vUv+dir/6.));
    vec3 wide=.5*narrow+.25*(sampleColor(vUv-dir*.5)+sampleColor(vUv+dir*.5));
    c=mix(c,(luma(wide)<lo||luma(wide)>hi)?narrow:wide,.86);
  }
  result=vec4(c,1.);
}`;

export function screenTriangle() {
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  return geo;
}
export function createPipeline(renderer,u){
  const gl=renderer.getContext();
  const hdr=!!(gl.getExtension('EXT_color_buffer_float')||gl.getExtension('EXT_color_buffer_half_float'));
  const type=hdr?T.HalfFloatType:T.UnsignedByteType;
  const target=(t=type)=>new T.WebGLRenderTarget(1,1,{
    type:t,depthBuffer:false,minFilter:T.LinearFilter,magFilter:T.LinearFilter
  });
  const mrt=new T.WebGLRenderTarget(1,1,{count:2,type,format:T.RGBAFormat});
  const aux=mrt.textures[1];
  aux.type=T.UnsignedByteType;aux.minFilter=aux.magFilter=T.NearestFilter;
  const depth=(w=1,h=1)=>{const tex=new T.DepthTexture(w,h,T.UnsignedIntType);tex.format=T.DepthFormat;tex.internalFormat='DEPTH_COMPONENT24';return tex;};
  mrt.depthTexture=depth();
  const hdrStylizedTarget=target(), ldrTarget=target(T.UnsignedByteType);
  const aoRaw=target(T.UnsignedByteType),aoBlurH=target(T.UnsignedByteType),aoBlurV=target(T.UnsignedByteType);
  const whiteAO=new T.DataTexture(new Uint8Array([255,255,255,255]),1,1);
  whiteAO.needsUpdate=true;
  let gtaoEnabled=true,farCascadeInterval=2;
  const raysRaw=target(),raysSoft=target();
  const down=Array.from({length:5},()=>target()), up=Array.from({length:4},()=>target());
  const tile=1024,shadowDepth=depth(2*tile,tile);
  shadowDepth.minFilter=shadowDepth.magFilter=T.NearestFilter;
  const shadow=new T.WebGLRenderTarget(2*tile,tile,{depthTexture:shadowDepth});
  shadow.scissorTest=true;
  const nearCam=new T.OrthographicCamera(-32,32,46,-36,1,200);
  const farCam=new T.OrthographicCamera(-148,148,168,-112,1,480);
  nearCam.layers.set(1);farCam.layers.set(1);farCam.layers.enable(2);
  const zero=new T.Vector3(),ahead=new T.Vector3(0,0,-1),center=new T.Vector3();
  const origin=u.uOriginOffset.value,light=u.uShadowLight.value,absolute=new T.Vector3();
  const farFocus=new T.Vector3(),farLight=new T.Vector3(),farOrigin=new T.Vector3();
  const lx=new T.Vector3(),ly=new T.Vector3();
  let farReady=false,farAge=0,farFlash=false;
  function cascade(scene,cam,matrix,forward,lead,retreat,left){
    const sx=(cam.right-cam.left)/tile,sy=(cam.top-cam.bottom)/tile;
    center.copy(absolute).addScaledVector(forward,lead);
    // Quantise in absolute light space, before returning to the floating origin.
    const x=center.dot(lx),y=center.dot(ly);
    center.addScaledVector(lx,Math.floor(x/sx)*sx-x).addScaledVector(ly,Math.floor(y/sy)*sy-y);
    cam.position.copy(light);cam.lookAt(zero);
    cam.position.copy(center).sub(origin).addScaledVector(light,retreat);
    cam.updateMatrixWorld();matrix.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);
    // Target-local rectangles are physical texels. Renderer setters would multiply by canvas DPR.
    shadow.viewport.set(left,0,tile,tile);
    shadow.scissor.copy(shadow.viewport);
    renderer.setRenderTarget(shadow);
    renderer.clearDepth();
    renderer.render(scene,cam);
  }
  function renderShadows(scene,focus,forward,forceShadows){
    absolute.copy(focus).add(origin);
    lx.crossVectors(nearCam.up,light).normalize();
    ly.crossVectors(light,lx);
    const flash=u.uFlash.value>.04;
    const refresh=!farReady || forceShadows || ++farAge>=farCascadeInterval || flash!==farFlash ||
      absolute.distanceToSquared(farFocus)>36 || light.distanceToSquared(farLight)>.006*.006 ||
      !origin.equals(farOrigin);
    scene.overrideMaterial=shadowMat;
    try{
      cascade(scene,nearCam,u.uShadowMatrix0.value,forward,10,92,0);
      if(refresh){
        cascade(scene,farCam,u.uShadowMatrix1.value,forward,58,225,tile);
        farFocus.copy(absolute);farLight.copy(light);farOrigin.copy(origin);
        farFlash=flash;farReady=true;farAge=0;
      }
    }finally{
      scene.overrideMaterial=null;
      // Rebind the canvas to restore its full viewport and disabled scissor, even on failure.
      renderer.setRenderTarget(null);
    }
  }
  const shadowMat=raw(precision+`in vec3 position;uniform mat4 modelViewMatrix,projectionMatrix;
    void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    precision+`out vec4 result;void main(){result=vec4(1.);}`,{}, {colorWrite:false,side:T.DoubleSide});
  u.tSceneDepth.value=mrt.depthTexture;u.tShadow.value=shadow.depthTexture;
  const sunNdc=new T.Vector4(),sunScreen=new T.Vector4(0,0,0,0);
  const p={...u,tInput:uniform(null),tAux:uniform(aux),tDetail:uniform(null),tBloom:uniform(up[0].texture),
    tAO:uniform(aoBlurV.texture),tGodRays:uniform(raysSoft.texture),uSunScreen:uniform(sunScreen),
    uRaySteps:uniform(16),uSsrSteps:uniform(28),uSsrRefine:uniform(4),
    uAxis:uniform(new T.Vector2()),
    uProj:uniform(new T.Matrix4()),uView:uniform(new T.Matrix4()),uInvProj:uniform(new T.Matrix4()),
    uPainterlyEnabled:uniform(0),uExtract:uniform(0),uRainLens:u.uRain,uPixel:uniform(new T.Vector2())};
  const materials={gtao,aoBlur,godRays,raysBlur,stylize,downsample,tent,composite,fxaa};
  for(const key in materials)materials[key]=raw(screenVertex,materials[key],p,{depthTest:false,depthWrite:false});
  const quad=new T.Mesh(screenTriangle(),materials.stylize),screen=new T.Scene(), ortho=new T.Camera();
  quad.frustumCulled=false;screen.add(quad);renderer.autoClear=false;renderer.info.autoReset=false;
  const pass=(mat,input,output)=>{
    p.tInput.value=input.texture;p.uPixel.value.set(1/input.width,1/input.height);
    quad.material=mat;renderer.setRenderTarget(output);renderer.render(screen,ortho);
  };
  function renderRays(){
    // A zero weight also disables sampling last frame's radiance in composite.
    sunScreen.z=0;
    if(u.uRayStrength.value<=.01 || u.uShelter.value>=.96)return;
    const sun=u.uLight.value;
    sunNdc.set(sun.x,sun.y,sun.z,0).applyMatrix4(p.uView.value).applyMatrix4(p.uProj.value);
    if(sunNdc.w<=.001)return;
    const x=sunNdc.x/sunNdc.w,y=sunNdc.y/sunNdc.w;
    const facing=1-T.MathUtils.smoothstep(Math.max(Math.abs(x),Math.abs(y)),1,1.68);
    if(facing<=.001)return;
    sunScreen.set(.5+.5*x,.5+.5*y,facing,0);
    pass(materials.godRays,mrt,raysRaw);
    pass(materials.raysBlur,raysRaw,raysSoft);
  }
  let complete=false,probe=null,probeMat=null;
  function sizeAO(){
    // setSize disposes backing storage; the disabled targets stay unbound.
    const w=gtaoEnabled?Math.ceil(mrt.width/2):1,h=gtaoEnabled?Math.ceil(mrt.height/2):1;
    aoRaw.setSize(w,h);aoBlurH.setSize(w,h);aoBlurV.setSize(w,h);
  }
  function setQuality(tier){
    const high=tier==='high';
    if(!high && tier!=='standard')throw new RangeError('未知画面品质');
    p.uRaySteps.value=high?16:10;
    p.uSsrSteps.value=high?28:16;
    p.uSsrRefine.value=high?4:2;
    farCascadeInterval=high?2:4;
    gtaoEnabled=high;
    p.tAO.value=high?aoBlurV.texture:whiteAO;
    sizeAO();
  }
  function resize(w,h){
    mrt.setSize(w,h);hdrStylizedTarget.setSize(w,h);ldrTarget.setSize(w,h);
    u.uResolution.value.set(w,h);
    const qw=Math.max(1,Math.ceil(w/4)),qh=Math.max(1,Math.ceil(h/4));
    sizeAO();
    raysRaw.setSize(qw,qh);raysSoft.setSize(qw,qh);
    down.forEach((rt,i)=>{
      w=Math.max(1,Math.ceil(w/2));h=Math.max(1,Math.ceil(h/2));rt.setSize(w,h);up[i]?.setSize(w,h);
    });
    renderer.setRenderTarget(mrt);complete=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(null);
    if(!complete)throw new Error('主 MRT 帧缓冲不完整');
  }
  async function warmUp(scene,fx,camera){
    if(typeof renderer.compileAsync!=='function')return;
    const jobs=[];
    try{
      renderer.setRenderTarget(mrt);
      jobs.push(renderer.compileAsync(scene,camera));
      renderer.setRenderTarget(hdrStylizedTarget);
      jobs.push(renderer.compileAsync(fx,camera));
      // Three.js compile() ignores scene.overrideMaterial; warm shadowMat directly via quad.
      renderer.setRenderTarget(shadow);
      quad.material=shadowMat;
      jobs.push(renderer.compileAsync(screen,nearCam));
      renderer.setRenderTarget(null);
      for(const key in materials){
        quad.material=materials[key];
        jobs.push(renderer.compileAsync(screen,ortho));
      }
    }finally{
      quad.material=materials.stylize;
      renderer.setRenderTarget(null);
    }
    await Promise.all(jobs);
    renderer.setRenderTarget(null);
  }
  return {resize,setQuality,warmUp,get mrtActive(){return complete;},rt0Type:hdr?'RGBA16F':'RGBA8',
    render(scene,fx,camera,focusPos=zero,forward=ahead,forceShadows=false){
      renderer.info.reset();
      if(u.uShadowStrength.value>.001)renderShadows(scene,focusPos,forward,forceShadows);
      else farReady=false;
      renderer.setRenderTarget(mrt);renderer.clear();renderer.render(scene,camera);
      p.uProj.value.copy(camera.projectionMatrix);p.uInvProj.value.copy(camera.projectionMatrixInverse);
      p.uView.value.copy(camera.matrixWorldInverse);
      if(gtaoEnabled){
        pass(materials.gtao,mrt,aoRaw);
        p.uAxis.value.set(1,0);pass(materials.aoBlur,aoRaw,aoBlurH);
        p.uAxis.value.set(0,1);pass(materials.aoBlur,aoBlurH,aoBlurV);
      }
      renderRays();
      pass(materials.stylize,mrt,hdrStylizedTarget);renderer.render(fx,camera);
      for(let i=0;i<5;i++){
        p.uExtract.value=+(i===0);pass(materials.downsample,i===0?hdrStylizedTarget:down[i-1],down[i]);
      }
      for(let i=3;i>=0;i--){
        p.tDetail.value=down[i].texture;pass(materials.tent,i===3?down[4]:up[i+1],up[i]);
      }
      pass(materials.composite,hdrStylizedTarget,ldrTarget);pass(materials.fxaa,ldrTarget,null);
    },
    // A byte readback of the final screen cannot reveal NaN in an intermediate float buffer.
    // Only allocate this mask on an explicit debug read, never on the animation path.
    checkNonFinite(){
      if(!probe){
        probe=target(T.UnsignedByteType);
        probeMat=raw(screenVertex,head+`uniform sampler2D tScene,tGodRays;
          uniform vec4 uSunScreen;
          bool bad(vec4 v){return !(all(greaterThanEqual(v,vec4(-1e6))) && all(lessThanEqual(v,vec4(1e6))));}
          void main(){result=vec4(float(bad(textureLod(tInput,vUv,0.0))||bad(textureLod(tScene,vUv,0.0))||
            (uSunScreen.z>.001 && bad(textureLod(tGodRays,vUv,0.0)))),0.,0.,1.);}`,
          {tInput:uniform(hdrStylizedTarget.texture),tScene:uniform(mrt.texture),tGodRays:p.tGodRays,
            uSunScreen:p.uSunScreen},{depthWrite:false,depthTest:false});
      }
      probe.setSize(mrt.width,mrt.height);
      const stats=renderer.info.render, calls=stats.calls, triangles=stats.triangles;
      quad.material=probeMat;renderer.setRenderTarget(probe);renderer.render(screen,ortho);
      const pixels=new Uint8Array(probe.width*probe.height*4);
      gl.readPixels(0,0,probe.width,probe.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      renderer.setRenderTarget(null);stats.calls=calls;stats.triangles=triangles;
      for(let i=0;i<pixels.length;i+=4)if(pixels[i])return true;
      return false;
    },
    dispose(){
      probe?.dispose();probeMat?.dispose();whiteAO.dispose();
      for(const rt of [mrt,hdrStylizedTarget,ldrTarget,shadow,aoRaw,aoBlurH,aoBlurV,raysRaw,raysSoft,...down,...up])rt.dispose();
      quad.geometry.dispose();shadowMat.dispose();Object.values(materials).forEach(m=>m.dispose());
    }
  };
}
