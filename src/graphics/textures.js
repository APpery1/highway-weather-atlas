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
  ['S2','滨江快线','星港枢纽','STARPORT JUNCTION','平稳并线'],
  ['G9','云江潜道','海湾隧道','BAY NEON TUNNEL','开启车灯'],
  ['J1','星港枢纽','双层螺旋立交','SPIRAL INTERCHANGE','盘道控速']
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

// Four-by-four atlas. The painted bleed keeps neighbouring murals apart in mipmaps.
const plates=[
  ['回潮巷','#11224e','#35efd9','#ff8059'],['焰羽社','#441c46','#ff9773','#90f7f6'],
  ['江湾放送','#24245a','#ffcf70','#55e9ff'],['蓝盐码头','#0b3849','#70edff','#ff7179'],
  ['云汀滑板场','#281849','#fa85b3','#ffcd6a'],['雾渡街','#223065','#b0ffdf','#ff9058'],
  ['游鱼里','#083a50','#ff8c63','#66f7e8'],['夜潮电台','#281e51','#68eaff','#ff817c'],
  ['白浪造船所','#f4d49e','#174466','#e35640'],['霓虹港','#112b47','#ffab69','#5df4dd'],
  ['落日渡船','#302452','#ffb277','#fc679a'],['云江影社','#ece7ce','#202050','#dd4a44'],
  ['星轨修理铺','#12334a','#74f7ee','#fcb765'],['潮生书局','#38204c','#ffc798','#71ece2']
];
const columns=4,rows=4,bleed=1/32;
export const cityPrintUV=plates.map((_,i)=>{
  const x=i%columns,y=Math.floor(i/columns);
  const l=(x+bleed)/columns,r=(x+1-bleed)/columns;
  const t=1-(y+bleed)/rows,b=1-(y+1-bleed)/rows;
  return [l,b,r,b,r,t,l,t];
});

function paintPlate(c,i){
  const [title,bg,fg,pop]=plates[i],paper='#fff2d1',ink='#101632';
  const rand=mulberry32(2849+i*37),tau=2*Math.PI;
  const rect=(col,x,y,w,h)=>{c.fillStyle=col;c.fillRect(x,y,w,h);};
  function disc(col,x,y,r){
    c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,tau);c.fill();
  }
  function stroke(col,size,...p){
    c.beginPath();c.moveTo(p[0],p[1]);
    for(let j=2;j<p.length;j+=2)c.lineTo(p[j],p[j+1]);
    c.lineWidth=size;c.strokeStyle=col;c.stroke();
  }
  function label(text,x,y,size,col,width=440){
    c.font='900 '+size+'px "Microsoft YaHei",system-ui,sans-serif';
    c.fillStyle=col;c.fillText(text,x,y,width);
  }
  function dots(x,y,n,m,col){
    for(let a=0;a<n;a++)for(let b=0;b<m;b++)disc(col,x+a*12,y+b*12+(a%2)*6,4.8*(1-a/n));
  }
  function star(x,y,r){
    stroke(paper,5,x-r,y,x+r,y);stroke(paper,5,x,y-r*1.32,x,y+r*1.32);
    disc(paper,x,y,r*.39);
  }
  function throwUp(word,slant){
    // A tilted sticker silhouette, offset extrusion, spray halo, runs and an inline glint.
    dots(-4,4,19,19,pop);
    for(let j=0;j<124;j++)disc(j%3?fg:pop,rand()*480,22+rand()*177,.8+rand()**4*6);
    c.save();c.translate(239,130);c.rotate(slant);c.transform(1,0,-.17,1,0,0);
    for(let j=0;j<13;j++){
      const x=rand()*375-180,r=1.5+rand()*3,y=57+rand()*47;
      stroke(j%2?fg:pop,r*1.6,x,21,x,y);disc(j%2?fg:pop,x,y,r);
    }
    const wash=c.createLinearGradient(0,-72,0,60);
    wash.addColorStop(0,paper);wash.addColorStop(.47,fg);wash.addColorStop(.5,fg);wash.addColorStop(1,pop);
    c.font='1000 155px Impact,"Arial Black",sans-serif';c.textAlign='center';
    for(const [color,size,x,y] of [[paper,32,4,10],[ink,28,4,10],[ink,25,0,0],[fg,14,0,0]]){
      c.strokeStyle=color;c.lineWidth=size;c.strokeText(word,x,51+y,383);
    }
    c.fillStyle=wash;c.fillText(word,0,51,383);
    stroke(paper,5,-148,-49,-110,-49);stroke(paper,4,-102,-49,-96,-49);
    c.restore();star(435,37,14);
    rect(ink,22,187,177,44);label(title,30,221,34,paper,159);
  }
  function tag(points){
    // Custom single-stroke waterfront signatures. Draw the outside keyline only once.
    for(const [col,size] of [[paper,27],[ink,21],[fg,11]]){
      c.beginPath();c.moveTo(points[0],points[1]);
      for(let j=2;j<points.length;j+=6)c.bezierCurveTo(...points.slice(j,j+6));
      c.lineWidth=size;c.strokeStyle=col;c.stroke();
    }
    stroke(pop,8,82,197,272,163,448,160,331,184);
    label(title,282,224,41,paper,179);
  }
  c.lineCap='round';c.lineJoin='round';rect(bg,-16,-8,512,256);
  switch(i){
    case 0: // Tide break
      for(let j=0;j<3;j++)stroke(pop,14,15,174-j*24,99,113-j*24,173,146-j*24,318,25-j*24);
      throwUp('TIDE',-.095);break;
    case 1:
      for(let j=0;j<7;j++)stroke(pop,15,221+j*26,202,454-j*5,21+j*13);
      throwUp('FLARE',.059);break;
    case 2:
      for(let j=0;j<4;j++){
        disc(j%2?bg:pop,353,121,126-j*15);
      }
      throwUp('BASS',-.063);break;
    case 3:
      stroke(pop,28,-8,207,129,30,97,185,274,19,241,199,476,63);
      throwUp('SALT',-.125);break;
    case 4:
      dots(17,15,26,17,pop);disc(pop,371,94,79);
      tag([27,147, 181,-61,202,52,92,85, 19,104,10,222,171,104,
        281,15,158,240,278,78, 391,-52,240,249,371,89, 460,-19,362,144,445,96]);
      stroke(fg,7,228,53,216,13,252,35,279,6,284,43);break;
    case 5:
      for(let j=0;j<10;j++)disc(pop,47+j*42,120-54*Math.sin(j),18+j*2);
      tag([45,33, 23,308,245,-132,140,79, 61,231,278,85,299,37,
        351,-57,120,202,264,124, 401,46,349,179,420,58, 437,26,419,107,460,85]);
      star(335,40,17);break;
    case 6: // Koi crossing three swell lines
      disc(fg,143,116,100);
      for(let j=0;j<3;j++)stroke(pop,9,-6,147+j*29,83,116+j*29,221,150+j*29,366,126+j*29,487,153+j*29);
      c.fillStyle=paper;c.beginPath();c.moveTo(12,48);c.bezierCurveTo(111,147,120,6,238,93);
      c.bezierCurveTo(166,161,99,108,27,163);c.lineTo(65,103);c.fill();
      disc(ink,199,84,9);disc(fg,134,100,18);label(title,255,109,69,paper,209);break;
    case 7:
      for(let j=0;j<5;j++)disc(j%2?bg:fg,106,124,94-j*14);
      disc(pop,106,124,25);stroke(paper,9,173,22,183,89,135,152);
      label(title,222,119,63,paper,248);label('FM  97.4',224,181,57,pop,241);break;
    case 8:
      for(let j=0;j<3;j++)stroke(fg,13,-6,130+j*36,101,81+j*36,202,130+j*36,291,90+j*36,387,130+j*36,493,90+j*36);
      rect(bg,129,6,350,99);disc(pop,62,45,34);label(title,141,83,66,fg,326);break;
    case 9:
      dots(3,7,27,21,fg);
      for(let j=0;j<7;j++){
        const h=[51,93,126,69,167,108,68][j];rect(j%2?fg:pop,9+j*31,200-h,23,h);
      }
      rect(pop,0,211,480,7);star(65,47,16);label(title,245,133,76,paper,225);
      label('LUMEN  PIER',250,183,33,fg,214);break;
    case 10:
      disc(fg,337,134,122);for(let j=0;j<7;j++)rect(bg,182,116+j*19,305,3+j*2);
      stroke(pop,12,13,204,131,204,182,172,258,172);
      label(title,18,110,82,paper,302);label('LAST  FERRY',23,159,34,paper,215);break;
    case 11:
      rect(fg,-16,0,512,38);rect(fg,-16,202,512,38);
      for(let x=4;x<480;x+=39)for(const y of [9,211])rect(bg,x,y,22,20);
      disc(pop,87,118,66);disc(fg,87,118,44);disc(bg,107,99,14);
      label(title,165,144,74,fg,300);break;
    case 12:
      for(let j=0;j<3;j++){
        c.save();c.translate(108,117);c.rotate(j*Math.PI/3);c.beginPath();
        c.ellipse(0,0,99,33,0,0,tau);c.lineWidth=6;c.strokeStyle=fg;c.stroke();c.restore();
      }
      disc(pop,108,117,21);star(161,44,13);label('星轨',229,117,106,paper,227);
      label('修 理 铺',237,192,55,pop,213);break;
    case 13:
      disc(fg,90,75,52);disc(bg,114,54,44);star(150,68,13);
      for(let j=0;j<4;j++)stroke(j===3?pop:paper,7,16,109+j*24,104,148+j*24,190,109+j*24);
      label(title,207,128,64,fg,258);label('BOOKS   AFTER   DARK',212,171,24,pop,247);break;
  }
}
export function createCityTextures(renderer){
  const c=surface(columns*512,rows*256);
  for(let i=0;i<plates.length;i++){
    c.save();c.translate(i%columns*512+16,Math.floor(i/columns)*256+8);
    c.beginPath();c.rect(-16,-8,512,256);c.clip();paintPlate(c,i);c.restore();
  }
  const atlas=new T.CanvasTexture(c.canvas);
  atlas.name='云江 · 街头版画';atlas.colorSpace=T.SRGBColorSpace;
  atlas.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  return {billboards:[atlas],dispose(){atlas.dispose();}};
}
