import * as T from 'three';
import { cityPrintUV } from '../graphics/textures.js';
import { ROUTE_PERIOD,CHUNK_LENGTH,BRIDGE,TUNNEL,RAMP,QUAYSIDE,
  sampleTrack,sampleLowerCrossing,sampleUpperDeck,UPPER_END } from './trackMath.js';
import { createPainterlyBuildingMRTMaterial,createBillboardMRTMaterial,
  createCityBaseMRTMaterial,createObstructionLights } from '../graphics/mrtMaterials.js';

const CITY_CHUNK=2*CHUNK_LENGTH,SLOTS=10,GROUND=-32;
const OFFICE=0,HOME=1,STEEL=2,AMBER=3,ICE=4,CRYSTAL=5,GARDEN=6,LOUVER=7;
const CONCRETE=8;
const ends=[-1,1];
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
  position=[];normal=[];uv=[];meta=[];shade=[];phase=[];indices=[];
  // Shade = contact light, face-local UV, width in metres (0: continuous ring,
  // negative: unframed cap). Separate from the facade's metric texture coordinates.
  quad(a,b,c,d,uv,meta,span=0,lo=.74,hi=1,n0,n1){
    const i=this.position.length/3;
    this.position.push(...a,...b,...c,...d);
    this.indices.push(i,i+1,i+2,i,i+2,i+3);
    this.uv.push(...uv);
    if(!n0){
      const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
      const u=d[0]-a[0],v=d[1]-a[1],w=d[2]-a[2];
      const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u,len=Math.hypot(nx,ny,nz);
      if(!(len>0))throw new Error('Degenerate city face');
      n0=n1=[nx/len,ny/len,nz/len];
    }
    this.normal.push(...n0,...n1,...n1,...n0);
    if(meta){
      this.meta.push(...meta,...meta,...meta,...meta);
      this.shade.push(lo,0,0,span, lo,1,0,span, hi,1,1,span, hi,0,1,span);
    }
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
      ['uv',this.uv,2],['aMeta',this.meta,4],['aShade',this.shade,4],['aPhase',this.phase,1]]){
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
  const accent=tint<.47?AMBER:ICE;
  const capUV=points=>points.flatMap(p=>[p[0]-x0,p[2]-z0]);
  function box(x,y,z,width,height,depth,finish=STEEL,slope=0,tiltBase=false,yaw=0,loAO=.74,hiAO=1){
    const c=Math.cos(yaw),s=Math.sin(yaw),lo=[],hi=[];
    // Sills align with the first habitable floor; bridge glazing and enamel
    // signs start at their own lower rail. Office tiers share a single datum.
    const datum=finish===HOME||finish===CRYSTAL||finish===AMBER||finish===ICE?y:bottom;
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
        [0,lo[i][1]-datum,span,lo[j][1]-datum,span,hi[j][1]-datum,0,hi[i][1]-datum],
        meta,span,loAO,hiAO);
    }
    building.quad(...hi,capUV(hi),meta,-width,.95,.99);
    if(layer!==3&&y>GROUND){
      lo.reverse();
      building.quad(...lo,capUV(lo),meta,-width,.46,.52);
    }
  }
  // Consecutive tapered belts can share a rim without internal cap faces.
  function lathe(profile,x=0,z=0,count=16){
    const step=2*Math.PI/count;
    let last;
    for(let row=0;row<profile.length;row++){
      const [y,r,finish]=profile[row],ring=[],normals=[];
      const rise=row?y-profile[row-1][0]:0,delta=row?profile[row-1][1]-r:0;
      for(let i=0;i<count;i++){
        const c=Math.cos(step*i),s=-Math.sin(step*i);
        ring.push(point(x+r*c,y,z+r*s));
        normals.push([(rx*c-rz*s)*rise,delta,(rz*c+rx*s)*rise]);
      }
      if(last){
        meta[1]=finish;
        const v0=last[0][1]-bottom,v1=y-bottom,span=step*(r+profile[row-1][1])*.5;
        for(let i=0;i<count;i++){
          const j=(i+1)%count,a=i*span,b=a+span;
          const under=delta<-rise;
          building.quad(last[i],last[j],ring[j],ring[i],[a,v0,b,v0,b,v1,a,v1],
            meta,0,under?.45:.72,under?.57:1,normals[i],normals[j]);
        }
      }
      if(!row||row===profile.length-1){
        meta[1]=STEEL;
        const cap=row?ring:ring.slice().reverse();
        for(let i=1;i<count-1;i+=2){
          const face=[cap[0],cap[i],cap[i+1],cap[i+2]];
          building.quad(...face,capUV(face),meta,-.001,row?.96:.5,row?.96:.5);
        }
      }
      last=ring;
    }
  }
  // A sheared beam has vertical end cuts, so its joints land exactly on a shaft.
  function beam(x,y,z,X,Y,Z,thick=.32){
    const run=Math.hypot(X-x,Z-z);
    const slope=(Y-y)/run,cut=thick*Math.hypot(1,slope);
    box((x+X)*.5,(y+Y-cut)*.5,(z+Z)*.5,run,cut,thick,STEEL,slope,true,Math.atan2(z-Z,X-x));
  }
  function corners(x,y,z,a,b,t,size=.38){
    for(const i of ends)for(const j of ends)
      box(x+i*a*.5,y,z+j*b*.5,size,t,size,STEEL,0,false,0,.84);
  }
  function chiller(x,y,z,a=1.6,b=1.24){
    box(x,y,z,a,1.12,b,LOUVER);
    box(x,y+1.12,z,a+.12,.15,b+.12);
  }
  function antenna(x,y,z,t,aerial=false){
    box(x,y,z,.48,t*.37,.48);
    box(x,y+t*.37,z,.17,t*.63,.17);
    if(aerial)for(const k of [.72,.9])box(x,y+k*t,z,1.64,.1,.1);
    else beacon(x,y+t+.12,z);
  }
  function tank(x,y,z,r){
    for(const i of ends)box(x+i*r*.55,y,z,.16,.82,r*.86);
    lathe([[y+.8,r],[y+1.03,r*1.04,STEEL],[y+2.74,r,STEEL],
      [y+2.92,r*1.04,ICE],[y+3.4,r*.32,STEEL]],x,z,8);
  }
  function bridge(y,gap,breadth,alongZ){
    const member=(level,a,t,b,finish)=>box(0,level,0,alongZ?b:a,t,alongZ?a:b,finish);
    member(y,gap,3.65,breadth,CRYSTAL);
    for(const dy of [-.68,3.65])member(y+dy,gap,.68,breadth+.48,STEEL);
    member(y-.84,gap,.16,breadth*.38,accent);
    for(const i of ends)for(const j of ends){
      const a=i*gap*.5,b=j*breadth*.44;
      if(alongZ)beam(b,y-5,a,b,y-.54,a*.39,.58);
      else beam(a,y-4,b,a*.39,y-.54,b,.49);
    }
  }
  function balcony(x,y,z,length,sideWall=false){
    const a=sideWall?length:.89,b=sideWall?.89:length;
    box(x,y,z,a,.24,b,CONCRETE);
    box(x-(sideWall?0:.38),y+.24,z+(sideWall?side*.38:0),sideWall?a:.12,.87,sideWall?.12:b,STEEL,0,false,0,.65,.88);
    box(x-(sideWall?0:.38),y+1.12,z+(sideWall?side*.38:0),sideWall?a:.16,.09,sideWall?.16:b,accent);
  }
  const floorH=2.95+.25*(seed%1);
  if(bottom>GROUND&&kind!=='quay')box(0,GROUND,0,w*.89,bottom-GROUND,d*.89,CONCRETE);
  switch(kind){
    case 'frame':{
      const podium=bottom+h*.21,top=roof-10;
      box(0,bottom,0,w*.86,7,d*.9,CONCRETE,0,false,0,.69,.81);
      for(let k=-3;k<=3;k++)box(-w*.47,bottom,k*d*.148,.86,7,.84,CONCRETE);
      box(0,bottom+7,0,w,podium-bottom-9,d,OFFICE);
      box(0,podium-2,0,w*.97,2,d*.97,LOUVER);
      for(const i of ends){
        const z=i*d*.365,a=w*.82,b=d*.27;
        let y=podium;
        for(const level of [bottom+.43*h,bottom+.78*h,top]){
          box(0,y,z,a,level-y,b,CRYSTAL,0,false,0,.72,.85);
          if(level<top)box(0,level,z,a-.28,2.34,b-.24,LOUVER);
          y=level+2.34;
        }
        corners(0,podium,z,a,b,top-podium,.74);
        box(-a*.5-.04,podium,z-i*b*.36,.23,top-podium,.21,ICE);
        chiller(-.23*w,roof,z,2.9,2.15);
      }
      bridge(bottom+h*.65,d*.46,w*.58,true);
      box(0,top,0,w*.9,1,d+.24);
      box(0,top+1,0,w*.87,6.6,d,CRYSTAL);
      box(0,roof-2.4,0,w*.85,1.9,d-.24,LOUVER);
      box(0,roof-.5,0,w*.91,.5,d+.39,ICE);
      corners(0,top,0,w*.88,d,12.2,.68);
      box(.14*w,roof,0,w*.4,2.6,d*.57,CONCRETE);
      box(.14*w,roof+2.6,0,w*.27,2.3,d*.38,LOUVER);
      const x=.14*w,y=roof+4.9;
      for(const i of ends){
        beam(x,y,i*2.1,x,y+11,i*.28,.51);
        beam(x,y,i*2.1,x,y+5,-i*1.27,.31);
        beam(x,y+5,i*1.27,x,y+11,-i*.28,.27);
      }
      box(x,y+10.7,0,.52,7,.69);
      for(const dy of [11.2,17.9])beacon(x,y+dy,0);
      break;
    }
    case 'steps':{
      for(let k=0;k<4;k++){
        const z=(k-1.5)*d*.25,y=bottom+h*(1-k*.105),a=w*(.76+.075*k),b=d*.25;
        box(0,bottom,z,a,y-bottom,b,OFFICE);
        box(0,y-.56,z,a+.69,.56,b,k%2?CONCRETE:accent);
        box(-a*.5,y,z,.16,.91,b,CONCRETE);
        box(-a*.34,y,z,a*.2,1.08,b*.87,GARDEN);
        chiller(.26*a,y,z,a*.19,b*.53);
      }
      for(const i of ends)antenna(-w*.09,roof-(i>0?h*.105:0),d*(i*.125-.25),i>0?9:15);
      break;
    }
    case 'quay':{
      // Chamfer and sign share the same tangent, mirrored on the opposite bank.
      const rim=deck+5.3,span=Math.hypot(.88*w,.82*d),yaw=side*Math.atan2(.88*w,.82*d);
      const cx=-.06*w,cz=.09*d*side,c=Math.cos(yaw),s=Math.sin(yaw);
      const along=(a,b,y,t,length,height,finish)=>box(cx+a*c+b*s,y,cz-a*s+b*c,t,height,length,finish,0,false,yaw);
      const path=[[-.5,-.5],[-.5,-.32],[.38,.5],[.5,.5],[.5,-.5],[0,-.5]];
      if(side<0)path.reverse();
      const ring=y=>path.map(([a,b])=>point(a*w,y,side*b*d));
      const lo=ring(GROUND),hi=ring(rim);
      meta[1]=CONCRETE;
      for(let j=0;j<6;j++){
        const k=(j+1)%6,width=Math.hypot(lo[j][0]-lo[k][0],lo[j][2]-lo[k][2]);
        building.quad(lo[j],lo[k],hi[k],hi[j],[0,0,width,0,width,rim-GROUND,0,rim-GROUND],meta,width,.68,.84);
      }
      // Split across the chamfer, not along the three collinear back vertices.
      if(side>0)hi.unshift(hi.pop());
      for(const start of [0,3]){
        const face=[0,1,2,3].map(i=>hi[(start+i)%6]);
        building.quad(...face,capUV(face),meta,-.001,.94,.98);
      }
      for(let j=-3;j<=3;j++){
        along(-.18,j*span*.15,GROUND,.43,.51,rim-GROUND-.52,CONCRETE);
        along(-.14,j*span*.15,rim,.09,.09,1.05,STEEL);
      }
      along(-.17,0,rim-.66,.87,span,.66,CONCRETE);
      along(-.6,0,rim-.53,.06,span,.15,ICE);
      for(const dy of [.49,1.])along(-.14,0,rim+dy,.09,span*.91,.08,STEEL);
      box(-.23*w,rim,-side*.36*d,3.6,.85,1.5,GARDEN);
      const x=.226*w,z=-side*.235*d,a=.46*w,b=.44*d;
      const floors=Math.max(3,Math.round((roof-rim)/floorH)+1),top=rim+floors*floorH;
      box(x,rim,z,a,top-rim,b,HOME);
      corners(x,rim,z,a,b,top-rim,.27);
      for(let j=1;j<floors;j++){
        balcony(x-a*.5-.37,rim+j*floorH,z,b*.86);
        balcony(x,rim+j*floorH,z+side*(b*.5+.37),a*.88,true);
      }
      box(x+a*.5,rim,z,.46,top-rim,1.32,LOUVER);
      box(x+a*.5+.22,rim,z+.6,.18,top-rim,.22);
      box(x,top-.27,z,a+.77,.37,b+.77,CONCRETE);
      box(x,top+.1,z,a+.32,.55,b+.32,CONCRETE);
      box(x,top+.65,z,a+.45,.13,b+.45);
      box(x,top+.78,z,2.75,2.15,2.8,CONCRETE);
      for(const i of ends)chiller(x-2.27,top+.78,z+i*1.15,1.24,1.64);
      antenna(x,top+2.93,z,4.4,true);
      const width=span-1.02,height=width*.5;
      panel(cx-.51*c,cz+.51*s,lot.quayside?deck-10.8:rim-1.63-height,width,yaw);
      break;
    }
    case 'terrace':{
      const y=bottom+3.6;
      box(0,bottom,0,w*.92,3.6,d*.93,CRYSTAL);
      box(0,y,0,w,h-3.6,d,HOME);
      box(-.27,y-.4,0,w+.84,.41,d+.4,accent);
      corners(0,y,0,w,d,roof-y,.28);
      box(0,roof-.43,0,w+.54,.43,d+.54,CONCRETE);
      box(-.38*w,roof,0,w*.18,.89,d*.9,GARDEN);
      box(.17*w,roof,-.16*d,w*.43,2.21,d*.44,CONCRETE);
      chiller(-.13*w,roof,-.25*d);
      tank(.17*w,roof,.27*d,1.06);
      antenna(.27*w,roof+2.21,-.25*d,4.3,true);
      break;
    }
    case 'horizon':{
      // Keep the infill stream stable: the former inset variant consumed one extra roll.
      const roll=rng(),lean=roll<.47?.25+.33*rng():.41;
      const tier=(a,b,width,depth,style=OFFICE,slope=0)=>box(0,bottom+a*h,0,w*width,(b-a)*h,d*depth,style,slope);
      if(roll<.2){
        tier(0,.73,1,1);tier(.73,.91,.79,.82);tier(.91,1,.54,.56,CRYSTAL);tier(1,1.14,.025,.025,STEEL);
      }else if(roll<.4){
        tier(0,.77,1,1);tier(.77,.8,.95,.95,LOUVER);tier(.8,1,1,1,CRYSTAL,side*lean);
      }else if(roll<.6){
        tier(0,.77,1,1);
        for(const i of ends)box(0,bottom+.77*h,i*.32*d,w*.91,h*(.23+i*.04),d*.36,CRYSTAL);
        tier(.89,.92,.77,.29,STEEL);
      }else if(roll<.8){
        tier(0,.66,1,1);tier(.66,.7,.97,.97,LOUVER);
        lathe([[bottom+.7*h,.48*Math.min(w,d)],[roof,.95,CRYSTAL]],0,0,8);
      }else{
        tier(0,1,1,1);tier(1,1.05,.42,.55,LOUVER);
        box(-.34*w,roof,0,.18*w,1.87,.37*d,STEEL);
        for(const i of ends)box(0,roof+.05*h,i*.2*d,.29,6+i*2,.3);
      }
      break;
    }
    case 'setback':{
      let y=bottom;
      for(let k=0;k<3;k++){
        const top=bottom+h*[.54,.81,1][k],a=w*(1-.21*k),b=d*(1-.205*k);
        box(0,y,0,a,top-y-1.56,b,OFFICE);
        corners(0,y,0,a,b,top-y+(k===2?3:0),.57);
        box(0,top-1.56,0,a-.26,1.22,b-.26,LOUVER);
        box(0,top-.34,0,a+.43,.34,b+.43,k===2?accent:CONCRETE);
        if(k<2){
          box(-a*.5+.63,top,0,1.07,.81,b*.76,GARDEN);
          chiller(a*.5-.59,top,0,1,b*.3);
        }
        y=top;
      }
      for(const i of ends){
        box(i*w*.29,roof+1.55,0,.21,.26,d*.59,accent);
        box(0,roof+1.55,i*d*.295,w*.58,.26,.21,accent);
        antenna(0,roof+2.64,i*d*.14,9+i*2);
      }
      box(0,roof,0,w*.39,2.64,d*.42,CONCRETE);
      break;
    }
    case 'crown':{
      const slope=(.71+.28*rng())*side,cut=w*Math.abs(slope),shaft=h-cut-2.3;
      let y=bottom;
      for(const level of (h>69?[.41,.75,1]:[.62,1])){
        const top=bottom+shaft*level;
        box(0,y,0,w,top-y,d,OFFICE);
        if(level<1){
          box(0,top,0,w-.24,1.81,d-.24,LOUVER);
          box(0,top+1.81,0,w+.47,.33,d+.47,accent);
        }
        y=top+2.14;
      }
      box(0,bottom+shaft,0,w,cut*.5+2.3,d,CRYSTAL,slope);
      const mid=roof-cut*.5;
      for(const i of ends){
        box(i*w*.5,bottom,0,.54,mid-bottom+i*w*.5*slope,d*.16);
        box(i*w*.5,mid+i*w*.5*slope-.2,0,.51,.56,d+.47);
        box(0,bottom,i*d*.5,.53,mid-bottom,.36);
      }
      for(let j=-2;j<=2;j++)box(0,mid-.18,j*d*.25,w+.31,.51,.38,STEEL,slope,true);
      antenna(side*w*.48,roof-.52,0,9);
      break;
    }
    case 'twins':{
      for(const i of ends){
        const x=i*w*.34,t=h*(i<0?.91:1),y=bottom+t,a=w*.32;
        box(x,bottom,0,a,t*.53,d,OFFICE);
        box(x,bottom+t*.53,0,a-.22,2,d-.22,LOUVER);
        box(x,bottom+t*.53+2,0,a,t*.47-2,d,OFFICE);
        corners(x,bottom,0,a,d,t+.74,.52);
        box(x,y-.56,0,a+.51,.56,d+.59,accent);
        box(x,y,0,a*.8,1.79,d*.58,CONCRETE);
        box(x,y+1.79,0,a*.52,1.42,d*.38,LOUVER);
        chiller(x,y,d*.39);
        beacon(x,y+3.5,0);
      }
      bridge(bottom+h*.67,w*.36,d*.45,false);
      break;
    }
    case 'round':{
      const r=Math.min(w,d)*.5,neck=r*.69;
      lathe([[bottom,neck],[roof-15,neck,OFFICE],[roof-12,r*.95,STEEL],
        [roof-10.5,r*.95,LOUVER],[roof-10,r,accent],[roof-5.5,r,CRYSTAL],
        [roof-5,r,STEEL],[roof-4.6,r,accent],[roof-4,r*.51,STEEL],[roof-1,r*.51,LOUVER]]);
      for(let j=0;j<6;j++){
        const c=Math.cos(j*Math.PI/3),s=Math.sin(j*Math.PI/3);
        box(c*neck,bottom,s*neck,.52,h-14.6,.52);
        beam(c*neck,roof-18,s*neck,c*r*.96,roof-12,s*r*.96,.81);
      }
      antenna(0,roof-1,0,11);
      break;
    }
    case 'museum':{
      const a=bottom+h*.29,b=bottom+h*.53,c=bottom+h*.79;
      box(.08*w,bottom,0,.78*w,a-bottom,d*.81,CONCRETE);
      box(-.06*w,a,0,.79*w,b-a,d*.85,CRYSTAL,0,false,0,.71,.84);
      box(0,b,0,w,(c-b)*.24,d,CONCRETE);
      box(0,b+(c-b)*.24,0,w*.97,(c-b)*.55,d*.96,CRYSTAL);
      box(0,c-(c-b)*.21,0,w,(c-b)*.21,d,CONCRETE);
      for(const i of ends)beam(-.29*w,a-3.7,i*d*.32,-.45*w,a,i*d*.32,.68);
      for(let j=-4;j<=4;j++)box(-w*.5,b,j*d*.1,.57,c-b,.17);
      box(w*.10,c,d*.09,w*.74,roof-c,d*.78,OFFICE);
      box(w*.10,roof-.48,d*.09,w*.8,.5,d*.81,CONCRETE);
      box(w*.26,roof,0,w*.27,2.68,d*.34,CONCRETE);
      for(let j=0;j<4;j++)box(-w*.15,roof,d*(j*.18-.19),w*.2,.79+.82*rng(),d*.16,GARDEN);
      break;
    }
    case 'residential':{
      box(0,bottom,0,w,h,d,HOME,0,false,0,.73,.91);
      corners(0,bottom,0,w,d,h+.59,.47);
      box(-.5*w,bottom,0,.28,h,d*.19,OFFICE,0,false,0,.69,.82);
      for(const j of ends)box(-w*.5,bottom,j*d*.11,1.26,h+.49,.37,CONCRETE);
      box(.5*w,bottom,0,.67,h,1.46,CONCRETE);
      for(let j=1;j*2*floorH<h-1;j++){
        const z=(j%2?1:-1)*d*.304;
        balcony(-w*.5-.37,bottom+j*2*floorH,z,d*.35);
      }
      box(0,roof,0,w+.67,.57,d+.62,CONCRETE);
      box(.14*w,roof+.57,0,w*.41,2.67,d*.47,CONCRETE);
      for(const i of ends)tank(-w*.23,roof+.57,i*d*.24,1.18);
      antenna(.14*w,roof+3.24,0,7,true);
      break;
    }
    case 'spire':{
      const r=Math.min(w,d)*.5,y=bottom+h*.68,g=bottom+h*.4;
      lathe([[bottom,r*.57],[bottom+h*.22,r*.3,STEEL],[g-5,r*.24,STEEL],
        [g-3,r*.68,STEEL],[g-2,r*.69,LOUVER],[g+2,r*.7,CRYSTAL],[g+2.6,r*.68,accent],
        [g+4,r*.23,STEEL],[y-6,r*.21,STEEL],[y-4,r*.73,STEEL],[y-2.6,r*.91,LOUVER],
        [y-2,r,AMBER],[y+2,r,CRYSTAL],[y+4.7,r*.74,CRYSTAL],[y+5.4,r*.53,ICE],
        [y+6,r*.28,STEEL],[roof-14,r*.082,STEEL]]);
      for(const i of ends)for(const j of ends){
        beam(i*.64*r,bottom,j*.64*r,i*.21*r,bottom+h*.22,j*.21*r,1.22);
        box(i*.16*r,g+4,j*.16*r,.32,y-g-10,.32);
      }
      box(0,roof-14,0,.51,14,.51);
      for(const dy of [0,7]){
        box(0,roof-dy-.42,0,.84,.44,.84);
        beacon(0,roof-dy+.25,0);
      }
      break;
    }
  }
  if((layer<2||layer===4)&&['residential','terrace','setback','steps','museum'].includes(kind)&&seed%1<.35){
    const x=-w*.5-.59,z=(kind==='steps'?1:-1)*d*.42,t=Math.min(6+8*tint,h*.57);
    const y=bottom+Math.min(h*.36,17);
    for(const f of [.12,.88])box(x+1,y+f*t,z,1.99,.23,.23);
    box(x,y,z,.39,t,1.36);
    box(x,y+.15,z,.42,t-.3,1.23,accent);
  }
  function panel(x,z,y,width,yaw){
    const c=Math.cos(yaw),s=Math.sin(yaw),height=width*.5;
    box(x,y-.15,z,.38,height+.3,width+.27,STEEL,0,false,yaw);
    for(let i=-1;i<=1;i++){
      const a=x+width*i*.34*s,b=z+width*i*.34*c;
      box(a-.24*c,y+height+.14,b+.24*s,.84,.13,.14,STEEL,0,false,yaw);
      box(a-.61*c,y+height+.02,b+.61*s,.24,.15,.56,accent,0,false,yaw);
    }
    const corner=(a,b)=>point(x-.225*c+width*a*s,y+b*height,z+.225*s+width*a*c);
    batch('panel').quad(corner(-.5,0),corner(.5,0),corner(.5,1),corner(-.5,1),cityPrintUV[print]);
  }
  if(print==null||kind==='quay')return;
  const width=Math.min(14,d*.86),yaw=side*.52,x=-w*.10;
  const mount=kind==='residential'?4.34:3.02;
  for(const j of ends){
    box(x+j*width*.31*Math.sin(yaw),roof-.23*h,j*width*.31*Math.cos(yaw),.27,.23*h+mount+.06,.27);
  }
  panel(x,0,roof+mount,width,yaw);
}

const skyline=['setback','crown','twins','round','residential','museum','steps'];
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
    if(key==='building')mesh.layers.enable(2);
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
