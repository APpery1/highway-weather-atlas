import * as T from 'three';
import './ui/styles.css';
import { createWeatherMachine,weatherKeys,weatherPresets } from './config/weather.js';
import { frameUniforms,syncWeather } from './graphics/mrtMaterials.js';
import { createPipeline } from './graphics/postPipeline.js';
import { createSkyWeather } from './world/skyWeather.js';
import { createLookdevStage } from './world/lookdevStage.js';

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
  const stage=createLookdevStage(scene,fx,u);
  const shots=[
    {eye:[1.65,2.14,7.5],focus:[-.49,2.56,-6.6],fov:48,label:'追尾主视角'},
    {eye:[5.4,2.04,4.85],focus:[-.37,1.67,-.9],fov:42,label:'电影侧后视角'},
    {eye:[.2,1.18,8.6],focus:[-.8,9.8,-16],fov:65,label:'天际全景'}
  ];
  let painterly=true,preset=0,speed=80,paused=false,time=0,yaw=0,pitch=0,fps=0;
  let last=0,accumulator=0,frameId=0,hudTime=-1,dirty=true;
  const stepSize=1/60,keys=new Set(),focus=new T.Vector3(),direction=new T.Spherical(),v=new T.Vector3();
  const swatches=['#7496a7','#83bbab','#8395c5','#ddb675','#c5dfe3','#bdad8b'];
  const buttons=weatherKeys.map((key,i)=>{
    const b=document.createElement('button'),swatch=document.createElement('i');
    b.style.setProperty('--swatch',swatches[i]);b.title=`${weatherPresets[key].label} [${i+1}]`;
    b.append(swatch,weatherPresets[key].label);$('presets').append(b);
    on(b,'click',()=>setWeather(key));return b;
  });
  function setWeather(key,instant=false){machine.setWeather(key,instant);dirty=true;}
  function setPainterly(enabled){painterly=!!enabled;pipeline.setPainterly(painterly);dirty=true;}
  function setSpeed(kmh){if(Number.isFinite(kmh))speed=clamp(kmh,0,220);dirty=true;}
  function cameraPose(){
    const shot=shots[preset];camera.position.fromArray(shot.eye);
    focus.fromArray(shot.focus);direction.setFromVector3(v.copy(focus).sub(camera.position));
    direction.theta+=yaw;direction.phi=clamp(direction.phi+pitch,.25,Math.PI-.25);
    focus.copy(camera.position).add(v.setFromSpherical(direction));camera.lookAt(focus);
    const narrow=clamp((1.15-camera.aspect)/.72,0,1);
    if(narrow){
      camera.position.addScaledVector(v.copy(camera.position).sub(focus).normalize(),narrow*(preset===2?1.4:2.8));
      camera.lookAt(focus);
    }
    camera.fov=shot.fov+narrow*6;camera.updateProjectionMatrix();
  }
  function setCamera(index){
    preset=clamp(Math.trunc(index)||0,0,2);yaw=pitch=0;cameraPose();dirty=true;
  }
  function trigger(zone=1){sky.triggerLightning(zone);dirty=true;}
  function pause(value){paused=!!value;accumulator=0;last=performance.now();dirty=true;}
  function hud(){
    const n=weatherKeys.indexOf(s.weatherKey);
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===n)));
    $('weatherIndex').textContent=`0${n+1} / 06`;
    $('weatherDetail').textContent=s.description;
    $('progress').style.transform=`scaleX(${s.transitionProgress})`;
    $('progressValue').textContent=s.transitioning?`${Math.round(s.transitionProgress*100)}%`:'稳定';
    $('paint').setAttribute('aria-pressed',String(painterly));
    $('speedValue').textContent=String(Math.round(speed)).padStart(3,'0');$('speed').value=Math.round(speed);
    $('fps').textContent=Math.round(fps);$('simStatus').textContent=paused?'暂停':'巡航';
    $('shotNumber').textContent=`0${preset+1}`;$('cameraLabel').textContent=shots[preset].label;
  }
  function tick(){
    speed=clamp(speed+stepSize*((keys.has('KeyW')?28:0)-(keys.has('KeyS')?42:0)),0,220);
    time+=stepSize;machine.update(stepSize);sky.step(stepSize,s,speed);
  }
  function advance(seconds){
    accumulator+=seconds;
    while(accumulator+1e-10>=stepSize){tick();accumulator-=stepSize;}
  }
  function draw(){
    syncWeather(u,s,time,speed);stage.update(time,s.wind,speed);sky.present(s);
    pipeline.render(scene,fx,camera);
    if(debug){for(let i=0,e;(e=gl.getError())!==gl.NO_ERROR && i<16;i++)webglErrors++;}
    const now=performance.now();
    if(dirty||now-hudTime>140){hud();hudTime=now;}
    dirty=false;
  }
  function resize(){
    const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);
    renderer.setPixelRatio(Math.min(Math.max(1,window.devicePixelRatio||1),1.5));
    renderer.setSize(w,h,false);camera.aspect=w/h;cameraPose();
    pipeline.resize(gl.drawingBufferWidth,gl.drawingBufferHeight);dirty=true;
  }
  function frame(now){
    const elapsed=last?Math.max(0,(now-last)/1000):0;last=now;
    if(!paused){
      if(elapsed>0)fps=fps?(fps*.91+Math.min(240,1/elapsed)*.09):1/elapsed;
      advance(Math.min(elapsed,.2));
    }
    if(!paused||dirty)draw();
    frameId=requestAnimationFrame(frame);
  }
  on($('paint'),'click',()=>setPainterly(!painterly));on($('view'),'click',()=>setCamera((preset+1)%3));
  on($('bolt'),'click',()=>trigger());on($('speed'),'input',e=>setSpeed(e.target.valueAsNumber));
  on(window,'keydown',e=>{
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.code==='KeyW'||e.code==='KeyS')keys.add(e.code);
    if(e.code==='Space')e.preventDefault();
    if(e.repeat)return;
    if(/^Digit[1-6]$/.test(e.code))setWeather(weatherKeys[+e.code.slice(-1)-1]);
    else if(e.code==='KeyP')setPainterly(!painterly);
    else if(e.code==='KeyV')setCamera((preset+1)%3);
    else if(e.code==='KeyL')trigger();
    else if(e.code==='Space')pause(!paused);
  });
  on(window,'keyup',e=>keys.delete(e.code));on(window,'blur',()=>keys.clear());
  on(document,'visibilitychange',()=>{last=0;accumulator=0;keys.clear();});
  let pointer=null,px=0,py=0;
  on(canvas,'pointerdown',e=>{pointer=e.pointerId;px=e.clientX;py=e.clientY;canvas.setPointerCapture(pointer);});
  on(canvas,'pointermove',e=>{
    if(pointer!==e.pointerId)return;
    yaw=clamp(yaw-(e.clientX-px)*.003,-1.12,1.12);pitch=clamp(pitch+(e.clientY-py)*.003,-.62,.62);
    px=e.clientX;py=e.clientY;cameraPose();dirty=true;
  });
  on(canvas,'lostpointercapture',()=>{pointer=null;});
  on(window,'resize',resize);
  function state(){
    return {weatherKey:s.weatherKey,weatherLabel:s.label,transitioning:s.transitioning,transitionProgress:s.transitionProgress,
      painterlyEnabled:painterly,cameraPreset:preset,speedKmh:speed,fps,drawCalls:renderer.info.render.calls,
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
    setPainterly,setCameraPreset:setCamera,setSimulatedSpeed:setSpeed,triggerLightning:trigger,pause,
    step(dtSeconds,count=1){
      if(!Number.isFinite(dtSeconds)||dtSeconds<0||!Number.isSafeInteger(count)||count<0)throw new RangeError('Invalid step');
      advance(dtSeconds*count);dirty=true;draw();
    },getState:state,samplePixels
  });
  resize();draw();frameId=requestAnimationFrame(frame);
  function dispose(){
    cancelAnimationFrame(frameId);abort.abort();stage.dispose();sky.dispose();pipeline.dispose();renderer.dispose();
    if(debug){delete window.__HIGHWAY_DEBUG__;console.error=originalError;}
  }
  on(window,'pagehide',e=>{if(!e.persisted)dispose();});import.meta.hot?.dispose(dispose);
}
try{boot();}catch(error){
  $('fault').hidden=false;$('fault').textContent=`无法启动观测台：${error.message}。请检查浏览器的 WebGL2 与硬件加速。`;
  console.error(error);
}
