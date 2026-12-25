import * as T from 'three';
import {library,modelKey} from './library.mjs';

// Editable scene elements. Everything a user can create, resize, copy or delete without a BIM source.
export const kinds={building:'建筑',road:'道路',area:'场地',wall:'围墙',box:'方体',cylinder:'圆柱',sphere:'球体',equipment:'设备模型',text:'文字牌',mesh:'复制的构件',plan:'底图'};
const colors={building:'#d9dfe5',road:'#565d64',area:'#7fa05a',wall:'#c4c9ce',box:'#b9c4ce',cylinder:'#dfe6ec',sphere:'#dfe6ec',text:'#ffffff',mesh:'#b9c4ce',plan:'#ffffff'};
export const surfaces={草地:'#7fa05a',水面:'#5f9fcb',混凝土:'#b4b9bd',沥青:'#565d64',堆场:'#a39c8f',停车场:'#6a7178'};
export const elementLimit=3000;
const fail=text=>{throw Error(text);};
const text=(v,max,label,required=false)=>{const s=v==null?'':String(v).replace(/\r/g,'').trim();if(s.length>max||/[\u0000-\u0009\u000b-\u001f]/.test(s)||(required&&!s))fail(`${label}无效（最多 ${max} 字）`);return s;};
const num=(v,label)=>{if(v===undefined||v===null||v==='')return null;const n=Number(v);return Number.isFinite(n)&&Math.abs(n)<1e10?n:fail(`${label}必须是数字`);};
const hex=(v,label='颜色')=>v==null||v===''?null:/^#[\da-f]{6}$/i.test(v)?v.toLowerCase():fail(`${label}需为 #rrggbb`);
const xyz=v=>Array.isArray(v)&&(v.length===3||v.length===2)&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<1e10)?[v[0],v[1],v[2]??0]:fail('位置需要 [x,y,z]');
const outlined=k=>['road','area','wall'].includes(k);
export function properties(raw){
  const out={};
  for(const [k,v] of Object.entries(raw??{}).slice(0,60)){const key=text(k,40,'属性名称',true);if(v!==null&&v!==undefined&&v!=='')out[key]=typeof v==='number'?v:text(v,200,'属性内容');}
  return out;
}
// `raw.points` are absolute corners; the stored `outline` is relative to `at`, so moving never rewrites it.
export function element(raw,old,unit=1){
  const kind=raw.kind??old?.kind??fail('缺少元素类型');
  if(!Object.hasOwn(kinds,kind))fail(`没有元素类型“${kind}”，可用：${Object.keys(kinds).join('、')}`);
  const has=k=>raw[k]!==undefined,get=k=>has(k)?raw[k]:old?.[k];
  const e={id:text(raw.id??old?.id,64,'元素编号',true),kind};
  e.name=text(get('name'),80,'名称')||(kind==='text'?text(get('text'),20,'名称')||'文字牌':kinds[kind]);
  let at=has('at')?xyz(raw.at):old?.at,size=has('size')?raw.size:old?.size,outline=old?.outline;
  if(raw.outline&&!old)outline=raw.outline;
  if(raw.points){
    const p=raw.points;if(!Array.isArray(p)||p.length<(kind==='road'||kind==='wall'?2:3)||p.length>400)fail(`${e.name}：轮廓点数量不正确`);
    const q=p.map(v=>xyz(v)),lo=[0,1].map(k=>Math.min(...q.map(v=>v[k]))),hi=[0,1].map(k=>Math.max(...q.map(v=>v[k])));
    at=[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,has('at')?at[2]:q[0][2]||old?.at[2]||0];outline=q.map(v=>[v[0]-at[0],v[1]-at[1]]);
    size=[Math.max(hi[0]-lo[0],1e-6),Math.max(hi[1]-lo[1],1e-6),(has('size')?raw.size?.[2]:old?.size?.[2])??null];
  }else if(outline&&old&&has('size')&&Array.isArray(raw.size)){
    const k=[0,1].map(i=>raw.size[i]>0&&old.size[i]>1e-5?raw.size[i]/old.size[i]:1);outline=outline.map(p=>[p[0]*k[0],p[1]*k[1]]);
  }
  if(outlined(kind)&&!outline&&kind!=='area')fail(`${e.name}：需要 points`);
  if(kind==='equipment'){e.model=modelKey(get('model'))??fail(`${e.name}：缺少设备模型`);if(!size||(has('model')&&!has('size')))size=library[e.model].size.map(v=>v*unit);}
  const defaults={building:[30,20,10],area:[50,50,.1],box:[5,5,5],cylinder:[5,5,8],sphere:[5,5,5],road:[1,1,.12],wall:[1,1,2.5],text:[0,0,0],plan:[100,100,0],mesh:[1,1,1]}[kind]??[1,1,1];
  size=[0,1,2].map(i=>{const v=num(size?.[i],'尺寸');return v===null?defaults[i]*unit:Math.abs(v);});
  if(!at)fail(`${e.name}：缺少位置`);
  e.at=at;e.size=size;
  const angle=num(get('angle'),'角度');if(angle)e.angle=((angle%360)+360)%360;
  e.color=hex(get('color'))??(kind==='equipment'?library[e.model].color:colors[kind]);
  const opacity=num(get('opacity'),'透明度');if(opacity!==null&&opacity<1)e.opacity=Math.max(.05,opacity);
  if(outline)e.outline=outline.map(p=>[p[0],p[1]]);
  if(kind==='road'||kind==='wall')e.width=Math.abs(num(get('width'),'宽度')??(kind==='road'?8:.4)*unit)||unit;
  if(kind==='building'){
    e.roof=['flat','gable','shed','barrel'].includes(get('roof'))?get('roof'):'flat';if(outline)e.roof='flat';
    const floors=num(get('floors'),'层数');e.floors=Math.min(60,Math.max(0,Math.round(floors??Math.max(1,Math.min(12,size[2]/unit/5)))));
  }
  if(kind==='text'){
    e.text=text(get('text'),400,'文字内容',true);e.letter=Math.abs(num(get('letter'),'字号')??3*unit);e.back=hex(get('back'),'背景色')??'#0f1c2a';e.fixed=!!get('fixed');
  }
  if(kind==='mesh'){e.mesh=text(get('mesh'),64,'几何',true);if(get('tinted')||(has('color')&&raw.color))e.tinted=true;}
  if(kind==='plan'){e.image=text(get('image'),64,'图片',true);if(e.opacity===undefined)e.opacity=.85;}
  if(get('hidden'))e.hidden=true;
  if(get('assumed'))e.assumed=true;
  const props=properties(raw.replaceProps?raw.replaceProps:{...(has('props')&&raw.props===null?{}:old?.props),...raw.props});if(Object.keys(props).length)e.props=props;
  const note=text(get('note'),300,'备注');if(note)e.note=note;
  return e;
}

// ---- Geometry: local coordinates, base at z=0, rotation not applied. Shared by the view and exporters.
class Batch{
  constructor(){this.v=[];this.c=[];this.i=[];}
  add(geometry,color){
    const base=this.v.length/3,p=geometry.attributes.position,c=new T.Color(color);
    for(let k=0;k<p.count;k++){this.v.push(p.getX(k),p.getY(k),p.getZ(k));this.c.push(c.r,c.g,c.b);}
    const index=geometry.index;if(index)for(let k=0;k<index.count;k++)this.i.push(base+index.getX(k));else for(let k=0;k<p.count;k++)this.i.push(base+k);
    geometry.dispose();return this;
  }
  polygon(points,z0,z1,color){
    let pts=points.map(p=>new T.Vector2(p[0],p[1]));if(T.ShapeUtils.isClockWise(pts))pts=pts.reverse();
    const faces=T.ShapeUtils.triangulateShape(pts,[]),n=pts.length,g=new T.BufferGeometry(),v=[],idx=[];
    for(const z of [z0,z1])for(const p of pts)v.push(p.x,p.y,z);
    for(const [a,b,c] of faces)idx.push(c,b,a,a+n,b+n,c+n);
    for(let k=0;k<n;k++){const m=(k+1)%n;idx.push(k,m,m+n,k,m+n,k+n);}
    g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.setIndex(idx);return this.add(g,color);
  }
}
const shade=(color,k)=>'#'+new T.Color(color).multiplyScalar(k).getHexString();
function solid(b,p,main){
  const color=p.c==='main'?main:p.c;let g;
  if(p.s==='box'){g=new T.BoxGeometry(...p.size);g.translate(...p.at);}
  else if(p.s==='cyl'){g=new T.CylinderGeometry(p.r2,p.r,p.h,22);g.rotateX(Math.PI/2);g.translate(...p.at);}
  else if(p.s==='wheel'){g=new T.CylinderGeometry(p.r,p.r,p.h,18);g.translate(...p.at);}
  else if(p.s==='lie'){g=new T.CylinderGeometry(p.r,p.r,p.h,18);g.rotateZ(Math.PI/2);g.translate(...p.at);}
  else if(p.s==='cone'){g=new T.ConeGeometry(p.r,p.h,22);g.rotateX(p.flip?-Math.PI/2:Math.PI/2);g.translate(...p.at);}
  else if(p.s==='ball'){g=new T.IcosahedronGeometry(p.r,1);g.translate(...p.at);}
  else if(p.s==='tilt'){g=new T.BoxGeometry(...p.size);g.rotateX(p.tilt*Math.PI/180);g.translate(...p.at);}
  else if(p.s==='funnel'){g=new T.CylinderGeometry(.7071,.38,1,4,1);g.rotateY(Math.PI/4);g.rotateX(Math.PI/2);g.scale(...p.size);g.translate(...p.at);}
  else if(p.s==='hull'){const [l,w,h]=p.size,[x,y,z]=p.at;return b.polygon([[x-l/2,y-w/2],[x+l*.36,y-w/2],[x+l/2,y],[x+l*.36,y+w/2],[x-l/2,y+w/2]],z-h/2,z+h/2,color);}
  else{const a=new T.Vector3(...p.a),d=new T.Vector3(...p.b).sub(a),n=d.length();g=new T.BoxGeometry(p.t,p.t,n);g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,1),d.normalize()));g.translate(...a.addScaledVector(d,n/2).toArray());}
  b.add(g,color);
}
const bodies=new Map();
export function bodyGeometry(model,size,color){
  const def=library[model],key=model+color;
  if(!bodies.has(key)){const b=new Batch();for(const p of def.parts)solid(b,p,color??def.color);bodies.set(key,b);if(bodies.size>200)bodies.delete(bodies.keys().next().value);}
  const {v,c,i}=bodies.get(key),k=def.size.map((d,n)=>size[n]/d);
  return {v:Float32Array.from(v,(x,n)=>x*k[n%3]),c:Float32Array.from(c),i:Uint32Array.from(i)};
}
// Declared sizes always equal the real extent, so a typed length is exact.
for(const [k,m] of Object.entries(library)){
  const b=new Batch(),lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(const p of m.parts)solid(b,p,m.color);
  b.v.forEach((x,n)=>{lo[n%3]=Math.min(lo[n%3],x);hi[n%3]=Math.max(hi[n%3],x);});m.size=hi.map((x,n)=>Math.round((x-lo[n])*1000)/1000);
}
function strip(b,line,width,z0,z1,color){
  const n=line.length,left=[],right=[];
  for(let k=0;k<n;k++){
    const dir=(a,c)=>{const d=[c[0]-a[0],c[1]-a[1]],l=Math.hypot(...d)||1;return [d[0]/l,d[1]/l];};
    const a=k?dir(line[k-1],line[k]):dir(line[0],line[1]),c=k<n-1?dir(line[k],line[k+1]):a,m=[a[0]+c[0],a[1]+c[1]],l=Math.hypot(...m)||1,t=[m[0]/l,m[1]/l];
    const w=width/2/Math.max(.35,Math.abs(t[0]*a[0]+t[1]*a[1])),p=line[k];
    left.push([p[0]-t[1]*w,p[1]+t[0]*w]);right.push([p[0]+t[1]*w,p[1]-t[0]*w]);
  }
  const v=[],idx=[];
  for(let k=0;k<n;k++)v.push(...left[k],z0,...right[k],z0,...left[k],z1,...right[k],z1);
  for(let k=0;k<n-1;k++){const a=4*k,c=a+4;idx.push(a+2,a+3,c+3,a+2,c+3,c+2, a,c,c+2,a,c+2,a+2, a+1,a+3,c+3,a+1,c+3,c+1, a,a+1,c+1,a,c+1,c);}
  const e=4*(n-1);idx.push(0,2,3,0,3,1,e,e+1,e+3,e,e+3,e+2);
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.setIndex(idx);b.add(g,color);
}
export function elementGeometry(e,{unit=1,meshes={}}={}){
  const b=new Batch(),[l,w,h]=e.size;
  if(e.kind==='equipment')return bodyGeometry(e.model,e.size,e.color);
  if(e.kind==='mesh'){
    const m=unpackMesh(meshes[e.mesh]);if(!m)return null;
    const k=m.size.map((d,n)=>d>1e-9?e.size[n]/d:1),c=e.tinted?new T.Color(e.color):null;
    return {v:m.v.map((x,n)=>x*k[n%3]),c:c?Float32Array.from(m.c,(_,n)=>[c.r,c.g,c.b][n%3]):m.c,i:m.i};
  }
  if(e.kind==='text'||e.kind==='plan')return null;
  if(e.kind==='road'){
    strip(b,e.outline,e.width,0,h,e.color);
    // Dashed centre line
    let run=0;const dash=4*unit;
    for(let k=1;k<e.outline.length;k++){
      const a=e.outline[k-1],c=e.outline[k],n=Math.hypot(c[0]-a[0],c[1]-a[1]);
      for(let s=(dash*2-run%(dash*2))%(dash*2);s+dash*.8<n&&b.i.length<60000;s+=dash*2){const q=t=>[a[0]+(c[0]-a[0])*t/n,a[1]+(c[1]-a[1])*t/n];strip(b,[q(s),q(s+dash*.8)],.18*unit,h,h+.05*unit,'#f3f3ee');}
      run+=n;
    }
  }else if(e.kind==='wall')strip(b,e.outline,e.width,0,h,e.color);
  else if(e.kind==='area')b.polygon(e.outline??[[-l/2,-w/2],[l/2,-w/2],[l/2,w/2],[-l/2,w/2]],0,h,e.color);
  else if(e.kind==='box'){const g=new T.BoxGeometry(l,w,h);g.translate(0,0,h/2);b.add(g,e.color);}
  else if(e.kind==='cylinder'){const g=new T.CylinderGeometry(.5,.5,h,32);g.rotateX(Math.PI/2);g.scale(l,w,1);g.translate(0,0,h/2);b.add(g,e.color);}
  else if(e.kind==='sphere'){const g=new T.SphereGeometry(.5,24,16);g.scale(l,w,h);g.translate(0,0,h/2);b.add(g,e.color);}
  else if(e.kind==='building'){
    const base=e.outline??[[-l/2,-w/2],[l/2,-w/2],[l/2,w/2],[-l/2,w/2]],rise=e.roof==='flat'?0:Math.min(h*.35,Math.min(l,w)*.28),top=h-rise,roof=shade(e.color,.72);
    b.polygon(base,0,top,e.color);
    if(!rise)b.polygon(base.map(p=>[p[0]*.985,p[1]*.985]),top,top+.35*unit,roof);
    else{
      const profile=e.roof==='gable'?[[-w/2,0],[w/2,0],[0,rise]]:e.roof==='shed'?[[-w/2,0],[w/2,0],[w/2,rise]]:[...Array(13).keys()].map(k=>[-Math.cos(k*Math.PI/12)*w/2,Math.sin(k*Math.PI/12)*rise]);
      const g=new T.ExtrudeGeometry(new T.Shape(profile.map(p=>new T.Vector2(...p))),{depth:l*1.01,bevelEnabled:false});g.rotateX(Math.PI/2);g.rotateZ(Math.PI/2);g.translate(-l*.505,0,top);b.add(g,roof);
    }
    // Window bands follow each façade, so scale and storeys can be read at a glance.
    if(e.floors&&b.i.length<9000)for(let f=0;f<e.floors;f++)for(let k=0;k<base.length;k++){
      const a=base[k],c=base[(k+1)%base.length],n=Math.hypot(c[0]-a[0],c[1]-a[1]);if(n<4*unit)continue;
      const storey=top/e.floors,z=storey*(f+.42),d=[(c[0]-a[0])/n,(c[1]-a[1])/n],g=new T.BoxGeometry(n*.9,.16*unit,storey*.34);
      g.rotateZ(Math.atan2(d[1],d[0]));g.translate((a[0]+c[0])/2,(a[1]+c[1])/2,z+storey*.17);b.add(g,'#6f9ab8');
    }
  }
  return {v:Float32Array.from(b.v),c:Float32Array.from(b.c),i:Uint32Array.from(b.i)};
}

// ---- Copied geometry, stored once as base64 and shared by all copies.
const chunk=bytes=>{let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);};
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
export function packMesh(v,c,i){
  const lo=[0,1,2].map(()=>Infinity),hi=lo.map(()=>-Infinity);
  for(let n=0;n<v.length;n++){lo[n%3]=Math.min(lo[n%3],v[n]);hi[n%3]=Math.max(hi[n%3],v[n]);}
  const at=[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,lo[2]],p=Float32Array.from(v,(x,n)=>x-at[n%3]);
  return {at,size:lo.map((x,n)=>hi[n]-x),data:{size:lo.map((x,n)=>hi[n]-x),v:chunk(new Uint8Array(p.buffer)),c:chunk(Uint8Array.from(c,x=>Math.round(255*x))),i:chunk(new Uint8Array(Uint32Array.from(i).buffer))}};
}
const opened=new WeakMap();
export function unpackMesh(m){
  if(!m)return null;
  if(!opened.has(m)){
    const v=new Float32Array(bytes(m.v).buffer),i=new Uint32Array(bytes(m.i).buffer),c=Float32Array.from(bytes(m.c),x=>x/255);
    if(v.length%3||c.length!==v.length||i.length%3||i.some(n=>n>=v.length/3)||!v.every(Number.isFinite))throw Error('复制的构件数据损坏');
    opened.set(m,{v,c,i,size:m.size});
  }
  return opened.get(m);
}
export const validMesh=m=>m&&Array.isArray(m.size)&&m.size.length===3&&m.size.every(Number.isFinite)&&['v','c','i'].every(k=>typeof m[k]==='string'&&m[k].length<30e6&&/^[A-Za-z0-9+/]*={0,2}$/.test(m[k]));
// Axis-aligned box in source coordinates.
export function elementBox(e){
  const wide=e.kind==='text'?e.letter*Math.max(...e.text.split('\n').map(t=>[...t].length))*1.1:0,a=(e.angle||0)*Math.PI/180,[l,w,h]=e.size,pad=(e.width||wide)/2,pts=e.outline??[[-l/2,-w/2],[l/2,-w/2],[l/2,w/2],[-l/2,w/2]];
  const q=pts.map(([x,y])=>[x*Math.cos(a)-y*Math.sin(a)+e.at[0],x*Math.sin(a)+y*Math.cos(a)+e.at[1]]);
  return [Math.min(...q.map(p=>p[0]))-pad,Math.min(...q.map(p=>p[1]))-pad,e.at[2],Math.max(...q.map(p=>p[0]))+pad,Math.max(...q.map(p=>p[1]))+pad,e.at[2]+(e.kind==='text'?e.letter*(1.3*e.text.split('\n').length+.6):h)];
}
// Similarity transform used by calibration and model replacement.
export const mapPoint=(m,p)=>{const a=(m.angle||0)*Math.PI/180,x=p[0]*m.scale,y=p[1]*m.scale;return [x*Math.cos(a)-y*Math.sin(a)+m.move[0],x*Math.sin(a)+y*Math.cos(a)+m.move[1],(p[2]??0)*m.scale+m.move[2]];};
export function mapElement(m,e){
  return {...e,at:mapPoint(m,e.at),size:e.size.map(v=>v*m.scale),...(m.angle||e.angle?{angle:(((e.angle||0)+(m.angle||0))%360+360)%360}:{}),
    ...(e.outline?{outline:e.outline.map(p=>[p[0]*m.scale,p[1]*m.scale])}:{}),...(e.width?{width:e.width*m.scale}:{}),...(e.letter?{letter:e.letter*m.scale}:{})};
}
