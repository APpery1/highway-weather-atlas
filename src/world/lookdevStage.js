import * as T from 'three';
import { createCelMRTMaterial, fxDepth, precision, raw } from '../graphics/mrtMaterials.js';

export function createCruiseTotem(scene,fxScene,u){
  const root=new T.Group(),fx=new T.Group();scene.add(root);fxScene.add(fx);
  const cel=options=>createCelMRTMaterial(u,options);
  const jade=cel({color:'#237f67',id:.2}), enamel=cel({color:'#56bb94',id:.29}),
    carbon=cel({color:'#283a3f',id:.35,finish:1}), gold=cel({color:'#e4ae60',id:.5}),
    coral=cel({color:'#ee594e',id:.65,side:T.DoubleSide}),
    ion=cel({color:'#80ffe5',id:.8,emission:'#31eccf',strength:2.9});
  const cube=new T.BoxGeometry();
  function mesh(g,m,x,y,z,parent=root,cast=true){
    const o=new T.Mesh(g,m);o.position.set(x,y,z);parent.add(o);if(cast)o.layers.enable(1);return o;
  }
  function box(x,y,z,w,h,d,m,parent=root,cast=true){
    const o=mesh(cube,m,x,y,z,parent,cast);o.scale.set(w,h,d);return o;
  }
  const glowVertex=precision+`in vec3 position;uniform mat4 modelViewMatrix,projectionMatrix;
    out vec2 vPoint;
    void main(){vPoint=position.xy;vec4 eye=modelViewMatrix*vec4(0.,0.,0.,1.);
      eye.xy+=position.xy*.83;eye.z+=.38;gl_Position=projectionMatrix*eye;}`;
  const glowFrag=precision+fxDepth+`in vec2 vPoint;out vec4 result;
    void main(){float r=dot(vPoint,vPoint);if(r>1.)discard;
      result=vec4(.05,1.,.75,(exp(-r*6.8)-exp(-6.8))*.43*softVisibility(.10));}`;
  const glow=raw(glowVertex,glowFrag,u,
    {transparent:true,depthWrite:false,depthTest:false,blending:T.AdditiveBlending});
  // Keep the foot flush with the banked deck. Only the instrument above its collar leans.
  const pivot=new T.Group(),sculpture=new T.Group();
  root.add(pivot);pivot.add(sculpture);pivot.position.y=.61;sculpture.position.y=-.61;
  const disc=(bottom,top,h,y,mat,n=12)=>{
    const o=mesh(new T.CylinderGeometry(top,bottom,h,n),mat,0,y,0);o.scale.z=.77;return o;
  };
  disc(1.14,1.22,.16,.08,carbon);
  disc(1.21,1.12,.075,.1975,gold);
  disc(1.12,.81,.34,.405,jade);
  disc(.83,.82,.07,.605,carbon);
  disc(.79,.60,.11,.695,enamel);
  function torus(x,y,z,r,tube,mat,roll=0,yaw=0,arc=Math.PI*2){
    const o=mesh(new T.TorusGeometry(r,tube,8,64,arc),mat,x,y,z,sculpture);
    o.rotation.set(.05,yaw,roll);return o;
  }
  torus(0,1.57,0,.90,.118,carbon);
  torus(0,1.57,.091,.895,.032,gold);
  torus(0,1.57,.045,.68,.045,enamel,.30,-.56,Math.PI*1.64);
  function blade(side){
    const shape=new T.Shape();
    shape.moveTo(0,0);shape.bezierCurveTo(.28,.11,.72,.60,.91,1.31);
    shape.quadraticCurveTo(.90,1.01,.69,.65);
    shape.quadraticCurveTo(.48,.13,.19,-.05);shape.closePath();
    const geo=new T.ExtrudeGeometry(shape,{depth:.19,bevelEnabled:true,bevelSize:.042,bevelThickness:.045,bevelSegments:2,curveSegments:14});
    const o=mesh(geo,jade,side*.34,.63,.10,sculpture);o.scale.x=side;
    const path=new T.CatmullRomCurve3([new T.Vector3(side*.39,.66,.35),new T.Vector3(side*.71,.97,.35),
      new T.Vector3(side*1.02,1.4,.35),new T.Vector3(side*1.22,1.86,.35)]);
    mesh(new T.TubeGeometry(path,18,.021,6,false),gold,0,0,0,sculpture);
  }
  blade(-1);blade(1);
  const core=mesh(new T.OctahedronGeometry(.48),ion,0,1.57,.07,sculpture);
  core.scale.set(.70,1.21,.73);
  torus(0,1.56,.09,.43,.026,gold,-.24,.64);
  for(let i=0;i<11;i++){
    const a=.23+i*(Math.PI-.46)/10;
    box(.89*Math.cos(a),1.57+.89*Math.sin(a),.123,.035,.075,.045,gold,sculpture).rotation.z=a-Math.PI/2;
  }
  mesh(new T.PlaneGeometry(2,2),glow,...core.position,fx,false).renderOrder=4;
  const basis=new T.Matrix4(),back=new T.Vector3();
  function setPose(pos,tangent,right,up,bankAngle){
    root.position.copy(pos);
    root.quaternion.setFromRotationMatrix(basis.makeBasis(right,up,back.copy(tangent).negate()));
    pivot.rotation.z=bankAngle;
    sculpture.updateWorldMatrix(true,false);
    fx.matrix.copy(sculpture.matrixWorld);
    fx.matrixWorldNeedsUpdate=true;
  }
  fx.matrixAutoUpdate=false;
  function recenter(delta){
    root.position.sub(delta);
    fx.matrix.elements[12]-=delta.x;fx.matrix.elements[13]-=delta.y;fx.matrix.elements[14]-=delta.z;
    fx.matrixWorldNeedsUpdate=true;
  }
  const ribbon=new T.BufferGeometry(),segments=30,positions=new Float32Array((segments+1)*6),indices=[];
  for(let i=0;i<segments;i++){const j=i*2;indices.push(j,j+1,j+2,j+1,j+3,j+2);}
  ribbon.setIndex(indices);
  ribbon.setAttribute('position',new T.BufferAttribute(positions,3).setUsage(T.DynamicDrawUsage));
  const normals=new T.BufferAttribute(new Float32Array(positions.length),3).setUsage(T.DynamicDrawUsage);
  ribbon.setAttribute('normal',normals);
  const across=new T.Vector3(),along=new T.Vector3(),point=new T.Vector3();
  const scarf=mesh(ribbon,coral,-.71,2.05,.08,sculpture);scarf.frustumCulled=false;
  const buckle=mesh(new T.IcosahedronGeometry(.126,0),gold,-.71,2.05,.12,sculpture);buckle.scale.y=.77;
  let lastTime=0,wave=0;
  function update(t,wind,speed){
    core.rotation.y=t*.61;
    wave+=(t-lastTime)*(2.2+speed/142);lastTime=t;
    for(let i=0;i<=segments;i++){
      const s=i/segments,phase=s*8.7-wave;
      const x=-s*(1.05+.43*wind)+Math.sin(phase)*s*.16,y=.39*Math.sin(s*4.7)+.20*s*Math.sin(phase);
      const z=s*(1.52+speed*.0018),width=(.125+.045*Math.sin(s*Math.PI))*(1.-s*.73);
      let j=i*6;
      for(let sign=-1;sign<=1;sign+=2){
        positions[j++]=x+sign*width*.16;positions[j++]=y+sign*width;
        positions[j++]=z+sign*width*Math.sin(phase)*.74;
      }
    }
    for(let i=0;i<=segments;i++){
      const j=i*6;
      across.fromArray(positions,j+3).sub(point.fromArray(positions,j));
      along.fromArray(positions,Math.min(j+6,segments*6)).sub(point.fromArray(positions,Math.max(0,j-6)));
      across.cross(along).normalize();
      across.toArray(normals.array,j);across.toArray(normals.array,j+3);
    }
    ribbon.attributes.position.needsUpdate=normals.needsUpdate=true;
  }
  update(0,.4,0);
  return {setPose,update,recenter,dispose(){
    scene.remove(root);fxScene.remove(fx);
    const geos=new Set(),mats=new Set();
    for(const group of [root,fx])group.traverse(o=>{if(o.isMesh){geos.add(o.geometry);mats.add(o.material);}});
    geos.forEach(g=>g.dispose());mats.forEach(m=>m.dispose());
  }};
}
