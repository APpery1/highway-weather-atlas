import * as T from 'three';

function mulberry32(seed){
  return ()=>{
    let v=seed=(seed+0x6d2b79f5)|0;
    v=Math.imul(v^(v>>>15),v|1);v^=v+Math.imul(v^(v>>>7),v|61);
    return ((v^(v>>>14))>>>0)/4294967296;
  };
}
function surface(w,h=w){
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  return canvas.getContext('2d',{willReadFrequently:true});
}
function tile(bytes,size,aniso){
  const tex=new T.DataTexture(bytes,size,size,T.RGBAFormat);
  tex.wrapS=tex.wrapT=T.RepeatWrapping;tex.magFilter=T.LinearFilter;
  tex.minFilter=T.LinearMipmapLinearFilter;tex.generateMipmaps=true;tex.anisotropy=aniso;
  tex.needsUpdate=true;return tex;
}
function asphalt(rng,aniso){
  const n=512,ctx=surface(n),image=ctx.createImageData(n,n);
  for(let i=0;i<image.data.length;i+=4){
    const h=82+78*rng()+32*rng();image.data.fill(h,i,i+3);image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);ctx.strokeStyle='rgba(36,36,36,.60)';ctx.lineCap='round';
  for(let i=0;i<38;i++){
    let x=rng()*n,y=rng()*n,angle=rng()*Math.PI*2;const path=new Path2D();
    path.moveTo(x,y);
    for(let j=0;j<8;j++){
      angle+=(rng()-.5)*1.35;x+=Math.cos(angle)*5;y+=Math.sin(angle)*5;path.lineTo(x,y);
    }
    ctx.lineWidth=.6+rng();
    for(const dx of [-n,0,n])for(const dy of [-n,0,n]){
      ctx.setTransform(1,0,0,1,dx,dy);ctx.stroke(path);
    }
  }
  const src=ctx.getImageData(0,0,n,n).data, out=new Uint8Array(n*n*4);
  const h=(x,y)=>src[4*((x&511)+(y&511)*n)];
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const tl=h(x-1,y-1),tr=h(x+1,y-1),bl=h(x-1,y+1),br=h(x+1,y+1);
    const nx=(tl+2*h(x-1,y)+bl-tr-2*h(x+1,y)-br)/440;
    const ny=(tl+2*h(x,y-1)+tr-bl-2*h(x,y+1)-br)/440;
    const inv=1/Math.hypot(nx,ny,1),i=4*(x+y*n);
    out[i]=128+127*nx*inv;out[i+1]=128+127*ny*inv;out[i+2]=128+127*inv;out[i+3]=h(x,y);
  }
  return tile(out,n,aniso);
}
function puddles(rng,aniso){
  const n=256,bytes=new Uint8Array(n*n*4);
  const fields=[3,7,15].map(k=>Float32Array.from({length:k*k},rng));
  const ease=t=>t*t*(3-2*t),mix=(a,b,t)=>a+(b-a)*t;
  function noise(field,x,y){
    const k=Math.sqrt(field.length);x*=k/n;y*=k/n;
    const i=Math.floor(x),j=Math.floor(y),fx=ease(x-i),fy=ease(y-j);
    const get=(a,b)=>field[(a%k)+k*(b%k)];
    return mix(mix(get(i,j),get(i+1,j),fx),mix(get(i,j+1),get(i+1,j+1),fx),fy);
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const h=.58*noise(fields[0],x,y)+.30*noise(fields[1],x,y)+.12*noise(fields[2],x,y);
    const i=(y*n+x)*4;bytes.fill(Math.round(255*ease(Math.max(0,Math.min(1,(h-.32)/.36)))),i,i+3);bytes[i+3]=255;
  }
  return tile(bytes,n,aniso);
}
const signs=[
  ['G9','云江跨桥','云江斜拉桥','YUNJIANG BRIDGE','横风注意'],
  ['C1','环城高架','西岸观景环道','WEST BANK LOOP','观景环道'],
  ['S2','滨江快线','滨江大道','RIVERSIDE DRIVE','限速 220'],
  ['G9','云江跨桥','云江东岸','YUNJIANG EAST','保持车距'],
  ['C1','环城高架','海棠湾','HAITANG BAY','雨路慢行'],
  ['S2','滨江快线','星港枢纽','STARPORT JUNCTION','平稳并线']
];
export function createGantrySignTexture(spec,aniso=1){
  const [route,corridor,title,english,led]=spec,c=surface(1024,256),blue=route==='S2';
  c.fillStyle=blue?'#173a58':'#144e43';c.fillRect(0,0,1024,256);
  for(const inset of [5,12]){
    c.strokeStyle=inset===5?'#ebf3de':'#a7c9b7';c.lineWidth=inset===5?4:1;
    c.strokeRect(inset,inset,1024-2*inset,256-2*inset);
  }
  const text=(str,x,y,size,color,weight='500')=>{
    c.font=`${weight} ${size}px "Microsoft YaHei",system-ui,sans-serif`;c.fillStyle=color;c.fillText(str,x,y);
  };
  c.fillStyle='#edf2d8';c.fillRect(33,28,76,40);text(route,42,60,32,'#194e44','700');
  text(corridor,126,60,27,'#dbe7ce');text(title,34,146,68,'#fffce8','700');
  text(english,38,183,23,'#d8e8cd','600');
  c.fillStyle='#102e31';c.fillRect(688,31,303,151);
  for(let y=37;y<180;y+=8)for(let x=695;x<988;x+=8){c.fillStyle='#285052';c.fillRect(x,y,2,2);}
  text('ROAD  /  STATUS',709,66,20,'#94cdb5');text(led,704,139,46,blue?'#9cefc5':'#ffcc82','700');
  c.strokeStyle='#f5f2db';c.lineWidth=7;
  for(const x of [128,384,640,896]){
    c.beginPath();c.moveTo(x,197);c.lineTo(x,230);c.moveTo(x-14,216);c.lineTo(x,230);c.lineTo(x+14,216);c.stroke();
  }
  const tex=new T.CanvasTexture(c.canvas);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=aniso;return tex;
}
export function createRoadTextures(renderer){
  const rng=mulberry32(0x72ba19),a=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  const normal=asphalt(rng,a),puddle=puddles(rng,a),maps=signs.map(s=>createGantrySignTexture(s,a));
  return {normal,puddle,signs:maps,dispose(){for(const t of [normal,puddle,...maps])t.dispose();}};
}

const ink='#10282a',jade='#36c7a3',gold='#f3b764',coral='#e96052',ivory='#f8f1dc',indigo='#16243d';
const lightboxes=[
  ['云端环线','SKYLOOP',ink,ivory,jade],
  ['滨江美术馆','RIVERSIDE ART',ivory,indigo,coral],
  ['翠影电工','EMERALD TECH',indigo,jade,ivory],
  ['星港观景台','STARPORT',indigo,ivory,gold],
  ['青鸟珈琲','AOI COFFEE',ink,ivory,gold],
  ['夜航书店','NIGHT BOOKS',indigo,ivory,jade],
  ['海棠酒店','HAITANG',ivory,ink,coral],
  ['云江气象','YUNJIANG',ink,jade,ivory]
];
function emblem(c,id,fg,accent){
  const pi=Math.PI;
  function arc(color,x,y,r,a=0,b=2*pi,weight=6){
    c.beginPath();c.arc(x,y,r,a,b);
    if(weight){c.strokeStyle=color;c.lineWidth=weight;c.stroke();}
    else{c.fillStyle=color;c.fill();}
  }
  function line(color,weight,...xy){
    c.beginPath();c.moveTo(xy[0],xy[1]);
    for(let i=2;i<xy.length;i+=2)c.lineTo(xy[i],xy[i+1]);
    c.strokeStyle=color;c.lineWidth=weight;c.stroke();
  }
  c.lineCap='round';c.lineJoin='round';
  switch(id){
    case 0: // Interchange with a single transfer stop
      c.rotate(-.48);
      arc(accent,-18,0,32,.5*pi,1.93*pi,10);arc(fg,18,0,32,-.5*pi,.93*pi,10);
      line(accent,10,-18,32,18,32);line(fg,10,-18,-32,18,-32);arc(gold,0,0,6,0,pi*2,0);
      break;
    case 1:
      arc(accent,19,-19,27,0,2*pi,0);
      for(let i=0;i<3;i++)line(fg,5,-50,12+i*12,-15,-14+i*12,17,12+i*12,50,12+i*12);
      break;
    case 2:
      for(let i=-1;i<=1;i++)line(i===0?accent:fg,9,i*30-18,37,i*30+3,0,i*30-3,0,i*30+18,-37);
      break;
    case 3:
      arc(accent,0,0,44,-.4*pi,1.25*pi,4);
      line(fg,5,0,-49,9,-9,39,0,9,9,0,49,-9,9,-39,0,-9,-9,0,-49);
      arc(accent,-36,-33,6,0,2*pi,0);break;
    case 4:
      arc(accent,33,0,13,-pi*.5,pi*.5);arc(fg,0,-8,31,0,pi);
      line(fg,6,-31,-8,31,-8);line(accent,5,-39,35,39,35);
      line(jade,7,-23,-43,0,-27,27,-47);break;
    case 5:
      arc(accent,0,-18,26,.1*pi,1.6*pi);arc(gold,19,-31,5,0,2*pi,0);
      line(fg,6,-42,0,0,17,42,0,42,24,0,41,-42,24,-42,0);line(fg,5,0,17,0,41);break;
    case 6:
      for(let i=0;i<5;i++){
        c.rotate(.4*pi);c.beginPath();c.ellipse(0,-27,13,22,0,0,pi*2);
        c.fillStyle=accent;c.fill();
      }
      arc(fg,0,0,7,0,pi*2,0);break;
    case 7:
      arc(accent,-15,-6,24,pi,1.88*pi);arc(fg,20,-15,22,1.02*pi,2*pi);
      line(accent,6,-48,5,46,5);line(fg,6,-34,21,32,21);line(fg,6,-4,36,17,36);
  }
}
function cityPanel([title,english,bg,fg,accent],id,aniso){
  const tall=id>=4,w=tall?256:512,h=tall?512:256,c=surface(w,h);
  c.fillStyle=bg;c.fillRect(0,0,w,h);
  c.lineWidth=2;c.strokeStyle=accent;c.strokeRect(11,11,w-22,h-22);
  c.save();c.translate(tall?128:94,tall?83:128);emblem(c,id,fg,accent);c.restore();
  const type=(text,x,y,size,color,maxWidth)=>{
    c.fillStyle=color;c.font=`600 ${size}px "Microsoft YaHei",system-ui,sans-serif`;
    c.fillText(text,x,y,maxWidth);
  };
  c.fillStyle=accent;
  if(tall){
    c.fillRect(97,148,62,4);c.textAlign='center';
    for(let i=0;i<title.length;i++)type(title[i],128,218+70*i,60,fg,85);
    type(english,128,479,19,bg===ivory?fg:accent,196);
  }else{
    c.fillRect(178,145,290,3);
    type(title,176,122,title.length===5?56:66,fg,296);
    type(english,180,188,29,bg===ivory?fg:accent,288);
  }
  const tex=new T.CanvasTexture(c.canvas);tex.name=title;
  tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=aniso;
  return tex;
}
export function createCityTextures(renderer){
  const aniso=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  const billboards=lightboxes.map((spec,i)=>cityPanel(spec,i,aniso));
  return {billboards,dispose(){for(const map of billboards)map.dispose();}};
}
