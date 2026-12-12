import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createCelMRTMaterial, createPainterlyBuildingMRTMaterial, createWetDeckMRTMaterial,
  fxDepth, precision, raw, uniform } from '../graphics/mrtMaterials.js';

// The stage owns only these two roots. No material or post pass depends on this layout.
export function createLookdevStage(scene,fxScene,u){
  const root=new T.Group(),fx=new T.Group();scene.add(root);fxScene.add(fx);
  const cel=options=>createCelMRTMaterial(u,options);
  const jade=cel({color:'#237f67',id:.2}), enamel=cel({color:'#56bb94',id:.29}),
    carbon=cel({color:'#283a3f',id:.35,finish:1}), gold=cel({color:'#e4ae60',id:.5}),
    coral=cel({color:'#ee594e',id:.65,side:T.DoubleSide}),
    ion=cel({color:'#80ffe5',id:.8,emission:'#31eccf',strength:2.9}),
    metal=cel({color:'#75888b',id:0,protect:false,finish:2}),
    beam=cel({color:'#506269',id:0,protect:false,finish:2}),
    bulb=cel({color:'#bfaa88',emission:'#ffd091',strength:5.4,lamp:true,id:0,protect:false});
  const cube=new T.BoxGeometry();
  function mesh(g,m,x,y,z,parent=root,cast=true){
    const o=new T.Mesh(g,m);o.position.set(x,y,z);parent.add(o);if(cast)o.layers.enable(1);return o;
  }
  function box(x,y,z,w,h,d,m,parent=root,cast=true){
    const o=mesh(cube,m,x,y,z,parent,cast);o.scale.set(w,h,d);return o;
  }
  box(0,-.39,-52,14.4,.78,160,createWetDeckMRTMaterial(u),root,false);
  // Merge static repeats into a single shadow caster/draw call per material.
  const posts=[];
  for(const side of [-1,1]){
    for(let z=-130;z<=27;z+=2.8){
      posts.push(new T.BoxGeometry(.13,.91,.17).translate(side*7.02,.455,z));
    }
    for(const height of [.41,.82])box(side*7.04,height,-52,.15,.12,160,metal);
    box(side*6.99,.13,-52,.31,.26,160,beam);
  }
  mesh(mergeGeometries(posts),beam,0,0,0);posts.forEach(g=>g.dispose());
  const glowVertex=precision+`in vec3 position;uniform mat4 modelViewMatrix,projectionMatrix;
    uniform float uRadius;out vec2 vPoint;
    void main(){vPoint=position.xy;vec4 eye=modelViewMatrix*vec4(0.,0.,0.,1.);
      eye.xy+=position.xy*uRadius;eye.z+=.18;gl_Position=projectionMatrix*eye;}`;
  const glowFrag=precision+fxDepth+`in vec2 vPoint;uniform vec3 uTint;uniform float uLamp,uLamps;out vec4 result;
    void main(){float r=dot(vPoint,vPoint);if(r>1.)discard;
      result=vec4(uTint,(exp(-r*6.8)-exp(-6.8))*.43*mix(1.,uLamps,uLamp)*softVisibility(.10));}`;
  const glowGeo=new T.PlaneGeometry(2,2);
  function glow(x,y,z,r,color,isLamp){
    const m=raw(glowVertex,glowFrag,{...u,uTint:uniform(new T.Color(color)),uRadius:uniform(r),uLamp:uniform(+isLamp)},
      {transparent:true,depthWrite:false,depthTest:false,blending:T.AdditiveBlending});
    const o=mesh(glowGeo,m,x,y,z,fx,false);o.frustumCulled=false;o.renderOrder=4;
  }
  for(let i=0;i<4;i++){
    const side=i%2?1:-1,z=[-9,-24,-61,-85][i],x=side*7.1,tip=side*4.49;
    const curve=new T.CatmullRomCurve3([
      new T.Vector3(x,0,z),new T.Vector3(x,4.7,z),new T.Vector3(x-.35*side,6.05,z),
      new T.Vector3(x-1.35*side,6.69,z),new T.Vector3(tip,6.75,z)]);
    mesh(new T.TubeGeometry(curve,27,.081,7,false),metal,0,0,0);
    box(tip,6.69,z,.92,.16,.34,beam);
    box(tip,6.59,z,.78,.065,.29,bulb);
    glow(tip,6.5,z,1.18,'#ffd397',true);
  }
  const colors=['#54758a','#407d79','#716984','#8a9caa','#94766a'];
  for(let i=0;i<16;i++){
    const row=i>>1,side=i%2?1:-1;
    const z=7-row*20.8-(side===1?8:0),x=side*(19+((i*7)%13));
    const width=7.5+(i*3%8),height=24+(i*17%48),floor=-30,top=floor+height;
    const m=createPainterlyBuildingMRTMaterial(u,{color:colors[(i+row)%5],seed:i*7.1});
    if(i%4===1){
      mesh(new T.CylinderGeometry(width*.47,width*.56,height,10,1),m,x,floor+height/2,z,root,false);
      mesh(new T.CylinderGeometry(width*.32,width*.43,3.5,10),m,x,top+1.75,z,root,false);
    }else{
      const tower=box(x,floor+height/2,z,width,height,width*.84,m,root,false);
      tower.rotation.y=(i%3-1)*.11;
      box(x+.65,top+1.65,z,width*.77,3.3,width*.62,m,root,false);
      if(i%3===0)box(x+.9,top+5.4,z,width*.45,4.2,width*.43,m,root,false);
    }
  }
  const sculpture=new T.Group();root.add(sculpture);sculpture.rotation.y=-.23;
  const disc=(bottom,top,h,y,mat,n=12)=>{
    const o=mesh(new T.CylinderGeometry(top,bottom,h,n),mat,0,y,0,sculpture);o.scale.z=.77;return o;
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
  glow(0,1.57,.45,.83,'#3ffee1',false);
  const ribbon=new T.BufferGeometry(),segments=30,positions=new Float32Array((segments+1)*6),indices=[];
  for(let i=0;i<segments;i++){const j=i*2;indices.push(j,j+1,j+2,j+1,j+3,j+2);}
  ribbon.setIndex(indices);
  ribbon.setAttribute('position',new T.BufferAttribute(positions,3).setUsage(T.DynamicDrawUsage));
  const scarf=mesh(ribbon,coral,-.71,2.05,.08,sculpture);scarf.frustumCulled=false;
  const buckle=mesh(new T.IcosahedronGeometry(.126,0),gold,-.71,2.05,.12,sculpture);buckle.scale.y=.77;
  function update(t,wind,speed){
    core.rotation.y=t*.61;
    for(let i=0;i<=segments;i++){
      const s=i/segments,phase=s*8.7-t*(2.2+speed/142);
      const x=-s*(1.05+.43*wind)+Math.sin(phase)*s*.16,y=.39*Math.sin(s*4.7)+.20*s*Math.sin(phase);
      const z=s*(1.52+speed*.0018),width=(.125+.045*Math.sin(s*Math.PI))*(1.-s*.73);
      let j=i*6;
      for(const sign of [-1,1]){
        positions[j++]=x+sign*width*.16;positions[j++]=y+sign*width;
        positions[j++]=z+sign*width*Math.sin(phase)*.74;
      }
    }
    ribbon.attributes.position.needsUpdate=true;ribbon.computeVertexNormals();
  }
  update(0,.4,0);
  return {update,dispose(){
    scene.remove(root);fxScene.remove(fx);
    const geos=new Set(),mats=new Set();
    for(const group of [root,fx])group.traverse(o=>{if(o.isMesh){geos.add(o.geometry);mats.add(o.material);}});
    geos.forEach(g=>g.dispose());mats.forEach(m=>m.dispose());
  }};
}
