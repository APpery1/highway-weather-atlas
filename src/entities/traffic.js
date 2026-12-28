import * as T from 'three';
import { createCelMRTMaterial,createGroundPoolFXMaterial } from '../graphics/mrtMaterials.js';
import { LANE_COUNT,sampleLane } from '../world/trackMath.js';
import {
  getRoadworkBlockedMask,
  ROUTE_PERIOD,
  ROADWORK_ZONE_OFFSET,
  ROADWORK_ZONE_LENGTH
} from '../gameplay/roadEvents.js';

const paints=['#c27867','#658db8','#967fb2','#be9d63','#5da8a2','#ba6f79','#6f94ab','#89a874'];
// Stations run from the nose (-Z) to the rear (+Z). Dimensions include bumpers and arches.
const designs=[
  {type:'sedan',length:4.50,width:1.84,height:1.42,r:.315,front:-1.39,rear:1.37},
  {type:'suv',length:4.75,width:1.96,height:1.78,r:.375,front:-1.46,rear:1.45},
  {type:'coupe',length:4.45,width:1.92,height:1.24,r:.32,front:-1.36,rear:1.39},
  {type:'van',length:5.40,width:2.04,height:2.48,r:.38,front:-1.81,rear:1.61},
  {type:'patrol',length:4.70,width:1.90,height:1.56,r:.33,front:-1.44,rear:1.42},
  {type:'bus',length:9.20,width:2.34,height:3.65,r:.46,front:-2.85,rear:2.65},
  {type:'ramp',length:7.40,width:2.24,height:2.15,r:.41,front:-2.45,rear:2.05}
];
const SLOTS=14;
const ROW_SPAN=36,FAST_KMH=600,EXTRA_CARS=2;
const NOTICE=2.0,CHANGE=.85,LOOK=1.6,SPAN=56,ALL=(1<<LANE_COUNT)-1;
const modes={
  casual:{max:6,interval:1.4,jitter:1,slow:.4,medium:.8,ranges:[62,90,92,122,125,148]},
  challenge:{max:12,interval:.25,jitter:.14,slow:.54,medium:.74,ranges:[44,78,84,116,140,174]}
};

// Intersect the two closed slab time intervals; testing the two axes independently
// for *some* overlap during a tick would also hit cars that have already passed.
export function sweptOverlap(s0,s1,x0,x1,halfS,halfX){
  let enter=0,exit=1;
  const ds=s1-s0,dx=x1-x0;
  if(ds===0){
    if(Math.abs(s0)>halfS)return false;
  }else{
    const a=(-halfS-s0)/ds,b=(halfS-s0)/ds;
    enter=Math.max(enter,Math.min(a,b));exit=Math.min(exit,Math.max(a,b));
  }
  if(dx===0)return Math.abs(x0)<=halfX&&enter<=exit;
  const a=(-halfX-x0)/dx,b=(halfX-x0)/dx;
  return Math.max(enter,Math.min(a,b))<=Math.min(exit,Math.max(a,b));
}

// Bake each material's panels into one flat-shaded triangle stream, once per design.
class Panels {
  vertices=[];
  quad(a,b,c,d){
    this.vertices.push(...a,...b,...c,...a,...c,...d);
  }
  join(a,b){
    for(let i=0;i<a.length;i++){
      const j=(i+1)%a.length;
      this.quad(a[i],a[j],b[j],b[i]);
    }
  }
  loft(sections){
    for(let i=1;i<sections.length;i++)this.join(sections[i-1],sections[i]);
    const a=sections[0],b=sections.at(-1);
    for(let i=2;i<a.length;i++)this.vertices.push(...a[0],...a[i],...a[i-1],...b[0],...b[i-1],...b[i]);
  }
  box(x,y,z,w,h,d,bevel=0,angle=0){
    const c=Math.cos(angle),s=Math.sin(angle),b=Math.min(bevel,w*.49,h*.49);
    const a=w/2,t=h/2;
    const shape=b?[[-a+b,-t],[a-b,-t],[a,-t+b],[a,t-b],[a-b,t],[-a+b,t],[-a,t-b],[-a,-t+b]]
      :[[-a,-t],[a,-t],[a,t],[-a,t]];
    this.loft([-d/2,d/2].map(k=>shape.map(([i,j])=>[x+c*i-s*j,y+s*i+c*j,z+k])));
  }
  geometry(){
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(this.vertices,3));
    g.computeVertexNormals();g.computeBoundingSphere();return g;
  }
}

function wheels(r){
  const tire=new Panels(),hub=new Panels();
  const ring=(x,radius)=>Array.from({length:24},(_,i)=>{
    const a=i*Math.PI/12;return [x,Math.cos(a)*radius,Math.sin(a)*radius];
  });
  // Axle along X. Round the tire shoulder, recess the alloy dish and inset five split spokes.
  const profile=[[-.112,.77],[-.095,.94],[-.068,1],[.068,1],[.095,.94],[.112,.78],[.11,.67],[.09,.61]];
  for(let i=1;i<profile.length;i++){
    const [x,a]=profile[i-1],[y,b]=profile[i];tire.join(ring(x,r*a),ring(y,r*b));
  }
  tire.loft([ring(-.11,r*.79),ring(.089,r*.66)]);
  hub.join(ring(.09,r*.665),ring(.114,r*.655));
  hub.join(ring(.114,r*.655),ring(.114,r*.565));
  hub.loft([ring(.09,r*.19),ring(.122,r*.19)]);
  for(let j=0;j<5;j++){
    const a=j*Math.PI*.4;
    for(const sign of [-1,1]){
      const point=(k,t)=>[.112,Math.cos(t)*r*k,Math.sin(t)*r*k];
      const b=a+sign*.17;
      hub.quad(point(.15,a-.20),point(.6,b-.072),point(.6,b+.072),point(.15,a+.20));
    }
  }
  return [tire.geometry(),hub.geometry()];
}

function buildDesign(spec){
  const {type,width,height:H,length,r,front,rear}=spec,W=width/2,L=length/2;
  // Keel, flared shoulder and chamfered upper edge of each transverse section.
  function shell(part,base,rows){
    part.loft(rows.map(([z,w,y,b])=>[
      [-w+b,base,z],[w-b,base,z],[w,base+b,z],[w,y-b,z],[w-b,y,z],[-w+b,y,z],[-w,y-b,z],[-w,base+b,z]
    ]));
  }
  // Box pitched around the X axis: positive pitch lifts the nose (-Z) and drops the tail (+Z).
  function slantBox(part,x,y,z,w,h,d,pitch=0,bevel=0){
    const cs=Math.cos(pitch),sn=Math.sin(pitch);
    const b=Math.min(bevel,w*.49,h*.49),a=w/2,t=h/2;
    const shape=b?[[-a+b,-t],[a-b,-t],[a,-t+b],[a,t-b],[a-b,t],[-a+b,t],[-a,t-b],[-a,-t+b]]
      :[[-a,-t],[a,-t],[a,t],[-a,t]];
    part.loft([-d/2,d/2].map(lz=>shape.map(([lx,ly])=>[
      x+lx,y+ly*cs-lz*sn,z+ly*sn+lz*cs
    ])));
  }
  // Forward-pointing (-Z) 3D chevron strip lifted cleanly above a sloped deck normal.
  function addChevron(part,cx,cy,cz,pitch,halfW,tipLen,wingBack,stroke,thickness,offsetN){
    const cs=Math.cos(pitch),sn=Math.sin(pitch);
    const pt=(lx,ly,lz)=>[cx+lx,cy+ly*cs-lz*sn,cz+ly*sn+lz*cs];
    const arms=[
      [[0,-tipLen],[-halfW,wingBack],[-halfW,wingBack+stroke],[0,-tipLen+stroke]],
      [[0,-tipLen],[0,-tipLen+stroke],[halfW,wingBack+stroke],[halfW,wingBack]]
    ];
    const y0=offsetN,y1=offsetN+thickness;
    for(const poly of arms){
      const bot=poly.map(([u,v])=>pt(u,y0,v));
      const top=poly.map(([u,v])=>pt(u,y1,v));
      part.quad(top[0],top[1],top[2],top[3]);
      part.quad(bot[0],bot[3],bot[2],bot[1]);
      for(let i=0;i<4;i++){
        const j=(i+1)&3;
        part.quad(bot[i],bot[j],top[j],top[i]);
      }
    }
  }
  function addWheelArches(trimPanel,lipPanel,base,lipOuter,steps=14,square=false,axles=[front,rear]){
    for(const d of [-1,1]){
      for(const z of axles){
        const arc=(i,radius,x)=>{
          const t=i*Math.PI/steps;
          const y=Math.sin(t),l=Math.cos(t),k=square?1/Math.max(.81,Math.abs(y),Math.abs(l)):1;
          return [d*x,r+y*radius*k,z+l*radius*k];
        };
        for(let i=0;i<steps;i++){
          const j=i+1;
          const arch=(panel,inner,outer,x)=>{
            const p=arc(i,inner,x),q=arc(i,outer,x),v=arc(j,outer,x),k=arc(j,inner,x);
            if(!inner){
              if(d>0)panel.vertices.push(...p,...v,...q);
              else panel.vertices.push(...p,...q,...v);
            }else if(d>0)panel.quad(p,k,v,q);else panel.quad(p,q,v,k);
          };
          arch(trimPanel,0,r+.044,W-.024);
          arch(lipPanel,r+.013,r+lipOuter,W);
        }
        if(base<r-.012){
          const wx=d*(W-.024),y0=base+.008,y1=r,z0=z-(r+.044),z1=z+(r+.044);
          const a=[wx,y0,z0],b=[wx,y0,z1],c=[wx,y1,z1],e=[wx,y1,z0];
          if(d>0)trimPanel.quad(a,e,c,b);else trimPanel.quad(a,b,c,e);
        }
      }
    }
  }
  function pack(parts){
    const geometry={};
    for(const key in parts)if(parts[key].vertices.length)geometry[key]=parts[key].geometry();
    return {spec,geometry,wheels:wheels(r)};
  }

  if(type==='patrol'){
    const parts={};
    for(const n of ['paint','cargo','glass','trim','alloy','wing','head','fog','tail','stop','left','right','strobeRed','strobeBlue'])parts[n]=new Panels();
    const {paint,cargo,glass,trim,alloy,wing,head,fog,tail,stop,strobeRed,strobeBlue}=parts;
    const base=.195,belt=.90,roof=1.385,side=W-.075,top=side-.165;
    // Sculpted fastback interceptor hull; midsection slightly inset for flush white doors.
    shell(paint,base,[
      [-L+.055,W-.18,.62,.085],[-L+.27,W-.072,.70,.10],
      [front,W-.038,.85,.10],[-.94,W-.058,belt,.092],
      [.94,W-.058,belt+.016,.092],[rear,W-.034,belt+.040,.098],
      [L-.26,W-.064,belt+.020,.095],[L-.05,W-.135,belt-.018,.068]
    ]);
    // Raked fastback greenhouse and iconic white interceptor roof cap + center doors.
    const a=-1.28,b=-.52,c=.84,e=1.72,low=belt-.032,high=roof-.070;
    const corners=(y,w,z1,z2)=>[[-w,y,z1],[w,y,z1],[w,y,z2],[-w,y,z2]];
    glass.join(corners(high,top,b,c),corners(low,side,a,e));
    shell(cargo,high-.012,[
      [b-.04,top+.015,roof-.02,.022],[b+.14,top,roof,.035],
      [c-.10,top,roof,.035],[c+.07,top+.014,roof-.024,.022]
    ]);
    for(const d of [-1,1]){
      const pillar=(z1,z2,w,part)=>{
        const x=d*(side+.009),tx=d*(top+.010);
        const p=[x,low,z1-w],q=[x,low,z1+w],v=[tx,high,z2+w],k=[tx,high,z2-w];
        if(d>0)part.quad(p,k,v,q);else part.quad(p,q,v,k);
      };
      pillar(a,b,.056,cargo);pillar(e,c,.092,cargo);pillar(.20,.17,.048,trim);
      // White center doors cleanly proud (+18 mm) of the recessed navy midsection.
      cargo.box(d*(W-.058),.56,0,.036,.50,1.80,.012);
      trim.box(d*(W-.036),.56,.16,.012,.48,.026,.004);
      alloy.box(d*side,belt+.009,(a+e)/2,.028,.022,e-a);
      paint.box(d*(W-.070),belt+.108,a+.30,.155,.096,.205,.038);
      trim.box(d*(W-.038),belt-.115,-.14,.034,.038,.18,.012);
      trim.box(d*(W-.038),belt-.105,.72,.034,.038,.17,.012);
      trim.box(d*(W-.064),.235,(front+rear)/2,.11,.102,rear-front-.62,.032);
    }
    addWheelArches(trim,paint,base,.054,14,false);
    // Sculpted bumpers, recessed mesh grille, rear diffuser and twin dual exhausts.
    trim.box(0,.33,-L+.115,width-.22,.19,.21,.062);
    trim.box(0,.33,L-.105,width-.20,.19,.20,.060);
    trim.box(0,.56,-L+.052,.98,.19,.088,.036);
    for(let j=0;j<2;j++)alloy.box(0,.52+j*.078,-L+.006,.86,.018,.016);
    alloy.box(0,.265,L-.022,1.18,.042,.040,.014);
    // Aggressive matte-steel front push bumper / bullbar.
    trim.box(0,.66,-L-.032,.84,.058,.062,.016);
    trim.box(0,.42,-L-.040,.92,.064,.068,.018);
    for(const d of [-1,1]){
      slantBox(trim,d*.36,.54,-L-.038,.092,.44,.12,.14,.024);
      alloy.box(d*.36,.54,-L-.092,.048,.34,.024,.008);
      trim.box(d*.62,.56,-L-.015,.36,.042,.054,.014);
      trim.box(d*.78,.46,-L+.005,.052,.22,.062,.014);
    }
    // Low rear decklid spoiler, taillight surround, plate, dual chrome exhausts.
    trim.box(0,.73,L-.066,width-.20,.145,.104,.038);
    tail.box(0,.73,L-.018,1.52,.044,.032,.010);
    alloy.box(0,.58,L-.024,.40,.124,.040,.018);
    wing.box(0,.985,L-.23,1.62,.056,.235,.020);
    for(const d of [-1,1]){
      const blink=d<0?parts.left:parts.right;
      trim.box(d*.55,.92,L-.23,.068,.12,.14,.018);
      alloy.box(d*.52,.245,L-.022,.072,.064,.12,.024);
      alloy.box(d*.62,.245,L-.022,.072,.064,.12,.024);
      head.box(d*(W-.29),.58,-L+.054,.35,.102,.108,.026,d*.065);
      fog.box(d*(W-.28),.33,-L+.020,.21,.056,.042,.020);
      blink.box(d*(W-.095),.58,-L+.064,.13,.105,.155,.022);
      blink.box(d*(W-.086),.73,L-.052,.158,.138,.138,.024);
      blink.box(d*(W+.004),belt+.108,a+.30,.028,.034,.15,.008);
      tail.box(d*(W-.30),.73,L-.038,.30,.104,.082,.024);
    }
    stop.box(0,.945,1.70,.78,.066,.054,.016);
    // Aerodynamic roof lightbar: mounts, center metallic pod, left red / right blue halves.
    trim.box(0,1.415,.04,1.22,.042,.24,.014);
    alloy.box(0,1.475,.04,.30,.108,.31,.030);
    trim.box(0,1.535,.04,.26,.024,.26,.008);
    for(const d of [-1,1])trim.box(d*.54,1.395,.04,.11,.055,.22,.014);
    strobeRed.box(-.38,1.475,.04,.44,.106,.30,.032);
    strobeBlue.box(.38,1.475,.04,.44,.106,.30,.032);
    return pack(parts);
  }

  if(type==='bus'){
    const parts={};
    for(const n of ['paint','cargo','glass','trim','alloy','head','fog','tail','stop','left','right','ledAmber'])parts[n]=new Panels();
    const {paint,cargo,glass,trim,alloy,head,fog,tail,stop,ledAmber}=parts;
    const base=.34,Wb=W-.046,Wg=Wb-.034;
    // Lower deck painted body skirt and solid rear engine bay.
    shell(paint,base,[
      [-L+.08,Wb-.11,1.14,.11],[-L+.28,Wb,1.16,.12],
      [L-.28,Wb,1.16,.12],[L-.08,Wb-.08,1.14,.10]
    ]);
    shell(paint,1.12,[
      [3.36,Wb,1.90,.08],[L-.26,Wb,1.90,.09],[L-.08,Wb-.08,1.89,.08]
    ]);
    // Lower recessed panoramic side windows + driver windshield.
    shell(glass,1.15,[
      [-L+.15,Wb-.13,1.87,.07],[-L+.32,Wg,1.88,.06],
      [3.36,Wg,1.88,.06],[3.40,Wg-.02,1.87,.06]
    ]);
    // Contrasting cream inter-deck belt molding wrapping all 4 sides.
    shell(cargo,1.87,[
      [-L+.09,Wb-.09,2.04,.05],[-L+.28,Wb+.010,2.04,.05],
      [L-.26,Wb+.010,2.04,.05],[L-.07,Wb-.07,2.04,.05]
    ]);
    // Upper deck painted sill, recessed panoramic glazing, beveled brow, and cream roof cap.
    shell(paint,2.03,[
      [-L+.12,Wb-.10,2.26,.06],[-L+.34,Wb-.005,2.26,.06],
      [L-.26,Wb-.005,2.26,.06],[L-.09,Wb-.08,2.26,.06]
    ]);
    shell(glass,2.25,[
      [-L+.20,Wb-.13,3.14,.07],[-L+.38,Wg-.01,3.16,.06],
      [L-.32,Wg-.01,3.16,.06],[L-.14,Wb-.11,3.14,.06]
    ]);
    shell(paint,3.15,[
      [-L+.21,Wb-.12,3.35,.07],[-L+.46,Wb-.02,3.43,.08],
      [L-.30,Wb-.02,3.43,.08],[L-.13,Wb-.10,3.38,.07]
    ]);
    shell(cargo,3.41,[
      [-L+.48,Wb-.18,3.53,.05],[-L+.72,Wb-.12,3.55,.05],
      [L-.55,Wb-.12,3.55,.05],[L-.35,Wb-.18,3.53,.05]
    ]);
    // 3 sculpted roof HVAC pods with recessed dark intake louvers.
    for(const z of [-2.15,.15,2.45]){
      cargo.box(0,3.575,z,1.44,.15,1.32,.055);
      for(const d of [-1,1])trim.box(d*.38,3.642,z,.44,.024,.88,.008);
    }
    // 5 recessed window bays per side on both lower and upper decks, corner posts & coach mirrors.
    const mullions=[-3.85,-2.42,-0.99,.44,1.87,3.30];
    for(const d of [-1,1]){
      paint.box(d*(Wb-.05),1.52,-L+.22,.16,.76,.22,.04);
      paint.box(d*(Wb-.05),2.71,-L+.28,.16,.92,.24,.04);
      paint.box(d*(Wb-.05),2.71,L-.22,.16,.92,.24,.04);
      for(const mz of mullions){
        trim.box(d*(Wb-.012),1.515,mz,.058,.74,.095,.012);
        trim.box(d*(Wb-.014),2.705,mz,.058,.91,.095,.012);
      }
      // Horizontal window frames, side rub strip, and curb door divider.
      trim.box(d*(Wb-.010),1.16,-.28,.044,.048,7.32,.010);
      trim.box(d*(Wb-.010),1.86,-.28,.044,.044,7.32,.010);
      trim.box(d*(Wb-.012),2.26,.04,.044,.048,8.12,.010);
      trim.box(d*(Wb-.012),3.15,.04,.044,.048,8.12,.010);
      trim.box(d*(Wb+.004),.78,0,.032,.068,8.15,.010);
      // Extended side coach mirrors on upper & lower stalks.
      trim.box(d*(W+.11),1.56,-L+.26,.076,.34,.15,.020);
      alloy.box(d*(W+.085),1.56,-L+.29,.024,.28,.08,.006);
      trim.box(d*(W+.02),1.73,-L+.26,.22,.034,.042,.008);
      trim.box(d*(W+.02),1.38,-L+.26,.22,.034,.042,.008);
    }
    // Front driver windshield center divider, wipers & glowing amber LED destination sign.
    trim.box(0,1.51,-L+.13,.068,.72,.055,.012);
    trim.box(0,3.26,-L+.22,1.62,.24,.10,.028);
    ledAmber.box(0,3.26,-L+.175,1.42,.15,.045,.014);
    trim.box(0,2.13,-L+.10,1.16,.17,.08,.022);
    ledAmber.box(0,2.13,-L+.065,.96,.10,.035,.010);
    // Curved wheel arches exposing all 4 large r=0.46 transit wheels.
    addWheelArches(trim,trim,base,.082,14,false);
    // Front bumper, radiator grille, headlights, fogs, turn signals, clearance lamps.
    trim.box(0,.46,-L+.09,width-.16,.24,.18,.055);
    trim.box(0,.80,-L+.07,1.22,.26,.09,.032);
    for(let j=0;j<3;j++)alloy.box(0,.72+j*.078,-L+.022,1.08,.024,.020);
    // Detailed rear face: bumper, step, engine louver slats, plate, rear window frame, vertical taillights.
    trim.box(0,.46,L-.09,width-.14,.24,.18,.055);
    alloy.box(0,.57,L-.02,1.68,.038,.055,.010);
    trim.box(0,.95,L-.075,1.48,.58,.065,.022);
    for(let j=0;j<5;j++)alloy.box(0,.73+j*.108,L-.040,1.34,.032,.024,.008);
    trim.box(0,1.46,L-.065,.58,.20,.052,.016);
    alloy.box(0,1.46,L-.035,.46,.13,.028,.008);
    // Upper rear tinted window frame pillars + crossbars.
    for(const d of [-1,1])trim.box(d*.89,2.71,L-.13,.09,.89,.065,.016);
    trim.box(0,3.14,L-.13,1.86,.075,.065,.016);
    trim.box(0,2.27,L-.13,1.86,.075,.065,.016);
    stop.box(0,2.06,L-.055,.98,.092,.068,.018);
    tail.box(0,3.36,L-.12,.22,.072,.062,.016);
    for(const d of [-1,1]){
      const blink=d<0?parts.left:parts.right;
      head.box(d*.86,.74,-L+.065,.30,.14,.10,.028);
      fog.box(d*.86,.46,-L+.015,.22,.075,.045,.020);
      blink.box(d*1.03,.74,-L+.075,.11,.14,.14,.020);
      head.box(d*.92,3.34,-L+.22,.16,.072,.072,.016);
      // Tall dual-column vertical rear taillight assembly + stacked amber blinker + roof marker.
      trim.box(d*.95,1.22,L-.068,.20,1.18,.085,.026);
      tail.box(d*.95,1.08,L-.024,.12,.84,.058,.018);
      blink.box(d*.95,1.65,L-.022,.12,.22,.064,.018);
      tail.box(d*.88,3.35,L-.12,.18,.078,.068,.018);
    }
    return pack(parts);
  }

  if(type==='ramp'){
    const parts={};
    for(const n of ['paint','glass','trim','alloy','head','fog','tail','stop','left','right','strobeRed','strobeBlue','rampGlow','rampGlowAlt'])parts[n]=new Panels();
    const {paint,glass,trim,alloy,head,fog,tail,stop,strobeRed,strobeBlue,rampGlow,rampGlowAlt}=parts;
    const Wcab=W-.048,wt=W-.135;
    // Sculpted cab-over-engine (COE) safety yellow utility cab (z: -3.66 .. -1.56, y: 0.40 .. 2.03).
    shell(paint,.40,[
      [-3.66,Wcab-.09,1.24,.09],[-3.46,Wcab,1.28,.10],
      [-1.72,Wcab,1.28,.09],[-1.56,Wcab-.04,1.26,.08]
    ]);
    const wLow=W-.072;
    glass.join(
      [[-wt,1.91,-3.28],[wt,1.91,-3.28],[wt,1.91,-1.68],[-wt,1.91,-1.68]],
      [[-wLow,1.25,-3.56],[wLow,1.25,-3.56],[wLow,1.25,-1.66],[-wLow,1.25,-1.66]]
    );
    shell(paint,1.89,[
      [-3.32,wt+.02,2.00,.04],[-3.12,wt+.01,2.03,.05],
      [-1.76,wt+.01,2.03,.05],[-1.60,wt+.02,1.99,.04]
    ]);
    // Solid rear cab wall + heavy steel headache rack / rollbar.
    paint.box(0,1.60,-1.62,width-.18,.78,.14,.035);
    trim.box(0,1.66,-1.54,1.10,.34,.045,.012);
    trim.box(0,2.01,-1.48,1.92,.09,.09,.022);
    for(const d of [-1,1]){
      trim.box(d*.92,1.68,-1.48,.09,.74,.09,.020);
      trim.box(d*.46,1.80,-1.48,.05,.46,.05,.012);
      // Cab A-pillars, rear door posts, door handles, side boarding steps & tall truck mirrors.
      const p=[d*(wLow+.01),1.25,-3.56-.05],q=[d*(wLow+.01),1.25,-3.56+.06];
      const v=[d*(wt+.01),1.91,-3.28+.06],k=[d*(wt+.01),1.91,-3.28-.05];
      if(d>0)paint.quad(p,k,v,q);else paint.quad(p,q,v,k);
      trim.box(d*(Wcab-.004),1.58,-1.72,.05,.66,.12,.014);
      trim.box(d*(Wcab+.002),1.05,-2.15,.038,.045,.18,.012);
      trim.box(d*(Wcab-.01),.52,-3.08,.09,.22,.46,.020);
      alloy.box(d*(Wcab+.005),.46,-3.08,.075,.036,.38,.008);
      trim.box(d*(W+.10),1.56,-3.36,.075,.38,.14,.020);
      trim.box(d*(W+.01),1.76,-3.36,.20,.032,.038,.008);
      trim.box(d*(W+.01),1.36,-3.36,.20,.032,.038,.008);
      // Dual amber roof warning beacons (top at y = 2.15 = H).
      trim.box(d*.56,2.045,-2.36,.22,.036,.22,.010);
    }
    strobeRed.box(-.56,2.105,-2.36,.17,.092,.17,.042);
    strobeBlue.box(.56,2.105,-2.36,.17,.092,.17,.042);
    // Front utility bumper, tow hooks, recessed dark radiator grille with horizontal chrome slats.
    trim.box(0,.52,-3.64,width-.08,.24,.22,.048);
    trim.box(0,.90,-3.65,1.46,.34,.10,.032);
    for(let j=0;j<3;j++)alloy.box(0,.80+j*.098,-3.695,1.32,.028,.020);
    for(const d of [-1,1]){
      const blink=d<0?parts.left:parts.right;
      alloy.box(d*.54,.50,-3.74,.09,.06,.06,.014);
      head.box(d*.88,.76,-3.65,.28,.16,.10,.026);
      fog.box(d*.88,.52,-3.72,.20,.07,.045,.018);
      blink.box(d*1.04,.84,-3.60,.10,.15,.16,.020);
    }
    // Ramp slope constants (z=+3.66, y=0.14 -> z=-1.42, y=1.48).
    const zFront=-1.42,zRear=3.66,yFront=1.43,yRear=.11;
    const dz=zRear-zFront,dy=yFront-yRear;
    const slopeLen=Math.hypot(dz,dy),pitch=Math.atan2(dy,dz);
    const zMid=(zFront+zRear)*.5,yMid=(yFront+yRear)*.5;
    // Heavy matte-steel chassis side beams (strictly below deck), fuel tank, toolbox & tapered bed skirts.
    for(const d of [-1,1]){
      trim.box(d*.76,.48,-.15,.14,.18,3.00,.024);
      slantBox(paint,d*(W-.075),1.04,.02,.12,.30,2.98,pitch,.026);
    }
    alloy.box(-.86,.52,-.34,.32,.32,1.14,.080);
    trim.box(.86,.52,-.34,.32,.32,1.14,.030);
    // Rear wheel fender pods clearing the r=0.41 rear tires cleanly while flanking the sunken ramp chute.
    for(const d of [-1,1]){
      trim.box(d*.975,.91,rear,.24,.14,1.06,.035);
      paint.box(d*.975,.97,rear,.20,.05,1.00,.018);
      trim.box(d*.975,.58,rear-.52,.22,.56,.08,.018);
      trim.box(d*.975,.58,rear+.54,.22,.56,.08,.018);
    }
    addWheelArches(trim,trim,.40,.068,14,false,[front]);
    addWheelArches(trim,trim,.34,.072,14,false,[rear]);
    // Sculpted, drivable slanted steel flatbed ramp (z=+3.66, y=0.14 -> z=-1.42, y=1.48).
    slantBox(trim,0,yMid,zMid,1.64,.10,slopeLen,pitch,.020);
    // Beveled alloy traction tail lip at ground entry.
    slantBox(alloy,0,.12,3.58,1.62,.045,.28,pitch+.08,.012);
    // Raised structural side rails along the slanted ramp deck (strictly inside rear tires).
    for(const d of [-1,1]){
      slantBox(trim,d*.835,yMid+.045,zMid,.072,.20,slopeLen,pitch,.016);
      slantBox(alloy,d*.835,yMid+.145,zMid,.082,.048,slopeLen,pitch,.012);
      slantBox(rampGlow,d*.785,yMid+.082,zMid,.028,.036,slopeLen-.35,pitch,.008);
    }
    // 4 bold glowing forward-pointing chevron arrows embedded cleanly (+16 mm above deck normal).
    const chevZ=[1.78,.62,-.54,-1.70];
    for(let i=0;i<chevZ.length;i++){
      const lz=chevZ[i];
      const cx=0,cy=yMid-lz*Math.sin(pitch),cz=zMid+lz*Math.cos(pitch);
      addChevron(i&1?rampGlowAlt:rampGlow,cx,cy,cz,pitch,.62,.34,.26,.22,.024,.066);
    }
    // Open-center rear tail corner bumpers (keeps center ramp chute unobstructed) & hazard taillight pods.
    for(const d of [-1,1]){
      const blink=d<0?parts.left:parts.right;
      trim.box(d*.97,.22,3.58,.26,.16,.18,.024);
      trim.box(d*.975,.54,rear+.60,.24,.24,.08,.022);
      tail.box(d*.95,.54,rear+.635,.10,.14,.045,.014);
      stop.box(d*.95,.66,rear+.635,.12,.06,.045,.012);
      blink.box(d*1.04,.54,rear+.635,.075,.14,.045,.014);
      tail.box(d*.94,.22,3.66,.16,.09,.055,.016);
      blink.box(d*1.03,.22,3.66,.07,.09,.055,.014);
    }
    return pack(parts);
  }

  const suv=type==='suv',gt=type==='coupe',van=type==='van';
  const parts={};
  for(const name of ['paint','glass','trim','alloy','head','fog','tail','stop','left','right'])parts[name]=new Panels();
  const {paint,glass,trim,alloy,head,fog,tail,stop}=parts;
  const belt=van?1.12:suv?1.06:gt?.77:.88;
  const roof=van?2.04:suv?H-.105:H;
  const side=W-.082;
  if(van){
    shell(paint,.30,[[-L+.04,.83,1.04,.10],[-L+.21,side,belt,.10],[-.87,side,belt,.08]]);
    const cargo=parts.cargo=new Panels();
    shell(cargo,.69,[[-.86,W-.09,H-.08,.10],[-.76,W-.025,H,.11],[L-.17,W-.025,H,.11],[L-.085,W-.09,H-.06,.09]]);
    trim.box(0,.52,.7,1.78,.34,3.82,.08);
    // Two inset roll-up panels, central seam, latch bars and recessed locks.
    trim.box(0,1.56,L-.078,1.82,1.64,.033,.055);
    for(const d of [-1,1]){
      cargo.box(.447*d,1.56,L-.053,.864,1.57,.045,.03);
      alloy.box(.29*d,1.56,L-.023,.043,1.42,.032);
      trim.box(.29*d,1.12,L-.015,.16,.074,.03);
      for(let j=0;j<6;j++)alloy.box(d*(W-.022),.92+j*.25,.92,.044,.045,3.26,.012);
      for(const z of [-.7,2.47])alloy.box(d*(W-.026),1.57,z,.045,1.61,.078);
      tail.box(d*.78,2.345,L-.047,.15,.069,.077,.02);
      head.box(d*.78,2.35,-.824,.15,.078,.08,.02);
    }
  }else{
    const nose=gt?.50:suv?.92:.65;
    shell(paint,gt?.135:suv?.265:.205,[
      [-L+.055,W-.19,nose,.088],[-L+.26,W-.075,nose+.065,.105],
      [front,W-.035,belt-.05,.104],[-.71,W-.049,belt,.092],
      [.59,W-.052,belt+.012,.097],[rear,W-.029,belt+.036,.10],
      [L-.26,W-.061,belt+.015,.096],[L-.05,W-.132,belt-(gt?.045:.018),.067]
    ]);
  }
  // Raked glazing with a narrower roof, independent A/C pillars and window dividers.
  const [a,b,c,e]=van?[-2.56,-2.29,-1.04,-.94]:suv?[-1.34,-.71,1.77,2.20]:
    gt?[-1.32,-.41,.48,1.86]:[-1.26,-.53,.80,1.67];
  const low=belt-.034,high=roof-.069,top=side-(suv||van?.082:.167);
  const corners=(y,w,z1,z2)=>[[-w,y,z1],[w,y,z1],[w,y,z2],[-w,y,z2]];
  const lower=corners(low,side,a,e),upper=corners(high,top,b,c);
  glass.join(upper,lower);
  shell(paint,high-.012,[[b-.04,top+.015,roof-.02,.022],[b+.13,top,roof,.035],
    [c-.09,top,roof,.035],[c+.066,top+.014,roof-.024,.022]]);
  for(const d of [-1,1]){
    const pillar=(z1,z2,w,part)=>{
      const x=d*(side+.009),t=d*(top+.01);
      const p=[x,low,z1-w],q=[x,low,z1+w],v=[t,high,z2+w],k=[t,high,z2-w];
      if(d>0)part.quad(p,k,v,q);else part.quad(p,q,v,k);
    };
    pillar(a,b,.057,paint);pillar(e,c,gt?.11:.085,paint);
    if(!van)pillar(gt?.17:.235,gt?.14:.27,.045,trim);
    if(suv)pillar(1.27,1.23,.041,trim);
    alloy.box(d*side,belt+.009,(a+e)/2,.028,.023,e-a);
    paint.box(d*(W-.075),belt+.106,a+.29,.15,.096,.205,.038);
    trim.box(d*(W-.054),belt-.125,van?-1.15:.07,.035,.04,.18,.012);
    if(!gt&&!van)trim.box(d*(W-.041),belt-.104,1.10,.034,.04,.17,.012);
    trim.box(d*(W-.067),van?.36:gt?.175:suv?.305:.232,(front+rear)/2,.108,.105,rear-front-.54,.032);
    if(suv){
      for(const z of [-.45,1.42])trim.box(d*.68,roof+.029,z,.09,.058,.13);
      alloy.box(d*.68,roof+.073,.48,.071,.064,2.31,.023);
    }
    // The dark wheel well sits behind the tire face, the painted/black lip just outside it.
    for(const z of [front,rear]){
      const steps=suv?6:14;
      const arc=(i,radius,x)=>{
        const t=i*Math.PI/steps;
        const y=Math.sin(t),l=Math.cos(t),k=suv?1/Math.max(.81,Math.abs(y),Math.abs(l)):1;
        return [d*x,r+y*radius*k,z+l*radius*k];
      };
      for(let i=0;i<steps;i++){
        const j=i+1;
        const arch=(panel,inner,outer,x)=>{
          const p=arc(i,inner,x),q=arc(i,outer,x),v=arc(j,outer,x),k=arc(j,inner,x);
          if(!inner){
            if(d>0)panel.vertices.push(...p,...v,...q);
            else panel.vertices.push(...p,...q,...v);
          }else if(d>0)panel.quad(p,k,v,q);else panel.quad(p,q,v,k);
        };
        arch(trim,0,r+.043,W-.024);
        arch(suv||van?trim:paint,r+.012,r+(suv?.083:.052),W);
      }
    }
  }
  const bumper=van?.415:suv?.443:gt?.255:.33;
  trim.box(0,bumper,-L+.117,width-.25,.19,.21,.063);
  trim.box(0,bumper,L-.11,width-.22,.187,.194,.06);
  alloy.box(0,bumper-.064,L-.022,gt?1.32:1.05,.044,.04,.014);
  const frontY=van?.82:suv?.788:gt?.441:.553;
  trim.box(0,frontY-.048,-L+.055,.89,gt?.099:.214,.084,.038);
  for(let j=0;j<(gt?1:3);j++)alloy.box(0,frontY-.105+j*.057,-L+.009,.756,.018,.015);
  const tailY=van?.584:suv?.926:gt?.625:.717;
  trim.box(0,tailY,L-.066,width-.22,.145,.102,.039);
  if(!van&&!suv)tail.box(0,tailY,L-.020,1.46,gt?.032:.045,.032,.01);
  alloy.box(0,tailY-.149,L-.024,.385,.122,.041,.018);
  for(const d of [-1,1]){
    const blink=d<0?parts.left:parts.right;
    head.box(d*(W-.289),frontY,-L+.054,.341,gt?.067:.114,.106,.026,d*(gt?.16:.045));
    fog.box(d*(W-.285),bumper,-L+.021,.21,.056,.042,.021);
    blink.box(d*(W-.095),frontY,-L+.064,.128,.116,.155,.022);
    blink.box(d*(W-.086),tailY,L-.052,.158,gt?.114:.142,.138,.024);
    blink.box(d*(W+.002),belt+.106,a+.29,.028,.034,.155,.008);
    tail.box(d*(W-.30),tailY,L-.041,.291,gt?.061:.104,.082,.024,d*(gt?.22:0));
    if(suv)tail.box(d*.77,1.146,L-.063,.095,.51,.10,.029);
    if(gt){
      trim.box(d*.52,.87,1.89,.071,.306,.143,.025);
      trim.box(d*.868,1.05,1.94,.044,.191,.38,.02);
      for(let j=0;j<3;j++)alloy.box(d*(.26+j*.128),.219,L-.052,.03,.145,.10,.012);
    }
  }
  if(gt){
    parts.wing=new Panels();
    parts.wing.box(0,1.033,1.96,1.762,.069,.306,.024);
  }
  if(suv)paint.box(0,high+.029,1.95,1.58,.075,.465,.028);
  const stopZ=van?L-.024:suv?2.173:gt?2.115:1.67;
  stop.box(0,van?2.31:suv?high:gt?1.031:belt+.046,stopZ,.74,.068,.054,.016);
  const geometry={};
  for(const key in parts)geometry[key]=parts[key].geometry();
  return {spec,geometry,wheels:wheels(r)};
}

function createFleet(scene,fx,u){
  const models=designs.map(buildDesign),materials=new Set();
  function cel(color,id,spec=0,emission=color,strength=0){
    const mat=createCelMRTMaterial(u,{color,id,spec,emission,strength,protect:true,speedProtect:false,pulse:0});
    materials.add(mat);return mat;
  }
  const finishes=paints.map(color=>cel(color,.27,.41));
  const patrolPaint=cel('#162238',.27,.48);
  const busPaints=['#1c7a66','#255b8a','#b53238'].map(color=>cel(color,.27,.38));
  const rampPaint=cel('#e0911b',.27,.36);
  const surfaces={
    paint:finishes[0],glass:cel('#244052',.53,.82),trim:cel('#263340',.14,.11),
    alloy:cel('#bdc8c6',.67,.63),cargo:cel('#e8e5d9',.39,.17),wing:cel('#31405a',.86,.62),
    fog:cel('#d4ad74',.77,.13,'#ffbe50'),stop:cel('#771b2e',.77),left:cel('#a66428',.77),
    ledAmber:cel('#ffab22',.77,.16,'#ff9a14',6.5)
  };
  surfaces.right=surfaces.left;
  surfaces.strobeRed=cel('#ff1c32',.77,.28,'#ff1c32',14);
  surfaces.strobeBlue=cel('#1890ff',.77,.28,'#1890ff',14);
  surfaces.rampGlow=cel('#8cfce0',.77,.18,'#58ffd2',11.5);
  surfaces.rampGlowAlt=cel('#f4c44e',.77,.18,'#ffae24',5.2);
  const strobeRedOff=cel('#5c1622',.77,.52),strobeBlueOff=cel('#143b66',.77,.52),amberOff=cel('#694514',.77,.42);
  const rampGlowDim=cel('#d99f26',.77,.18,'#ffae24',3.6);
  const bright=cel('#ff261c',.77,0,'#ff0e18',13.2),amber=cel('#ffb228',.77,0,'#ff9400',9.8);
  const tire=cel('#1f2934',.14,.04),hub=cel('#a6b9c3',.66,.72);
  const plane=new T.PlaneGeometry(4.5,9).rotateX(-Math.PI/2);
  const root=new T.Group(),lights=new T.Group();
  scene.add(root);fx.add(lights);
  const frame=sampleLane(0,0),matrix=new T.Matrix4(),back=new T.Vector3();
  function makeSlot(){
    const car=new T.Group(),body=new T.Group(),parts={},axles=[];
    const pool=createGroundPoolFXMaterial(u,{color:'#ffedbe',falloff:2.6,softSpan:.055});
    materials.add(pool);
    const spot=new T.Mesh(plane,pool);
    root.add(car);lights.add(spot);car.add(body);
    car.visible=spot.visible=false;
    function mesh(parent,geometry,material){
      const m=new T.Mesh(geometry,material);
      m.layers.enable(1);parent.add(m);return m;
    }
    for(const key in surfaces)parts[key]=mesh(body,models[0].geometry[key]||models[0].geometry.paint,surfaces[key]);
    // The lead vehicle can be under cover while the rest are still in daylight.
    const head=cel('#cadada',.77,.27,'#fff4d6'),tail=cel('#ab283b',.77,.23,'#ff192c');
    parts.head=mesh(body,models[0].geometry.head,head);
    parts.tail=mesh(body,models[0].geometry.tail,tail);
    for(let i=0;i<4;i++){
      const pivot=new T.Group();car.add(pivot);axles.push(pivot);
      for(const mat of [tire,hub]){
        const m=mesh(pivot,models[0].wheels[0],mat);
        if(!(i&1))m.rotation.y=Math.PI;
      }
    }
    return {car,body,parts,axles,spot,head,tail};
  }
  function fit(slot,index,color){
    const {geometry,wheels,spec}=models[index],{car,parts,axles}=slot;
    car.visible=true;
    for(const key in parts){
      parts[key].visible=!!geometry[key];
      if(geometry[key])parts[key].geometry=geometry[key];
    }
    parts.paint.material=spec.type==='patrol'?patrolPaint
      :spec.type==='bus'?busPaints[color%busPaints.length]
      :spec.type==='ramp'?rampPaint
      :finishes[color];
    for(let i=0;i<4;i++){
      const wheel=axles[i];
      wheel.position.set((i&1?1:-1)*(spec.width/2-.125),spec.r,i<2?spec.front:spec.rear);
      wheel.children[0].geometry=wheels[0];wheel.children[1].geometry=wheels[1];
    }
  }
  function present(slots,alpha,weather){
    const mode=weather.headlight,lit=mode!=='daytime',fog=mode==='fog'||mode==='low-fog'||mode==='fog-low';
    const head=mode==='high'?4.5:mode==='fog'?.8:lit?2.8:0;
    surfaces.fog.uniforms.uGlow.value=fog?3.8:0;
    const intensity=mode==='high'?.59:fog?.46:.31;
    for(let i=0;i<slots.length;i++){
      const v=slots[i];if(!v.active)continue;
      const {car,body,parts,axles,spot,spec}=v;
      const s=T.MathUtils.lerp(v.prevS,v.s,alpha),lane=T.MathUtils.lerp(v.prevLane,v.lane,alpha);
      const {pos,right,up,tangent}=sampleLane(s,lane,0,frame);
      const shelter=T.MathUtils.smoothstep(Math.max(frame.shelter,.35*u.uShelter.value),.05,.48);
      v.head.uniforms.uGlow.value=Math.max(head,2.8*shelter)+.6*shelter;
      v.tail.uniforms.uGlow.value=(lit?2.5:.44)+(lit?.56:2.16)*shelter;
      car.position.copy(pos).sub(u.uOriginOffset.value);
      matrix.makeBasis(right,up,back.copy(tangent).negate());
      car.quaternion.setFromRotationMatrix(matrix);
      const phase=v.state==='evading'?v.clock/CHANGE:0;
      const steer=(v.targetLane-v.from)*Math.sin(Math.PI*phase);
      car.rotateY(-.085*steer);body.rotation.z=.064*steer*Math.cos(phase*Math.PI);
      const spin=-(v.spin-(v.s-s)/spec.r);
      for(let j=0;j<4;j++)axles[j].rotation.x=spin;
      parts.stop.material=v.braking?bright:surfaces.stop;
      const strobe=(Math.floor(u.uTime.value*7.5+v.slot)&1)===0;
      if(spec.type==='ramp'){
        parts.strobeRed.material=strobe?amber:amberOff;
        parts.strobeBlue.material=strobe?amberOff:amber;
      }else{
        parts.strobeRed.material=strobe?surfaces.strobeRed:strobeRedOff;
        parts.strobeBlue.material=strobe?strobeBlueOff:surfaces.strobeBlue;
      }
      const chase=(Math.floor(u.uTime.value*4.2+v.slot)&1)===0;
      parts.rampGlow.material=chase?surfaces.rampGlow:rampGlowDim;
      parts.rampGlowAlt.material=chase?rampGlowDim:surfaces.rampGlow;
      parts.tail.material=v.braking?bright:v.tail;
      const blink=v.signal!==0&&((v.clock+(v.state==='evading'?v.noticeTime:0))*2.4)%1<.56;
      parts.left.material=blink&&v.signal<0?amber:surfaces.left;
      parts.right.material=blink&&v.signal>0?amber:surfaces.right;
      spot.material.uniforms.uIntensity.value=intensity*(lit?1:T.MathUtils.smoothstep(frame.shelter,.05,.32));
      spot.visible=spot.material.uniforms.uIntensity.value>.001;
      if(spot.visible){
        spot.quaternion.copy(car.quaternion);
        spot.position.copy(car.position).addScaledVector(tangent,spec.length*.5+3.4).addScaledVector(up,.072);
      }
    }
  }
  function dispose(){
    scene.remove(root);fx.remove(lights);
    for(const m of models){
      for(const key in m.geometry)m.geometry[key].dispose();
      for(const g of m.wheels)g.dispose();
    }
    materials.forEach(m=>m.dispose());plane.dispose();
  }
  return {makeSlot,fit,present,dispose};
}

// Distances and speeds inside the simulation are metres and m/s, including on bends.
export function createTrafficSystem(scene,fxScene,u){
  const fleet=createFleet(scene,fxScene,u);
  const slots=Array.from({length:SLOTS},(_,slot)=>({
    ...fleet.makeSlot(),slot,active:false,serial:0,spec:designs[0],s:0,prevS:0,lane:0,prevLane:0,
    from:0,targetLane:0,mask:0,v:0,cruise:0,state:'cruising',signal:0,clock:0,spin:0,
    noticeTime:NOTICE,weaveIn:3.5,suddenBrakeIn:4.5,suddenBrakeLeft:0,brakeLead:0,brakeTarget:0,isTest:false,
    braking:false,passed:false,considered:false
  }));
  const order=new Array(slots.length);
  let rules=modes.casual,active=0,avoidances=0,serial=0,spawnIn=0,steady=0,lastSpeed=0,lastLane=0;
  let seed=0;
  function random(){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }
  let capacity=rules.max;
  function nextInterval(kmh=0){
    const interval=rules.interval+rules.jitter*random();
    if(rules!==modes.challenge||kmh<FAST_KMH)return interval;
    // Two extra arrivals over a typical 420 m approach to 90 km/h traffic.
    const approachSeconds=420*3.6/(kmh-90);
    const mean=rules.interval+.5*rules.jitter;
    return interval/(1+EXTRA_CARS*mean/approachSeconds);
  }
  function release(v){
    v.active=v.car.visible=v.spot.visible=false;active--;
  }

  // Keep the short row limit fixed so a sudden slowdown still leaves two lanes open.
  let wallSpan=SPAN;
  // A signaling car reserves two lanes but counts as one vehicle. Clearing
  // the two lowest set bits leaves a nonzero mask only for 3+ lanes.
  function blocksRow(count,mask){
    const rest=mask&(mask-1);
    return count>2||(rest&(rest-1))!==0;
  }
  const isTall = spec => spec && spec.height >= 2.4;
  const RAMP_CLEAR_AHEAD = 85;
  const ROADWORK_TAPER_LEAD = 20;
  function roadworkApproachStart(s, lane) {
    if (lane !== 0 && lane !== 3) return Infinity;
    const baseCycle = Math.max(1, Math.floor((s - ROADWORK_ZONE_OFFSET - ROADWORK_ZONE_LENGTH) / ROUTE_PERIOD));
    for (let c = baseCycle; c <= baseCycle + 2; c++) {
      const rwLane = (c & 1) === 0 ? 0 : 3;
      if (rwLane !== lane) continue;
      const taperStart = c * ROUTE_PERIOD + ROADWORK_ZONE_OFFSET - ROADWORK_TAPER_LEAD;
      const zoneEnd = c * ROUTE_PERIOD + ROADWORK_ZONE_OFFSET + ROADWORK_ZONE_LENGTH;
      if (zoneEnd >= s - 10) return taperStart;
    }
    return Infinity;
  }
  function conflictsRampCorridor(s, lane, typeIndex, ignore = null) {
    const bit = 1 << lane;
    const spec = designs[typeIndex];
    const tall = isTall(spec);
    const ramp = spec.type === 'ramp';
    if (!tall && !ramp) return false;
    for (let j = 0; j < slots.length; j++) {
      const b = slots[j];
      if (!b.active || b === ignore || !(b.mask & bit)) continue;
      if (ramp && isTall(b.spec) && b.s >= s - 6 && b.s <= s + RAMP_CLEAR_AHEAD) return true;
      if (tall && b.spec.type === 'ramp' && s >= b.s - 6 && s <= b.s + RAMP_CLEAR_AHEAD) return true;
    }
    return false;
  }

  // Test each possible rearmost car in a window containing the new reservation.
  function wouldWall(s,mask,self=null){
    for(let i=-1;i<slots.length;i++){
      if(i>=0&&!slots[i].active)continue;
      const start=i<0?s:slots[i].s;
      if(start>s||s-start>wallSpan)continue;
      const checkRow=rules===modes.challenge&&s-start<=ROW_SPAN;
      let lanes=mask|getRoadworkBlockedMask(start,75),row=mask,count=1;
      for(let j=0;j<slots.length;j++){
        const b=slots[j];
        if(!b.active||b===self||b.s<start||b.s-start>wallSpan)continue;
        lanes|=b.mask;
        if(checkRow&&b.s-start<=ROW_SPAN){row|=b.mask;count++;}
      }
      if(lanes===ALL||(checkRow&&blocksRow(count,row)))return true;
    }
    return false;
  }
  function place(s,lane,kmh,index,test=false){
    let i=0;while(slots[i].active)i++;
    const v=slots[i];
    v.active=true;active++;v.serial=++serial;v.spec=designs[index];
    v.s=v.prevS=s;v.lane=v.prevLane=v.from=v.targetLane=lane;
    v.mask=1<<lane;v.v=v.cruise=kmh/3.6;
    v.state='cruising';v.clock=v.signal=v.spin=0;
    v.noticeTime=NOTICE;v.weaveIn=2.5+random()*5.5;
    v.suddenBrakeIn=3.0+random()*7.0;v.suddenBrakeLeft=0;v.brakeLead=0;v.brakeTarget=v.cruise;
    v.isTest=!!test;
    v.passed=v.braking=false;v.considered=test;
    fleet.fit(v,index,Math.floor(random()*paints.length));
    return v.slot;
  }
  let lastSeed=83617;
  function reset(mode='casual',s=0,playerLane=1,customSeed){
    if(mode!=='casual'&&mode!=='challenge')throw new RangeError('Invalid mode');
    for(let i=0;i<slots.length;i++)if(slots[i].active)release(slots[i]);
    wallSpan=SPAN;rules=modes[mode];capacity=rules.max;avoidances=steady=0;
    if(Number.isInteger(customSeed)){
      seed=(customSeed>>>0)||1;
    }else{
      seed=rules===modes.challenge?(Math.random()*4294967296)>>>0:83617;
    }
    lastSeed=seed;
    if(rules===modes.casual){
      const safeLane=(station,l)=>{
        const blocked=getRoadworkBlockedMask(station,75);
        if(!(blocked&(1<<l)))return l;
        return l===0?1:l===3?2:l;
      };
      place(s+26,safeLane(s+26,2),83,0);place(s+53,safeLane(s+53,0),139,2);
      place(s+83,safeLane(s+83,0),89,1);place(s+130,safeLane(s+130,3),70,3);
    }else{
      let distance=34+random()*12;
      for(let i=0;i<8;i++){
        spawn(s,0,0,distance,playerLane);
        distance+=19+random()*8;
      }
    }
    spawnIn=nextInterval();
  }
  function spawn(playerS,kmh,extension,opening=0,playerLane=1){
    const dense=rules===modes.challenge;
    const roll=random(),band=roll<rules.slow?0:roll<rules.medium?2:4;
    const speed=T.MathUtils.lerp(rules.ranges[band],rules.ranges[band+1],random());
    let type=band===4?2:band===0&&random()<.58?3:dense&&band===0?1:random()<.5?0:1;
    if(!opening){const special=random();if(special<.08)type=4;else if(special<.16)type=5;else if(special<.22)type=6;}
    if(opening){
      // Try every lane once, leaving the rider's immediate approach clear.
      const first=Math.floor(random()*LANE_COUNT);
      for(let i=0;i<LANE_COUNT;i++){
        const lane=(first+i)%LANE_COUNT;
        if(opening<75&&Math.abs(lane-playerLane)<.65)continue;
        if(!(getRoadworkBlockedMask(playerS+opening,75)&(1<<lane))&&!conflictsRampCorridor(playerS+opening,lane,type)&&!wouldWall(playerS+opening,1<<lane)){
          place(playerS+opening,lane,speed,type);
          return;
        }
      }
      return;
    }
    const behind=speed>kmh+8&&random()<.75;
    for(let i=0;i<(dense?24:12);i++){
      const lane=type===6?1+Math.floor(random()*2):band===4?Math.floor(random()*2):dense&&band===0&&i<2?2+Math.floor(random()*2):Math.floor(random()*LANE_COUNT);
      const s=playerS+(behind?-71+random()*12:177+extension+random()*Math.min(dense?58:147,465-177-extension));
      const bit=1<<lane;
      if((getRoadworkBlockedMask(s,75)&bit)||conflictsRampCorridor(s,lane,type)||wouldWall(s,bit))continue;
      let safe=true;
      for(let j=0;j<slots.length;j++){
        const b=slots[j];
        if(b.active&&(b.mask&bit)&&Math.abs(b.s-s)<(dense?15:19)){safe=false;break;}
      }
      if(safe){place(s,lane,speed,type);return;}
    }
  }
  function spawnTrafficTest(playerS,lane,rel,kmh,index=0){
    if(!Number.isInteger(lane)||lane<0||lane>=LANE_COUNT||!Number.isFinite(rel)||
      !Number.isFinite(kmh)||kmh<0||!Number.isInteger(index)||!designs[index])throw new RangeError('Invalid test car');
    const s=playerS+rel,bit=1<<lane;
    for(let i=0;i<slots.length;i++){
      const b=slots[i];
      if(b.active&&(b.mask&bit)&&Math.abs(b.s-s)<12)release(b);
    }
    // The probe owns its requested station, but never bypasses the population or wall limits.
    while(active>=capacity||wouldWall(s,bit)){
      let victim=null;
      for(let i=0;i<slots.length;i++){
        const b=slots[i];
        if(!b.active||(active<capacity&&Math.abs(b.s-s)>wallSpan))continue;
        if(!victim||Math.abs(b.s-playerS)>Math.abs(victim.s-playerS))victim=b;
      }
      release(victim);
    }
    return place(s,lane,kmh,index,true);
  }
  function clearRecovery(playerS,lane,culprit){
    for(let i=0;i<slots.length;i++){
      const b=slots[i];
      if(b.active&&(b.serial===culprit||((b.mask&(1<<lane))&&Math.abs(b.s-playerS)<=55)))release(b);
    }
  }
  function clearSide(v,lane,courtesy){
    if(lane<0||lane>=LANE_COUNT)return false;
    const bit=1<<lane;
    if((getRoadworkBlockedMask(v.s,75)&bit)||(getRoadworkBlockedMask(v.s+60,35)&bit))return false;
    if(isTall(v.spec)){
      for(let i=0;i<slots.length;i++){
        const b=slots[i];
        if(b!==v&&b.active&&b.spec.type==='ramp'&&(b.mask&bit)&&v.s>=b.s-6&&v.s<=b.s+RAMP_CLEAR_AHEAD)return false;
      }
    }
    for(let i=0;i<slots.length;i++){
      const b=slots[i];
      if(b===v||!b.active||!(b.mask&bit))continue;
      const gap=b.s-v.s,clearance=(v.spec.length+b.spec.length)*.5+(courtesy?60:6);
      if(sweptOverlap(gap,gap+(b.v-v.v)*LOOK,0,0,clearance,0))return false;
    }
    return !wouldWall(v.s,bit|v.mask,v);
  }
  function finish(v,lane){
    v.from=v.lane=v.targetLane=lane;v.mask=1<<lane;
    v.clock=v.signal=0;v.state='cruising';
  }
  function plan(v,dt,playerS,playerLane,kmh){
    if(v.spec.type==='ramp') { v.weaveIn=999; v.suddenBrakeLeft=0; v.suddenBrakeIn=999; }
    if(v.state==='signaling'){
      // Abort any merge aimed into an upcoming closed roadwork lane immediately.
      if((getRoadworkBlockedMask(v.s,75)|(getRoadworkBlockedMask(v.s+85,25)))&(1<<v.targetLane)){
        finish(v,v.from);return;
      }
      v.clock+=dt;
      if(v.clock+1e-9>=v.noticeTime){
        const clearance=Math.max(7.5,Math.max(0,kmh/3.6-v.v)*.45);
        const playerBeside=v.s>playerS-7.5&&v.s<playerS+clearance&&Math.abs(playerLane-v.targetLane)<.65;
        if(playerBeside||!clearSide(v,v.targetLane,false)){finish(v,v.from);return;}
        v.state='evading';v.clock=0;avoidances++;
      }
      return;
    }
    if(v.state==='evading'){
      v.clock+=dt;
      const t=Math.min(1,v.clock/CHANGE);
      v.lane=v.from+v.signal*t*t*(3-2*t);
      if(v.clock+1e-9>=CHANGE)finish(v,v.targetLane);
      return;
    }
    // High-priority roadwork merge: begin looking 165 m before taper cones & merge inward cleanly.
    const rwStart=roadworkApproachStart(v.s,v.from);
    if(!v.isTest&&v.spec.type!=='ramp'&&rwStart-v.s<=165){
      const inward=v.from===0?1:v.from===3?2:-1;
      if(inward>=0&&clearSide(v,inward,false)){
        v.targetLane=inward;v.signal=inward-v.from;v.mask|=1<<inward;
        v.noticeTime=rwStart-v.s<60?0.45:0.95;v.state='signaling';v.clock=0;return;
      }
    }
    const relS=v.s-playerS;
    if(!v.isTest&&v.suddenBrakeLeft<=0&&relS>22&&relS<195&&v.v>52/3.6){
      v.suddenBrakeIn-=dt;
      if(v.suddenBrakeIn<=0){
        v.suddenBrakeIn=4.8+random()*8.5;
        if(random()<(rules===modes.challenge?.65:.42)){
          v.suddenBrakeLeft=1.65+random()*1.45;
          v.brakeLead=.28;
          v.brakeTarget=Math.max(30/3.6,v.cruise*(.44+random()*.16));
        }
      }
    }
    let closing=false,courtesy=false,weave=false;
    if(v.suddenBrakeLeft<=0){
      for(let j=0;j<slots.length;j++){
        const b=slots[j];
        if(!b.active||b.s<=v.s||!(v.mask&b.mask)||v.cruise<=b.v)continue;
        const gap=b.s-v.s;
        if(sweptOverlap(gap,gap+(b.v-v.cruise)*LOOK,0,0,(v.spec.length+b.spec.length)*.5+5,0)){
          closing=true;break;
        }
      }
    }
    // Once per encounter, and only on a steady approach. Challenge never looks at the rider.
    if(!closing&&v.suddenBrakeLeft<=0&&rules===modes.casual&&!v.considered&&steady>1.2&&Math.abs(playerLane-v.lane)<.25&&
       relS>22&&relS<52&&kmh>v.v*3.6+10){
      v.considered=true;courtesy=random()<.09;
    }
    if(!v.isTest&&v.spec.type!=='ramp'){
      v.weaveIn-=dt;
      if(!closing&&!courtesy&&v.suddenBrakeLeft<=0&&v.weaveIn<=0&&relS>18&&relS<235){
        v.weaveIn=3.5+random()*6.5;
        weave=random()<(rules===modes.challenge?.72:.50);
      }
    }
    if(v.spec.type==='ramp'||(!closing&&!courtesy&&!weave))return;
    let lane=-1;
    if(weave){
      const dir=random()<.5?-1:1;
      if(clearSide(v,v.from+dir,false))lane=v.from+dir;
      else if(clearSide(v,v.from-dir,false))lane=v.from-dir;
    }else{
      lane=v.from-1;
      if(!clearSide(v,lane,courtesy)){
        lane=v.from+1;if(!clearSide(v,lane,courtesy))return;
      }
    }
    if(lane<0)return;
    v.targetLane=lane;v.signal=lane-v.from;v.mask|=1<<lane;
    v.noticeTime=weave?2.0+random()*.85:1.75+random()*.55;
    v.state='signaling';v.clock=0;
  }

  function move(v,i,dt){
    let desired=v.cruise,limit=Infinity,lanes=v.mask,wall=false;
    // Front cars have moved already. Scan nearest first (in pre-step order).
    // A faster rear car must not close the protected interval separating all four lanes,
    // even if nobody has just spawned or changed lanes. Include both reservations.
    for(let j=i-1;j>=0;j--){
      const b=order[j],gap=b.prevS-v.prevS;
      if(b.mask&v.mask){
        let space=(v.spec.length+b.spec.length)*.5+2;
        if(v.spec.type==='ramp'&&isTall(b.spec))space=Math.max(space,RAMP_CLEAR_AHEAD);
        limit=Math.min(limit,b.s-space);
        desired=Math.min(desired,b.v+Math.max(0,gap-space-2)/LOOK);
      }
      lanes|=b.mask;
      if(lanes===ALL)wall=true;
      // A pair may pass side by side. Hold the third car back even when
      // different cruising speeds bring a previously legal group together.
      const row=rules===modes.challenge&&blocksRow(i-j+1,lanes);
      if(wall||row){
        const span=wall?wallSpan:ROW_SPAN;
        // When acceleration expands the four-lane window over existing cars,
        // preserve the 56 m minimum while the controller opens the wider gap.
        const guard=wall&&rules===modes.challenge&&gap<span?SPAN:span;
        if(gap>=guard)limit=Math.min(limit,b.s-guard-.001);
        desired=Math.min(desired,Math.max(0,b.v+(gap-span-1)/LOOK));
      }
    }
    // Hard physical roadwork barrier: any car still reserving a closed outer lane MUST yield before the taper cones.
    if(!v.isTest&&(v.from===0||v.from===3)){
      const rwTaper=roadworkApproachStart(v.s,v.from);
      if(rwTaper!==Infinity){
        const stopAt=rwTaper-2-v.spec.length*.5;
        const distToStop=stopAt-v.s;
        if(distToStop<95){
          limit=Math.min(limit,stopAt);
          desired=Math.min(desired,Math.max(0,distToStop/1.8));
        }
      }
    }
    let maxDecel=11,suddenActive=false;
    if(v.suddenBrakeLeft>0){
      suddenActive=true;
      v.suddenBrakeLeft=Math.max(0,v.suddenBrakeLeft-dt);
      if(v.brakeLead>0){
        v.brakeLead=Math.max(0,v.brakeLead-dt);
      }else{
        desired=Math.min(desired,v.brakeTarget);
        maxDecel=16;
      }
    }
    const old=v.v;
    v.v=Math.max(0,Math.min(old+dt*3.4,Math.max(old-dt*maxDecel,desired),(limit-v.s)/dt));
    v.braking=suddenActive||v.suddenBrakeLeft>0||v.v<old-.001;
    v.s+=v.v*dt;v.spin=(v.spin+v.v*dt/v.spec.r)%(Math.PI*2);
  }
  function step(dt,playerS,playerLane,kmh){
    if(Math.abs(kmh-lastSpeed)<.05&&Math.abs(playerLane-lastLane)<.001)steady+=dt;else steady=0;
    lastSpeed=kmh;lastLane=playerLane;
    capacity=rules===modes.challenge&&kmh>=FAST_KMH?rules.max+EXTRA_CARS:rules.max;
    wallSpan=SPAN+T.MathUtils.clamp((kmh-350)*.16,0,64);
    let n=0;
    // Stable slot priority for reservations, stable longitudinal priority for integration.
    for(let i=0;i<slots.length;i++){
      const v=slots[i];if(!v.active)continue;
      v.prevS=v.s;v.prevLane=v.lane;
      plan(v,dt,playerS,playerLane,kmh);
      let j=n++;
      while(j>0&&order[j-1].s<v.s){order[j]=order[j-1];j--;}
      order[j]=v;
    }
    // Grow the approach out to 417..465 m, still inside the shortest visible deck.
    const extension=108*T.MathUtils.clamp((kmh-220)/130,0,1)+T.MathUtils.clamp((kmh-350)*.4,0,132);
    const far=playerS+Math.min(465,360+extension);
    for(let i=0;i<n;i++){
      const v=order[i];move(v,i,dt);
      // Guarantee no non-test car ever remains inside a closed roadwork lane [startS - 20, endS].
      const inClosed=!v.isTest&&((v.mask&getRoadworkBlockedMask(v.s+ROADWORK_TAPER_LEAD*.5,ROADWORK_TAPER_LEAD*.5))!==0);
      if(inClosed||v.s<playerS-75||v.s>far)release(v);
    }
    spawnIn-=dt;
    if(spawnIn<=0&&active<capacity){spawn(playerS,kmh,extension);spawnIn=nextInterval(kmh);}
  }
  function snapshot(playerS){
    return slots.filter(v=>v.active).map(v=>({
      slot:v.slot,type:v.spec.type,lane:v.lane,targetLane:v.targetLane,relS:v.s-playerS,
      speed:v.v*3.6,braking:v.braking,signal:v.signal,
      state:v.state,noticeTime:v.noticeTime,signalClock:v.clock,suddenBraking:v.suddenBrakeLeft>0
    }));
  }
  function recenter(delta){
    for(let i=0;i<slots.length;i++){
      const v=slots[i];if(!v.active)continue;
      v.car.position.sub(delta);v.spot.position.sub(delta);
    }
  }
  function dispose(){
    for(let i=0;i<slots.length;i++)if(slots[i].active)release(slots[i]);
    fleet.dispose();
  }
  reset();
  return {slots,reset,step,spawnTrafficTest,clearRecovery,snapshot,recenter,dispose,
    present(alpha,weather){fleet.present(slots,alpha,weather);},
    get seed(){return lastSeed;},
    // On deceleration retire the extra cars naturally, never pop them out in view.
    get max(){return Math.max(capacity,active);},get active(){return active;},get avoidances(){return avoidances;}};
}
