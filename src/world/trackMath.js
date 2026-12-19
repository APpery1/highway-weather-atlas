import { Vector3 } from 'three';

export const LANE_COUNT=4, LANE_WIDTH=3.6, ROAD_WIDTH=14.4, CHUNK_LENGTH=40;
// Scenery repeats independently of the baked centreline and Bishop frame.
export const ROUTE_PERIOD=1600, TRACK_PERIOD=3840;
export const ROUTE_CHUNKS=ROUTE_PERIOD/CHUNK_LENGTH;
function section(start,end){
  return Object.freeze({start,end,center:(start+end)/2,first:start/CHUNK_LENGTH,last:end/CHUNK_LENGTH-1});
}
export const BRIDGE=section(240,400), TUNNEL=section(640,840),
  RAMP=section(1080,1240), BARRIER=section(1400,1520);
export const LOWER_CROSSING=ROUTE_PERIOD-2*CHUNK_LENGTH+17;
export const QUAYSIDE=ROUTE_PERIOD-CHUNK_LENGTH/2;
export const BRIDGE_PERIOD=ROUTE_PERIOD;
const TAU=2*Math.PI, w=TAU/TRACK_PERIOD;
// |x'| <= 216w, |y'| <= 15.61w: the negative root for z' stays below -.93.
const lateral=[[21,6],[11,4],[8,2],[3,10]], vertical=[[2.85,2],[1.25,3],[.88,7]];
const mod=(a,b)=>((a%b)+b)%b;
function series(q,waves,derivative){
  let sum=0;
  for(let i=0;i<waves.length;i++){
    const wave=waves[i], k=wave[1], f=k*w;
    sum+=wave[0]*(derivative===0?Math.sin(k*q):derivative===1?f*Math.cos(k*q):-f*f*Math.sin(k*q));
  }
  return sum;
}
// Unit-speed completion z' and Bishop roll have smooth periodic derivatives.
// Bake their Fourier primitives once; no stepping from a previous station.
const modes=[], count=512;
const forward=new Float64Array(count), rollRate=new Float64Array(count);
let mean=0;
for(let j=0;j<count;j++){
  const q=TAU*j/count, a=series(q,lateral,1), b=series(q,vertical,1);
  const da=series(q,lateral,2), db=series(q,vertical,2), c=Math.sqrt(1-a*a-b*b);
  forward[j]=c;mean+=c/count;
  const dc=-(a*da+b*db)/c;
  rollRate[j]=-b*(c*da-a*dc)/(1-b*b);
}
for(let k=1;k<=100;k++){
  let z=0,r=0;
  for(let j=0;j<count;j++){
    const angle=TAU*k*j/count;z+=forward[j]*Math.cos(angle);r+=rollRate[j]*Math.sin(angle);
  }
  const scale=2/(count*k*w);z*=scale;r*=scale;
  if(Math.abs(z)+Math.abs(r)>1e-12)modes.push([k,z,r]);
}
export const laneOffset=index=>(index-1.5)*LANE_WIDTH;
export function getSectionTheme(s){
  const d=mod(s,ROUTE_PERIOD);
  if(d>=BRIDGE.start&&d<BRIDGE.end)return 'cableBridge';
  if(d>=TUNNEL.start&&d<TUNNEL.end)return 'bayTunnel';
  if(d>=RAMP.start&&d<RAMP.end)return 'spiralRamp';
  return d>=BARRIER.start&&d<BARRIER.end?'barrier':'open';
}
function portal(d,section){
  const distance=Math.min(d-section.start,section.end-d);
  const t=Math.min(1,Math.max(0,(distance+6)/14));
  return t*t*(3-2*t);
}
export function getShelterAmount(s){
  const d=mod(s,ROUTE_PERIOD);
  return d<TUNNEL.end+6?portal(d,TUNNEL):.45*portal(d,RAMP);
}
export function sampleTrack(s,out={}){
  const q=w*mod(s,TRACK_PERIOD), a=series(q,lateral,1), b=series(q,vertical,1);
  const c=Math.sqrt(1-a*a-b*b), h=Math.sqrt(1-b*b), sh=a/h, ch=c/h;
  const da=series(q,lateral,2), db=series(q,vertical,2), dc=-(a*da+b*db)/c;
  const curvature=(c*da-a*dc)/(h*h*h),bank=-.081*Math.tanh(curvature*445);
  let z=-mean*s, angle=bank;
  for(let i=0;i<modes.length;i++){
    const m=modes[i], phase=m[0]*q;z-=m[1]*Math.sin(phase);angle+=m[2]*(1-Math.cos(phase));
  }
  const sn=Math.sin(angle),cs=Math.cos(angle);
  (out.pos??=new Vector3()).set(series(q,lateral,0),series(q,vertical,0),z);
  (out.tangent??=new Vector3()).set(a,b,-c);
  (out.right??=new Vector3()).set(ch*cs-sh*b*sn,h*sn,sh*cs+ch*b*sn);
  (out.up??=new Vector3()).crossVectors(out.right,out.tangent);
  out.s=s;out.bank=bank;out.curvature=curvature;out.zone=getSectionTheme(s);
  out.shelter=getShelterAmount(s);return out;
}
export const roadCrown=x=>.055*(1-(x/7.2)**2);
export function sampleLane(s,laneFloat,heightOffset=0,out){
  const frame=sampleTrack(s,out), x=laneOffset(laneFloat);
  frame.pos.addScaledVector(frame.right,x).addScaledVector(frame.up,roadCrown(x)+heightOffset);return frame;
}

// Crossing deck and city setback must use the same horizontal axis.
export function sampleLowerCrossing(cycleStart,out={}){
  const {pos,up,right,tangent}=sampleTrack(cycleStart+LOWER_CROSSING,out);
  pos.addScaledVector(up,-16);
  const across=(out.across??=new Vector3()).copy(right).addScaledVector(tangent,.34);
  across.y=0;across.normalize();
  return out;
}

// Shared by the upper road loft and the city lot exclusion test. Two tangent
// quarter circles turn the outer 20 m of each end span into a skyline flyover.
export const UPPER_END=460;
export function sampleUpperDeck(mid,offset,out={}){
  const side=Math.sign(offset), bend=Math.max(0,Math.abs(offset)-60);
  const {pos,tangent,right,up}=sampleTrack(mid+side*Math.min(60,Math.abs(offset)),out);
  pos.addScaledVector(up,10.6);
  if(!bend)return out;
  const radius=160/Math.PI, angle=Math.min(80,bend)/radius;
  const c=Math.cos(angle),s=Math.sin(angle),run=Math.max(0,bend-80);
  pos.addScaledVector(tangent,side*radius*s).addScaledVector(right,side*(radius*(1-c)+run));
  // Level off the bank-induced grade before descending beneath the city floor.
  const level=Math.min(40,run);
  pos.y-=side*right.y*(run-level+level*level/80);
  const drop=Math.max(0,(run-100)/220);
  pos.y+=(-40-pos.y)*drop*drop*(3-2*drop);
  const tx=tangent.x,ty=tangent.y,tz=tangent.z;
  tangent.multiplyScalar(c).addScaledVector(right,s);
  right.set(c*right.x-s*tx,c*right.y-s*ty,c*right.z-s*tz);
  return out;
}
