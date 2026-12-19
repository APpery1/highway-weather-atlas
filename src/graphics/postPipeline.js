import * as T from 'three';
import { precision, raw, screenVertex, uniform } from './mrtMaterials.js';

const head = precision + `
in vec2 vUv;
layout(location=0) out vec4 result;
uniform sampler2D tInput;
uniform vec2 uPixel;
`;
const stylize = head + `
uniform sampler2D tAux,tSceneDepth;
uniform mat4 uInvProj,uProj,uView;
uniform vec2 uClip;
uniform float uTime,uFlash,uShelter;
uniform vec3 uRim;
float zAt(vec2 q){
  return uClip.x*uClip.y/(uClip.y-textureLod(tSceneDepth,q,0.0).r*(uClip.y-uClip.x));
}
vec3 reflection(vec3 p,vec3 n){
  vec3 ray=reflect(normalize(p),n);
  float fres=.085+.40*pow(max(1e-6,1.-abs(dot(n,normalize(p)))),3.);
  float wave=.44*sin(p.z*1.7+uTime*1.45)+.21*cos(p.z*3.4-p.x*.52-uTime);
  vec2 ripple=uPixel*vec2(wave,0.)*(1.-smoothstep(4.,62.,-p.z));
  float ign=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float travel=.08+.14*ign, prev=travel;
  vec3 mirror=mix(uRim*.64,vec3(.07,.13,.17),uShelter);
  for(int i=0;i<28;i++){
    prev=travel; travel+=.13+travel*.175;
    vec3 v=p+ray*travel;
    vec4 clip=uProj*vec4(v,1.);
    if(clip.w<=0.)break;
    vec2 uv=.5+.5*clip.xy/clip.w;
    if(any(lessThan(uv,vec2(.002)))||any(greaterThan(uv,vec2(.998))))break;
    float depth=zAt(uv),behind=-v.z-depth;
    if(behind>=0. && textureLod(tAux,uv,0.0).g<.02){
      float lo=prev,hi=travel;
      for(int j=0;j<4;j++){
        float m=(lo+hi)*.5;
        vec3 vm=p+ray*m;
        vec4 cm=uProj*vec4(vm,1.);
        vec2 um=.5+.5*cm.xy/cm.w;
        if(-vm.z>zAt(um))hi=m;else lo=m;
      }
      vec4 hit=uProj*vec4(p+ray*hi,1.);
      uv=.5+.5*hit.xy/hit.w+ripple;
      mirror=textureLod(tInput,uv,0.0).rgb*.5;
      for(int k=1;k<=2;k++){
        vec2 stretch=vec2(0.,float(k)*1.8)*uPixel;
        mirror+=.125*(textureLod(tInput,uv+stretch,0.0).rgb+textureLod(tInput,uv-stretch,0.0).rgb);
      }
      break;
    }
    if(depth>uClip.y*.97) mirror=mix(textureLod(tInput,uv+ripple,0.0).rgb,vec3(.07,.13,.17),uShelter);
  }
  return fres*(mirror+uFlash*(1.-uShelter)*vec3(.13,.17,.25));
}
void main(){
  vec4 a=textureLod(tAux,vUv,0.0); float d=zAt(vUv);
  vec3 base=textureLod(tInput,vUv,0.0).rgb, c=base;
  vec4 h=uInvProj*vec4(vUv*2.-1.,1.,1.);
  vec3 p=h.xyz*(-d/h.z), up=mat3(uView)*vec3(0.,1.,0.);
  vec3 plane=cross(dFdx(p),dFdy(p));
  plane*=inversesqrt(max(dot(plane,plane),1e-16));
  if(a.g>.02)c+=a.g*reflection(p,dot(plane,up)>.94?plane:up);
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
const composite = head + `
uniform sampler2D tAux,tBloom,tSceneDepth;
uniform float uTime,uRainLens,uSpeedNorm,uOverdrive,uOverdrivePulse,uShelter;
uniform float uOverload,uOverloadExtreme,uOverloadPulse,uOverloadBrake,uOverloadThrust,uOverloadThrustPulse;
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
    grid.y+=uTime*.17;
    vec2 cell=floor(grid);
    vec2 at=vec2(.25+.5*hash(cell),.27+.4*hash(cell+1.));
    float size=hash(cell+7.);
    float radius=.044+.12*size*size;
    vec2 q=(fract(grid)-at)*vec2(1.,mix(.96,.75,size))/radius;
    float r2=dot(q,q);
    if(r2<1. && hash(cell+3.)<.31*rainLens){
      vec3 normal=vec3(q,sqrt(max(0.,1.-r2)));
      float strength=(1.-smoothstep(.55,1.,r2))*rainLens;
      uv+=normal.xy*normal.z*.008*strength;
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
  if(!hero && r>.27 && (uSpeedNorm>158./220. || heat>.001 || gust>.001)){
    float rush=max(max(.75*heat,clamp(.46*uOverloadThrust+.48*uOverloadThrustPulse,0.,1.)),smoothstep(158./220.,1.,uSpeedNorm));
    float sky=step(.999999,textureLod(tSceneDepth,vUv,0.0).r);
    float visibility=aux.r>.02?.08:mix(1.,.28,aux.b*(1.-sky));
    c+=slipstream(radial,r)*rush*visibility*(.67+.68*uOverdrive);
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
  c=clamp(c,vec3(0.),vec3(64.));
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
  const target=(t=type)=>new T.WebGLRenderTarget(1,1,{type:t,depthBuffer:false});
  const mrt=new T.WebGLRenderTarget(1,1,{count:2,type,format:T.RGBAFormat});
  const aux=mrt.textures[1];
  aux.type=T.UnsignedByteType;aux.minFilter=aux.magFilter=T.NearestFilter;
  const depth=(w=1,h=1)=>{const tex=new T.DepthTexture(w,h,T.UnsignedIntType);tex.format=T.DepthFormat;tex.internalFormat='DEPTH_COMPONENT24';return tex;};
  mrt.depthTexture=depth();
  const hdrStylizedTarget=target(), ldrTarget=target(T.UnsignedByteType);
  const down=Array.from({length:5},()=>target()), up=Array.from({length:4},()=>target());
  const shadowSize=2048;
  const shadow=new T.WebGLRenderTarget(shadowSize,shadowSize,{depthTexture:depth(shadowSize,shadowSize),minFilter:T.NearestFilter,magFilter:T.NearestFilter});
  const lightCam=new T.OrthographicCamera(-30,30,44,-34,1,180);
  const zero=new T.Vector3(),center=new T.Vector3(),light=u.uLight.value;
  lightCam.position.copy(light);lightCam.lookAt(zero);lightCam.layers.set(1);lightCam.updateMatrixWorld();
  const lx=new T.Vector3().setFromMatrixColumn(lightCam.matrixWorld,0);
  const ly=new T.Vector3().setFromMatrixColumn(lightCam.matrixWorld,1);
  const sx=(lightCam.right-lightCam.left)/shadow.width,sy=(lightCam.top-lightCam.bottom)/shadow.height;
  function followShadow(focus){
    // Snap in absolute light space: rebasing changes only the view translation, never the grid.
    center.copy(focus).add(u.uOriginOffset.value);center.z-=10;
    const x=center.dot(lx),y=center.dot(ly);
    center.addScaledVector(lx,Math.floor(x/sx)*sx-x).addScaledVector(ly,Math.floor(y/sy)*sy-y);
    lightCam.position.copy(center).sub(u.uOriginOffset.value).addScaledVector(light,80);
    lightCam.updateMatrixWorld();u.uShadowMatrix.value.multiplyMatrices(lightCam.projectionMatrix,lightCam.matrixWorldInverse);
  }
  const shadowMat=raw(precision+`in vec3 position;uniform mat4 modelViewMatrix,projectionMatrix;
    void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    precision+`out vec4 result;void main(){result=vec4(1.);}`,{}, {colorWrite:false,side:T.DoubleSide});
  u.tSceneDepth.value=mrt.depthTexture;u.tShadow.value=shadow.depthTexture;
  const p={...u,tInput:uniform(null),tAux:uniform(aux),tDetail:uniform(null),tBloom:uniform(up[0].texture),
    uProj:uniform(new T.Matrix4()),uView:uniform(new T.Matrix4()),uInvProj:uniform(new T.Matrix4()),
    uPainterlyEnabled:uniform(0),uExtract:uniform(0),uRainLens:u.uRain,uPixel:uniform(new T.Vector2())};
  const materials=[stylize,downsample,tent,composite,fxaa].map(src=>raw(screenVertex,src,p,{depthTest:false,depthWrite:false}));
  const quad=new T.Mesh(screenTriangle(),materials[0]),screen=new T.Scene(), ortho=new T.Camera();
  quad.frustumCulled=false;screen.add(quad);renderer.autoClear=false;renderer.info.autoReset=false;
  const pass=(mat,input,output)=>{
    p.tInput.value=input.texture;p.uPixel.value.set(1/input.width,1/input.height);
    quad.material=materials[mat];renderer.setRenderTarget(output);renderer.render(screen,ortho);
  };
  let shadowReady=false,complete=false,probe=null,probeMat=null;
  function resize(w,h){
    mrt.setSize(w,h);hdrStylizedTarget.setSize(w,h);ldrTarget.setSize(w,h);
    u.uResolution.value.set(w,h);
    down.forEach((rt,i)=>{
      w=Math.max(1,Math.ceil(w/2));h=Math.max(1,Math.ceil(h/2));rt.setSize(w,h);up[i]?.setSize(w,h);
    });
    renderer.setRenderTarget(mrt);complete=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(null);
    if(!complete)throw new Error('主 MRT 帧缓冲不完整');
  }
  return {resize,get mrtActive(){return complete;},rt0Type:hdr?'RGBA16F':'RGBA8',
    render(scene,fx,camera,focusPos=zero){
      renderer.info.reset();
      if(!shadowReady || u.uDay.value>.001){
        followShadow(focusPos);
        renderer.setRenderTarget(shadow);renderer.clear();
        scene.overrideMaterial=shadowMat;renderer.render(scene,lightCam);scene.overrideMaterial=null;shadowReady=true;
      }
      renderer.setRenderTarget(mrt);renderer.clear();renderer.render(scene,camera);
      p.uProj.value.copy(camera.projectionMatrix);p.uInvProj.value.copy(camera.projectionMatrixInverse);
      p.uView.value.copy(camera.matrixWorldInverse);
      pass(0,mrt,hdrStylizedTarget);renderer.render(fx,camera);
      for(let i=0;i<5;i++){
        p.uExtract.value=+(i===0);pass(1,i===0?hdrStylizedTarget:down[i-1],down[i]);
      }
      for(let i=3;i>=0;i--){
        p.tDetail.value=down[i].texture;pass(2,i===3?down[4]:up[i+1],up[i]);
      }
      pass(3,hdrStylizedTarget,ldrTarget);pass(4,ldrTarget,null);
    },
    // A byte readback of the final screen cannot reveal NaN in an intermediate float buffer.
    // Only allocate this mask on an explicit debug read, never on the animation path.
    checkNonFinite(){
      if(!probe){
        probe=target(T.UnsignedByteType);
        probeMat=raw(screenVertex,head+`uniform sampler2D tScene;
          bool bad(vec4 v){return !(all(greaterThanEqual(v,vec4(-1e6))) && all(lessThanEqual(v,vec4(1e6))));}
          void main(){result=vec4(float(bad(textureLod(tInput,vUv,0.0))||bad(textureLod(tScene,vUv,0.0))),0.,0.,1.);}`,
          {tInput:uniform(hdrStylizedTarget.texture),tScene:uniform(mrt.texture)},{depthWrite:false,depthTest:false});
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
      probe?.dispose();probeMat?.dispose();
      for(const rt of [mrt,hdrStylizedTarget,ldrTarget,shadow,...down,...up])rt.dispose();
      quad.geometry.dispose();shadowMat.dispose();materials.forEach(m=>m.dispose());
    }
  };
}
