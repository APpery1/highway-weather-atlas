import * as T from 'three';
import { BRIDGE_PERIOD,CHUNK_LENGTH,sampleTrack } from './trackMath.js';
import { createPainterlyBuildingMRTMaterial,createBillboardMRTMaterial,
  createCityBaseMRTMaterial,createObstructionLights } from '../graphics/mrtMaterials.js';

const CITY_CHUNK=2*CHUNK_LENGTH,SLOTS=10,GROUND=-32;
const OFFICE=0,HOME=1,STEEL=2,AMBER=3,ICE=4,CRYSTAL=5,GARDEN=6;
const mod=(x,n)=>(x%n+n)%n;
function randomStream(id){
  let state=Math.imul(id,839047)+617453;
  return ()=>{
    state=(Math.imul(state,170237)+741103)|0;
    let bits=Math.imul(state^(state>>>13),270077);
    return ((bits^(bits>>>16))>>>0)/4294967296;
  };
}

// Chunk-local indexed buffers. Buildings share a draw even when their glazing, lights
// and haze differ. A panel adds just one more batch per distinct print in this chunk.
class Batch{
  position=[];normal=[];uv=[];meta=[];phase=[];indices=[];
  quad(a,b,c,d,uv,meta,n0,n1){
    const i=this.position.length/3;
    this.position.push(...a,...b,...c,...d);
    this.indices.push(i,i+1,i+2,i,i+2,i+3);
    this.uv.push(...uv);
    if(!n0){
      const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
      const u=d[0]-a[0],v=d[1]-a[1],w=d[2]-a[2];
      const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u,len=Math.hypot(nx,ny,nz);
      n0=n1=[nx/len,ny/len,nz/len];
    }
    this.normal.push(...n0,...n1,...n1,...n0);
    if(meta)this.meta.push(...meta,...meta,...meta,...meta);
  }
  flare(p,phase){
    const i=this.position.length/3;
    this.position.push(...p,...p,...p,...p);
    this.uv.push(0,0,1,0,1,1,0,1);
    this.phase.push(phase,phase,phase,phase);
    this.indices.push(i,i+1,i+2,i,i+2,i+3);
  }
  geometry(){
    const g=new T.BufferGeometry();
    for(const [name,data,size] of [['position',this.position,3],['normal',this.normal,3],
      ['uv',this.uv,2],['aMeta',this.meta,4],['aPhase',this.phase,1]]){
      if(data.length)g.setAttribute(name,new T.Float32BufferAttribute(data,size));
    }
    g.setIndex(this.indices);g.computeBoundingSphere();
    if(this.phase.length)g.boundingSphere.radius+=7;
    return g;
  }
}

function streetMap(start){
  const road=[],crossings=[],bays=[],frame={};
  for(let s=start-100;s<=start+CITY_CHUNK+100;s+=2){
    const {pos,zone}=sampleTrack(s,frame);
    // Include BOTH end stations of a bridge, even though the theme is half-open.
    const bay=zone==='cableBridge'||mod(s,BRIDGE_PERIOD)===200;
    road.push({x:pos.x,z:pos.z,radius:bay?56:20.2});
  }
  // The shader's river follows a chord, not the curved road centreline. Include
  // the wave excursions at both ends and a dry margin along the banks.
  const firstBay=Math.floor(start/BRIDGE_PERIOD);
  for(let i=firstBay-1;i<=firstBay+1;i++){
    const a=sampleTrack(i*BRIDGE_PERIOD+40).pos,b=sampleTrack(i*BRIDGE_PERIOD+200,frame).pos;
    const length=Math.hypot(b.x-a.x,b.z-a.z);
    bays.push({x:(a.x+b.x)*.5,z:(a.z+b.z)*.5,nx:(b.x-a.x)/length,nz:(b.z-a.z)/length,half:length*.5+10});
  }
  // The lower expressway runs obliquely from pier 2 of each four-piece group.
  const period=4*CHUNK_LENGTH;
  for(let i=Math.floor(start/period)-2;i<=Math.floor(start/period)+2;i++){
    const f=sampleTrack(i*period+2*CHUNK_LENGTH+17,frame);
    const p=f.pos.addScaledVector(f.up,-16),across=f.right.addScaledVector(f.tangent,.34);
    across.y=0;across.normalize();
    crossings.push({x:p.x,z:p.z,nx:across.z,nz:-across.x});
  }
  return {road,crossings,bays,frame};
}

function plot(streets,s,side,offset,layer,w,d){
  const {pos,right}=sampleTrack(s,streets.frame);
  const scale=side/Math.hypot(right.x,right.z),rx=right.x*scale,rz=right.z*scale;
  // Full rectangular envelope including the projecting lightbox frame and ledges.
  // In lot coordinates solve distance(road point, rectangle) >= radius for its
  // outward shift. At 2 m spacing the unit-speed curve can move at most 1 m
  // between a point and its closest sample; both radii include more than that.
  const halfW=w*.5+1,halfD=d*.5+.8;
  for(const p of streets.road){
    const dx=p.x-pos.x,dz=p.z-pos.z;
    const gap=Math.max(0,Math.abs(dz*rx-dx*rz)-halfD);
    if(gap<p.radius){
      offset=Math.max(offset,dx*rx+dz*rz+halfW+Math.sqrt(p.radius*p.radius-gap*gap));
    }
  }
  // Leave voids between districts rather than pushing a riverside podium into a tower.
  if(layer===0&&offset>32)return null;
  if(layer===4&&offset>43)return null;
  const x=pos.x+rx*offset,z=pos.z+rz*offset;
  for(const p of streets.bays){
    const dx=x-p.x,dz=z-p.z;
    const a=Math.abs(rx*p.nx+rz*p.nz),b=Math.abs(rx*p.nz-rz*p.nx);
    if(Math.abs(dx*p.nx+dz*p.nz)<p.half+halfW*a+halfD*b &&
       Math.abs(dx*p.nz-dz*p.nx)<51+halfW*b+halfD*a)return null;
  }
  for(const p of streets.crossings){
    const span=halfW*Math.abs(rx*p.nx+rz*p.nz)+halfD*Math.abs(rx*p.nz-rz*p.nx);
    if(Math.abs((x-p.x)*p.nx+(z-p.z)*p.nz)<span+5.7)return null;
  }
  return {x,z,rx,rz,deck:pos.y,side};
}

const square=[0,0,1,0,1,1,0,1];
function construct(batch,base,lot,kind,layer,w,d,h,print,rng){
  const {rx,rz,deck,side}=lot,x0=lot.x-base.x,z0=lot.z-base.z;
  const bottom=layer===0?deck-11:layer===1?-24:GROUND;
  const roof=bottom+h,seed=rng()*350,tint=rng(),building=batch('building');
  const meta=[tint,OFFICE,seed,[.018,.052,.16,.44,.045][layer]];
  // +X points out of the road, +Z is the sign's reading direction on either bank.
  const point=(x,y,z)=>[x0+x*rx-z*rz,y,z0+x*rz+z*rx];
  const beacon=(x,y,z)=>batch('light').flare(point(x,y,z),seed);

  // Extrude four corners, optionally tilting the upper cut or the whole cap.
  function box(x,y,z,width,height,depth,finish=STEEL,slope=0,tiltBase=false,yaw=0){
    const c=Math.cos(yaw),s=Math.sin(yaw),lo=[],hi=[];
    for(let i=0;i<4;i++){
      const a=(i<2?-.5:.5)*width,b=(i===0||i===3?-.5:.5)*depth;
      const px=x+a*c+b*s,pz=z+b*c-a*s;
      lo.push(point(px,y+(tiltBase?a*slope:0),pz));
      hi.push(point(px,y+height+a*slope,pz));
    }
    meta[1]=finish;
    for(let i=0;i<4;i++){
      const j=(i+1)%4,span=i%2?width:depth;
      building.quad(lo[i],lo[j],hi[j],hi[i],
        [0,lo[i][1]-bottom,span,lo[j][1]-bottom,span,hi[j][1]-bottom,0,hi[i][1]-bottom],meta);
    }
    building.quad(hi[0],hi[1],hi[2],hi[3],square,meta);
    if(layer<3)building.quad(lo[3],lo[2],lo[1],lo[0],square,meta);
  }
  // Consecutive tapered belts can share a rim without internal cap faces.
  function lathe(profile){
    const count=12,step=2*Math.PI/count;
    let last;
    for(let row=0;row<profile.length;row++){
      const [y,r,finish]=profile[row],ring=[],normals=[];
      const rise=row?y-profile[row-1][0]:0,delta=row?profile[row-1][1]-r:0;
      for(let i=0;i<count;i++){
        const c=Math.cos(step*i),s=-Math.sin(step*i);
        ring.push(point(r*c,y,r*s));
        normals.push([(rx*c-rz*s)*rise,delta,(rz*c+rx*s)*rise]);
      }
      if(last){
        meta[1]=finish;
        const v0=last[0][1]-bottom,v1=y-bottom,span=step*(r+profile[row-1][1])*.5;
        for(let i=0;i<count;i++){
          const j=(i+1)%count,a=i*span,b=a+span;
          building.quad(last[i],last[j],ring[j],ring[i],[a,v0,b,v0,b,v1,a,v1],meta,normals[i],normals[j]);
        }
      }
      if(!row||row===profile.length-1){
        meta[1]=STEEL;
        const cap=row?ring:ring.slice().reverse();
        for(let i=1;i<count-1;i+=2)building.quad(cap[0],cap[i],cap[i+1],cap[i+2],square,meta);
      }
      last=ring;
    }
  }
  if(bottom>GROUND)box(0,GROUND,0,w*.89,bottom-GROUND,d*.89);
  switch(kind){
    case 'terrace':{
      box(0,bottom,0,w,h*.61,d,HOME);
      box(.11*w,bottom+h*.61,0,w*.68,h*.39,d*.8,OFFICE);
      box(-.36*w,bottom+h*.61,0,w*.16,.8,d*.69,GARDEN);
      break;
    }
    case 'horizon':{
      const inset=rng()<.47;
      const shaft=inset?h*.82:h;
      box(0,bottom,0,w,shaft,d,OFFICE);
      if(inset)box(.08*w,bottom+shaft,0,w*.64,h-shaft,d*.72,OFFICE,side*(rng()-.5)*.46);
      break;
    }
    case 'setback':{
      const a=h*.54,b=h*.81;
      box(0,bottom,0,w,a,d,OFFICE);
      box(0,bottom+a,0,w*.79,b-a,d*.81,OFFICE);
      box(0,bottom+b,0,w*.58,h-b-2,d*.61,OFFICE);
      box(0,bottom+a-.51,0,w+.28,.52,d+.28);
      box(0,bottom+b-.38,0,w*.81,.39,d*.83,ICE);
      box(0,roof-2,0,w*.56,1.38,d*.59,AMBER);
      box(0,roof-.62,0,w*.64,.62,d*.67);
      for(const i of [-1,1]){
        box(i*w*.29,roof+.68,0,.25,.18,d*.61);
        box(0,roof+.68,i*d*.305,w*.58,.18,.25);
        for(const j of [-1,1])box(i*w*.29,roof-4.4,j*d*.305,.42,5.25,.42);
      }
      box(0,roof,0,w*.39,1.35,d*.42);
      beacon(0,roof+1.64,0);break;
    }
    case 'crown':{
      const slope=Math.tan((35+10*rng())*Math.PI/180)*side;
      const cut=w*Math.abs(slope),shaft=h-cut-2.3;
      box(0,bottom,0,w,shaft,d,OFFICE);
      box(0,bottom+shaft,0,w,cut*.5+2.3,d,CRYSTAL,slope);
      box(0,roof-cut*.5-.57,0,w+.24,.64,d+.24,STEEL,slope,true);
      box(0,roof-cut*.5-1,0,w+.16,.45,d+.16,ICE,slope,true);
      for(const level of h>69?[.41,.75]:[.62]){
        const y=bottom+shaft*level;
        box(0,y-.32,0,w+.42,2.26,d+.42);
        box(0,y,0,w+.55,1.54,d+.55,rng()>.46?AMBER:ICE);
      }
      beacon(side*w*.49,roof+.31,0);break;
    }
    case 'twins':{
      for(const sign of [-1,1]){
        const x=sign*w*.34,top=h*(sign<0?.91:1);
        box(x,bottom,0,w*.32,top,d,OFFICE);
        box(x,bottom+top-1.15,0,w*.33,1.22,d+.22,ICE);
        box(x,bottom+top,0,w*.26,1.55,d*.76);
        box(x+sign*w*.15,bottom,0,.57,top+2.5,d*.32);
      }
      const y=bottom+h*.65;
      box(0,y,0,w*.4,3.5,d*.43,AMBER);
      for(const dy of [-.34,3.5])box(0,y+dy,0,w*.41,.34,d*.50);
      for(let j=-1;j<=1;j++)box(j*w*.095,y,0,.22,3.5,d*.46);
      beacon(w*.49,roof+2.78,0);break;
    }
    case 'round':{
      const r=Math.min(w,d)*.5,neck=r*.69;
      lathe([[bottom,neck],[roof-13,neck,OFFICE],[roof-11.5,r,STEEL],[roof-10.7,r,AMBER],
        [roof-8,r*.96,CRYSTAL],[roof-7.4,r,AMBER],[roof-6.8,r,STEEL],[roof-5.6,r*.46,STEEL]]);
      box(0,roof-5.6,0,.24,5.6,.24);beacon(0,roof+.24,0);break;
    }
    case 'museum':{
      box(w*.08,bottom,0,w*.78,h*.29,d*.81,STEEL);
      box(-w*.06,bottom+h*.29,0,w*.79,h*.24,d*.85,AMBER);
      box(0,bottom+h*.53,0,w,h*.26,d,STEEL);
      box(-w*.03,bottom+h*.56,-d*.08,w*.96,h*.12,d*.74,CRYSTAL);
      box(w*.10,bottom+h*.79,d*.09,w*.74,h*.21,d*.78,OFFICE);
      box(w*.10,roof-.48,d*.09,w*.8,.5,d*.81);
      box(w*.26,roof,0,w*.27,1.84,d*.34);
      for(let j=0;j<4;j++)box(w*.26,roof,d*(j*.18-.22),w*.22,.65+.82*rng(),d*.15,GARDEN);
      break;
    }
    case 'residential':{
      box(0,bottom,0,w,h,d,HOME);
      for(let j=1;j*6.2<h;j++)box(0,bottom+j*6.2,0,w+.87,.29,d+.89);
      for(const j of [-1,1]){
        box(0,bottom,j*d*.275,w+.96,h+.48,.38);
        box(j*w*.27,bottom,0,.39,h+.48,d+.98);
      }
      box(0,roof,0,w+.61,.55,d+.62);
      box(.14*w,roof+.55,0,w*.41,1.87,d*.47);break;
    }
    case 'spire':{
      const r=Math.min(w,d)*.5,y=bottom+h*.68;
      lathe([[bottom,r*.76],[bottom+h*.22,r*.36,STEEL],[bottom+h*.53,r*.19,STEEL],
        [y-6,r*.32,CRYSTAL],[y-5,r*.55,STEEL],[y-3.4,r*.83,AMBER],
        [y-1.6,r*.97,CRYSTAL],[y+1.6,r,AMBER],[y+3.6,r*.84,CRYSTAL],
        [y+5.2,r*.49,STEEL],[y+6,r*.28,ICE],[roof-14,r*.082,STEEL]]);
      box(0,roof-14,0,.51,14,.51);
      for(const dy of [0,7]){
        box(0,roof-dy-.42,0,.84,.44,.84);
        beacon(0,roof-dy+.25,0);
      }
      break;
    }
  }
  if(print==null)return;
  const tall=print>=4,width=tall?Math.min(6.8,d*.37):Math.min(13.6,d*.86);
  const height=width*(tall?2:.5),yaw=tall?0:side*.43;
  const x=tall?-w*.5-.72:-w*.105,z=tall?side*d*.14:0;
  const y=tall?Math.min(deck-1,roof-height-.65):roof+1.8;
  const c=Math.cos(yaw),s=Math.sin(yaw),reach=w*.32+.9;
  for(const j of [-1,1]){
    if(tall)box(x+reach*.5,y+height*(.5+j*.36),z,reach,.21,width*.78);
    else box(x+j*width*.31*s,roof-.23*h,z+j*width*.31*c,.27,.23*h+1.96,.27);
  }
  box(x,y-.18,z,.32,height+.36,width+.36,STEEL,0,false,yaw);
  const corner=(a,b)=>point(x-.18*c+width*a*s,y+b*height,z+.18*s+width*a*c);
  batch(print).quad(corner(-.5,0),corner(.5,0),corner(.5,1),corner(-.5,1),square);
}

const skyline=['setback','crown','twins','round','residential'];
function build(id,materials,origin){
  const start=id*CITY_CHUNK,rng=randomStream(id),streets=streetMap(start);
  const base=sampleTrack(start).pos,root=new T.Group(),fx=new T.Group(),batches=new Map();
  base.y=0;root.position.copy(base).sub(origin);fx.position.copy(root.position);
  root.name=`City ${id}`;fx.name=`City FX ${id}`;
  function batch(key){
    if(!batches.has(key))batches.set(key,new Batch());
    return batches.get(key);
  }
  const landmark=mod(id,5)===1?-1:mod(id,5)===4?1:0;
  for(const side of [-1,1]){
    for(let layer=0;layer<3;layer++){
      const near=layer===0,far=layer===2;
      let spire=far&&landmark===side;
      for(let j=0;j<2;j++){
        const s=start+20+j*40;
        const kind=spire?'spire':near?(rng()<.7?'museum':'residential'):
          skyline[Math.floor(rng()*(far?4:5))];
        const w=near?10+rng()*3:kind==='twins'?19+rng()*3:kind==='residential'?11+rng()*3:
          far?17+rng()*6:13+rng()*5;
        const d=near?15+rng()*7:kind==='twins'?11+rng()*3:14+rng()*6;
        const h=spire?95+40*rng():near?16+22*rng():far?65+80*rng():42+63*rng();
        const offset=near?26+6*rng():far?94+30*rng():48+17*rng();
        const shift=(far?2:5)*(rng()-.5)*2;
        const lot=plot(streets,s+shift,side,offset,layer,w,d)||
          plot(streets,s-Math.sign(shift)*(far?3:6),side,offset,layer,w,d);
        if(!lot)continue;
        spire=false;
        // Stagger the low gallery fronts and preserve a few long sight lines.
        if((near&&rng()<.15)||(!near&&!far&&rng()<.13))continue;
        let print=null;
        if(near&&rng()<.76){
          print=kind==='museum'&&rng()<.69?Math.floor(4*rng()):4+Math.floor(4*rng());
        }else if(layer===1&&kind!=='round'&&kind!=='twins'&&rng()<.43){
          print=4+Math.floor(4*rng());
        }
        construct(batch,base,lot,kind,layer,w,d,h,print,rng);
      }
    }
  }
  // Independent stream: infill never reshuffles the gallery signs or hero towers.
  const fill=randomStream(id+37109);
  for(const side of [-1,1]){
    for(let j=0;j<2;j++){
      const offset=j?77+fill()*4:30+fill()*9;
      const w=9+fill()*3,d=8+fill()*3;
      const lot=plot(streets,start+40,side,offset,j?2:4,w,d);
      if(lot)construct(batch,base,lot,'terrace',4,w,d,12+fill()*13,null,fill);
    }
    // Alternate radii even across chunk boundaries to leave sky between silhouettes.
    for(let j=0;j<3;j++){
      const offset=(mod(id+j,2)?202:148)+33*fill();
      const s=start+(j+.5)*CITY_CHUNK/3;
      const w=15+fill()*8,d=13+fill()*6,h=51+fill()*51;
      const lot=plot(streets,s,side,offset,3,w,d)||plot(streets,s,side,offset<190?215:164,3,w,d);
      if(lot)construct(batch,base,lot,'horizon',3,w,d,h,null,fill);
    }
  }
  for(const [key,b] of batches){
    const mesh=new T.Mesh(b.geometry(),materials[key]);
    if(key==='light'){mesh.renderOrder=4;fx.add(mesh);}
    else root.add(mesh);
  }
  return {id,root,fx};
}
function release(chunk){
  for(const group of [chunk.root,chunk.fx]){
    group.removeFromParent();
    for(const mesh of group.children)mesh.geometry.dispose();
  }
}

export function createCityscapeSystem(scene,fxScene,u,cityTextures){
  const ring=new Array(SLOTS),origin=u.uOriginOffset.value;
  const materials={building:createPainterlyBuildingMRTMaterial(u),light:createObstructionLights(u)};
  cityTextures.billboards.forEach((map,i)=>{materials[i]=createBillboardMRTMaterial(u,map);});
  const bays=Array.from({length:3},()=>new T.Vector4());
  const ground=new T.Mesh(new T.PlaneGeometry(2100,2100).rotateX(-Math.PI/2),createCityBaseMRTMaterial(u,bays));
  ground.name='Yunjiang • Water & streets';scene.add(ground);
  let first=Infinity,bridge=Infinity;
  const a={},b={};
  function update(s,pos){
    ground.position.set(pos.x,GROUND-origin.y,pos.z);
    // Use actual track endpoints, not -world.z as a surrogate for arc length.
    const current=Math.round((s-120)/BRIDGE_PERIOD);
    if(bridge!==current){
      bridge=current;
      for(let i=0;i<bays.length;i++){
        const start=(bridge+i-1)*BRIDGE_PERIOD;
        sampleTrack(start+40,a);sampleTrack(start+200,b);
        bays[i].set(a.pos.x,a.pos.z,b.pos.x,b.pos.z);
      }
    }
    const lo=Math.floor(s/CITY_CHUNK)-1;
    if(first===lo)return;
    first=lo;
    for(let id=lo;id<lo+SLOTS;id++){
      const slot=mod(id,SLOTS);
      if(ring[slot]?.id===id)continue;
      if(ring[slot])release(ring[slot]);
      const chunk=ring[slot]=build(id,materials,origin);
      scene.add(chunk.root);fxScene.add(chunk.fx);
    }
  }
  function recenter(delta){
    // The viaduct has already advanced the shared origin.
    ground.position.sub(delta);
    for(const c of ring)if(c){c.root.position.sub(delta);c.fx.position.copy(c.root.position);}
  }
  function dispose(){
    for(const c of ring)if(c)release(c);
    ring.fill(null);
    for(const material of Object.values(materials))material.dispose();
    ground.removeFromParent();ground.geometry.dispose();ground.material.dispose();
  }
  return {update,recenter,dispose,getMetrics:()=>({activeChunks:ring.filter(Boolean).length})};
}
