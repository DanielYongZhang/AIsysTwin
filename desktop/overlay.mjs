import * as T from 'three';
import {bodySize,device,deviceLimit,palette,readDevice,sceneSpec,types} from './devices.mjs';
import {bodyGeometry,element,elementBox,elementGeometry,elementLimit,mapElement,mapPoint} from './elements.mjs';
import {library} from './library.mjs';
import {along,levelColor,limits,mover,parseFeed,project,Readings,sensor} from './sensors.mjs';

// Devices, sensors, moving objects and temporary scenes, all drawn in source coordinates.
const face='-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
export function mountOverlay({stage,draw,changed,select,editable}){
  const card=document.createElement('div');
  card.id='sensorCard';card.hidden=true;stage.append(card);
  const readings=new Readings(),group=new T.Group(),traffic=new T.Group(),effects=new T.Group(),columns=new T.Group(),solids=new T.Group(),bodies=new T.Group();
  const built=new Map(),bodied=new Map();let chosen=null,frameBox=null;
  const lift=d=>d.body?bodySize(d,state.unit)[2]:0,pinOf=item=>{const p=moving.get(item.id)??item.at,h=moving.has(item.id)?0:lift(item);return h?[p[0],p[1],p[2]+h]:p;};
  let ctx=null,origin=[0,0,0],state=project({}),marks=new Map(),dots={},open=null,feedError='',temporary=null,scene=null,runtime=new Map();
  let raf=0,started=performance.now(),listeners=[],watchers=[],moving=new Map(),revision=0,cardActions=()=>[];
  const images=new Map();
  const local=p=>new T.Vector3(p[0]-origin[0],p[1]-origin[1],p[2]-origin[2]);
  const mix=(hex,k)=>'#'+new T.Color(hex).lerp(new T.Color('#0b1218'),k).getHexString();

  function dot(color){
    if(dots[color])return dots[color];
    const c=document.createElement('canvas');c.width=c.height=64;
    const g=c.getContext('2d');
    g.beginPath();g.arc(32,32,22,0,7);g.fillStyle=color;g.fill();
    g.lineWidth=7;g.strokeStyle='#0c1218';g.stroke();
    g.beginPath();g.arc(32,32,27,0,7);g.lineWidth=3;g.strokeStyle='#ffffff';g.stroke();
    const texture=new T.CanvasTexture(c);texture.colorSpace=T.SRGBColorSpace;
    return dots[color]=texture;
  }
  function image(id){
    if(!images.has(id)){
      const img=new Image();images.set(id,img);
      img.onload=()=>{for(const m of marks.values())m.key='';render();};img.src=state.icons[id];
    }
    const img=images.get(id);return img.complete&&img.naturalWidth?img:null;
  }
  // Badge at (x,y): custom picture or the type's line icon.
  function badge(g,d,x,y,r,color){
    const base=d.color??types[d.type].color,own=d.icon&&state.icons[d.icon]?image(d.icon):null;
    g.beginPath();g.arc(x,y,r,0,7);g.fillStyle=own?'#ffffff':mix(base,.18);g.fill();
    g.lineWidth=5;g.strokeStyle=color;g.stroke();
    if(own){g.save();g.beginPath();g.arc(x,y,r-3,0,7);g.clip();const k=Math.min(2*r/own.naturalWidth,2*r/own.naturalHeight)*.82;g.drawImage(own,x-own.naturalWidth*k/2,y-own.naturalHeight*k/2,own.naturalWidth*k,own.naturalHeight*k);g.restore();}
    else{
      const k=r*1.28/24;g.save();g.translate(x-12*k,y-12*k);g.scale(k,k);g.lineWidth=1.9;g.lineJoin=g.lineCap='round';g.strokeStyle='#ffffff';
      g.stroke(new Path2D(types[d.icon&&types[d.icon]?d.icon:d.type].icon));g.restore();
    }
    if(d.suggested){g.beginPath();g.arc(x+r*.76,y-r*.76,r*.36,0,7);g.fillStyle='#ffc53d';g.fill();g.fillStyle='#2a1d00';g.font=`700 ${Math.round(r*.56)}px ${face}`;g.textAlign='center';g.textBaseline='middle';g.fillText('?',x+r*.76,y-r*.73);g.textAlign='left';g.textBaseline='alphabetic';}
  }
  const surface=(mark,slot,w,h)=>{
    const s=mark[slot]??={canvas:Object.assign(document.createElement('canvas'),{width:w,height:h})};
    if(s.canvas.width!==w||s.canvas.height!==h){s.canvas.width=w;s.canvas.height=h;s.texture?.dispose();s.texture=null;}
    if(!s.texture){s.texture=new T.CanvasTexture(s.canvas);s.texture.colorSpace=T.SRGBColorSpace;}
    s.texture.needsUpdate=true;return s.canvas.getContext('2d');
  };
  // Label anchored at its bottom pin. Returns its size in canvas pixels.
  function paintLabel(mark,r,lift=0){
    const {item,isDevice}=mark,on=open===mark.id,color=isDevice?r.color:levelColor[r.level];
    const tag=r.simulated?'模拟':r.snapshot?'快照':'',value=isDevice?r.text:(r.value===null?'--':`${r.value} ${item.unit}`);
    const key=['L',item.name,value,r.level,on,tag,item.icon,item.color,item.suggested,lift].join('|');
    if(key===mark.key)return mark.box;
    mark.key=key;
    const probe=surface(mark,'label',mark.box?.[0]??280,mark.box?.[1]??136);
    probe.font=`500 22px ${face}`;const a=probe.measureText(item.name).width;
    probe.font=`600 ${isDevice?25:33}px ${face}`;const b=probe.measureText(value).width+(tag?52:0);
    const left=isDevice?74:18,w=Math.round(Math.min(440,Math.max(150,left+Math.max(a,b)+22))),h=136+lift*96;
    const g=surface(mark,'label',w,h);
    g.clearRect(0,0,w,h);
    g.beginPath();g.roundRect(4,4,w-8,86,14);g.fillStyle=on?'#1d3b42f5':'#101922ec';g.fill();
    g.lineWidth=r.level==='bad'||['高限','低限'].includes(r.level)?6:on?4:2.5;g.strokeStyle=color;g.stroke();
    if(isDevice)badge(g,item,40,47,25,color);
    g.fillStyle='#c3d0dc';g.font=`500 22px ${face}`;g.fillText(item.name,left,36,w-left-14);
    g.fillStyle=color;g.font=`600 ${isDevice?25:33}px ${face}`;g.fillText(value,left,isDevice?70:74,w-left-14-(tag?50:0));
    if(tag){g.fillStyle='#8fa2b3';g.font=`500 17px ${face}`;g.textAlign='right';g.fillText(tag,w-14,72);g.textAlign='left';}
    g.strokeStyle='#ffffffd0';g.lineWidth=3;g.beginPath();g.moveTo(w/2,90);g.lineTo(w/2,h-20);g.stroke();
    g.beginPath();g.arc(w/2,h-14,9,0,7);g.fillStyle=color;g.fill();g.lineWidth=2;g.strokeStyle='#fff';g.stroke();
    return mark.box=[w,h];
  }
  function paintIcon(mark,r){
    const {item}=mark,key=['I',r.color,item.icon,item.color,item.type,item.suggested,item.icon&&image(item.icon)?1:0].join('|');
    if(mark.iconKey===key)return;
    mark.iconKey=key;
    const g=surface(mark,'icon',96,96);g.clearRect(0,0,96,96);badge(g,item,46,50,36,r.color);
  }
  function size(sprite,w,h){
    const k=2*Math.tan(ctx.camera.fov*Math.PI/360)/Math.max(1,stage.clientHeight);
    sprite.scale.set(w*k,h*k,1);
  }
  const lit=mark=>!scene||!scene.highlight.length||scene.highlight.some(h=>h===mark.item.id||(mark.isDevice&&(h===mark.item.type||h===types[mark.item.type].name))||(!mark.isDevice&&h==='sensor'));
  const readingOf=(mark,now=Date.now())=>mark.isDevice?readDevice(mark.item,{live:readings.live,override:runtime.get(mark.item.id),now,stale:readings.stale,snapshot:state.frozen}):readings.read(mark.item,now);
  // Greedy decluttering. Close or highlighted items show data, others an icon, crowded ones a dot.
  function layout(){
    if(!ctx||!stage.clientHeight)return;
    const now=Date.now(),labels=[],icons=[],near=ctx.camera.position.distanceTo(ctx.controls.target)<ctx.span*.62;
    const rows=[];
    for(const mark of marks.values()){
      const visible=!mark.isDevice||!state.hidden.includes(mark.item.type)||mark.id===open;
      mark.sprite.visible=visible;if(!visible)continue;
      const reading=readingOf(mark,now),p=mark.sprite.position.clone().project(ctx.camera),bright=lit(mark);
      rows.push({mark,reading,bright,x:(p.x+1)*stage.clientWidth/2,y:(1-p.y)*stage.clientHeight/2,z:p.z,
        rank:(mark.id===open?8:0)+(scene?.highlight.length&&bright?4:0)+(['bad','高限','低限'].includes(reading.level)?2:0)+(mark.isDevice?0:1)});
    }
    rows.sort((a,b)=>b.rank-a.rank||a.z-b.z);
    const free=(list,b)=>!list.some(c=>b[0]<c[2]&&b[2]>c[0]&&b[1]<c[3]&&b[3]>c[1]);
    let count=0;
    for(const {mark,reading,bright,x,y,z,rank} of rows){
      const inside=z<1&&x>-120&&y>-60&&x<stage.clientWidth+120&&y<stage.clientHeight+90,m=mark.sprite.material;
      const wants=rank>=4||(!mark.isDevice&&bright)||(near&&bright)||(rank>=2&&bright);
      let mode='dot';
      if(inside&&wants&&count<140){
        // Highlighted neighbours are stacked on longer stems instead of hiding each other.
        const [w]=mark.box??paintLabel(mark,reading);let lift=0,b;
        for(;;lift++){const y2=y-14-lift*48;b=[x-w/4-1,y2-47,x+w/4+1,y2+1];if(rank>=8||(free(labels,b)&&free(icons,b))||lift>=(rank>=4?6:0)||y2<95)break;}
        if(rank>=8||(b[1]>-30&&free(labels,b)&&free(icons,b))){
          mode='label';count++;labels.push(b);const [w2,h]=paintLabel(mark,reading,lift);
          use(m,mark.label.texture);mark.sprite.center.set(.5,14/h);size(mark.sprite,w2/2,h/2);}
      }
      if(mode==='dot'&&mark.isDevice&&inside){
        const k=15*(mark.item.size??1),b=[x-k,y-k,x+k,y+k];
        if(free(labels,b)&&free(icons,b)){mode='icon';icons.push(b);paintIcon(mark,reading);use(m,mark.icon.texture);mark.sprite.center.set(.48,.48);size(mark.sprite,2.7*k,2.7*k);}
      }
      if(mode==='dot'){use(m,dot(mark.isDevice?reading.color:levelColor[reading.level]));mark.sprite.center.set(.5,.5);const k=mark.isDevice?12:18;size(mark.sprite,k,k);}
      m.opacity=bright||!scene?.dim?1:.22;
      mark.mode=mode;mark.sprite.renderOrder=(mode==='label'?40:20)+rank;
    }
  }
  const use=(m,map)=>{if(m.map!==map){m.map=map;m.needsUpdate=true;}};
  function sync(){
    if(ctx?.spanOf)ctx.span=ctx.spanOf();
    const items=new Map([...state.sensors.map(s=>['s:'+s.id,s]),...state.devices.map(d=>['d:'+d.id,d])]);
    for(const [id,mark] of marks)if(!items.has(id)){
      group.remove(mark.sprite);mark.label?.texture?.dispose();mark.icon?.texture?.dispose();mark.sprite.material.dispose();marks.delete(id);
    }
    for(const [id,item] of items){
      let mark=marks.get(id);
      if(!mark){
        const sprite=new T.Sprite(new T.SpriteMaterial({map:dot(palette.off),depthTest:false,depthWrite:false,sizeAttenuation:false,toneMapped:false,transparent:true}));
        sprite.userData.mark=id;mark={id,sprite,isDevice:id[0]==='d'};marks.set(id,mark);group.add(sprite);
      }
      mark.item=item;mark.key=mark.iconKey='';mark.sprite.position.copy(local(pinOf(item)));
    }
    if(open&&!items.has(open))show(null);
    for(const id of runtime.keys())if(!items.has('d:'+id))runtime.delete(id);
    buildTraffic();buildSolids();buildEffects();render();
  }
  const meshOf=g=>{
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(g.v,3));geo.setAttribute('color',new T.BufferAttribute(g.c,3));geo.setIndex(new T.BufferAttribute(g.i,1));
    return new T.Mesh(geo,new T.MeshStandardMaterial({vertexColors:true,flatShading:true,side:T.DoubleSide,roughness:.82}));
  };
  const drop=(group,o)=>{group.remove(o);o.traverse(x=>{x.geometry?.dispose();if(x.material){x.material.map?.dispose();x.material.dispose();}});};
  // A sign keeps its height in model units, so it reads like an object on site.
  function board(e){
    const lines=e.text.split('\n').slice(0,12),c=document.createElement('canvas'),g=c.getContext('2d'),px=64,f=`600 ${px}px ${face}`;
    g.font=f;const w=Math.min(4000,Math.max(...lines.map(l=>g.measureText(l).width))+px),h=lines.length*px*1.32+px*.62;
    c.width=w;c.height=h;g.font=f;g.beginPath();g.roundRect(2,2,w-4,h-4,18);g.fillStyle=e.back;g.fill();g.lineWidth=4;g.strokeStyle=e.color;g.stroke();
    g.fillStyle=e.color;g.textAlign='center';g.textBaseline='middle';lines.forEach((l,k)=>g.fillText(l,w/2,px*.31+px*1.32*(k+.5),w-px*.5));
    const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;map.anisotropy=8;const k=e.letter/px;
    if(e.fixed){
      const m=new T.Mesh(new T.PlaneGeometry(w*k,h*k),new T.MeshBasicMaterial({map,transparent:true,side:T.DoubleSide,toneMapped:false}));m.rotation.x=Math.PI/2;m.position.z=h*k/2;const o=new T.Group();o.add(m);return o;
    }
    const s=new T.Sprite(new T.SpriteMaterial({map,transparent:true,depthTest:false,toneMapped:false}));s.scale.set(w*k,h*k,1);s.center.set(.5,0);s.renderOrder=15;return s;
  }
  function plan(e){
    const m=new T.Mesh(new T.PlaneGeometry(e.size[0],e.size[1]),new T.MeshBasicMaterial({color:'#ffffff',transparent:true,opacity:e.opacity,depthWrite:false,side:T.DoubleSide,toneMapped:false}));
    new T.TextureLoader().load(state.images[e.image],map=>{map.colorSpace=T.SRGBColorSpace;map.anisotropy=8;m.material.map=map;m.material.needsUpdate=true;draw();});m.renderOrder=1;return m;
  }
  function buildSolids(){
    if(!ctx)return;
    const keep=new Set();
    for(const e of state.elements){
      const key=JSON.stringify([e,state.unit]);keep.add(e.id);
      let o=built.get(e.id);
      if(o?.userData.key!==key){
        if(o)drop(solids,o);
        const g=e.kind==='text'||e.kind==='plan'?null:elementGeometry(e,state);
        o=e.kind==='text'?board(e):e.kind==='plan'?plan(e):meshOf(g);
        if(e.opacity&&e.kind!=='plan')Object.assign(o.material??{}, {transparent:true,opacity:e.opacity});
        // Thin layers on the ground: draw order must not depend on depth precision.
        const level={area:3,plan:2,road:-3}[e.kind];if(level&&o.material)Object.assign(o.material,{polygonOffset:true,polygonOffsetFactor:level,polygonOffsetUnits:level*4});
        o.userData={key,element:e.id,building:['building','box','mesh'].includes(e.kind)};built.set(e.id,o);solids.add(o);
      }
      o.position.copy(local(e.at));o.rotation.z=(e.angle||0)*Math.PI/180;o.visible=!e.hidden;
    }
    for(const [id,o] of built)if(!keep.has(id)){drop(solids,o);built.delete(id);}
    const live=new Set();
    for(const d of state.devices){
      if(!d.body||moving.has(d.id))continue;
      live.add(d.id);const size=bodySize(d,state.unit),key=JSON.stringify([d.body,size]);let o=bodied.get(d.id);
      if(o?.userData.key!==key){if(o)drop(bodies,o);o=meshOf(bodyGeometry(d.body.model,size,d.body.color??library[d.body.model].color));o.userData={key,device:d.id};bodied.set(d.id,o);bodies.add(o);}
      o.position.copy(local(d.at));o.rotation.z=(d.angle||0)*Math.PI/180;o.visible=!state.hidden.includes(d.type);
    }
    for(const [id,o] of bodied)if(!live.has(id)){drop(bodies,o);bodied.delete(id);}
    outline();
  }
  function outline(){
    if(frameBox){effects.parent?.remove(frameBox);frameBox.geometry.dispose();frameBox.material.dispose();frameBox=null;}
    const e=chosen&&state.elements.find(x=>x.id===chosen),o=e&&built.get(e.id);if(!o){chosen=null;return;}
    const box=new T.Box3().setFromObject(o);if(box.isEmpty())return;
    frameBox=new T.Box3Helper(box,0x18e0ff);frameBox.material.depthTest=false;frameBox.renderOrder=30;effects.parent.add(frameBox);
  }

  function shape(kind,color){
    const make=(w,d,h,x,z,paint)=>{
      const g=new T.BoxGeometry(w,d,h);g.translate(x,0,z);
      return new T.Mesh(g,new T.MeshStandardMaterial({color:paint,roughness:.6}));
    };
    const g=new T.Group();
    if(kind!=='truck'&&kind!=='box'&&kind!=='ship'){const size=library[kind].size,m=meshOf(bodyGeometry(kind,size.map(v=>v/size[0]),color));g.add(m);return g;}
    if(kind==='truck')g.add(make(.68,.36,.36,-.14,.26,color),make(.22,.34,.3,.36,.22,0xf4f7fa),make(.96,.3,.08,0,.05,0x20262c));
    else if(kind==='ship')g.add(make(1,.26,.12,0,.06,color),make(.16,.2,.2,-.36,.22,0xf4f7fa));
    else g.add(make(.8,.5,.5,0,.25,color));
    return g;
  }
  const clear=g=>{g.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose();}if(o.isSprite){o.material.map?.dispose();o.material.dispose();}});g.clear();};
  function buildTraffic(){
    clear(traffic);moving.clear();
    for(const m of temporary??state.movers){
      for(let i=0;i<m.count;i++){
        const g=new T.Group(),k=m.size||(ctx?.span??1000)/70,body=shape(m.shape,m.color);
        body.scale.setScalar(k);g.add(body);g.userData={m,offset:i/m.count,id:m.devices?.[i],k};traffic.add(g);
      }
    }
    move();if(traffic.children.length&&!raf)raf=requestAnimationFrame(animate);
  }
  function move(){
    const t=(performance.now()-started)/1000;
    for(const g of traffic.children){
      const {m,offset,id,k}=g.userData;
      g.userData.length??=m.path.slice(1).reduce((n,p,i)=>n+Math.hypot(...p.map((v,j)=>v-m.path[i][j])),0);
      const {at,heading}=along(m,t*m.speed+offset*g.userData.length);
      g.position.copy(local(at));g.rotation.z=heading;
      const mark=id&&marks.get('d:'+id);
      if(mark){const p=[at[0],at[1],at[2]+k*.5];moving.set(id,p);mark.sprite.position.copy(local(p));}
    }
  }
  let previous=0,placed=0;
  function animate(time){
    raf=0;
    if(!traffic.children.length||!ctx)return;
    raf=requestAnimationFrame(animate);
    if(time-previous<33||!stage.clientHeight)return;
    previous=time;move();if(moving.size&&time-placed>240){placed=time;layout();}
    draw();
  }

  // Translucent fill columns (bin levels) and the current scene's routes and notes.
  const see=(color,opacity)=>new T.MeshBasicMaterial({color,transparent:true,opacity,depthTest:false,depthWrite:false,side:T.DoubleSide,toneMapped:false});
  function ribbon(path,width,color){
    const pts=path.map(local),v=[],idx=[];
    pts.forEach((p,i)=>{
      const a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)],n=new T.Vector3(a.y-b.y,b.x-a.x,0);
      if(n.length()<1e-6)n.set(1,0,0);n.normalize().multiplyScalar(width/2);
      v.push(p.x+n.x,p.y+n.y,p.z+width*.1,p.x-n.x,p.y-n.y,p.z+width*.1);
      if(i)idx.push(2*i-2,2*i-1,2*i,2*i-1,2*i+1,2*i);
    });
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.setIndex(idx);
    const mesh=new T.Mesh(g,see(color,.72));mesh.renderOrder=12;return mesh;
  }
  function note(title,text,color){
    const c=document.createElement('canvas'),g=c.getContext('2d');
    g.font=`600 26px ${face}`;const a=g.measureText(title).width;g.font=`500 22px ${face}`;const b=g.measureText(text).width;
    c.width=Math.min(560,Math.round(Math.max(a,b)+44));c.height=text?100:62;
    const h=c.getContext('2d');h.beginPath();h.roundRect(3,3,c.width-6,c.height-6,12);h.fillStyle='#0b1a2bf0';h.fill();h.lineWidth=4;h.strokeStyle=color;h.stroke();
    h.fillStyle='#ffffff';h.font=`600 26px ${face}`;h.fillText(title,22,40,c.width-40);
    if(text){h.fillStyle=color;h.font=`500 22px ${face}`;h.fillText(text,22,76,c.width-40);}
    const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;
    const s=new T.Sprite(new T.SpriteMaterial({map,depthTest:false,depthWrite:false,sizeAttenuation:false,toneMapped:false}));
    s.center.set(.5,-.7);s.renderOrder=60;s.userData.pixels=[c.width/2,c.height/2];return s;
  }
  const where=ref=>Array.isArray(ref)?ref:moving.get(ref)??state.devices.find(d=>d.id===ref)?.at??state.sensors.find(s=>s.id===ref)?.at??null;
  function buildEffects(){
    clear(effects);clear(columns);
    if(!ctx)return;
    for(const d of state.devices)if(d.column){
      const s=ctx.span,w=d.column.w||s/18,l=d.column.d||s/18,h=d.column.h||s/14,holder=new T.Group();
      const shell=new T.Mesh(new T.BoxGeometry(w,l,h),see('#bcd3e6',.12)),fill=new T.Mesh(new T.BoxGeometry(w*.96,l*.96,1),see(palette.good,.62));
      const edges=new T.LineSegments(new T.EdgesGeometry(shell.geometry),new T.LineBasicMaterial({color:'#e8f3fb',transparent:true,opacity:.75,depthTest:false}));
      shell.position.z=edges.position.z=-h/2;shell.renderOrder=9;fill.renderOrder=10;edges.renderOrder=11;
      holder.add(shell,fill,edges);holder.position.copy(local(d.at));holder.userData={id:d.id,h,fill};columns.add(holder);
    }
    if(scene){
      for(const r of scene.routes){
        effects.add(ribbon(r.path,r.width||ctx.span/110,r.color));
        if(r.label){const s=note(r.label,'',r.color);s.position.copy(local(r.path[Math.floor(r.path.length/2)]));effects.add(s);}
      }
      for(const t of scene.notes){const at=where(t.at);if(!at)continue;const s=note(t.title,t.text,t.color);s.userData.ref=typeof t.at==='string'?t.at:null;s.position.copy(local(at));effects.add(s);}
    }
  }
  function paintEffects(){
    for(const s of effects.children)if(s.isSprite){size(s,...s.userData.pixels);const at=s.userData.ref&&moving.get(s.userData.ref);if(at)s.position.copy(local(at));}
    for(const c of columns.children){
      const mark=marks.get('d:'+c.userData.id);if(!mark)continue;
      const r=readingOf(mark),v=Object.values(r.values).find(x=>typeof x==='number')??0,k=Math.max(.01,Math.min(1,v/100)),{h,fill}=c.userData,bright=lit(mark);
      c.visible=!state.hidden.includes(mark.item.type);
      fill.scale.z=h*k;fill.position.z=-h+h*k/2;fill.material.color.set(r.level==='good'?mark.item.color??types[mark.item.type].color:r.color);
      fill.material.opacity=bright?.62:.12;
    }
  }

  function show(id){
    open=id&&!id.includes(':')?(marks.has('d:'+id)?'d:'+id:'s:'+id):id;
    for(const mark of marks.values())mark.key='';
    card.hidden=!open;card.dataset.id='';render();
  }
  function trend(g,rows,lines,w,h){
    if(rows.length<2)return;
    const values=rows.map(p=>p[1]),at=lines.filter(([v])=>v!==null&&v!==undefined);
    let lo=Math.min(...values,...at.map(l=>l[0])),hi=Math.max(...values,...at.map(l=>l[0]));
    if(lo===hi){lo--;hi++;}
    const x=t=>4+(w-8)*(t-rows[0][0])/Math.max(1,rows.at(-1)[0]-rows[0][0]),y=v=>h-6-(h-12)*(v-lo)/(hi-lo);
    g.setLineDash([4,4]);g.lineWidth=1;
    for(const [v,c] of at){g.strokeStyle=c;g.beginPath();g.moveTo(0,y(v));g.lineTo(w,y(v));g.stroke();}
    g.setLineDash([]);g.lineWidth=2;g.strokeStyle='#69dfca';g.beginPath();
    rows.forEach(([t,v],i)=>i?g.lineTo(x(t),y(v)):g.moveTo(x(t),y(v)));g.stroke();
  }
  function paintCard(){
    const mark=marks.get(open);if(!mark)return;
    const {item:s,isDevice}=mark,r=readingOf(mark);
    if(card.dataset.id!==open){
      card.dataset.id=open;card.replaceChildren();
      const add=(tag,name,parent=card)=>{const el=document.createElement(tag);if(name)el.className=name;parent.append(el);return el;};
      const head=add('div','row');add('b','fill',head);
      const close=add('button','',head);close.textContent='×';close.title='关闭';close.onclick=()=>show(null);
      add('div','value');if(isDevice)add('dl');else add('canvas');add('small','facts');
      const row=add('div','row wrap');
      for(const [label,action] of cardActions(s,isDevice)){const b=add('button','act',row);b.textContent=label;b.onclick=action;}
    }
    card.querySelector('b').textContent=s.name;
    const value=card.querySelector('.value'),color=isDevice?r.color:levelColor[r.level];
    value.textContent=isDevice?r.status:`${r.value??'--'} ${s.unit}`;value.style.color=color;
    const source=r.simulated?'模拟数据，非现场读数':state.frozen||s.snapshot?'发布时的数据快照':'实时数据';
    if(isDevice){
      const dl=card.querySelector('dl');dl.replaceChildren();
      for(const f of r.shown){const a=document.createElement('dt'),b=document.createElement('dd');a.textContent=f.label;b.textContent=`${f.value??'--'} ${f.unit}`;dl.append(a,b);}
      card.querySelector('.facts').textContent=[`${s.id} · ${types[s.type].name}`,s.suggested?'建议位置，待你确认或拖动':'',s.host&&`位置：${s.host}`,source,s.note].filter(Boolean).join('\n');
    }else{
      const range=[s.low!==null?`下限 ${s.low}`:'',s.high!==null?`上限 ${s.high}`:''].filter(Boolean).join(' · ')||'未设报警限值';
      card.querySelector('.facts').textContent=[`${s.id} · ${s.kind} · ${r.level}`,range,s.host&&`位置：${s.host}`,!r.simulated&&!s.snapshot&&r.time?`更新于 ${new Date(r.time).toLocaleTimeString('zh-CN',{hour12:false})}`:source,s.note].filter(Boolean).join('\n');
      const canvas=card.querySelector('canvas'),w=232,h=70;canvas.width=w*2;canvas.height=h*2;
      const g=canvas.getContext('2d');g.scale(2,2);trend(g,readings.trend(s),[[s.low,'#ffc53d99'],[s.high,'#ff5a4f99']],w,h);
    }
  }
  function render(){
    if(!ctx)return;
    layout();paintEffects();if(open)paintCard();draw();
  }
  let timer=0;
  setInterval(()=>{
    if(document.hidden&&!listeners.length)return;
    if(ctx&&(marks.size||scene))render();
    for(const fn of listeners)fn(api.snapshot());
    for(const fn of watchers)fn(api.deviceSnapshot());
  },1000);
  const bump=()=>{revision++;};

  const api={
    attach(next){
      if(ctx?.scene!==next.scene){next.scene.add(solids,bodies,columns,traffic,effects,group);next.controls.addEventListener('change',()=>{clearTimeout(timer);timer=setTimeout(render,120);});}
      ctx=next;origin=next.origin;sync();
    },
    resize(){if(ctx)layout();},
    load(raw){state={...project(raw),frozen:!!raw?.frozen};images.clear();feedError='';temporary=null;scene=null;runtime.clear();show(null);sync();},
    clear(){state=project({});images.clear();temporary=null;scene=null;runtime.clear();show(null);sync();},
    get state(){return state;},get revision(){return revision;},get scene(){return scene;},get open(){return open;},
    export(){return structuredClone(state);},
    // Undo snapshots omit heavy shared data, which is append-only while a project is open.
    snapshotState(){const {meshes,images:_,icons,places,...rest}=state;return structuredClone(rest);},
    restore(next){const {meshes,images:pictures,icons,places}=state;state={...project({...next,meshes,images:pictures,icons}),frozen:state.frozen};state.places={...places,...state.places};images.clear();sync();changed();},
    putElements(rows){
      const next=[...state.elements],result=[];
      for(const raw of rows){
        const id=String(raw.id??'').trim(),i=next.findIndex(e=>e.id===id);
        const e=element(raw,i<0?undefined:next[i],state.unit);
        if(e.kind==='mesh'&&!state.meshes[e.mesh])throw Error(`${e.name}：缺少几何数据`);
        if(e.kind==='plan'&&!state.images[e.image])throw Error(`${e.name}：缺少图片`);
        if(raw.assumed===false)delete e.assumed;if(raw.hidden===false)delete e.hidden;
        if(i<0)next.push(e);else next[i]=e;result.push(e);
      }
      if(next.length>elementLimit)throw Error(`元素最多 ${elementLimit} 个`);
      state.elements=next;sync();changed();return result;
    },
    removeElements(ids){const n=state.elements.length;state.elements=state.elements.filter(e=>!ids.includes(e.id));if(ids.includes(chosen))chosen=null;sync();changed();return n-state.elements.length;},
    addMesh(id,data){state.meshes={...state.meshes,[id]:data};},addImage(id,data){state.images={...state.images,[id]:data};},
    setUnit(unit,known=true){state.unit=unit;state.unitKnown=known;sync();changed();},
    setInfo(node,value){state.info={...state.info};if(value&&(value.name||Object.keys(value.props??{}).length))state.info[node]=value;else delete state.info[node];changed();},
    choose(id){chosen=id;outline();draw();},get chosen(){return chosen;},object:id=>built.get(id),
    // Move everything the user made, e.g. after calibration or when another model is opened.
    transform(m,{elements=true,app=true,suggest=false}={}){
      const p=v=>mapPoint(m,v),turn=v=>m.angle||v?(((v||0)+(m.angle||0))%360+360)%360:undefined;
      if(elements)state.elements=state.elements.map(e=>mapElement(m,e));
      state.devices=state.devices.map(d=>device({...d,at:p(d.at),angle:turn(d.angle),...(suggest?{suggested:true}:{}),...(d.body?.size?{body:{...d.body,size:d.body.size.map(v=>v*m.scale)}}:{}),...(d.column?{column:{w:d.column.w*m.scale,d:d.column.d*m.scale,h:d.column.h*m.scale}}:{})}));
      state.sensors=state.sensors.map(s=>({...s,at:p(s.at)}));
      state.movers=state.movers.map(v=>({...v,path:v.path.map(p),speed:v.speed*m.scale,...(v.size?{size:v.size*m.scale}:{})}));
      for(const [id,v] of Object.entries(state.places)){const a=p(v.box.slice(0,3)),b=p(v.box.slice(3));state.places[id]={box:[0,1,2].map(k=>Math.min(a[k],b[k])).concat([0,1,2].map(k=>Math.max(a[k],b[k]))),ids:suggest?[]:v.ids};}
      // Applications keep the coordinates they were written with; the bridge converts them.
      if(app){const o=state.map??{scale:1,angle:0,move:[0,0,0]};state.map={scale:o.scale*m.scale,angle:(o.angle||0)+(m.angle||0),move:p(o.move)};}
      sync();changed();
    },
    resetMap(){state.map=null;},
    // Box of everything built here, used to frame projects without a source model.
    contentBox(onlyElements=false){
      const solid=state.elements.filter(e=>!e.hidden),main=solid.filter(e=>!['area','plan','road','wall','text'].includes(e.kind)&&!/周边/.test(e.name));
      // Frame the buildings, not the surrounding ground.
      const list=[...(onlyElements&&main.length>1?main:solid).map(elementBox),...(onlyElements?[]:[...state.devices,...state.sensors].map(d=>[...d.at,...d.at]))];
      return list.length?[0,1,2].map(k=>Math.min(...list.map(b=>b[k]))).concat([3,4,5].map(k=>Math.max(...list.map(b=>b[k])))):null;
    },
    elementBox:id=>{const e=state.elements.find(e=>e.id===id);return e?elementBox(e):null;},
    // Nearest editable solid under the pointer.
    solidUnder(ray,clip=()=>true){
      const h=ray.intersectObjects([...solids.children,...bodies.children].filter(o=>o.visible),true).find(h=>clip(h.point));if(!h)return null;
      let o=h.object;while(o&&!o.userData.element&&!o.userData.device)o=o.parent;
      return o?{element:o.userData.element,device:o.userData.device,point:h.point,distance:h.distance}:null;
    },
    setDraft(points){
      if(this.draft){drop(effects.parent,this.draft);this.draft=null;}
      if(points?.length){const o=new T.Group(),w=ctx.span/260;if(points.length>1)o.add(ribbon(points,w,'#18e0ff'));for(const p of points){const m=new T.Mesh(new T.SphereGeometry(w*.9,10,8),see('#18e0ff',.95));m.position.copy(local(p));m.renderOrder=31;o.add(m);}effects.parent.add(o);this.draft=o;}
      draw();
    },
    // Applications written before a model change keep using their original coordinates.
    toModel(spec){
      const m=state.map;if(!m||!spec)return spec;
      const p=v=>Array.isArray(v)&&v.length>1&&v.every(Number.isFinite)?mapPoint(m,v):v;
      return {...spec,...(spec.routes?{routes:[spec.routes].flat().map(r=>({...r,path:r.path?.map(p),...(r.width?{width:r.width*m.scale}:{})}))}:{}),...(spec.notes?{notes:[spec.notes].flat().map(n=>({...n,at:p(n.at)}))}:{}),
        ...(spec.movers?{movers:spec.movers.map(v=>({...v,path:v.path?.map(p),speed:v.speed*m.scale,...(v.size?{size:v.size*m.scale}:{})}))}:{})};
    },
    toApp(list){
      const m=state.map;if(!m)return list;
      const a=-(m.angle||0)*Math.PI/180;
      return list.map(d=>{const x=d.at[0]-m.move[0],y=d.at[1]-m.move[1];return {...d,at:[(x*Math.cos(a)-y*Math.sin(a))/m.scale,(x*Math.sin(a)+y*Math.cos(a))/m.scale,(d.at[2]-m.move[2])/m.scale]};});
    },
    solidObjects:()=>[...solids.children,...bodies.children],
    put(rows){
      const next=[...state.sensors],result=[];
      for(const raw of rows){
        const i=next.findIndex(s=>s.id===String(raw.id??'').trim());
        const s=sensor(raw,i<0?undefined:next[i]);
        if(i<0)next.push(s);else next[i]=s;
        result.push(s);
      }
      if(next.length>limits.sensors)throw Error(`传感器最多 ${limits.sensors} 个`);
      state.sensors=next;sync();changed();return result;
    },
    remove(ids){
      const before=state.sensors.length;
      state.sensors=state.sensors.filter(s=>!ids.includes(s.id));
      sync();changed();return before-state.sensors.length;
    },
    putDevices(rows){
      const next=[...state.devices],result=[];
      for(const raw of rows){
        const i=next.findIndex(d=>d.id===String(raw.id??'').trim());
        const d=device(raw,i<0?undefined:next[i]);
        if(d.icon&&!types[d.icon]&&!state.icons[d.icon])throw Error(`没有图标 ${d.icon}`);
        if(raw.suggested===false)delete d.suggested;
        if(raw.color===null)delete d.color;
        if(raw.icon===null)delete d.icon;
        if(raw.body===null)delete d.body;
        if(raw.angle===0||raw.angle===null)delete d.angle;
        if(i<0)next.push(d);else next[i]=d;
        result.push(d);
      }
      if(next.length>deviceLimit)throw Error(`设备最多 ${deviceLimit} 台`);
      state.devices=next;sync();changed();return result;
    },
    removeDevices(ids){
      const before=state.devices.length;
      state.devices=state.devices.filter(d=>!ids.includes(d.id));
      for(const m of state.movers)if(m.devices)m.devices=m.devices.filter(id=>!ids.includes(id));
      state.movers=state.movers.filter(m=>!m.devices||m.devices.length).map(mover);
      sync();changed();return before-state.devices.length;
    },
    addIcon(id,data){state.icons={...state.icons,[id]:data};images.delete(id);changed();},
    setHidden(type,hidden){state.hidden=hidden?[...new Set([...state.hidden,type])]:state.hidden.filter(t=>t!==type);render();changed();},
    movers:()=>state.movers,
    remember(node,box,ids=[]){state.places[node]={box,ids:ids.slice(0,3000)};},
    setMovers(rows){state.movers=rows.slice(0,limits.movers).map(mover);temporary=null;started=performance.now();sync();changed();return state.movers;},
    preview(rows){temporary=rows?rows.slice(0,limits.movers).map(mover):null;started=performance.now();bump();sync();},
    // Application state for a device: shown immediately, never written to the project.
    update(id,values){
      if(!state.devices.some(d=>d.id===id))throw Error(`没有设备 ${id}`);
      if(values===null)runtime.delete(id);
      else{
        const old=runtime.get(id)??{},next={...old,...values,fields:{...old.fields,...values.fields}};
        for(const [k,v] of Object.entries(next.fields))if(typeof v!=='number'&&typeof v!=='string')throw Error(`字段 ${k} 只能是数字或文字`);
        if(!Object.keys(next.fields).length)delete next.fields;
        if(JSON.stringify(old)===JSON.stringify(next))return true;
        runtime.set(id,next);
      }
      bump();render();return true;
    },
    setScene(raw){
      scene=sceneSpec(raw);bump();
      const mark=marks.get(open);if(mark&&!lit(mark)){open=null;card.hidden=true;}
      buildEffects();for(const m of marks.values())m.key='';render();return scene;},
    resetRuntime(){runtime.clear();temporary=null;scene=null;sync();},
    boxOf(refs){
      const at=[];
      for(const ref of refs){
        if(typeof ref==='number'){const p=state.places[ref];if(p)at.push(p.box.slice(0,3),p.box.slice(3));continue;}
        const items=[...marks.values()].filter(m=>m.item.id===ref||(m.isDevice&&(m.item.type===ref||types[m.item.type].name===ref)));
        for(const m of items)at.push(pinOf(m.item));
        const e=items.length?null:state.elements.find(e=>e.id===ref||e.name===ref);if(e){const b=elementBox(e);at.push(b.slice(0,3),b.slice(3));}
      }
      if(!at.length)return null;
      return [0,1,2].map(k=>Math.min(...at.map(p=>p[k]))).concat([0,1,2].map(k=>Math.max(...at.map(p=>p[k]))));
    },
    setFeed(feed){state={...state,feed:project({feed}).feed};readings.stale=Math.max(30000,(state.feed?.seconds??0)*3000);changed();},
    feed({text,error,rows}){
      if(error){feedError=error;return 0;}
      let list;
      try{list=rows??parseFeed(text);}catch(e){feedError=e instanceof SyntaxError?'收到的内容不是 JSON':e.message;return 0;}
      feedError=list.length?'':'收到数据，但没有可识别的 id/value';
      readings.ingest(list);render();return list.length;
    },
    seed(rows){readings.ingest(rows);},
    get feedError(){return feedError;},
    live(){return [...readings.live].map(([key,v])=>({key,...v}));},
    snapshot(){
      const now=Date.now();
      return state.sensors.map(s=>{
        const r=readings.read(s,now);
        return {id:s.id,name:s.name,kind:s.kind,unit:s.unit,low:s.low,high:s.high,host:s.host,at:s.at,...r};
      });
    },
    deviceSnapshot(){
      const now=Date.now();
      return [...marks.values()].filter(m=>m.isDevice).map(m=>{
        const d=m.item,r=readingOf(m,now);
        return {id:d.id,name:d.name,type:d.type,typeName:types[d.type].name,status:r.status,level:r.level,color:r.color,fields:r.values,text:r.text,
          shown:r.shown,at:moving.get(d.id)??d.at,host:d.host,suggested:!!d.suggested,simulated:r.simulated};
      });
    },
    trend(id){const s=state.sensors.find(s=>s.id===id);return s?readings.trend(s):[];},
    onData(fn){listeners.push(fn);},onDevices(fn){watchers.push(fn);},
    show,refreshCard(){card.dataset.id='';render();},setCardActions(fn){cardActions=fn;},
    under(ray){return ray.intersectObjects(group.children.filter(s=>s.visible),false).sort((a,b)=>b.object.renderOrder-a.object.renderOrder)[0]?.object.userData.mark??null;},
    hit(ray){
      const id=this.under(ray);if(!id)return false;
      show(id);const m=marks.get(id);select?.(m.isDevice?{device:m.item.id,type:m.item.type,typeName:types[m.item.type].name}:{sensor:m.item.id});return true;
    },
    moving(id){return moving.has(id);},
    place(id,at){const m=marks.get(id);if(m){m.sprite.position.copy(local([at[0],at[1],at[2]+(m.isDevice?lift(m.item):0)]));const o=m.isDevice&&bodied.get(m.item.id);if(o)o.position.copy(local(at));draw();}},
    modes(){return Object.fromEntries([...marks.values()].map(m=>[m.item.id,m.sprite.visible?m.mode:'hidden']));},
    render
  };
  return api;
}
