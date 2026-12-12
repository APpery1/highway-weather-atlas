import { Vector3 } from 'three';

export const LANE_COUNT=4, LANE_WIDTH=3.6, ROAD_WIDTH=14.4, CHUNK_LENGTH=40, BRIDGE_PERIOD=480;
const TAU=2*Math.PI, period=3360, w=TAU/period;
const lateral=[[18,6],[10,4],[7,2]], vertical=[[3.2,2],[1.4,3],[1.25,7]];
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
  const d=mod(s,BRIDGE_PERIOD);
  return d>=40&&d<200?'cableBridge':d>=280&&d<400?'barrier':'open';
}
export function sampleTrack(s,out={}){
  const q=w*mod(s,period), a=series(q,lateral,1), b=series(q,vertical,1);
  const c=Math.sqrt(1-a*a-b*b), h=Math.sqrt(1-b*b), sh=a/h, ch=c/h;
  const da=series(q,lateral,2), db=series(q,vertical,2), dc=-(a*da+b*db)/c;
  const curvature=(c*da-a*dc)/(h*h*h),bank=-.055*Math.tanh(curvature*380);
  let z=-mean*s, angle=bank;
  for(let i=0;i<modes.length;i++){
    const m=modes[i], phase=m[0]*q;z-=m[1]*Math.sin(phase);angle+=m[2]*(1-Math.cos(phase));
  }
  const sn=Math.sin(angle),cs=Math.cos(angle);
  (out.pos??=new Vector3()).set(series(q,lateral,0),series(q,vertical,0),z);
  (out.tangent??=new Vector3()).set(a,b,-c);
  (out.right??=new Vector3()).set(ch*cs-sh*b*sn,h*sn,sh*cs+ch*b*sn);
  (out.up??=new Vector3()).crossVectors(out.right,out.tangent);
  out.s=s;out.bank=bank;out.curvature=curvature;out.zone=getSectionTheme(s);return out;
}
export const roadCrown=x=>.055*(1-(x/7.2)**2);
export function sampleLane(s,laneFloat,heightOffset=0,out){
  const frame=sampleTrack(s,out), x=laneOffset(laneFloat);
  frame.pos.addScaledVector(frame.right,x).addScaledVector(frame.up,roadCrown(x)+heightOffset);return frame;
}
