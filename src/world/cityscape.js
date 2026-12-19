import * as T from 'three';
import { cityPrintUV } from '../graphics/textures.js';
import { ROUTE_PERIOD,CHUNK_LENGTH,BRIDGE,TUNNEL,RAMP,QUAYSIDE,
  sampleTrack,sampleLowerCrossing,sampleUpperDeck,UPPER_END } from './trackMath.js';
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
// and haze differ. All murals in a chunk share one atlas draw.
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
  const road=[],crossings=[],bays=[],arms=[],frame={};
  for(let s=start-160;s<=start+CITY_CHUNK+160;s+=2){
    const {pos,zone}=sampleTrack(s,frame);
    // Each protected envelope includes both end stations, even at a theme change.
    const phase=mod(s,ROUTE_PERIOD);
    const radius=zone==='cableBridge'||phase===BRIDGE.end?56:zone==='bayTunnel'||phase===TUNNEL.end?26:
      zone==='spiralRamp'||phase===RAMP.end?44:20.2;
    road.push({x:pos.x,z:pos.z,radius});
  }
  // The shader's river follows a chord, not the curved road centreline. Include
  // the wave excursions at both ends and a dry margin along the banks.
  const firstBay=Math.floor(start/ROUTE_PERIOD);
  for(let i=firstBay-1;i<=firstBay+1;i++){
    const cycle=i*ROUTE_PERIOD;
    const a=sampleTrack(cycle+BRIDGE.start).pos,b=sampleTrack(cycle+BRIDGE.end,frame).pos;
    const length=Math.hypot(b.x-a.x,b.z-a.z);
    bays.push({x:(a.x+b.x)*.5,z:(a.z+b.z)*.5,nx:(b.x-a.x)/length,nz:(b.z-a.z)/length,half:length*.5+17});
    const {pos:p,across}=sampleLowerCrossing(cycle,frame);
    crossings.push({x:p.x,z:p.z,nx:across.z,nz:-across.x});
    const mid=cycle+RAMP.center;
    if(Math.abs(mid-start-CITY_CHUNK/2)<540){
      for(const side of [-1,1])for(let t=80;t<=UPPER_END;t+=4){
        const {pos}=sampleUpperDeck(mid,side*t,frame);
        arms.push({x:pos.x,z:pos.z});
      }
    }
  }
  return {road,crossings,bays,arms,frame};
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
       Math.abs(dx*p.nz-dz*p.nx)<59+halfW*b+halfD*a)return null;
  }
  for(const p of streets.crossings){
    const span=halfW*Math.abs(rx*p.nx+rz*p.nz)+halfD*Math.abs(rx*p.nz-rz*p.nx);
    if(Math.abs((x-p.x)*p.nx+(z-p.z)*p.nz)<span+5.7)return null;
  }
  // A swept 7.45 m half-deck plus 2 m between samples and a margin for piers.
  for(const p of streets.arms){
    const dx=p.x-x,dz=p.z-z;
    if(Math.abs(dx*rx+dz*rz)<halfW+10 && Math.abs(dz*rx-dx*rz)<halfD+10)return null;
  }
  return {x,z,rx,rz,deck:pos.y,side};
}

const square=[0,0,1,0,1,1,0,1];
function construct(batch,base,lot,kind,layer,w,d,h,print,rng){
  const {rx,rz,deck,side}=lot,x0=lot.x-base.x,z0=lot.z-base.z;
  const bottom=layer===0?deck-11:layer===1?-24:GROUND;
  const roof=bottom+h,seed=rng()*350,tint=rng(),building=batch('building');
  // Integer part: neighbourhood palette. Fraction: pigment of this building.
  const meta=[(lot.district??0)+tint*.999,OFFICE,seed,[.018,.052,.16,.44,.045][layer]];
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
  if(bottom>GROUND&&kind!=='quay')box(0,GROUND,0,w*.89,bottom-GROUND,d*.89);
  switch(kind){
    case 'frame':{
      // The opening runs across the lot, so the river is visible through it from the road.
      const podium=h*.21,link=bottom+h*.68;
      box(0,bottom,0,w,podium,d,OFFICE);
      for(const end of [-1,1]){
        const z=end*d*.365;
        box(0,bottom+podium,z,w*.82,h-podium,d*.27,CRYSTAL);
        box(-.37*w,bottom+podium,z-end*d*.131,.65,h-podium,.46,ICE);
        box(.14*w,roof,z,w*.4,end<0?2:5,d*.14);
      }
      box(0,link,0,w*.59,4.5,d*.47,OFFICE);
      box(0,link-.65,0,w*.63,.65,d*.49,AMBER);
      box(0,roof-7,0,w*.9,7,d+.3,OFFICE);
      box(0,roof-1.45,0,w*.91,.71,d+.46,ICE);
      box(.14*w,roof+5,d*.365,.35,11,.35);beacon(.14*w,roof+16.2,d*.365);
      break;
    }
    case 'steps':{
      for(let k=0;k<4;k++){
        const z=(k-1.5)*d*.25,top=h*(1-k*.105);
        box(0,bottom,z,w*(.76+.075*k),top,d*.25,OFFICE);
        box(0,bottom+top-.88,z,w*(.79+.075*k),.9,d*.25,k%2?ICE:AMBER);
      }
      for(const end of [-1,1]){
        const x=end*w*.19,length=end>0?14:8;
        box(x,roof,-.375*d,1.12,2.9,1.12);
        box(x,roof+2.9,-.375*d,.32,length,.32);beacon(x,roof+length+3.1,-.375*d);
      }
      break;
    }
    case 'quay':{
      // Chamfer towards approaching traffic. Everything including the fascia stays
      // inside plot()'s reserved rectangle. The left bank reverses the corner order.
      const rim=deck+5.3;
      const path=[[0,-.5],[-.5,-.5],[-.5,-.32],[.38,.5],[.5,.5],[.5,-.5]];
      if(side<0)path.push(...path.splice(1).reverse());
      const ring=y=>path.map(([a,b])=>point(a*w,y,side*b*d));
      const lo=ring(GROUND),hi=ring(rim);
      meta[1]=STEEL;
      for(let j=0;j<6;j++){
        const k=(j+1)%6;
        building.quad(lo[j],lo[k],hi[k],hi[j],square,meta);
      }
      building.quad(hi[0],hi[1],hi[2],hi[3],square,meta);
      building.quad(hi[3],hi[4],hi[5],hi[0],square,meta);
      box(.226*w,rim,-side*.235*d,w*.46,roof-rim,d*.44,HOME);
      box(.226*w,roof,-side*.235*d,w*.49,.44,d*.47);
      box(.26*w,roof+.44,-side*.26*d,w*.22,1.4,d*.27);
      const span=Math.hypot(.88*w,.82*d),yaw=side*Math.atan2(.88*w,.82*d);
      const cx=-.06*w,cz=.09*d*side;
      box(cx,rim-.52,cz,.72,.55,span+.1,ICE,0,false,yaw);
      box(cx,rim-1.15,cz,.65,.63,span,CRYSTAL,0,false,yaw);
      const width=span-.48,height=width*.5;
      const y=lot.quayside?deck-10.8:rim-1.63-height;
      panel(cx,cz,y,width,yaw);
      break;
    }
    case 'terrace':{
      box(0,bottom,0,w,h*.61,d,HOME);
      box(.11*w,bottom+h*.61,0,w*.68,h*.39,d*.8,OFFICE);
      box(-.36*w,bottom+h*.61,0,w*.16,.8,d*.69,GARDEN);
      if(seed%3<1.4){
        // Water tank, raised shoulder, two steel hoops and a short aerial.
        const r=Math.min(w,d)*.146;
        lathe([[roof,r*.69],[roof+.66,r*.69,STEEL],[roof+.97,r,AMBER],
          [roof+2.94,r,STEEL],[roof+3.14,r,ICE],[roof+3.65,r*.28,STEEL]]);
        box(.37*w,roof,-.29*d,.17,6,.17);
        box(.37*w,roof+5,-.29*d,1.64,.12,.12);
      }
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
  function panel(x,z,y,width,yaw){
    const c=Math.cos(yaw),s=Math.sin(yaw),height=width*.5;
    box(x,y-.15,z,.38,height+.3,width+.27,STEEL,0,false,yaw);
    const corner=(a,b)=>point(x-.225*c+width*a*s,y+b*height,z+.225*s+width*a*c);
    batch('panel').quad(corner(-.5,0),corner(.5,0),corner(.5,1),corner(-.5,1),cityPrintUV[print]);
  }
  if(print==null||kind==='quay')return;
  const width=Math.min(14,d*.86),yaw=side*.52,x=-w*.10;
  for(const j of [-1,1]){
    box(x+j*width*.31*Math.sin(yaw),roof-.23*h,j*width*.31*Math.cos(yaw),.27,.23*h+1.66,.27);
  }
  panel(x,0,roof+1.6,width,yaw);
}

const skyline=['setback','crown','twins','round','residential','frame','steps'];
function build(id,materials,origin){
  const start=id*CITY_CHUNK,streets=streetMap(start);
  const base=sampleTrack(start).pos,root=new T.Group(),fx=new T.Group(),batches=new Map();
  base.y=0;root.position.copy(base).sub(origin);fx.position.copy(root.position);
  root.name=`City ${id}`;fx.name=`City FX ${id}`;
  function batch(key){
    if(!batches.has(key))batches.set(key,new Batch());
    return batches.get(key);
  }
  // Lot streams are independent: rejecting a corner plot cannot reshuffle the skyline.
  const district=mod(Math.floor(id/2),4);
  const frontage=[];
  for(const side of [-1,1]){
    for(let layer=0;layer<3;layer++){
      const near=layer===0,far=layer===2;
      for(let j=0;j<2;j++){
        const slot=id*4+j*2+(side>0?1:0),rng=randomStream(slot*3+layer);
        const s=start+(j+.5)*CHUNK_LENGTH,quayside=near&&mod(s,ROUTE_PERIOD)===QUAYSIDE&&side===1;
        const quay=near&&(quayside||mod(slot,3)!==district%3);
        const hero=far&&mod(id+side,5)===0&&j===1;
        const kind=quay?'quay':near?(rng()<.55?'museum':'residential'):
          hero?(mod(id,2)?'frame':'spire'):skyline[Math.floor(rng()*skyline.length)];
        const w=quay?13.6:near?10+rng()*3:kind==='twins'?19+rng()*3:kind==='residential'?11+rng()*3:
          far?17+rng()*6:13+rng()*5;
        const d=quay?15:near?15+rng()*5:kind==='twins'?11+rng()*3:kind==='frame'?21+rng()*4:14+rng()*6;
        const h=hero?136+47*rng():near?20+14*rng():far?65+80*rng():42+63*rng();
        // Keep the middle row's padded inner edge beyond the quay (32 m + 7.8 m).
        const offset=near?26+4*rng():far?94+30*rng():Math.max(41+w*.5,48+17*rng());
        const shift=quayside?-1:(far?2:4)*(rng()-.5)*2;
        const lot=plot(streets,s+shift,side,offset,layer,w,d)||
          plot(streets,s-Math.sign(shift)*(far?3:5),side,offset,layer,w,d);
        if(!lot||(!quay&&!far&&rng()<.14))continue;
        frontage.push({lot,w,d});
        lot.quayside=quayside;
        lot.district=mod(district+(side<0?1:0),4);
        let print=null;
        // Keep the low waterfront mural on the same approach as the crossing.
        if(quay)print=quayside?mod(Math.floor(s/ROUTE_PERIOD),6):mod(slot+Math.floor(id/7),6);
        else if(near||layer===1&&kind==='residential'&&rng()<.45)print=6+mod(slot*3+layer*2+id,8);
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
      if(!lot)continue;
      // An infill sits midway between the two rows of this block. Reject it if
      // either neighbour projects onto its footprint, including ledges and signs.
      const crowded=frontage.some(({lot:p,w:pw,d:pd})=>{
        const dx=p.x-lot.x,dz=p.z-lot.z;
        const a=Math.abs(lot.rx*p.rx+lot.rz*p.rz),b=Math.abs(lot.rx*p.rz-lot.rz*p.rx);
        return Math.abs(dx*lot.rx+dz*lot.rz)<w*.5+1+a*(pw*.5+1)+b*(pd*.5+.8)&&
          Math.abs(dz*lot.rx-dx*lot.rz)<d*.5+.8+b*(pw*.5+1)+a*(pd*.5+.8);
      });
      if(crowded)continue;
      lot.district=mod(district+(side<0?1:0),4);
      construct(batch,base,lot,'terrace',4,w,d,12+fill()*13,null,fill);
    }
    // Alternate radii even across chunk boundaries to leave sky between silhouettes.
    for(let j=0;j<3;j++){
      const outer=mod(id+j,2)!==0;
      const offset=(outer?202:151)+18*fill();
      const s=start+(j+.5)*CITY_CHUNK/3;
      // Inside bends compress along-road spacing most in the outer row.
      const w=15+fill()*8,d=13+fill()*(outer?4:6),h=51+fill()*51;
      const lot=plot(streets,s,side,offset,3,w,d);
      if(!lot)continue;
      lot.district=mod(district+(side<0?1:0),4);
      construct(batch,base,lot,'horizon',3,w,d,h,null,fill);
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
  materials.panel=createBillboardMRTMaterial(u,cityTextures.billboards[0]);
  const bays=Array.from({length:3},()=>new T.Vector4());
  const ground=new T.Mesh(new T.PlaneGeometry(2100,2100).rotateX(-Math.PI/2),createCityBaseMRTMaterial(u,bays));
  ground.name='Yunjiang • Water & streets';scene.add(ground);
  let first=Infinity,bridge=Infinity;
  const a={},b={};
  function update(s,pos){
    ground.position.set(pos.x,GROUND-origin.y,pos.z);
    // Use actual track endpoints, not -world.z as a surrogate for arc length.
    const current=Math.round((s-BRIDGE.center)/ROUTE_PERIOD);
    if(bridge!==current){
      bridge=current;
      for(let i=0;i<bays.length;i++){
        const start=(bridge+i-1)*ROUTE_PERIOD;
        sampleTrack(start+BRIDGE.start,a);sampleTrack(start+BRIDGE.end,b);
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
