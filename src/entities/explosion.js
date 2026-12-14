import * as T from 'three';
import { createCelMRTMaterial,fxDepth,precision,raw,uniform } from '../graphics/mrtMaterials.js';

export const CRASH_TIME=1.9;
const vertex=precision+`
in vec3 position;
uniform mat4 modelViewMatrix,projectionMatrix;
uniform float uAge;
out vec2 vP;
out float vLife;
`;
const fragment=precision+fxDepth+`
in vec2 vP;
in float vLife;
out vec4 result;
`;
const waveVertex=vertex+`
void main(){
  vLife=min(1.,uAge/.65);
  vP=position.xy;
  float radius=.55+6.9*vLife*(1.6-.6*vLife);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(vP.x*radius,.105,-vP.y*radius,1.);
}`;
const waveFragment=fragment+`
void main(){
  float d=length(vP)-.87;
  float edge=exp(-abs(d)*63.);
  float halo=exp(-abs(d+.045)*15.);
  vec3 radiance=vec3(.68,3.2,4.1)*edge+vec3(3.4,1.19,.22)*halo;
  result=vec4(radiance,(1.-vLife)*softVisibility(.075));
}`;
// One jet per instance in the road's local basis. Expansion, roll, lift and
// cooling are analytic in age, so each burst only needs a single time uniform.
const cloudVertex=vertex+`
in vec4 aJet;
uniform float uSmoke;
out float vSeed;
void main(){
  float q=aJet.w;
  vSeed=q*37.;
  float delay=mix(.18*q,.115+.34*q,uSmoke);
  float duration=mix(.58+.39*q,1.33+.09*q,uSmoke);
  float t=max(0.,uAge-delay);
  vLife=clamp(t/duration,0.,1.);
  float spread=1.-exp(-t*mix(5.2,2.1,uSmoke));
  vec3 center=vec3(0.,.73,0.)+aJet.xyz*spread;
  center.y+=t*mix(.84,1.92,uSmoke);
  center.z+=t*uSmoke*.84;
  vec4 eye=modelViewMatrix*vec4(center,1.);
  float size=(.22+spread*(.77+.50*q))*(1.+uSmoke*.28);
  float angle=vSeed+t*(q*4.-2.);
  vP=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*position.xy;
  eye.xy+=position.xy*size;
  gl_Position=projectionMatrix*eye;
}`;
const cloudFragment=fragment+`
in float vSeed;
uniform float uSmoke;
void main(){
  vec2 p=vP;
  float folds=sin(9.*p.x+vSeed+sin(p.y*6.))*cos(8.*p.y+vLife*5.);
  float r=length(p)+.072*folds+.032*sin(p.x*19.+p.y*12.+vSeed);
  float opacity=(1.-smoothstep(.48,1.,r))*smoothstep(0.,.09,vLife)
    *(1.-smoothstep(.42,1.,vLife))*softVisibility(.46);
  float heat=clamp(1.-vLife*.98-.56*r,0.,1.);
  vec3 fire=mix(vec3(.68,.022,.009),vec3(4.3,.84,.046),smoothstep(.08,.53,heat));
  fire=mix(fire,vec3(6.8,4.9,2.6),smoothstep(.56,.91,heat));
  vec3 soot=mix(vec3(.024,.032,.047),vec3(.19,.21,.24),clamp(.28+.36*r+.19*folds+.18*p.y,0.,1.));
  result=vec4(mix(fire,soot,uSmoke),opacity*mix(.58,.82,uSmoke));
}`;
const sparkVertex=vertex+`
in vec4 aJet;
void main(){
  float t=max(0.,uAge-aJet.w*.11);
  vLife=clamp(t/(.66+.63*aJet.w),0.,1.);
  vec3 head=vec3(0.,.83,0.)+aJet.xyz*t;
  head.y-=10.5*t*t;
  vec3 velocity=aJet.xyz-vec3(0.,21.*t,0.);
  vec4 eye=modelViewMatrix*vec4(head,1.);
  vec3 dir=mat3(modelViewMatrix)*velocity;
  vec2 side=vec2(dir.y,-dir.x)/max(.01,length(dir.xy));
  vP=position.xy;
  eye.xyz-=dir*(1.-vP.y)*min(.026,.5*t);
  eye.xy+=side*vP.x*(.014+.013*aJet.w);
  if(head.y<.04)vLife=1.;
  gl_Position=projectionMatrix*eye;
}`;
const sparkFragment=fragment+`
void main(){
  float streak=(1.-vP.x*vP.x)*(.5+.5*vP.y)*(1.-vLife*vLife);
  result=vec4(mix(vec3(5.6,1.4,.09),vec3(10.,6.4,1.8),vP.y*.5+.5),streak*softVisibility(.11));
}`;

export function createExplosionSystem(scene,fxScene,u){
  const fragments=new T.Group(),burst=new T.Group(),age=uniform(0);
  const basis=new T.Matrix4(),back=new T.Vector3(),shake=new T.Vector3();
  const plane=new T.PlaneGeometry(2,2);
  function layer(vs,fs,count,smoke=false){
    const g=new T.InstancedBufferGeometry();
    g.setIndex(plane.index);g.setAttribute('position',plane.attributes.position);
    g.instanceCount=count;
    if(count>1){
      const jets=new T.InstancedBufferAttribute(new Float32Array(count*4),4);
      for(let i=0;i<count;i++){
        const a=i*2.4,q=i/count;
        const r=count===36?6+Math.random()*13:.3+Math.random()*1.37;
        const h=count===36?1.3+Math.random()*11:Math.random()*1.29;
        jets.setXYZW(i,r*Math.sin(a),h,r*Math.cos(a),q);
      }
      g.setAttribute('aJet',jets);
    }
    const mat=raw(vs,fs,{...u,uAge:age,uSmoke:uniform(+smoke)},{
      transparent:true,depthTest:false,depthWrite:false,blending:smoke?T.NormalBlending:T.AdditiveBlending
    });
    const mesh=new T.Mesh(g,mat);
    mesh.frustumCulled=false;mesh.renderOrder=10+burst.children.length;
    burst.add(mesh);return mesh;
  }
  const wave=layer(waveVertex,waveFragment,1);
  const smoke=layer(cloudVertex,cloudFragment,12,true);
  const fire=layer(cloudVertex,cloudFragment,16);
  const sparks=layer(sparkVertex,sparkFragment,36);
  const metal=createCelMRTMaterial(u,{color:'#b4c6cf',id:.69,spec:.9,finish:2});
  const jade=createCelMRTMaterial(u,{color:'#249c7b',id:.33,spec:.62});
  const shapes=[new T.BoxGeometry(),new T.OctahedronGeometry(.71)];
  const pieces=Array.from({length:14},(_,i)=>{
    const mesh=new T.Mesh(shapes[i%2],i%3?jade:metal);
    mesh.layers.enable(1);fragments.add(mesh);
    const size=new T.Vector3(.09+Math.random()*.24,.064+Math.random()*.07,.095+Math.random()*.21);
    return {mesh,size,velocity:new T.Vector3(),rotation:new T.Vector3()};
  });
  scene.add(fragments);fxScene.add(burst);
  function reset(){
    fragments.visible=burst.visible=false;age.value=0;shake.set(0,0,0);
  }
  function trigger(worldPos,right,up,tangent){
    basis.makeBasis(right,up,back.copy(tangent).negate());
    fragments.position.copy(worldPos);burst.position.copy(worldPos);
    fragments.quaternion.setFromRotationMatrix(basis);burst.quaternion.copy(fragments.quaternion);
    fragments.visible=burst.visible=true;age.value=0;
    for(let i=0;i<pieces.length;i++){
      const {mesh,size,velocity,rotation}=pieces[i];
      const a=i*2.4,r=2.3+Math.random()*4.4;
      mesh.scale.copy(size);mesh.position.set(0,.66,.05);mesh.rotation.set(a,a*.32,0);
      velocity.set(Math.sin(a)*r,2.4+Math.random()*6.2,Math.cos(a)*r*.74);
      rotation.set(6+Math.random()*11,-8+Math.random()*15,4+Math.random()*14);
    }
    update(0);
  }
  function update(dt){
    if(!burst.visible)return;
    const t=age.value+=dt;
    if(t+1e-9>=CRASH_TIME){reset();return;}
    wave.visible=t<.65;fire.visible=t<1.16;smoke.visible=t>.11;sparks.visible=t<1.4;
    const amplitude=.19*Math.exp(-4.7*t);
    shake.set(Math.sin(t*121+.8),Math.cos(t*145)*.69,Math.sin(t*81)*.53).multiplyScalar(amplitude);
    for(let i=0;i<pieces.length;i++){
      const {mesh,size,velocity,rotation}=pieces[i];
      velocity.y-=16.8*dt;
      mesh.position.addScaledVector(velocity,dt);
      if(mesh.position.y<=.06&&velocity.y<0){
        mesh.position.y=.06;velocity.y*=-.42;velocity.x*=.7;velocity.z*=.7;rotation.multiplyScalar(.68);
      }
      mesh.rotation.x+=rotation.x*dt;mesh.rotation.y+=rotation.y*dt;mesh.rotation.z+=rotation.z*dt;
      mesh.scale.copy(size).multiplyScalar(Math.min(1,(CRASH_TIME-t)/.32));
    }
  }
  function recenter(delta){fragments.position.sub(delta);burst.position.sub(delta);}
  function dispose(){
    reset();scene.remove(fragments);fxScene.remove(burst);
    for(const mesh of burst.children){mesh.material.dispose();mesh.geometry.dispose();}
    plane.dispose();metal.dispose();jade.dispose();shapes[0].dispose();shapes[1].dispose();
  }
  reset();
  return {trigger,update,reset,recenter,dispose,getCameraShake:()=>shake,
    setAccentColor(hex){jade.uniforms.uBase.value.set(hex);},
    getFlashAmount:()=>burst.visible?.46*Math.max(0,1-age.value/.20)**2:0};
}
