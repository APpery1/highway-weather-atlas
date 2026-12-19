import test from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK_LENGTH, ROUTE_PERIOD, TRACK_PERIOD, BRIDGE_PERIOD, getSectionTheme,
  getShelterAmount, sampleTrack, sampleLane, sampleLowerCrossing, sampleUpperDeck } from '../src/world/trackMath.js';

const specials=[
  [240,400,'cableBridge'],[640,840,'bayTunnel'],[1080,1240,'spiralRamp'],[1400,1520,'barrier']
];
const near=(actual,expected,epsilon=1e-9)=>assert.ok(Math.abs(actual-expected)<epsilon,actual+' != '+expected);

test('one lap has 960 m of open road and four separated features, including the wrap gap',()=>{
  assert.equal(ROUTE_PERIOD,1600);
  assert.equal(BRIDGE_PERIOD,1600);
  assert.equal(CHUNK_LENGTH,40);
  const lengths={},runs=[];
  for(let s=0;s<1600;s+=.25){
    const zone=getSectionTheme(s);
    lengths[zone]=(lengths[zone]??0)+.25;
    if(zone!==runs.at(-1)?.[2])runs.push([s,s,zone]);
    runs.at(-1)[1]=s+.25;
  }
  assert.deepEqual(lengths,{open:960,cableBridge:160,bayTunnel:200,spiralRamp:160,barrier:120});
  assert.equal(lengths.open/ROUTE_PERIOD,.6);
  const features=runs.filter(r=>r[2]!=='open');
  assert.deepEqual(features,specials);
  const next=[...features.slice(1).map(r=>r[0]),1600+features[0][0]];
  assert.deepEqual(features.map((r,i)=>next[i]-r[1]),[240,240,160,320]);
  for(const [a,b] of runs)assert.equal(a%40+b%40,0);
});

test('half-open stations, including negative laps, agree with track and lane samples',()=>{
  for(const base of [-19200,-3200,-1600,0,1600,19200]){
    for(const [start,end,zone] of specials){
      for(const [d,want] of [[start-.001,'open'],[start,zone],[end-.001,zone],[end,'open']]){
        const s=base+d;
        assert.equal(getSectionTheme(s),want);
        assert.equal(sampleTrack(s).zone,want);
        assert.equal(sampleLane(s,3).zone,want);
      }
    }
    for(const d of [-.001,0,239.999])assert.equal(getSectionTheme(base+d),'open');
  }
});

test('tunnel and ramp shelter ease over 14 m at each portal, with no other cover',()=>{
  for(const base of [-1600,0,1600]){
    for(const [rise,fall,peak] of [[634,846,1],[1074,1246,.45]]){
      for(const [offset,weight] of [[-1,0],[0,0],[3.5,.15625],[7,.5],[10.5,.84375],[14,1],[15,1]]){
        for(const d of [rise+offset,fall-offset]){
          near(getShelterAmount(base+d),peak*weight);
          near(sampleLane(base+d,0).shelter,peak*weight);
        }
      }
    }
    for(let d=0;d<1600;d++){
      if(d>634&&d<846||d>1074&&d<1246)continue;
      assert.equal(getShelterAmount(base+d),0);
    }
  }
});

test('original 3840 m curve and bank repeat by translation independently of themes',()=>{
  assert.equal(TRACK_PERIOD,3840);
  // Pre-retiming samples guard against changing the shape while retaining its period.
  const ramp=sampleTrack(1160);
  near(ramp.pos.x,-13.254798948966904);near(ramp.pos.y,-1.8492085466612973);
  near(ramp.pos.z,-1145.8938428028778);near(ramp.bank,-.04413021193422652);
  near(sampleTrack(-440).bank,.03480780958770325);
  assert.equal(sampleTrack(0).zone,'open');assert.equal(sampleTrack(3840).zone,'bayTunnel');
  const advance=sampleTrack(3840).pos;
  near(advance.z,-3790.3301926740214);
  for(let s=-19200.25;s<19200;s+=37.5){
    const a=sampleTrack(s),b=sampleTrack(s+3840),c=sampleTrack(s+1600),d=sampleTrack(s+19200);
    for(const key of ['right','up','tangent']){
      near(a[key].distanceTo(b[key]),0);near(a[key].distanceTo(d[key]),0);
    }
    near(b.pos.sub(advance).distanceTo(a.pos),0);near(b.bank,a.bank);near(b.curvature,a.curvature);
    near(d.pos.addScaledVector(advance,-5).distanceTo(a.pos),0);
    for(const f of [c,d]){assert.equal(f.zone,a.zone);near(f.shelter,a.shelter);}
  }
});

test('all twelve ramp alignments and a negative lap anchor the two decks to the road',()=>{
  const phases=new Set();
  for(let lap=-1;lap<12;lap++){
    const start=lap*1600,mid=start+1160,road=sampleTrack(mid),upper=sampleUpperDeck(mid,0);
    assert.equal(road.zone,'spiralRamp');near(road.shelter,.45);
    near(upper.pos.distanceTo(road.pos.addScaledVector(road.up,10.6)),0);
    const lower=sampleLowerCrossing(start),cross=sampleTrack(start+1537);
    assert.equal(lower.zone,'open');near(lower.across.y,0);near(lower.across.length(),1);
    near(lower.pos.distanceTo(cross.pos.addScaledVector(cross.up,-16)),0);
    phases.add((mid+3840)%3840);
  }
  assert.equal(phases.size,12);
});
