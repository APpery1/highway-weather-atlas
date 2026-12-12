import * as T from 'three';
import './ui/styles.css';
import { createWeatherMachine,weatherKeys,weatherPresets } from './config/weather.js';
import { frameUniforms,syncWeather } from './graphics/mrtMaterials.js';
import { createPipeline } from './graphics/postPipeline.js';
import { createCityTextures,createRoadTextures } from './graphics/textures.js';
import { createSkyWeather } from './world/skyWeather.js';
import { createPelicanBike } from './entities/pelicanBike.js';
import { createTrafficSystem,sweptOverlap } from './entities/traffic.js';
import { createExplosionSystem,CRASH_TIME } from './entities/explosion.js';
import { createViaductSystem } from './world/viaduct.js';
import { createCityscapeSystem } from './world/cityscape.js';
import { LANE_COUNT,laneOffset,sampleLane } from './world/trackMath.js';

const $=id=>document.getElementById(id);
const debug=new URLSearchParams(location.search).get('debug')==='1';
const abort=new AbortController();
const on=(el,name,fn)=>el.addEventListener(name,fn,{signal:abort.signal});
let consoleErrors=0,pageErrors=0,webglErrors=0;
const originalError=console.error;
if(debug){
  console.error=(...args)=>{consoleErrors++;originalError.apply(console,args);};
  on(window,'error',()=>pageErrors++);
  on(window,'unhandledrejection',()=>pageErrors++);
}
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
function boot(){
  const canvas=$('observatory');
  const renderer=new T.WebGLRenderer({canvas,antialias:false,alpha:false,powerPreference:'high-performance'});
  const gl=renderer.getContext(),scene=new T.Scene(),fx=new T.Scene(),u=frameUniforms();
  const machine=createWeatherMachine(),s=machine.state;
  const camera=new T.PerspectiveCamera(48,1,u.uClip.value.x,u.uClip.value.y);
  const pipeline=createPipeline(renderer,u),sky=createSkyWeather(renderer,scene,fx,u);
  const textures=createRoadTextures(renderer),viaduct=createViaductSystem(scene,fx,u,textures);
  const cityTextures=createCityTextures(renderer),cityscape=createCityscapeSystem(scene,fx,u,cityTextures);
  const bike=createPelicanBike(scene,fx,u);
  const traffic=createTrafficSystem(scene,fx,u),explosion=createExplosionSystem(scene,fx,u);
  const shots=[
    {eye:[.95,2.05,5.15],focus:[-.08,1.32,-8.5],fov:48,label:'追尾纵深'},
    {eye:[3.95,1.48,2.35],focus:[-.15,1.08,-.55],fov:41,label:'电影侧后方'},
    {eye:[1.55,.72,3.65],focus:[.18,1.15,-6],fov:58,label:'低机位狂飙'}
  ];
  const themeNames={open:'观景高架',cableBridge:'云江斜拉桥',barrier:'弧形声屏障'};
  let painterly=true,preset=0,speed=90,paused=false,time=0,yaw=0,pitch=0,fps=0;
  let distanceS=0,lane=1,targetLane=1,laneVelocity=0,lean=0,steer=0,braking=false,shotSide=1;
  let previousS=distanceS,previousLane=lane,previousLean=lean,previousSteer=steer;
  let gameMode='casual',crashing=false,crashElapsed=0,invulnerability=0,culprit=0;
  let collisionCount=0,nearMissCount=0,combo=0,bestCombo=0,comboUntil=0;
  let eventText='',eventUntil=0,flashLevel=0;
  const eventBar=$('eventBar'),flash=$('impactFlash');
  let last=0,accumulator=0,frameId=0,hudTime=-1,dirty=true,ticked=false;
  const stepSize=1/60,maxLean=T.MathUtils.degToRad(22),keys=new Set();
  const track=sampleLane(distanceS,lane),view=sampleLane(distanceS,lane);
  const origin=u.uOriginOffset.value,delta=new T.Vector3(),focus=new T.Vector3();
  const laneLights=$('lanes').children;
  const swatches=['#7496a7','#83bbab','#8395c5','#ddb675','#c5dfe3','#bdad8b'];
  const buttons=weatherKeys.map((key,i)=>{
    const b=document.createElement('button'),swatch=document.createElement('i');
    b.style.setProperty('--swatch',swatches[i]);b.title=`${weatherPresets[key].label} [${i+1}]`;
    b.append(swatch,weatherPresets[key].label);$('presets').append(b);
    on(b,'click',()=>setWeather(key));return b;
  });
  function setWeather(key,instant=false){machine.setWeather(key,instant);dirty=true;}
  function setPainterly(enabled){painterly=!!enabled;pipeline.setPainterly(painterly);dirty=true;}
  function setSpeed(kmh){if(!crashing&&Number.isFinite(kmh))speed=clamp(kmh,0,220);dirty=true;}
  function notify(message,duration=1.55){
    eventText=message;eventUntil=time+duration;dirty=true;
  }
  function setMode(mode){
    if(mode===gameMode)return;
    traffic.reset(mode,distanceS);gameMode=mode;
    combo=comboUntil=0;
    notify(mode==='casual'?'休闲模式 · 自由巡航':'挑战模式 · 高速穿插');
  }
  function toggleMode(){setMode(gameMode==='casual'?'challenge':'casual');}
  function resetRun(){
    keys.clear();braking=crashing=false;explosion.reset();
    crashElapsed=invulnerability=culprit=collisionCount=nearMissCount=combo=bestCombo=comboUntil=0;
    distanceS=laneVelocity=lean=steer=accumulator=0;lane=targetLane=shotSide=1;speed=90;
    traffic.reset(gameMode,distanceS);resetInterpolation();syncTrack();notify('重新出发');
  }
  function syncTrack(){
    const {pos,tangent,right}=sampleLane(distanceS,lane,0,track);
    pos.sub(origin);
    if(Math.hypot(pos.x,pos.z)>2000){
      delta.set(pos.x,0,pos.z);
      // The viaduct owns the shared absolute origin; shift it exactly once, before particle phases.
      viaduct.recenter(delta.x,delta.y,delta.z);
      cityscape.recenter(delta);sky.recenter(delta);bike.recenter(delta);
      traffic.recenter(delta);explosion.recenter(delta);
      pos.sub(delta);view.pos.sub(delta);camera.position.sub(delta);focus.sub(delta);
    }
    sky.follow(pos,tangent,right);
  }
  function resetInterpolation(){
    previousS=distanceS;previousLane=lane;previousLean=lean;previousSteer=steer;
  }
  function teleport(metres){
    if(!Number.isFinite(metres))throw new RangeError('Invalid distance');
    distanceS=metres;traffic.reset(gameMode,distanceS);resetInterpolation();syncTrack();dirty=true;draw();
  }
  function setLane(index,instant=true){
    if(!Number.isFinite(index))throw new RangeError('Invalid lane');
    if(crashing)return;
    targetLane=clamp(Math.round(index),0,LANE_COUNT-1);dirty=true;
    if(instant){
      lane=targetLane;laneVelocity=lean=steer=0;shotSide=lane<1.5?1:-1;
      resetInterpolation();syncTrack();draw();
    }
  }
  function cameraPose(laneNow,roll){
    const {pos,tangent,right,up}=view,shot=shots[preset],eye=shot.eye,aim=shot.focus;
    const narrow=clamp((1.15-camera.aspect)/.72,0,1);
    // Keep the eye inside the parapet, trading lateral reach for trailing distance.
    const side=preset===0?1:shotSide,x=laneOffset(laneNow);
    const lateral=clamp(eye[0]*side,-6.55-x,6.55-x);
    const back=Math.sqrt(eye[2]**2+eye[0]**2-lateral**2)+narrow*2.8;
    camera.position.copy(pos).addScaledVector(right,lateral).addScaledVector(up,eye[1]).addScaledVector(tangent,-back);
    focus.copy(pos).addScaledVector(right,aim[0]*side).addScaledVector(up,aim[1]).addScaledVector(tangent,-aim[2]);
    camera.up.copy(up);camera.lookAt(focus);
    camera.position.add(explosion.getCameraShake());
    camera.rotateY(yaw);camera.rotateX(-pitch);camera.rotateZ(roll*(preset===0?.14:.06));
    camera.fov=shot.fov+(preset===0?10*speed/220:0);camera.updateProjectionMatrix();
  }
  function setCamera(index){
    preset=clamp(Math.trunc(index)||0,0,2);shotSide=lane<1.5?1:-1;yaw=pitch=0;dirty=true;
  }
  function trigger(zone=1){sky.triggerLightning(zone);dirty=true;}
  function pause(value){paused=!!value;accumulator=0;last=performance.now();resetInterpolation();dirty=true;}
  function hud(){
    const n=weatherKeys.indexOf(s.weatherKey);
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===n)));
    $('weatherIndex').textContent=`0${n+1} / 06`;
    $('weatherDetail').textContent=s.description;
    $('progress').style.transform=`scaleX(${s.transitionProgress})`;
    $('progressValue').textContent=s.transitioning?`${Math.round(s.transitionProgress*100)}%`:'稳定';
    $('paint').setAttribute('aria-pressed',String(painterly));
    $('mode').setAttribute('aria-pressed',String(gameMode==='challenge'));
    $('speed').disabled=crashing;
    $('nearMiss').textContent=nearMissCount;$('combo').textContent=`×${combo}`;
    $('combo').classList.toggle('on',combo>0);
    eventBar.hidden=!crashing&&time>=eventUntil;
    eventBar.classList.toggle('crash',crashing);
    eventBar.classList.toggle('challenge',gameMode==='challenge');
    if(!eventBar.hidden)eventBar.textContent=crashing?
      `碰撞 · ${(CRASH_TIME-crashElapsed).toFixed(1)} s 后恢复`:eventText;
    $('speedValue').textContent=String(Math.round(speed)).padStart(3,'0');$('speed').value=Math.round(speed);
    $('speedValue').classList.toggle('fast',speed>160);
    $('distance').textContent=(distanceS/1000).toFixed(2);
    $('section').textContent=themeNames[track.zone];
    const current=Math.round(lane);
    $('lanes').setAttribute('aria-label',`第 ${current+1} 车道，共 ${LANE_COUNT} 条`);
    for(let i=0;i<LANE_COUNT;i++){
      laneLights[i].classList.toggle('current',i===current);
      laneLights[i].classList.toggle('target',i===targetLane);
    }
    $('fps').textContent=Math.round(fps);$('simStatus').textContent=paused?'暂停':crashing?'恢复中':invulnerability>0?'保护中':'巡航';
    $('shotNumber').textContent=`0${preset+1}`;$('cameraLabel').textContent=shots[preset].label;
  }
  function drive(){
    const throttle=keys.has('KeyW')||keys.has('ArrowUp'),brake=keys.has('KeyS')||keys.has('ArrowDown');
    braking=brake;
    speed=clamp(speed+stepSize*(brake?-42:throttle?28:0),0,220);
    distanceS+=speed*stepSize/3.6;
    // Critically damped lateral spring, in lanes per second. Road bank is already in the frame.
    const omega=9;
    laneVelocity+=stepSize*(omega*omega*(targetLane-lane)-2*omega*laneVelocity);
    lane=clamp(lane+stepSize*laneVelocity,0,LANE_COUNT-1);
    if(Math.abs(lane-targetLane)+Math.abs(laneVelocity)<1e-5){lane=targetLane;laneVelocity=0;}
    const desired=clamp(-laneVelocity*.115,-maxLean,maxLean);
    lean+=(desired-lean)*.22;
    const desiredSteer=clamp(-laneVelocity*.055,-.22,.22);
    steer+=(desiredSteer-steer)*.28;
  }
  function checkEncounters(){
    const cars=traffic.slots;
    // Resolve impacts first, so a simultaneous adjacent pass cannot award a combo.
    if(invulnerability<=0){
      for(let i=0;i<cars.length;i++){
        const v=cars[i];if(!v.active)continue;
        if(!sweptOverlap(v.prevS-previousS,v.s-distanceS,v.prevLane-previousLane,v.lane-lane,
          1.15+v.spec.length*.5,.26+.33))continue;
        culprit=v.serial;crashing=true;crashElapsed=0;collisionCount++;
        keys.clear();braking=false;speed=laneVelocity=lean=steer=combo=comboUntil=0;
        resetInterpolation();
        explosion.trigger(track.pos,track.right,track.up,track.tangent);
        dirty=true;return;
      }
    }
    for(let i=0;i<cars.length;i++){
      const v=cars[i];if(!v.active)continue;
      const before=v.prevS-previousS,now=v.s-distanceS;
      if(now>6)v.passed=false;
      if(speed<=100||v.passed||before<0||now>=before||now>=3.4)continue;
      const separation=Math.abs(lane-v.lane);
      if(separation<.60||separation>1.38)continue;
      v.passed=true;nearMissCount++;combo++;comboUntil=time+4.2;
      bestCombo=Math.max(bestCombo,combo);
      notify(`擦肩超车 ×${combo} · 差速 +${Math.round(speed-v.v*3.6)} KM/H`,1.28);
    }
  }
  function recover(){
    crashing=false;crashElapsed=0;invulnerability=2.5;
    lane=targetLane=Math.round(lane);laneVelocity=lean=steer=0;shotSide=lane<1.5?1:-1;
    traffic.clearRecovery(distanceS,lane,culprit);
    resetInterpolation();syncTrack();notify('恢复驾驶 · 保护 2.5 s');
  }
  function tick(){
    resetInterpolation();time+=stepSize;
    if(combo&&time+1e-9>=comboUntil){combo=0;dirty=true;}
    if(!crashing)drive();
    syncTrack();
    traffic.step(stepSize,distanceS,lane,speed);
    if(crashing){
      crashElapsed+=stepSize;explosion.update(stepSize);
      if(crashElapsed+1e-9>=CRASH_TIME)recover();
    }else{
      checkEncounters();
      if(invulnerability>0)invulnerability=invulnerability<=stepSize+1e-9?0:invulnerability-stepSize;
    }
    machine.update(stepSize);sky.step(stepSize,s,speed);
    bike.update(stepSize,time,speed,laneVelocity,braking,s);
    ticked=true;
  }
  function advance(seconds){
    accumulator+=seconds;
    while(accumulator+1e-10>=stepSize){tick();accumulator-=stepSize;}
  }
  function draw(alpha=1){
    const metres=T.MathUtils.lerp(previousS,distanceS,alpha),laneNow=T.MathUtils.lerp(previousLane,lane,alpha);
    const roll=T.MathUtils.lerp(previousLean,lean,alpha),steerNow=T.MathUtils.lerp(previousSteer,steer,alpha);
    const {pos,tangent,right,up}=sampleLane(metres,laneNow,0,view);
    pos.sub(origin);u.uDeckY.value=pos.y;
    viaduct.update(metres);cityscape.update(metres,pos);
    bike.setPose(pos,tangent,right,up,roll,steerNow);cameraPose(laneNow,roll);
    traffic.present(alpha,s);
    const visible=!crashing&&(invulnerability<=0||Math.floor((2.5-invulnerability)*20+1e-7)%2===0);
    bike.root.visible=bike.fxBody.visible=bike.fxGround.visible=bike.fxHead.visible=visible;
    const light=explosion.getFlashAmount();
    if(flashLevel!==light){flashLevel=light;flash.style.opacity=String(light);}
    syncWeather(u,s,time,speed);
    if(!ticked)bike.update(0,time,speed,laneVelocity,braking,s);
    ticked=false;
    sky.present(s);
    pipeline.render(scene,fx,camera,pos);
    if(debug){for(let i=0,e;(e=gl.getError())!==gl.NO_ERROR && i<16;i++)webglErrors++;}
    const now=performance.now();
    if(dirty||now-hudTime>140){hud();hudTime=now;}
    dirty=false;
  }
  function resize(){
    const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);
    renderer.setPixelRatio(Math.min(Math.max(1,window.devicePixelRatio||1),1.5));
    renderer.setSize(w,h,false);camera.aspect=w/h;
    pipeline.resize(gl.drawingBufferWidth,gl.drawingBufferHeight);dirty=true;
  }
  function frame(now){
    const elapsed=last?Math.max(0,(now-last)/1000):0;last=now;
    if(!paused){
      if(elapsed>0)fps=fps?(fps*.91+Math.min(240,1/elapsed)*.09):1/elapsed;
      advance(Math.min(elapsed,.2));
    }
    if(!paused||dirty)draw(paused?1:clamp(accumulator/stepSize,0,1));
    frameId=requestAnimationFrame(frame);
  }
  on($('paint'),'click',()=>setPainterly(!painterly));on($('view'),'click',()=>setCamera((preset+1)%3));
  on($('mode'),'click',toggleMode);on($('restart'),'click',resetRun);
  on($('bolt'),'click',()=>trigger());on($('speed'),'input',e=>setSpeed(e.target.valueAsNumber));
  on(window,'keydown',e=>{
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    if(!crashing&&(e.code==='KeyW'||e.code==='KeyS'||e.code==='ArrowUp'||e.code==='ArrowDown'))keys.add(e.code);
    if(e.code==='Space'||e.code.startsWith('Arrow'))e.preventDefault();
    if(e.repeat)return;
    if(e.code==='KeyA'||e.code==='ArrowLeft')setLane(targetLane-1,false);
    else if(e.code==='KeyD'||e.code==='ArrowRight')setLane(targetLane+1,false);
    else if(/^Digit[1-6]$/.test(e.code))setWeather(weatherKeys[+e.code.slice(-1)-1]);
    else if(e.code==='KeyP')setPainterly(!painterly);
    else if(e.code==='KeyM')toggleMode();
    else if(e.code==='KeyR')resetRun();
    else if(e.code==='KeyV')setCamera((preset+1)%3);
    else if(e.code==='KeyL')trigger();
    else if(e.code==='Space')pause(!paused);
  });
  on(window,'keyup',e=>keys.delete(e.code));on(window,'blur',()=>{keys.clear();braking=false;});
  on(document,'visibilitychange',()=>{last=0;accumulator=0;resetInterpolation();keys.clear();braking=false;});
  let pointer=null,px=0,py=0;
  on(canvas,'pointerdown',e=>{pointer=e.pointerId;px=e.clientX;py=e.clientY;canvas.setPointerCapture(pointer);});
  on(canvas,'pointermove',e=>{
    if(pointer!==e.pointerId)return;
    yaw=clamp(yaw-(e.clientX-px)*.003,-1.12,1.12);pitch=clamp(pitch+(e.clientY-py)*.003,-.62,.62);
    px=e.clientX;py=e.clientY;dirty=true;
  });
  on(canvas,'lostpointercapture',()=>{pointer=null;});
  on(window,'resize',resize);
  function state(){
    const {activeChunks,recenterCount,seamMaxError}=viaduct.getMetrics();
    const {tuck,sparkMode,headlightMode,wheelSpinRad}=bike.getState();
    return {weatherKey:s.weatherKey,weatherLabel:s.label,transitioning:s.transitioning,transitionProgress:s.transitionProgress,
      painterlyEnabled:painterly,cameraPreset:preset,speedKmh:speed,fps,drawCalls:renderer.info.render.calls,
      distanceS,lane,targetLane,sectionTheme:track.zone,activeViaductChunks:activeChunks,recenterCount,seamMaxError,
      gameMode,activeTraffic:traffic.active,trafficMax:traffic.max,trafficAvoidances:traffic.avoidances,
      crashing,crashElapsed,invulnerability,collisionCount,nearMissCount,combo,bestCombo,
      trafficSnapshot:traffic.snapshot(distanceS),
      activeCityChunks:cityscape.getMetrics().activeChunks,tuck,sparkMode,headlightMode,wheelSpinRad,
      gpuGeometries:renderer.info.memory.geometries,gpuTextures:renderer.info.memory.textures,
      triangles:renderer.info.render.triangles,mrtActive:pipeline.mrtActive,rt0Type:pipeline.rt0Type,webglErrors,consoleErrors,pageErrors};
  }
  function samplePixels(){
    draw();
    const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight,n=width*height;
    const bytes=new Uint8Array(n*4);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    let sum=0,sq=0,black=0,white=0;
    for(let i=0;i<bytes.length;i+=4){
      const l=(bytes[i]*.2126+bytes[i+1]*.7152+bytes[i+2]*.0722)/255;
      sum+=l;sq+=l*l;black+=+(l<.008);white+=+(l>.992);
    }
    const mean=sum/n;
    return {width,height,meanLuma:mean,stdLuma:Math.sqrt(Math.max(0,sq/n-mean*mean)),
      blackRatio:black/n,whiteRatio:white/n,hasNaN:pipeline.checkNonFinite()};
  }
  if(debug)window.__HIGHWAY_DEBUG__=Object.freeze({
    setWeather,setTransitionSnapshot(from,to,progress){machine.setTransitionSnapshot(from,to,progress);dirty=true;},
    setPainterly,setCameraPreset:setCamera,setSimulatedSpeed:setSpeed,triggerLightning:trigger,pause,teleport,setLane,
    setMode,resetRun,spawnTrafficTest(laneIndex,relMeters,speedKmh,archetypeIndex=0){
      dirty=true;return traffic.spawnTrafficTest(distanceS,laneIndex,relMeters,speedKmh,archetypeIndex);
    },
    step(dtSeconds,count=1){
      if(!Number.isFinite(dtSeconds*count)||!Number.isFinite(dtSeconds)||dtSeconds<0||!Number.isSafeInteger(count)||count<0)throw new RangeError('Invalid step');
      advance(dtSeconds*count);dirty=true;draw();
    },getState:state,samplePixels
  });
  syncTrack();resize();draw();frameId=requestAnimationFrame(frame);
  function dispose(){
    cancelAnimationFrame(frameId);abort.abort();
    explosion.dispose();traffic.dispose();bike.dispose();cityscape.dispose();cityTextures.dispose();viaduct.dispose();textures.dispose();
    sky.dispose();pipeline.dispose();renderer.dispose();
    if(debug){delete window.__HIGHWAY_DEBUG__;console.error=originalError;}
  }
  on(window,'pagehide',e=>{if(!e.persisted)dispose();});import.meta.hot?.dispose(dispose);
}
try{boot();}catch(error){
  $('fault').hidden=false;$('fault').textContent=`无法启动观测台：${error.message}。请检查浏览器的 WebGL2 与硬件加速。`;
  console.error(error);
}
