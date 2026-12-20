import * as T from 'three';
import { CHUNK_LENGTH as L, ROUTE_PERIOD, sampleTrack, roadCrown, getSectionTheme,
  ROUTE_CHUNKS, BRIDGE, TUNNEL, RAMP, LOWER_CROSSING, sampleLowerCrossing, sampleUpperDeck, UPPER_END } from './trackMath.js';
import { createViaductStructureMRTMaterial,createViaductDeckMRTMaterial,createBarrierGlass,createMarkerMaterial,
  createSignMRTMaterial,createLowerTrafficMaterial,createLampHalo } from '../graphics/mrtMaterials.js';

const mod=(x,n)=>(x%n+n)%n, V=(x,y,z)=>new T.Vector3(x,y,z);
const upperChunk=RAMP.center/L,lowerChunk=Math.floor(LOWER_CROSSING/L);
const galleryFirst=TUNNEL.first+1,galleryLast=TUNNEL.last-1;
const STEPS=16, WIDTHS=[-7.2,-3.6,0,3.6,7.2], SLOTS=15;
const amber=[1.8,.93,.32],pearl=[1.42,1.58,1.48],jade=[.20,1.05,.76],red=[2.6,.032,.018];
const cyan=[.045,1.47,2.25],ice=[.79,1.7,1.94],ocean=[.025,.63,.98];
// Integral chunk origins and a shared 2^-17 metre lattice make the two Float32
// encodings of every common cut identical in world space (including the vault).
const snap=x=>Math.round(x*131072)/131072;

// Each batch is a chunk-local vertex buffer, not a hierarchy of individual bolts/posts.
class Batch{
  p=[]; n=[]; uv=[]; c=[]; index=[];
  // A different UV island, but the same steel buffers, shadow mesh and draw.
  finish(offset){return Object.assign(Object.create(this),{offset});}
  offset=0;
  vertex(v,n,u=0,w=0,color){
    this.p.push(snap(v.x),snap(v.y),snap(v.z));this.n.push(n.x,n.y,n.z);this.uv.push(u+this.offset,w);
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
// Four facets per half-vault. Expand the haunches sideways and the crown
// upwards; the same sections define both the shell and the bevelled end rings.
const vault=[[0,7.84],[2.62,7.62],[5.12,7.24],[7.68,6.68],[8.62,4.3],[8.62,1.9],[8.86,-.62]];
function archPoint(i,side,r){
  const [x,y]=vault[i],angle=Math.min(i,4)*Math.PI/8;
  return [side*(x+r*Math.sin(angle)),y+r*Math.cos(angle)];
}
function jetFan(side,batch,point,beam){
  const x=side*1.56;
  const rim=(d,r,a)=>point(d,x+r*Math.cos(a),7+r*Math.sin(a));
  for(const d of [19,21])beam('graphite',[d,x,7.4],[d,x,7.77],.19,.32);
  for(let i=0;i<16;i++){
    const a=i*Math.PI/8,b=(i+1)*Math.PI/8;
    function band(name,d,r,e,s,color){
      batch(name).quad(rim(d,r,a),rim(d,r,b),rim(e,s,b),rim(e,s,a),undefined,color);
    }
    band('alloy',18.5,.47,21.5,.47);
    band('graphite',18.48,.39,21.52,.39);
    for(const end of [-1,1]){
      const d=20+end*1.52;
      band('alloy',d,.39,d,.49);
      band('marker',d,.49,d-end*.16,.49,cyan);
      if(!(i%2))batch('alloy').quad(rim(d,.08,a),rim(d,.08,b),rim(d-end*.12,.39,b+.5),rim(d-end*.12,.39,a+.5));
    }
    band('graphite',20,.4,20,0);
  }
  beam('graphite',[18.4,x,7],[21.6,x,7],.18,.18);
}
function portalRing(d,side,batch,beam,point){
  const sign=d===0?-1:1;
  // A thick return, bevel and projecting luminous lip, on BOTH faces.
  const cuts=[[-1.2,.84],[-.85,1.65],[.86,1.65],[1.38,1.13],[1.38,.12],[.92,-.17],[-.8,-.17]];
  const at=(i,[z,r])=>point(d+sign*z,...archPoint(i,side,r));
  for(let i=1;i<vault.length;i++){
    for(let j=1;j<cuts.length;j++){
      const a=cuts[j-1],b=cuts[j];
      batch('concrete').quad(at(i-1,a),at(i,a),at(i,b),at(i-1,b));
    }
    for(const face of [-1,1]){
      const z=d+face*1.43;
      beam('graphite',[z,...archPoint(i-1,side,.5)],[z,...archPoint(i,side,.5)],.24,.78);
      beam('marker',[z+face*.14,...archPoint(i-1,side,.32)],[z+face*.14,...archPoint(i,side,.32)],.08,.18,cyan);
      const a=at(i-1,[1.62,.69]),b=at(i,[1.62,.69]);
      if(face===sign)for(let j=0;j<3;j++){
        const p=a.clone().lerp(b,(j+.15)/3),q=a.clone().lerp(b,(j+.74)/3);
        const tip=at(i-1,[1.62,.9]).lerp(at(i,[1.62,.9]),(j+.45)/3);
        strut(batch('marker'),p,tip,.12,.13,j%2?cyan:amber);
        strut(batch('marker'),tip,q,.12,.13,j%2?cyan:amber);
      }
    }
  }
  // Walkway splayed into the approaching parapet, with an inset hazard rail.
  const end=d+sign*6;
  beam('concrete',[d,side*9.1,-.2],[end,side*8.48,-.2],1.72,.75);
  beam('concrete',[d,side*10,2.8],[end,side*9.27,.38],.74,.87);
  beam('marker',[d,side*9.63,2.98],[end,side*8.91,.56],.12,.11,amber);
  if(side<0)return;
  beam('concrete',[d,-5.65,9.18],[d,5.65,9.18],2.94,1.94);
  beam('graphite',[d,-5.28,9.24],[d,5.28,9.24],3.12,1.28);
  for(let row=0;row<5;row++){
    const h=8.76+row*.24;
    beam('alloy',[d,-5.21,h],[d,5.21,h],3.31,.09);
  }
  for(let x=-5;x<=5;x+=2)beam('graphite',[d,x,8.57],[d,x,9.91],.15,3.38);
  beam('marker',[d,-5.56,10.19],[d,5.56,10.19],2.94,.12,cyan);
}
function bayTunnel(phase,batch,point,beam,profile){
  const gallery=phase>=galleryFirst&&phase<=galleryLast;
  for(const side of [-1,1]){
    for(const skin of [0,.9]){
      const row=vault.map((_,i)=>archPoint(i,side,skin));
      // Cut all the way through both skins; the panes look into the bay,
      // not at the back of an opaque wall.
      profile('concrete',row.slice(0,5));
      profile('concrete',row.slice(gallery?5:4));
    }
    const line=(name,pts,color)=>profile(name,pts.map(([x,y])=>[x*side,y]),color);
    line('concrete',[[7.54,.17],[8.82,.17],[9.76,-.62],[9.76,-2.5],[7.58,-3.65],[7.58,-45]]);
    line('concrete',[[7.54,.17],[7.54,-.49],[4,-2.26],[0,-2.26]]);
    line('graphite',[[7.66,.17],[7.66,.72],[8.1,1.14],[8.1,1.49],[8.61,1.9]]);
    line('alloy',[[7.64,.36],[7.64,.53],[7.67,.61]]);
    if(gallery){
      if(phase===galleryFirst||phase===galleryLast){
        const d=phase===galleryFirst?0:L;
        beam('graphite',[d,side*9.06,1.85],[d,side*9.06,4.36],1.08,.28);
      }
      for(const y of [1.9,4.3]){
        line('graphite',[[8.54,y],[9.54,y]]);
        line('marker',[[8.53,y-.062],[8.53,y+.062]],ocean);
      }
      for(let d=0;d<L;d+=8){
        const pane=(e,h)=>point(e,side*9.12,h);
        batch('glass').quad(pane(d,1.9),pane(d,4.3),pane(d+8,4.3),pane(d+8,1.9),[0,2,0,3,1,3,1,2]);
        for(const e of [d,d+4])beam('alloy',[e,side*8.98,1.85],[e,side*8.98,4.36],.16,.94);
      }
    }
    // Seabed caissons, walkway chevrons, suspended light troughs and acoustic ribs.
    for(let d=0;d<L;d+=8){
      beam('concrete',[d+4,side*6,-45],[d+4,side*6,-1.8],5.3,4.65);
      beam('alloy',[d+4,side*4.9,6.61],[d+4,side*4.9,7.32],.18);
      beam('graphite',[d,side*4.9,6.71],[d+8,side*4.9,6.71],.53,.25);
      beam('marker',[d+.33,side*4.9,6.54],[d+7.67,side*4.9,6.54],.32,.115,d%16?ice:cyan);
      const glow=point(d+4,side*4.9,6.43);
      batch('halo').quad(glow,glow,glow,glow);
      beam('marker',[d+.23,side*8.04,1.25],[d+4.52,side*8.04,1.25],.105,.145,jade);
      for(let j=0;j<3;j++)for(const dy of [-.25,.25]){
        const z=d+4.77+j*.93;
        beam('marker',[z,side*8.02,1.25+dy],[z+.63,side*8.02,1.25],.115,.105,j===1?jade:amber);
      }
      for(let i=1;i<=5;i++){
        beam('graphite',[d,...archPoint(i-1,side,-.1)],[d,...archPoint(i,side,-.1)],.37,.34);
        if(i===3||i===4)beam('marker',[d,...archPoint(i-1,side,-.3)],[d,...archPoint(i,side,-.3)],.17,.085,d%16?amber:ocean);
      }
    }
    jetFan(side,batch,point,beam);
    if(!gallery)portalRing(phase===TUNNEL.first?0:L,side,batch,beam,point);
  }
}

// Loft shared cuts rather than placing overlapping oriented boxes on bends.
function edge(cut,x,h){return cut.pos.clone().addScaledVector(cut.right,x).addScaledVector(cut.up,h);}
function girder(batch,a,b,w,depth,ribbon){
  const upper=!ribbon;
  function face(name,x,h,y,k,color,lo=0,hi=1){
    batch(name).quad(edge(a,x,h),edge(a,y,k),edge(b,y,k),edge(b,x,h),[lo,a.s,hi,a.s,hi,b.s,lo,b.s],color);
  }
  face('concrete',-w,0,w,0);
  face('concrete',w*.78,-depth,-w*.78,-depth);
  face('traffic',.26-w,.025,w-.26,.025,null,0,upper?1:.499);
  for(const side of [-1,1]){
    const x=w*side,light=ribbon||(side<0?amber:cyan);
    face('concrete',x,0,x,-.62);
    face('concrete',x,-.62,x*.78,-depth);
    face('marker',x+side*.012,-.58,x+side*.012,-.42,light);
    // A moving strip on the fascia remains visible from the road below.
    face('traffic',x+side*.012,-.36,x+side*.012,-.025,null,upper&&side>0?3:2,upper&&side>0?4:3);
    if(upper)face('marker',side*4.49,-depth-.02,side*4.78,-depth-.02,light);
    // Open the inner rails where the two elevated slip roads merge.
    const station=-side*(a.s+b.s)*.5;
    if(upper&&station>20&&station<40)continue;
    face('alloy',x,0,x,.68);
    face('alloy',x,.68,x-side*.19,.68);
    face('alloy',x-side*.19,.68,x-side*.19,0);
  }
}
function helix(side,mid,base,batch){
  // 2 turns. At the pinch point the 1.85 m half-deck leaves 10.25 m
  // before bank. Bend the footprint with the road instead of a world-X offset.
  const radius=14.3,center=26.4,turn=64,length=4*Math.PI*radius;
  const ribbon=side<0?cyan:amber;
  function cut(d,x,y,angle,s){
    const f=sampleTrack(mid+d);
    f.pos.sub(base).addScaledVector(f.right,side*x).addScaledVector(f.up,y);
    f.right.multiplyScalar(Math.cos(angle)).addScaledVector(f.tangent,Math.sin(angle));
    f.s=s;return f;
  }
  const join=(a,b)=>girder(batch,a,b,1.85,1.15,ribbon);
  let prev;
  // Tangent tail disappears under the district, never ends at street height.
  for(let d=56;d>0;d-=2){
    const f=cut(side*d,center-radius,-24-16*(d/56)**2,0,side*d);
    if(prev)join(prev,f);prev=f;
  }
  const lower=[];
  for(let i=0;i<=2*turn;i++){
    const t=i/(2*turn),a=(t-1)*4*Math.PI;
    const lift=t-Math.sin(t*2*Math.PI)*.7/(2*Math.PI);
    const f=cut(-side*radius*Math.sin(a),center-radius*Math.cos(a),-24+34.6*lift,a,-side*t*length);
    join(prev,f);prev=f;
    if(i%8)continue;
    if(i<turn){
      const cap=edge(f,0,-1);
      strut(batch('concrete'),cap.clone().setY(-44-base.y),cap,1.32,1.56);
      strut(batch('concrete'),edge(f,-1.6,-1.29),edge(f,1.6,-1.29),1.65,.56);
    }else{
      for(const x of [-1.76,1.76]){
        strut(batch('concrete'),edge(lower[i-turn],x,.24),edge(f,x,-.69),.36,.55);
      }
    }
    lower[i]=f;
  }
  // At 20 m the inner edge is exactly on the main girder. From there
  // taper only the outside edge, matching the upper road's 2.5 m cuts.
  for(let d=2.5;d<=40;d+=2.5){
    const t=d/40,k=t*t*(3-2*t),outer=13.95-4.7*k-1.8*k*k;
    const w=d<=20?1.85:d===40?0:(outer-7.45)*.5;
    const f=cut(-side*d,outer-w,10.6,0,-side*(length+d));
    if(d<=20)join(prev,f);
    else{
      const a=prev.half??1.85,b=Math.max(0,w);
      function band(name,l,h,r,y){
        const mesh=batch(name),p=edge(prev,side*a*l,h),q=edge(prev,side*a*r,y);
        const v=edge(f,side*b*r,y),u=edge(f,side*b*l,h);
        if(!b&&h===y){
          const i=mesh.p.length/3,n=q.clone().sub(p).cross(v.clone().sub(p)).normalize();
          mesh.vertex(p,n);mesh.vertex(q,n);mesh.vertex(v,n);mesh.index.push(i,i+1,i+2);
        }else mesh.quad(p,q,v,u);
      }
      band('concrete',-1,0,1,0);band('concrete',1,0,1,-.62);
      band('concrete',1,-.62,.78,-1.15);band('concrete',.78,-1.15,-.78,-1.15);
      band('concrete',-.78,-1.15,-1,-.62);
      batch('marker').quad(edge(prev,side*(a+.012),-.58),edge(prev,side*(a+.012),-.42),
        edge(f,side*(b+.012),-.42),edge(f,side*(b+.012),-.58),undefined,ribbon);
      band('alloy',1,0,1,.68);
      const lip=(p,r,y)=>edge(p,side*(r-.19),y);
      batch('alloy').quad(edge(prev,side*a,.68),lip(prev,a,.68),lip(f,b,.68),edge(f,side*b,.68));
      batch('alloy').quad(lip(prev,a,.68),lip(prev,a,0),lip(f,b,0),lip(f,b,.68));
    }
    f.half=w;prev=f;
  }
}
function interchange(phase,start,base,batch,point,beam,block){
  const mid=start+(upperChunk-phase)*L;
  for(const d of [10,30]){
    beam('concrete',[d,-9,8.45],[d,9,8.45],1.8,.82);
    beam('concrete',[d,-9,-2.57],[d,9,-2.57],2.2,1.46);
    for(const side of [-1,1]){
      const x=8.45*side,light=side<0?cyan:amber;
      block('concrete',d,x,-44,8.53,1.12,1.76);
      for(const dx of [-.32,.32])block('graphite',d,x+dx,-2,7.74,.045,1.78);
      block('bolted',d,x,6.3,7.04,1.36,1.97);
      beam('graphite',[d,x,6.67],[d,side*5.73,8.32],1.38,.54);
      block('bolted',d,side*5.91,7.76,8.26,.96,1.65,1.36);
      block('concrete',d,x,7.53,8.04,1.26,1.94,2.04);
      block('concrete',d,x,8.04,8.36,2.22,2.08);
      beam('marker',[d-1,side*8.18,1.14],[d-1,side*8.18,6.55],.16,.12,light);
      beam('alloy',[d-.7,side*6.89,7.46],[d-.7,side*5.48,7.79],.78,.22);
      beam('marker',[d-.7,side*6.86,7.31],[d-.7,side*5.51,7.63],.54,.11,light);
      const glow=point(d-.7,side*6.19,7.38);
      batch('halo').quad(glow,glow,glow,glow);
    }
  }
  if(phase===upperChunk-1||phase===upperChunk)helix(start<mid?-1:1,mid,base,batch);
}

function build(id,materials,origin){
  const start=id*L, root=new T.Group(),fx=new T.Group(),base=sampleTrack(start).pos.floor();
  const phase=mod(id,ROUTE_CHUNKS),theme=getSectionTheme(start+L/2);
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
  let graphite,bolted;
  function batch(name){
    if(name==='graphite')return graphite??=batch('alloy').finish(2);
    if(name==='bolted')return bolted??=batch('alloy').finish(4);
    if(!batches.has(name))batches.set(name,new Batch());return batches.get(name);
  }
  const beam=(name,a,b,w,h=w,color=null,round=false)=>strut(batch(name),point(...a),point(...b),w,h,color,round);
  // Loft in the banked road frame. Wide feet must not rotate into a lane on bends.
  function block(name,d,x,lo,hi,w,len,top=w,tx=x){
    const b=batch(name),a=d-len/2,z=d+len/2;
    const ring=(c,r,h)=>[point(a,c-r,h),point(a,c+r,h),point(z,c+r,h),point(z,c-r,h)];
    const p=ring(x,w/2,lo),q=ring(tx,top/2,hi);
    for(let i=0;i<4;i++){const j=(i+1)%4;b.quad(p[i],p[j],q[j],q[i]);}
    b.quad(p[3],p[2],p[1],p[0]);b.quad(...q);
  }
  function strip(name,x0,y0,x1,y1,color){
    const b=batch(name);
    for(let j=0;j<STEPS;j++){
      const d=j*L/STEPS,e=(j+1)*L/STEPS;
      b.quad(point(d,x0,y0),point(d,x1,y1),point(e,x1,y1),point(e,x0,y0),[0,d,1,d,1,e,0,e],color);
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
  function profile(name,points,color){
    for(let i=1;i<points.length;i++)strip(name,...points[i-1],...points[i],color);
  }
  profile('concrete',[[7.55,.02],[7.55,-.50],[6.88,-.80],[4.90,-.98],[4.14,-2.06],
    [3.74,-2.22],[-3.74,-2.22],[-4.14,-2.06],[-4.9,-.98],[-6.88,-.80],[-7.55,-.50],[-7.55,.02]]);
  for(const side of [-1,1]){
    function mirrored(name,pts){
      const path=pts.map(([x,y])=>[x*side,y]);profile(name,side===1?path:path.reverse());
    }
    mirrored('concrete',[[7.2,0],[7.28,0],[7.3,.19],[7.26,.21],[7.26,.29],[7.58,.29],[7.58,.02]]);
    for(const y of [.64,1.02])mirrored('alloy',[[7.29,y-.09],[7.26,y],[7.29,y+.09],[7.45,y+.09],[7.46,y-.09],[7.29,y-.09]]);
    const exposed=theme!=='bayTunnel';
    if(exposed)mirrored('graphite',[[7.285,.13],[7.285,.2]]);
    for(let d=2;d<L;d+=4){
      beam('alloy',[d,7.39*side,.29],[d,7.39*side,1.13],.13,.18);
      if(exposed)block('bolted',d,side*7.41,.285,.39,.29,.38);
    }
    if(exposed)for(let d=4;d<L;d+=8){
      block('concrete',d,side*7.52,-.46,.92,.49,.44,.32);
      block('graphite',d,side*7.45,.91,1.34,.18,.16);
      beam('marker',[d,side*7.45,1.18],[d,side*7.45,1.32],.215,.193,side<0?pearl:amber);
    }
    if(theme==='open')for(const d of [10,30]){
      block('concrete',d,side*4.5,-2.1,-.72,.7,.42,3.05,side*5.67);
    }
  }
  for(let d=5;d<L;d+=10)for(const x of [-7,-3.6,0,3.6,7]){
    const h=roadCrown(x);
    beam('alloy',[d-.13,x,h+.032],[d+.13,x,h+.032],.16,.052);
    beam('marker',[d-.085,x,h+.060],[d+.085,x,h+.060],.098,.030,Math.abs(x)>6?amber:pearl);
  }
  function bentLamp(d,side,twin){
    const x=7.55*side;
    block('concrete',d,x,-.22,.84,.56,.69,.41);
    block('bolted',d,x,.84,.96,.46,.49);
    beam('alloy',[d,x,.96],[d,x,3.06],.235,.235,null,true);
    beam('graphite',[d,x,2.96],[d,x,3.12],.255,.255,null,true);
    beam('alloy',[d,x,3.08],[d,x,6.16],.16,.16,null,true);
    block('graphite',d,x,5.98,6.25,.22,.25);
    block('graphite',d,x,6.17,6.85,.1,.09,.43,x-side*.16);
    for(const shift of twin?[-.82,.82]:[0]){
      let prev=[d,x,6.14];
      for(let j=1;j<=6;j++){
        const theta=j*Math.PI/12;
        const p=[d+shift*(1-Math.cos(theta)),x-side*2.45*(1-Math.cos(theta)),6.14+1.38*Math.sin(theta)];
        beam('alloy',prev,p,.125,.125,null,true);prev=p;
      }
      const [z,tip,y]=prev;
      const center=tip-side*.41;
      block('alloy',z,center,y-.11,y+.045,1.12,.43,1.29);
      block('graphite',z,center,y+.045,y+.14,1.34,.47,.94);
      for(const offset of [-.12,.12])block('graphite',z+offset,center,y+.14,y+.19,.67,.035,.53);
      beam('marker',[z,tip+side*.055,y-.118],[z,tip-side*.87,y-.118],.34,.048,[1.85,1.63,1.18]);
      const pos=point(z,tip-side*.38,y-.18);
      batch('halo').quad(pos,pos,pos,pos);
    }
  }
  if(theme==='bayTunnel')bayTunnel(phase,batch,point,beam,profile);
  else if(theme==='spiralRamp')interchange(phase,start,base,batch,point,beam,block);
  else{
    bentLamp(26.8,phase%2?1:-1,theme==='cableBridge');
    // Move the pair of piers off the skew crossing's 10.6 m slab.
    const pier=phase===lowerChunk?32:16;
    beam('concrete',[pier,-4.75,-2.19],[pier,4.75,-2.19],1.75,1.55);
    for(const side of [-1,1])beam('concrete',[pier,side*3.13,-46],[pier,side*3.13,-2.65],1.72,2.05);
  }
  if(theme==='barrier')for(const side of [-1,1]){
    const curve=t=>[side*(8.04-.27*t*t),.85+3.42*t];
    const endCap=getSectionTheme(start+L)!=='barrier';
    const shoe=d=>block('bolted',d,side*7.84,.27,1.05,.78,.34,.29,side*8.03);
    for(let d=0;d<L;d+=5){
      shoe(d);
      if(endCap&&d+5===L)shoe(L);
      for(const t of [.35,.72])beam('alloy',[d,...curve(t)],[d+5,...curve(t)],.095,.072);
      beam('graphite',[d,...curve(1)],[d+5,...curve(1)],.19,.17);
      for(let j=0;j<5;j++){
        const a=curve(j/5),b=curve((j+1)/5);
        batch('glass').quad(point(d,...a),point(d,...b),point(d+5,...b),point(d+5,...a),
          [j/5,0,(j+1)/5,0,(j+1)/5,1,j/5,1]);
        beam('alloy',[d,...a],[d,...b],.088,.12);
        if(endCap&&d+5===L)beam('alloy',[L,...a],[L,...b],.088,.12);
      }
    }
  }
  const signIndex=phase===BRIDGE.first+1?0:phase===TUNNEL.first-1?6:phase===RAMP.first-1?7:
    phase===lowerChunk?mod(Math.floor(start/ROUTE_PERIOD),6):-1;
  if(signIndex>=0){
    const d=32;
    for(const side of [-1,1]){
      const x=side*7.84;
      block('bolted',d,x,-.35,1.13,.95,1.04,.72);
      block('alloy',d,x,1.13,1.22,.79,.89);
      block('alloy',d,x,1.22,8.83,.37,.42);
      beam('alloy',[d,x,6.62],[d,side*6.3,7.91],.17);
      block('bolted',d,x,7.76,8.02,.52,.55);
    }
    for(const y of [7.89,8.71])beam('alloy',[d,-8,y],[d,8,y],.24);
    for(let i=0;i<12;i++){
      const x=-8+i*16/12;
      beam('alloy',[d,x,i%2?8.71:7.89],[d,x+16/12,i%2?7.89:8.71],.13);
    }
    const sign='sign'+signIndex;
    block('graphite',d-.12,0,7.12,10.04,11.32,.4);
    batch(sign).quad(point(d-.34,-5.52,7.2),point(d-.34,5.52,7.2),
      point(d-.34,5.52,9.96),point(d-.34,-5.52,9.96));
    for(const side of [-1,1])beam('marker',[d,side*5.90,8.34],[d,side*5.90,8.72],.22,.22,amber);
    // Keep the entire access walk above the 6.4 m clearance plane, including its stringers.
    for(const z of [.34,.54,.74,.94])block('graphite',d-z,0,6.49,6.59,11.56,.15);
    beam('alloy',[d-.98,-5.77,7.1],[d-.98,5.77,7.1],.052);
    for(let i=-3;i<=3;i++){
      const x=i*1.91;
      block('alloy',d-.98,x,6.54,7.1,.048,.048);
      beam('graphite',[d-.95,x,6.54],[d,x,7.28],.095);
    }
    for(const x of [-3.7,0,3.7]){
      beam('graphite',[d,x,9.94],[d-1.16,x,10.33],.085);
      block('graphite',d-1.13,x,10.18,10.35,.51,.31,.36);
      beam('marker',[d-1.12,x-.2,10.16],[d-1.12,x+.2,10.16],.23,.052,pearl);
    }
  }
  const tower=phase===BRIDGE.first||phase===BRIDGE.last;
  if(tower){
    const d=L/2;
    for(const side of [-1,1]){
      const x=side*8.8,cap=side*2.28,leg=h=>x-side*(h-5)*6.52/24.85;
      block('concrete',d,x,-40,5,2.45,2.72);
      block('concrete',d,x,-1.1,2.15,3,3.52,2.62);
      block('bolted',d,x,-.18,.56,3.04,3.66);
      block('graphite',d,x,4.62,4.92,2.78,3.04);
      block('concrete',d,x,4.92,5.4,2.73,2.85,2.32);
      block('concrete',d,x,5,29.85,2.06,2.42,2.06,cap);
      for(const face of [-1,1]){
        const z=d+face*1.24;
        beam('marker',[z,leg(5.4),5.4],[z,leg(29.4),29.4],.13,.13,jade);
      }
      for(const h of [17.5,29.8]){
        block('concrete',d,leg(h-1.97),h-1.97,h-.56,2.16,2.57,3.58,leg(h)-side*.52);
        block('graphite',d,leg(h)-side*.52,h-.64,h-.38,3.68,2.73);
      }
      block('concrete',d,cap,30.12,31.87,2.47,2.61,2.04);
      block('graphite',d,cap,31.87,32.09,2.2,2.76);
      block('concrete',d,cap,32.09,32.43,2.19,2.55,1.65);
      for(const dx of [-.51,0,.51])block('graphite',d,cap+dx,30.46,31.67,.16,2.64);
      block('graphite',d,cap,32.43,32.65,.39,.39);
      beam('marker',[d,cap,32.65],[d,cap,33.04],.29,.29,red);
      for(let j=0;j<9;j++){
        const h=21.5+j*.80,saddle=leg(h)+side*.66;
        block('bolted',d,saddle,h-.24,h+.24,1.04,2.93);
        for(const direction of [-1,1]){
          const outward=direction===(phase===BRIDGE.first?-1:1);
          const anchor=d+direction*(outward?4+j*1.75:11+j*5.45);
          block('bolted',anchor,side*7.64,.25,.86,.69,.94,.56);
          block('alloy',anchor,side*7.64,.86,1.13,.56,.78,.32);
          // Follow the bank at the shoe: a single chord cuts inside the rail on bends.
          const top=[d+direction*1.42,saddle,h];
          const guide=[anchor+(top[0]-anchor)*5.8/(h-1),side*7.54,6.8];
          beam('cable',top,guide,.115,.115,null,true);
          beam('cable',guide,[anchor,side*7.64,1],.115,.115,null,true);
        }
      }
    }
    beam('concrete',[d,-5.68,17.5],[d,5.68,17.5],1.48,1.29);
    beam('marker',[d-.78,-5.34,17.39],[d-.78,5.34,17.39],.10,.10,amber);
    beam('concrete',[d,-3.14,29.80],[d,3.14,29.80],2.38,.92);
    for(const z of [d-.88,d+.88]){
      beam('alloy',[z,-1.12,31.04],[z,1.12,31.04],.071);
      for(const x of [-1,0,1])block('alloy',z,x,30.22,31.04,.061,.061);
    }
  }
  assemble(batches,root,fx,materials,start);
  const landmark=tower||phase===TUNNEL.first||phase===TUNNEL.last||phase===upperChunk-1||phase===upperChunk;
  return {id,root,fx,landmark,deck:root.children[0].geometry.attributes.position};
}
// Skyline arms can still cross the frustum when their 40 m anchor has gone.
// Keep the long loft in a separate local frame, sharing cuts with both ramps.
function buildSpan(id,materials,origin){
  const start=id*L,phase=mod(id,ROUTE_CHUNKS),mid=start;
  const root=new T.Group(),fx=new T.Group(),base=sampleTrack(start).pos.floor();
  root.name='Flyover '+id;root.position.copy(base).sub(origin);fx.position.copy(root.position);
  const batches=new Map();
  function batch(key){
    if(!batches.has(key))batches.set(key,new Batch());
    return batches.get(key);
  }
  if(phase===upperChunk){
    const first=-UPPER_END,last=UPPER_END;
    let prev;
    for(let t=first;t<=last;t+=t< -140||t>=140?10:2.5){
      const f=sampleUpperDeck(mid,t);
      f.pos.sub(base);f.s=t;
      if(prev)girder(batch,prev,f,7.45,1.8);
      prev=f;
      if(Math.abs(t)>=100&&Math.abs(t)%40===20&&f.pos.y+base.y>-30){
        const cap=edge(f,0,-1.7);
        strut(batch('concrete'),cap.clone().setY(-44-base.y),cap,2.5,2.5);
        strut(batch('concrete'),edge(f,-5.1,-1.96),edge(f,5.1,-1.96),2.75,1.17);
      }
    }
  }
  if(phase===lowerChunk){
    const {pos,across}=sampleLowerCrossing(start-phase*L),c=pos.sub(base);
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

  assemble(batches,root,fx,materials,start);
  return {id,root,fx};
}
function assemble(batches,root,fx,materials,start){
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
}
function release(chunk){
  for(const group of [chunk.root,chunk.fx]){
    group.removeFromParent();group.traverse(o=>o.geometry?.dispose());
  }
}
export function createViaductSystem(scene,fxScene,u,textures){
  const structural=(color,concrete=false)=>createViaductStructureMRTMaterial(u,{color,concrete});
  const materials={deck:createViaductDeckMRTMaterial(u,textures),concrete:structural('#a3a59e',true),
    alloy:structural('#7f94a3'),cable:structural('#d2dfe0'),glass:createBarrierGlass(u),
    marker:createMarkerMaterial(u),traffic:createLowerTrafficMaterial(u),halo:createLampHalo(u)};
  textures.signs.forEach((map,i)=>{materials['sign'+i]=createSignMRTMaterial(u,map);});
  const ring=new Array(SLOTS),spans=new Map(),origin=u.uOriginOffset.value;
  let first=Infinity,seamMaxError=0,recenterCount=0,landmarkCount=0;
  const a=V(),b=V(),delta=V();
  function update(s){
    const lo=Math.floor(s/L)-2;
    if(first===lo)return;
    first=lo;landmarkCount=0;seamMaxError=0;
    // Include skew, arm projection, the 640 m far plane and a trailing margin.
    const firstSpan=lo+2-12,lastSpan=firstSpan+ROUTE_CHUNKS-1;
    for(const [id,span] of spans){
      if(id<firstSpan||id>lastSpan){release(span);spans.delete(id);}
    }
    for(let id=firstSpan;id<=lastSpan;id++){
      const phase=mod(id,ROUTE_CHUNKS);
      if((phase!==upperChunk&&phase!==lowerChunk)||spans.has(id))continue;
      const span=buildSpan(id,materials,origin);spans.set(id,span);scene.add(span.root);
    }
    for(let id=lo;id<lo+SLOTS;id++){
      const slot=mod(id,SLOTS);
      if(ring[slot]?.id!==id){
        if(ring[slot])release(ring[slot]);
        const c=ring[slot]=build(id,materials,origin);scene.add(c.root);fxScene.add(c.fx);
      }
      const c=ring[slot];landmarkCount+=+c.landmark;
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
    for(const c of spans.values())c.root.position.sub(delta);
    for(const c of ring)if(c){c.root.position.sub(delta);c.fx.position.copy(c.root.position);}
  }
  return {update,recenter,getMetrics:()=>({activeChunks:ring.filter(Boolean).length,seamMaxError,recenterCount,landmarkCount}),
    dispose(){
      for(const c of spans.values())release(c);
      spans.clear();
      for(const c of ring)if(c)release(c);
      ring.fill(null);Object.values(materials).forEach(m=>m.dispose());
    }};
}
