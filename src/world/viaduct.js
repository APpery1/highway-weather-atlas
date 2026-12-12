import * as T from 'three';
import { CHUNK_LENGTH as L, sampleTrack, roadCrown, getSectionTheme } from './trackMath.js';
import { createCelMRTMaterial,createViaductDeckMRTMaterial,createBarrierGlass,createMarkerMaterial,
  createSignMRTMaterial,createLowerTrafficMaterial,createLampHalo } from '../graphics/mrtMaterials.js';

const mod=(x,n)=>(x%n+n)%n, V=(x,y,z)=>new T.Vector3(x,y,z);
const STEPS=16, WIDTHS=[-7.2,-3.6,0,3.6,7.2], SLOTS=15;
const amber=[1.8,.93,.32],pearl=[1.42,1.58,1.48],jade=[.20,1.05,.76],red=[2.6,.032,.018];

// Each batch is a chunk-local vertex buffer, not a hierarchy of individual bolts/posts.
class Batch{
  p=[]; n=[]; uv=[]; c=[]; index=[];
  vertex(v,n,u=0,w=0,color){
    this.p.push(v.x,v.y,v.z);this.n.push(n.x,n.y,n.z);this.uv.push(u,w);
    if(color)this.c.push(...color);
  }
  quad(a,b,c,d,uv=[0,0,1,0,1,1,0,1],color){
    const i=this.p.length/3;
    const normal=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    [a,b,c,d].forEach((p,j)=>this.vertex(p,normal,uv[j*2],uv[j*2+1],color));
    this.index.push(i,i+1,i+2,i,i+2,i+3);
  }
  geometry(){
    const g=new T.BufferGeometry();
    for(const [name,data,n] of [['position',this.p,3],['normal',this.n,3],['uv',this.uv,2],['color',this.c,3]]){
      if(data.length)g.setAttribute(name,new T.Float32BufferAttribute(data,n));
    }
    g.setIndex(this.index);g.computeBoundingSphere();return g;
  }
}
// Rectangular or polygonal extrusion between two arbitrary points.
function strut(batch,a,b,width,depth=width,color=null,round=false){
  const dir=b.clone().sub(a).normalize();
  const across=(Math.abs(dir.y)>.88?V(0,0,1):V(0,1,0)).cross(dir).normalize();
  const up=dir.clone().cross(across), bottom=[],top=[];
  const poly=round?6:4;
  for(let i=0;i<poly;i++){
    const ang=(i+.5)*2*Math.PI/poly,k=round?.5:Math.SQRT1_2;
    const delta=across.clone().multiplyScalar(width*k*Math.cos(ang)).addScaledVector(up,depth*k*Math.sin(ang));
    bottom.push(a.clone().add(delta));top.push(b.clone().add(delta));
  }
  for(let i=0;i<poly;i++){
    const j=(i+1)%poly;batch.quad(bottom[i],bottom[j],top[j],top[i],undefined,color);
  }
  if(!round){
    batch.quad(bottom[3],bottom[2],bottom[1],bottom[0],undefined,color);
    batch.quad(...top,undefined,color);
  }
}
function build(id,materials,origin){
  const start=id*L, root=new T.Group(),fx=new T.Group(),base=sampleTrack(start).pos;
  root.name=`Viaduct ${id}`;fx.name=`Viaduct FX ${id}`;
  root.position.copy(base).sub(origin);fx.position.copy(root.position);
  const frames=new Map();
  function frame(d){
    if(!frames.has(d))frames.set(d,sampleTrack(start+d));
    return frames.get(d);
  }
  function point(d,x,y){
    const f=frame(d);return f.pos.clone().sub(base).addScaledVector(f.right,x).addScaledVector(f.up,y);
  }
  const batches=new Map();
  function batch(name){
    if(!batches.has(name))batches.set(name,new Batch());return batches.get(name);
  }
  const beam=(name,a,b,w,h=w,color=null,round=false)=>strut(batch(name),point(...a),point(...b),w,h,color,round);
  function strip(name,x0,y0,x1,y1){
    const b=batch(name);
    for(let j=0;j<STEPS;j++){
      const d=j*L/STEPS,e=(j+1)*L/STEPS;
      b.quad(point(d,x0,y0),point(d,x1,y1),point(e,x1,y1),point(e,x0,y0),[0,d,1,d,1,e,0,e]);
    }
  }
  const deck=batch('deck');
  for(let j=0;j<=STEPS;j++){
    const d=j*L/STEPS,f=frame(d);
    for(let i=0;i<WIDTHS.length;i++){
      const x=WIDTHS[i], n=f.up.clone().addScaledVector(f.right,.11*x/(7.2*7.2)).normalize();
      deck.vertex(point(d,x,roadCrown(x)),n,i/4,start+d);
      if(j<STEPS&&i<4){const k=j*5+i;deck.index.push(k,k+1,k+6,k,k+6,k+5);}
    }
  }
  function profile(name,points){
    for(let i=1;i<points.length;i++)strip(name,...points[i-1],...points[i]);
  }
  profile('concrete',[[7.55,.02],[7.55,-.50],[6.88,-.80],[4.90,-.98],[4.14,-2.06],
    [3.74,-2.22],[-3.74,-2.22],[-4.14,-2.06],[-4.9,-.98],[-6.88,-.80],[-7.55,-.50],[-7.55,.02]]);
  for(const side of [-1,1]){
    function mirrored(name,pts){
      const path=pts.map(([x,y])=>[x*side,y]);profile(name,side===1?path:path.reverse());
    }
    mirrored('concrete',[[7.2,0],[7.24,.27],[7.58,.27],[7.58,.02]]);
    for(const y of [.64,1.02])mirrored('alloy',[[7.27,y-.09],[7.24,y],[7.27,y+.09],[7.45,y+.09],[7.46,y-.09],[7.27,y-.09]]);
    for(let d=2;d<L;d+=4)beam('alloy',[d,7.39*side,.25],[d,7.39*side,1.13],.13,.18);
  }
  for(let d=5;d<L;d+=10)for(const x of [-7,-3.6,0,3.6,7]){
    const h=roadCrown(x);
    beam('alloy',[d-.13,x,h+.032],[d+.13,x,h+.032],.16,.052);
    beam('marker',[d-.085,x,h+.060],[d+.085,x,h+.060],.098,.030,Math.abs(x)>6?amber:pearl);
  }
  function bentLamp(d,side,twin){
    const x=7.55*side;
    beam('alloy',[d,x,0],[d,x,5.66],.19,.19,null,true);
    for(const shift of twin?[-.82,.82]:[0]){
      let prev=[d,x,5.66];
      for(let j=1;j<=6;j++){
        const theta=j*Math.PI/12;
        const p=[d+shift*(1-Math.cos(theta)),x-side*2.45*(1-Math.cos(theta)),5.66+1.63*Math.sin(theta)];
        beam('alloy',prev,p,.125,.125,null,true);prev=p;
      }
      const [z,tip,y]=prev;
      beam('alloy',[z,tip+side*.16,y],[z,tip-side*.83,y],.35,.13);
      beam('marker',[z,tip+side*.06,y-.085],[z,tip-side*.72,y-.085],.27,.046,pearl);
      const pos=point(z,tip-side*.38,y-.18);
      batch('halo').quad(pos,pos,pos,pos);
    }
  }
  const theme=getSectionTheme(start+20);
  bentLamp(28,mod(id,2)?1:-1,theme==='cableBridge');
  if(theme==='barrier')for(const side of [-1,1]){
    const curve=t=>[side*(7.72-.86*t*t),.85+3.42*t];
    const endCap=getSectionTheme(start+L)!=='barrier';
    for(let d=0;d<L;d+=5){
      beam('alloy',[d,...curve(1)],[d+5,...curve(1)],.12);
      for(let j=0;j<5;j++){
        const a=curve(j/5),b=curve((j+1)/5);
        batch('glass').quad(point(d,...a),point(d,...b),point(d+5,...b),point(d+5,...a),
          [j/5,0,(j+1)/5,0,(j+1)/5,1,j/5,1]);
        beam('alloy',[d,...a],[d,...b],.088,.12);
        if(endCap&&d+5===L)beam('alloy',[L,...a],[L,...b],.088,.12);
      }
    }
  }
  // Pier cap and paired shafts remain visible from below the parapets.
  beam('concrete',[16,-4.75,-2.19],[16,4.75,-2.19],1.75,1.55);
  for(const side of [-1,1])beam('concrete',[16,side*3.13,-46],[16,side*3.13,-2.65],1.72,2.05);

  if(mod(id,4)===2){
    const d=32;
    for(const side of [-1,1]){
      beam('alloy',[d,side*7.84,-.35],[d,side*7.84,7.25],.37,.42);
      beam('alloy',[d,side*7.84,5.14],[d,side*6.3,6.63],.17);
    }
    for(const y of [6.60,7.42])beam('alloy',[d,-8,y],[d,8,y],.24);
    for(let i=0;i<12;i++){
      const x=-8+i*16/12;
      beam('alloy',[d,x,i%2?7.42:6.6],[d,x+16/12,i%2?6.6:7.42],.13);
    }
    const sign='sign'+mod(Math.floor(id/4),materials.signCount);
    beam('alloy',[d,-5.64,7.15],[d,5.64,7.15],.38,2.84);
    batch(sign).quad(point(d-.38,-5.52,5.77),point(d-.38,5.52,5.77),
      point(d-.38,5.52,8.53),point(d-.38,-5.52,8.53));
    for(const side of [-1,1])beam('marker',[d,side*5.90,7.05],[d,side*5.90,7.43],.22,.22,amber);
  }
  const tower=mod(id,12)===1||mod(id,12)===4;
  if(tower){
    const d=20;
    for(const side of [-1,1]){
      const x=side*8.8;
      beam('concrete',[d,x,-40],[d,x,5.2],2.45,2.72);
      beam('concrete',[d,x,4.75],[d,side*2.28,29.85],2.06,2.42);
      beam('marker',[d-1.24,x,5.1],[d-1.24,side*2.28,29.65],.13,.13,jade);
      beam('marker',[d,side*2.28,30.08],[d,side*2.28,30.43],.32,.32,red);
      for(const direction of [-1,1])for(let j=0;j<9;j++){
        const h=21.5+j*.80, anchor=d+direction*(11+j*5.45);
        const xTop=side*(8.8-(h-5)*6.52/24.85);
        beam('cable',[d+direction*.83,xTop,h],[anchor,side*7.61,.35],.115,.115,null,true);
      }
    }
    beam('concrete',[d,-5.68,17.5],[d,5.68,17.5],1.48,1.29);
    beam('marker',[d-.78,-5.34,17.39],[d-.78,5.34,17.39],.10,.10,amber);
    beam('concrete',[d,-3.14,29.80],[d,3.14,29.80],2.38,.92);
  }
  if(mod(id,4)===2){
    const f=frame(17), c=point(17,0,-16),across=f.right.clone().addScaledVector(f.tangent,.34).normalize();
    across.y=0;across.normalize();
    const normal=V(0,1,0),width=normal.clone().cross(across).normalize();
    // Share every cut between slab, rails and traffic. Both ends finish below GROUND,
    // even at the highest track crest. Keep a single flat span across the centre.
    const drop=base.y+c.y+36;
    function lower(d,x,h){
      const t=Math.max(0,Math.abs(d)-340)/220;
      return c.clone().addScaledVector(across,d).addScaledVector(width,x)
        .addScaledVector(normal,h-drop*t*t*(3-2*t));
    }
    function span(a,b){
      strut(batch('concrete'),lower(a,0,-.96),lower(b,0,-.96),10.6,1.80);
      batch('traffic').quad(lower(a,-5,0),lower(b,-5,0),lower(b,5,0),lower(a,5,0),[0,a,0,b,1,b,1,a]);
      for(const side of [-1,1])strut(batch('alloy'),lower(a,5.18*side,.22),lower(b,5.18*side,.22),.23,.6);
    }
    span(-340,340);
    for(let d=340;d<560;d+=22){
      span(d,d+22);span(-d-22,-d);
    }
    for(let d=-506;d<=506;d+=44){
      const cap=lower(d,0,-1.5);
      if(base.y+cap.y>-32)strut(batch('concrete'),lower(d,0,-35),cap,2.,2.6);
    }
  }
  for(const [key,b] of batches){
    const geo=b.geometry();
    if(key==='deck'){
      // Keep the public absolute UVs and a precision-safe periodic render copy.
      const phase=b.uv.map((v,i)=>i%2?v-start+mod(start,160):v);
      geo.setAttribute('uv1',new T.Float32BufferAttribute(phase,2));
    }
    const mesh=new T.Mesh(geo,materials[key]);
    if(key==='halo'||key==='glass'){fx.add(mesh);mesh.renderOrder=key==='halo'?4:1;}
    else{root.add(mesh);if(['alloy','concrete','cable'].includes(key)||key.startsWith('sign'))mesh.layers.enable(1);}
  }
  return {id,root,fx,tower,deck:root.children[0].geometry.attributes.position};
}
function release(chunk){
  for(const group of [chunk.root,chunk.fx]){
    group.removeFromParent();group.traverse(o=>o.geometry?.dispose());
  }
}
export function createViaductSystem(scene,fxScene,u,textures){
  const structural=(color,finish)=>createCelMRTMaterial(u,{color,id:0,protect:false,finish,side:T.DoubleSide});
  const materials={deck:createViaductDeckMRTMaterial(u,textures),concrete:structural('#899594',0),
    alloy:structural('#91a4a6',2),cable:structural('#bfd0cb',2),glass:createBarrierGlass(u),
    marker:createMarkerMaterial(u),traffic:createLowerTrafficMaterial(u),halo:createLampHalo(u),signCount:textures.signs.length};
  textures.signs.forEach((map,i)=>{materials['sign'+i]=createSignMRTMaterial(u,map);});
  const ring=new Array(SLOTS),origin=u.uOriginOffset.value;
  let first=Infinity,seamMaxError=0,recenterCount=0,landmarkCount=0;
  const a=V(),b=V(),delta=V();
  function update(s){
    const lo=Math.floor(s/L)-2;
    if(first===lo)return;
    first=lo;landmarkCount=0;seamMaxError=0;
    for(let id=lo;id<lo+SLOTS;id++){
      const slot=mod(id,SLOTS);
      if(ring[slot]?.id!==id){
        if(ring[slot])release(ring[slot]);
        const c=ring[slot]=build(id,materials,origin);scene.add(c.root);fxScene.add(c.fx);
      }
      const c=ring[slot];landmarkCount+=+c.tower;
      if(id===lo)continue;
      const prev=ring[mod(id-1,SLOTS)];
      for(let j=0;j<WIDTHS.length;j++){
        a.fromBufferAttribute(prev.deck,prev.deck.count-WIDTHS.length+j).add(prev.root.position);
        b.fromBufferAttribute(c.deck,j).add(c.root.position);
        seamMaxError=Math.max(seamMaxError,a.distanceTo(b));
      }
    }
  }
  function recenter(dx,dy,dz){
    delta.set(dx,dy,dz);origin.add(delta);recenterCount++;
    for(const c of ring)if(c){c.root.position.sub(delta);c.fx.position.copy(c.root.position);}
  }
  return {update,recenter,getMetrics:()=>({activeChunks:ring.filter(Boolean).length,seamMaxError,recenterCount,landmarkCount}),
    dispose(){for(const c of ring)if(c)release(c);ring.fill(null);Object.values(materials).forEach(m=>m.dispose?.());}};
}
