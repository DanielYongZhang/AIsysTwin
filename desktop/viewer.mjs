import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {TransformControls} from 'three/addons/controls/TransformControls.js';
import {packMesh} from './elements.mjs';
import {collect,exportModel} from './export.mjs';
import {unpack,command,evaluate,readSeries} from './model.mjs';
import {mountWorkbench} from './workbench.mjs';
import {mountOverlay} from './overlay.mjs';
import {mountTiles} from './tiles.mjs';
import {validateTwin} from './twin.mjs';
import {formula} from './formula.mjs';

const $=id=>document.getElementById(id), stage=$('stage');
const offline=window.offline,portable=!!window.webkit?.messageHandlers?.host?.listen;
const send=(action,params={})=>{if(!offline)window.webkit.messageHandlers.host.postMessage({action,...params});};
document.body.classList.toggle('portable',portable);
document.body.classList.toggle('standalone',!!offline);
let scene,camera,renderer,controls,mesh,outline,data,part,visible=[],page=0,isolated=false,changes={},history=[],dirty=false;
let colors,positions,index,building,source,verification=false;
let zRange;
const fmt=x=>x.toLocaleString('en-US');
const status=(s,error=false)=>{$('notice').textContent=s;$('notice').className=error?'error':'';};
function fail(error){
  status(String(error.message||error),true);
  if(verification)send('failed',{message:String(error.message||error)});
}
window.onerror=(s)=>fail(s);
window.onunhandledrejection=e=>fail(e.reason);
function safely(fn){try{return fn();}catch(e){fail(e);}}
function draw(){if(mesh&&stage.clientWidth&&stage.clientHeight)renderer.render(scene,camera);}
let hitPoint=null,label='',labelFor=-1,projectName='';
const calls=new Map();let callId=0;
const native=(method,params={})=>new Promise((resolve,reject)=>{
  if(offline||portable)return reject(Error('此版本不支持该操作'));
  const rid=++callId;calls.set(rid,[resolve,reject]);send('call',{rid,method,...params});
});
function touch(){
  if(offline)return;
  if(data){dirty=true;send('dirty');}else send('studio:dirty',{dirty:true});
  workbench?.sensors();workbench?.ai?.refresh();
}
function init(){
  if(renderer)return;
  renderer=new T.WebGLRenderer({antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
  stage.prepend(renderer.domElement);
  scene=new T.Scene();
  scene.background=new T.Color(0xdce7ed);
  grid=new T.GridHelper(1000,100,0x8fa6b5,0xb9c9d3);grid.rotation.x=Math.PI/2;grid.position.z=-.05;grid.visible=false;grid.renderOrder=-1;grid.material.transparent=false;grid.material.depthWrite=false;scene.add(grid);
  camera=new T.PerspectiveCamera(42,1,.1,1e8);camera.up.set(0,0,1);
  controls=new OrbitControls(camera,renderer.domElement);
  controls.addEventListener('change',()=>{
    if(mesh&&isBlank()){const near=Math.max(.05,camera.position.distanceTo(controls.target)/250);if(Math.abs(near-camera.near)>near*.1){camera.near=near;camera.updateProjectionMatrix();}}
    draw();
  });
  scene.add(new T.HemisphereLight(0xffffff,0xe1e7eb,1.8));
  const sun=new T.DirectionalLight(0xfff8ef,2.05);
  sun.position.set(-3,-4,7);scene.add(sun);
  const resize=()=>{
    if(!stage.clientWidth||!stage.clientHeight)return;
    renderer.setSize(stage.clientWidth,stage.clientHeight,false);
    camera.aspect=stage.clientWidth/stage.clientHeight;camera.updateProjectionMatrix();overlay.resize();draw();
  };
  new ResizeObserver(resize).observe(stage);resize();
  let start,drag=null;
  const dom=renderer.domElement,at=e=>{const box=stage.getBoundingClientRect();return [2*(e.clientX-box.left)/box.width-1,1-2*(e.clientY-box.top)/box.height];};
  const plane=(e,z)=>{const p=new T.Vector3();return caster(...at(e)).ray.intersectPlane(new T.Plane(new T.Vector3(0,0,1),-(z-data.origin[2])),p)?world(p):null;};
  dom.onpointerdown=e=>{
    flight=null;start=[e.clientX,e.clientY];
    if(!editing||!mesh||e.button||tracing||gizmo?.axis)return;
    const id=overlay.under(caster(...at(e)));if(!id)return;
    const item=workbench.markOf(id);
    if(item.moving)return status('它沿路线行驶，请对 AI 说如何修改路线',true);
    drag={id,z:item.at[2],to:null};controls.enabled=false;dom.setPointerCapture(e.pointerId);
  };
  dom.onpointermove=e=>{
    if(!drag||Math.hypot(start[0]-e.clientX,start[1]-e.clientY)<4&&!drag.to)return;
    const p=plane(e,drag.z);if(p){drag.to=p;overlay.place(drag.id,p);}
  };
  dom.onpointercancel=()=>{if(drag){drag=null;controls.enabled=true;overlay.render();}};
  dom.onpointerup=e=>{
    if(drag){
      const {id,to,z}=drag;drag=null;controls.enabled=true;
      if(to){
        // Settle on the surface nearest the previous height, so indoor devices stay on their floor.
        const level=z-data.origin[2],hits=caster(...at(e)).intersectObject(mesh,false).filter(h=>renderer.clippingPlanes.every(p=>p.distanceToPoint(h.point)>=0));
        const best=hits.sort((a,b)=>Math.abs(a.point.z-level)-Math.abs(b.point.z-level))[0];
        return safely(()=>workbench.moveMark(id,best&&Math.abs(best.point.z-level)<siteSpan()*.03?world(best.point):to));
      }
    }
    if(gizmoUsed){gizmoUsed=false;return;}
    if(!mesh||!start||Math.hypot(start[0]-e.clientX,start[1]-e.clientY)>4)return;
    const [x,y]=at(e);
    if(tracing){
      const hit=probe(x,y,true);if(!hit)return status('请点在模型或地面上',true);
      if(e.detail>1&&tracing.points.length)return tracing.finish();
      tracing.points.push(world(hit.point));overlay.setDraft(tracing.points);status(`已点 ${tracing.points.length} 个点 · 双击或回车完成 · Esc 取消`);return;
    }
    if(placing){
      const hit=probe(x,y,true);if(!hit)return status('请点在模型表面上',true);
      const done=placing;placing=null;stage.classList.remove('placing');return safely(()=>done(world(hit.point),hit.part));
    }
    if(overlay.hit(caster(x,y))){overlay.choose(null);return workbench.inspect(overlay.open);}
    const hit=probe(x,y);
    if(hit?.solid){
      const {element,device}=hit.solid;hitPoint={id:null,at:world(hit.point)};
      if(part)view.deselect(true);
      if(device){overlay.choose(null);overlay.show(device);workbench.studio?.push({event:'select',item:{device,type:overlay.state.devices.find(d=>d.id===device)?.type}});return workbench.inspect('d:'+device);}
      overlay.show(null);overlay.choose(element);workbench.studio?.push({event:'select',item:{element}});workbench.ai?.selected();attachGizmo();return workbench.inspect('e:'+element);
    }
    if(hit?.part){
      overlay.choose(null);attachGizmo();
      hitPoint={id:hit.part.id,at:world(hit.point)};select(hit.part);workbench.ai?.selected();
      workbench.studio?.push({event:'select',item:{fragment:hit.part.id,node:hit.part.node}});
      workbench.inspect('p:'+hit.part.node);
    }else{if(overlay.chosen){overlay.choose(null);attachGizmo();workbench.inspect(null);}status('未点中可见曲面');}
  };
  dom.ondblclick=e=>{
    if(tracing)return tracing.points.length>1&&tracing.finish();
    if(offline||portable)return;
    const [x,y]=at(e),id=overlay.under(caster(x,y))??(k=>k?.element?'e:'+k.element:k?.device?'d:'+k.device:null)(probe(x,y)?.solid);
    if(id)workbench.renameAt(id,e.clientX,e.clientY);
  };
}
let tracing=null,gizmo=null,gizmoUsed=false;
// Move / rotate / resize handles for the chosen element, only while editing.
function attachGizmo(){
  const o=editing&&overlay.chosen&&overlay.object(overlay.chosen);
  if(!gizmo){
    if(!o)return;
    gizmo=new TransformControls(camera,renderer.domElement);scene.add(gizmo.getHelper());
    gizmo.addEventListener('change',draw);
    gizmo.addEventListener('dragging-changed',e=>{
      controls.enabled=!e.value;if(e.value){gizmoUsed=true;return;}
      const o=gizmo.object;if(!o)return;
      safely(()=>workbench.reshape(overlay.chosen,{at:world(o.position),angle:o.rotation.z*180/Math.PI,scale:[Math.abs(o.scale.x),Math.abs(o.scale.y),Math.abs(o.scale.z)],mode:gizmo.mode}));
    });
  }
  if(!o){gizmo.detach();$('gizmoBar').hidden=true;draw();return;}
  if(gizmo.object!==o)gizmo.attach(o);
  gizmo.showX=gizmo.showY=gizmo.mode!=='rotate';gizmo.showZ=true;gizmo.setSize(.9);$('gizmoBar').hidden=false;draw();
}
for(const b of document.querySelectorAll('[data-gizmo]'))b.onclick=()=>{
  gizmo?.setMode(b.dataset.gizmo);for(const x of document.querySelectorAll('[data-gizmo]'))x.classList.toggle('on',x===b);attachGizmo();
};
let editing=false,placing=null,locked=false,flight=null;
// Smooth camera move; instant when nobody can see it.
function fly({at,position,near,far},animate=true){
  flight=null;
  const finish=()=>{controls.target.copy(at);camera.position.copy(position);camera.near=near;camera.far=far;camera.updateProjectionMatrix();controls.update();overlay.render();};
  if(!animate||document.hidden||!stage.clientHeight)return finish();
  const from=camera.position.clone(),look=controls.target.clone(),begin=performance.now(),mine=flight={};
  camera.near=Math.min(near,camera.near);camera.far=Math.max(far,camera.far);camera.updateProjectionMatrix();
  const step=()=>{
    if(flight!==mine)return;
    const t=Math.min(1,(performance.now()-begin)/650),k=t*t*(3-2*t);
    if(t>=1){flight=null;return finish();}
    controls.target.lerpVectors(look,at,k);camera.position.lerpVectors(from,position,k);controls.update();setTimeout(step,16);
  };
  step();
}
const caster=(x,y)=>{const ray=new T.Raycaster();ray.setFromCamera({x,y},camera);return ray;};
const world=p=>[p.x+data.origin[0],p.y+data.origin[1],p.z+data.origin[2]];
function owner(vertex){
  let low=0,high=data.parts.length-1;
  while(low<high){const mid=(low+high+1)>>1;if(data.parts[mid].v<=vertex)low=mid;else high=mid-1;}
  return data.parts[low];
}
const isBlank=()=>data?.stats.records===0;
function probe(x,y,ground=false){
  const ray=caster(x,y),open=p=>renderer.clippingPlanes.every(c=>c.distanceToPoint(p)>=0),solid=overlay.solidUnder(ray,open);
  const hit=isBlank()?null:ray.intersectObject(mesh,false).find(h=>open(h.point));
  if(solid&&(!hit||solid.distance<=hit.distance))return {solid,point:solid.point};
  if(hit)return {part:owner(hit.face.a),point:hit.point};
  if(!ground&&!isBlank())return null;
  // Empty projects still have a ground to place things on.
  const p=new T.Vector3(),q=isBlank()&&ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,0,1),data.origin[2]),p);
  return q&&p.length()<siteSpan()*20?{point:p}:null;
}
const pick=(x,y)=>probe(x,y)?.part;
function clip(){
  if(!mesh)return;
  const value=Number($('clip').value);
  if(isBlank()){const b=overlay.contentBox(true);if(b)zRange={min:{z:b[2]-data.origin[2]},max:{z:b[5]-data.origin[2]}};}
  const level=zRange.min.z+(zRange.max.z-zRange.min.z)*value/100;
  renderer.clippingPlanes=value===100?[]:[new T.Plane(new T.Vector3(0,0,-1),level)];
  draw();
}
$('clip').oninput=clip;
function layer(focus,chunk=0,target=-1){
  if(!data || focus===undefined)return status('请先选中片段',true);
  if(dirty && portable)return status('切换前请先另存项目，避免丢失修改',true);
  send('layer',{focus,page:chunk,target,changes:JSON.stringify(changes)});
}
function locate(id){
  if(!data)return status('请先打开模型',true);
  const match=data.byId.get(id);
  if(!match)return layer(-1,0,id);
  select(match);frame('focus',true);
}
$('refine').onclick=()=>layer(part?.id);
$('overview').onclick=()=>layer(-1);
function bounds(p,array=positions){
  const box=new T.Box3(),pt=new T.Vector3();
  for(let i=p.v*3;i<(p.v+p.n)*3;i+=3)box.expandByPoint(pt.fromArray(array,i));
  return box;
}
function pose(kind='home'){
  if(isBlank()){
    const c=overlay.contentBox(true)??overlay.contentBox()??[-60,-60,0,60,60,20],o=data.origin,box=new T.Box3(new T.Vector3(c[0]-o[0],c[1]-o[1],c[2]-o[2]),new T.Vector3(c[3]-o[0],c[4]-o[1],c[5]-o[2]));
    const size=box.getSize(new T.Vector3()),at=box.getCenter(new T.Vector3()),span=Math.max(20,size.x,size.y,size.z);
    if(kind==='top'){const fit=Math.max(size.y,size.x/camera.aspect,20)/(2*Math.tan(camera.fov*Math.PI/360));return {at,position:at.clone().add(new T.Vector3(0,-.002,fit*1.08+size.z/2)),near:span/900,far:span*40};}
    return {at,position:at.clone().addScaledVector(new T.Vector3(.62,-1,.72).normalize(),span*Math.max(1,1/camera.aspect)*1.25),near:span/900,far:span*40};
  }
  const box=new T.Box3();
  if(kind==='focus' && part)box.copy(bounds(part));
  else if(kind==='all')box.setFromArray(positions);
  else{
    // Frame the densest portion; the complete LOD is still available via 全景.
    const centers=data.parts.map(p=>bounds(p).getCenter(new T.Vector3()));
    for(const axis of ['x','y','z']){
      const a=centers.map(c=>c[axis]).sort((a,b)=>a-b),cut=Math.floor(a.length*.025);
      box.min[axis]=a[cut];box.max[axis]=a[a.length-cut-1];
    }
    if(box.min.equals(box.max))box.setFromArray(positions);
  }
  const size=box.getSize(new T.Vector3()),at=box.getCenter(new T.Vector3());
  const span=Math.max(1,size.x,size.y,size.z);
  const dist=span*Math.max(1,1/camera.aspect)*(kind==='home'?1.76:1.98);
  const from=kind==='top'?new T.Vector3(0,-.002,1):new T.Vector3(.7,-1,.79).normalize();
  if(kind==='top'){
    // Fill the visible area from above whatever its proportions are.
    const fit=Math.max(size.y,size.x/camera.aspect)/(2*Math.tan(camera.fov*Math.PI/360));
    return {at,position:at.clone().addScaledVector(from,fit*1.12+size.z/2),near:span/50000,far:span*80};
  }
  return {at,position:at.clone().addScaledVector(from,dist),near:span/50000,far:span*80};
}
function frame(kind='home',animate=false){if(mesh)fly(pose(kind),animate);}
// Moved, turned or scaled copy of one part. Also used for detail blocks that are exported unseen.
function reshape(p,state,from,to){
  const shift=[state.x||0,state.y||0,state.z||0];
  const factor=state.scale??1,angle=(state.angle||0)*Math.PI/180;
  const center=angle || factor!==1 ? bounds(p,from).getCenter(new T.Vector3()) : null;
  const a=factor*Math.cos(angle),b=factor*Math.sin(angle);
  for(let i=p.v*3;i<3*(p.v+p.n);i+=3){
    if(center){
      const x=from[i]-center.x,y=from[i+1]-center.y;
      to[i]=a*x-b*y+center.x+shift[0];
      to[i+1]=b*x+a*y+center.y+shift[1];
      to[i+2]=(from[i+2]-center.z)*factor+center.z+shift[2];
    }else for(let j=0;j<3;j++)to[i+j]=from[i+j]+shift[j];
  }
}
function apply(p){
  const state=changes[p.id]||{};
  const c=new T.Color(state.color??p.color);
  for(let i=p.v*3;i<3*(p.v+p.n);i+=3)c.toArray(colors,i);
  reshape(p,state,data.positions,positions);
  if(state.hidden)index.fill(p.v,p.start,p.start+p.length);
  else index.set(data.indices.subarray(p.start,p.start+p.length),p.start);
}
function refresh(){
  const g=mesh.geometry;
  g.attributes.position.needsUpdate=g.attributes.color.needsUpdate=g.index.needsUpdate=true;
  g.boundingSphere=null;g.boundingBox=null;
  zRange=new T.Box3().setFromArray(positions);
  if(part)select(part);
  draw();
}
function list(){
  const query=$('search').value.trim();
  visible=data.parts.filter(x=>!query || `${x.id}`.includes(query) || `${x.node}`.includes(query));
  const pages=Math.max(1,Math.ceil(visible.length/60));
  page=Math.min(pages-1,Math.max(0,page));
  $('list').replaceChildren();
  for(const p of visible.slice(page*60,page*60+60)){
    const el=document.createElement('button'),swatch=document.createElement('i');
    swatch.style.background='#'+(changes[p.id]?.color??p.color).toString(16).padStart(6,'0');
    if(part===p)el.className='active';
    el.append(swatch,`#${p.id}  ${changes[p.id]?.hidden?'已隐藏':`· ${fmt(p.length/3)} 面`}`);
    el.onclick=()=>select(p);$('list').append(el);
  }
  $('page').textContent=`${page+1} / ${pages} · ${fmt(visible.length)}`;
}
let grid=null;
let highlighted=null;
function highlight(hex){
  if(!mesh)return;
  if(highlighted)apply(highlighted);
  highlighted=null;
  if(hex!==null && part){
    highlighted=part;
    const color=new T.Color(hex);
    for(let i=part.v;i<part.v+part.n;i++)color.toArray(colors,i*3);
  }
  mesh.geometry.attributes.color.needsUpdate=true;draw();
}
function select(p){
  if(highlighted && p!==part)highlight(null);
  if(part!==p)$('operand').value='';
  part=p;
  const state=changes[p.id]||{};
  $('detail').textContent=`片段 #${p.id}  ·  节点 ${p.node}\n几何记录 ${p.record}  ·  ${fmt(p.length/3)} 面\n位移 ${state.x||0}, ${state.y||0}, ${state.z||0}`;
  $('hide').textContent=state.hidden?'显示':'隐藏';
  $('angle').value=state.angle??0;$('scale').value=state.scale??1;
  $('formula').value=state.formula||'';
  outline.box.copy(bounds(p));outline.visible=!state.hidden;
  mesh.geometry.setDrawRange(isolated?p.start:0,isolated?p.length:Infinity);
  $('asset').value=state.asset||'';$('analysis').textContent='';
  $('time').hidden=!state.rows;$('time').max=(state.rows?.length||1)-1;
  $('time').value=$('time').max;
  showPoint();list();workbench.refresh();
  if(isolated)frame('focus');else draw();
  if(labelFor!==p.id)describe();
}
function calculate(save=false){
  const row=changes[part?.id]?.rows?.[+$('time').value];
  const expression=$('formula').value.trim();
  try{
    if(!part)throw Error('请先选择片段');
    const result=formula(expression,{x:$('operand').valueAsNumber,kwh:row?.energy,tonnes:row?.load});
    if(save)edit({...changes[part.id],formula:expression});
    $('formulaResult').textContent=`${save?'已保存 · ':''}结果 ${Number(result.toPrecision(9))}`;
  }catch(e){$('formulaResult').textContent=e.message;}
}
$('tryFormula').onclick=()=>calculate();
$('keepFormula').onclick=()=>calculate(true);
function showPoint(){
  const row=changes[part?.id]?.rows?.[+$('time').value];
  if($('formula').value)calculate();else $('formulaResult').textContent='';
  $('point').textContent=row?`${row.time}\n${row.mode} · ${(row.energy/row.load).toFixed(2)} kWh/t · ${row.ok?'合规':'未合规'}`:'';
  outline.material.color.setHex(row?row.ok?0x05a888:0xec382d:0x0080ff);draw();
}
function edit(next,saveHistory=true){
  if(offline)throw Error('离线浏览版为只读');
  if(!part)throw Error('请先选择片段');
  if(saveHistory){if(workbench.history&&!verification)workbench.history.record('修改构件');else{history.push([part,changes[part.id]]);if(history.length>50)history.shift();}}
  if(next)changes[part.id]=next;else delete changes[part.id];
  apply(part);dirty=true;send('dirty');refresh();
  status('已修改预览副本 · 可撤销，另存项目后保留');
}
function execute(text){
  if(text==='定位')return frame('focus',true);
  if(text==='单独查看'){if(!isolated)$('isolate').click();return;}
  if(text==='厂区视角'){if(isolated)$('isolate').click();return frame();}
  if(text==='撤销'){
    if(workbench.history&&!verification){status('已撤销：'+workbench.history.undo());return;}
    if(!history.length)throw Error('没有可撤销的操作');
    const [target,old]=history.pop();part=target;edit(old,false);return;
  }
  if(!part)throw Error('请先在三维视图或左侧选择片段');
  const current=changes[part.id];
  const next=command(text,current);
  if(current?.twin)next.twin=current.twin;
  if(current?.formula)next.formula=current.formula;
  edit(next);
}
function frameBox(box,animate=true){
  if(!mesh||!box)return;
  const b=new T.Box3(new T.Vector3(box[0]-data.origin[0],box[1]-data.origin[1],box[2]-data.origin[2]),new T.Vector3(box[3]-data.origin[0],box[4]-data.origin[1],box[5]-data.origin[2]));
  const size=b.getSize(new T.Vector3()),at=b.getCenter(new T.Vector3()),span=Math.max(siteSpan()/60,size.x,size.y,size.z);
  fly({at,position:at.clone().addScaledVector(new T.Vector3(.7,-1,.95).normalize(),span*Math.max(1,1/camera.aspect)*2),near:isBlank()?span/900:span/5000,far:siteSpan()*80},animate);
}
let spanCache=0;
function siteSpan(){
  if(isBlank()){const b=overlay.contentBox();return b?Math.max(20,b[3]-b[0],b[4]-b[1]):120;}
  if(spanCache||!data)return spanCache||1;
  // Ignore stray far geometry: use the middle 95% of vertices.
  const a=[[],[],[]];
  for(let i=0;i<data.positions.length;i+=3*97)for(let k=0;k<3;k++)a[k].push(data.positions[i+k]);
  return spanCache=Math.max(1,...a.map(v=>{v.sort((x,y)=>x-y);return v[Math.floor(v.length*.975)]-v[Math.floor(v.length*.025)];}));
}
const shrink=(src,width)=>new Promise((resolve,reject)=>{
  const img=new Image();
  img.onload=()=>{
    const c=document.createElement('canvas');c.width=width;c.height=Math.round(width*img.naturalHeight/img.naturalWidth);
    c.getContext('2d').drawImage(img,0,0,c.width,c.height);resolve(c.toDataURL('image/jpeg',.72));
  };
  img.onerror=()=>reject(Error('缩略图生成失败'));img.src='data:image/jpeg;base64,'+src;
});
const tinted=new Set();
const view={
  ready:()=>!!mesh,blank:()=>isBlank(),name:()=>projectName,indexed:()=>!!modelMeta.nodes,span:siteSpan,changes:()=>changes,shrink,
  summary(){
    if(isBlank())return {blank:true,mainExtent:Math.round(siteSpan()),contentBounds:overlay.contentBox(),upAxis:'Z',nodes:0};
    const b=new T.Box3().setFromArray(positions),low=world(b.min),high=world(b.max);
    return {fragments:data.stats.fragments,shownFragments:data.stats.count,mainExtent:Math.round(siteSpan()),shownBounds:[...low,...high].map(Math.round),upAxis:'Z',nodes:modelMeta.nodes||0};
  },
  hit:()=>hitPoint?.at??null,
  selected:()=>part?{...part,state:changes[part.id]??{},point:hitPoint?.id===part.id?hitPoint.at:null}:null,
  selectedName:()=>labelFor===part?.id?label:'',
  selectedLabel:()=>overlay.chosen?(overlay.state.elements.find(e=>e.id===overlay.chosen)?.name??''):part?(labelFor===part.id&&label?label:`片段 #${part.id}`):'',
  partBox(id){
    const p=data.byId.get(id);if(!p)return null;
    const b=bounds(p);return [...world(b.min),...world(b.max)];
  },
  async settle(){for(let i=0;flight&&i<60;i++)await new Promise(r=>setTimeout(r,25));await new Promise(r=>setTimeout(r,180));overlay.render();},
  capture(width){
    draw();
    const from=renderer.domElement,c=document.createElement('canvas');
    c.width=Math.min(width,from.width);c.height=Math.round(c.width*from.height/from.width);
    c.getContext('2d').drawImage(from,0,0,c.width,c.height);
    return c.toDataURL('image/jpeg',.78);
  },
  pickAt(x,y){
    if(!(x>=0&&x<=1&&y>=0&&y<=1))return null;
    const hit=probe(2*x-1,1-2*y);return hit?{at:world(hit.point),id:hit.part?.id,node:hit.part?.node,element:hit.solid?.element,device:hit.solid?.device}:null;
  },
  patch(ids,change){
    let shown=0;history=[];
    for(const id of ids){
      const next=change(changes[id]??{});
      if(Object.keys(next).length)changes[id]=next;else delete changes[id];
      const p=data.byId.get(id);if(p){apply(p);shown++;}
    }
    refresh();touch();return shown;
  },
  restore(next){
    const ids=new Set([...Object.keys(changes),...Object.keys(next)]);
    changes=next;history=[];
    for(const id of ids){const p=data.byId.get(Number(id));if(p)apply(p);}
    refresh();touch();
  },
  frameBox,
  deselect(quiet=false){part=null;if(quiet){hitPoint=hitPoint?.id===null?hitPoint:null;outline.visible=false;return;}hitPoint=null;outline.visible=false;$('detail').textContent='在模型或列表中选择片段';list();workbench.refresh();workbench.ai?.refresh();draw();},
  layered:()=>(modelMeta.focus??-1)>=0||(modelMeta.page??0)>0,
  clip(value){$('clip').value=Math.min(100,Math.max(0,value));clip();overlay.render();},
  layer(id){
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{waiting=null;reject(Error('加载细节超时'));},90000);
      waiting={resolve:()=>{clearTimeout(timer);resolve();},reject:e=>{clearTimeout(timer);reject(e);}};
      layer(id);
    });
  },
  preset(name){
    if(isolated)$('isolate').click();
    frame(['all','top'].includes(name)?name:'home',true);return true;
  },
  // Position and pieces of a node; remembered in the project so it works without the original NWD.
  async place(node){
    const known=overlay.state.places[node];
    if(known)return known;
    if(offline)throw Error('发布时没有包含这个构件的位置，请在 AIsysTwin 里重新发布');
    const n=await native('node',{node,limit:40000});if(!n.place?.bounds)throw Error('该节点没有几何');
    const shown=n.fragments.filter(id=>data.byId.has(id));
    overlay.remember(node,n.place.bounds,shown.length?shown:n.fragments);touch();
    return overlay.state.places[node];
  },
  async focusNode(node){frameBox((await this.place(node)).box);return true;},
  focusMark(id){
    const box=overlay.boxOf([id]);if(!box)throw Error(`没有设备或传感器 ${id}`);
    const d=siteSpan()/16;frameBox([box[0]-d,box[1]-d,box[2]-d/2,box[3]+d,box[4]+d,box[5]+d/2]);overlay.show(id);return true;
  },
  locked:()=>locked,lock(value){locked=value;},
  edit(value){editing=value;stage.classList.toggle('editing',value);attachGizmo();},editing:()=>editing,regrip:()=>attachGizmo(),
  trace(done){
    if(!done){tracing=null;overlay.setDraft(null);stage.classList.remove('placing');return;}
    tracing={points:[],finish(){const p=tracing.points;view.trace(null);safely(()=>done(p));}};stage.classList.add('placing');
  },tracing:()=>tracing,
  camera:()=>({position:world(camera.position),target:world(controls.target)}),
  ask(next){placing=next;stage.classList.toggle('placing',!!next);},
  print:(busy=false)=>JSON.stringify([camera?.position.toArray().map(v=>Math.round(v/100)),controls?.target.toArray().map(v=>Math.round(v/100)),overlay.scene,overlay.open,tinted.size,scene?.userData.ghost,busy?0:overlay.revision]),
  ghost(on){
    if(!scene||!!scene.userData.ghost===on)return;
    scene.userData.ghost=on;
    for(const m of [...scene.children,...overlay.solidObjects()])if(m.userData.building)Object.assign(m.material,{transparent:on,opacity:on?.2:1,depthWrite:!on,needsUpdate:true});
    draw();
  },
  // One declarative scene per menu: camera, highlighted devices, routes, notes, tints and see-through walls.
  applyScene(raw){
    const run=async()=>{
      for(const node of sceneTints.splice(0))await this.tint(node,null).catch(()=>{});
      const spec=overlay.setScene(raw);this.ghost(!!spec?.ghost);
      if(!spec)return true;
      const missing=spec.highlight.filter(h=>!overlay.boxOf([h])&&h!=='sensor');
      for(const t of spec.tint){await this.tint(t.node,t.color);sceneTints.push(t.node);}
      if(!locked){
        if(spec.camera){const l=p=>new T.Vector3(p[0]-data.origin[0],p[1]-data.origin[1],p[2]-data.origin[2]),span=siteSpan();fly({at:l(spec.camera.target),position:l(spec.camera.position),near:span/(isBlank()?900:5000),far:span*80});}
        else if(spec.frame.length){
          for(const ref of spec.frame)if(typeof ref==='number')await this.place(ref);
          const box=overlay.boxOf(spec.frame);if(!box)throw Error(`找不到要定位的对象：${spec.frame.join('、')}`);
          // Leave room above the devices for their labels.
          const d=siteSpan()/22;frameBox([box[0]-d,box[1]-d,box[2],box[3]+d,box[4]+d,box[5]+Math.max(d*2.4,(box[3]-box[0]+box[4]-box[1])*.22)]);
        }else if(spec.view)this.preset(spec.view);
      }
      if(missing.length)throw Error(`没有这些设备：${missing.slice(0,5).join('、')}`);
      return true;
    };
    return scenes=scenes.catch(()=>{}).then(run);
  },
  clearApp(){sceneTints.splice(0).forEach(n=>this.tint(n,null).catch(()=>{}));overlay.resetRuntime();overlay.show(null);this.ghost(false);},
  focusSensor(id){
    const s=overlay.state.sensors.find(s=>s.id===id);if(!s)throw Error(`没有传感器 ${id}`);
    const d=siteSpan()/16;frameBox([s.at[0]-d,s.at[1]-d,s.at[2]-d,s.at[0]+d,s.at[1]+d,s.at[2]+d]);overlay.show(id);return true;
  },
  focusSensors(ids){
    const rows=overlay.state.sensors.filter(s=>ids.includes(s.id));
    if(!rows.length)throw Error('这些传感器已不存在');
    if(rows.length===1)return this.focusSensor(rows[0].id);
    const d=siteSpan()/20,min=k=>Math.min(...rows.map(s=>s.at[k])),max=k=>Math.max(...rows.map(s=>s.at[k]));
    overlay.show(null);frameBox([min(0)-d,min(1)-d,min(2),max(0)+d,max(1)+d,max(2)]);
  },
  focusElements(ids){
    const list=ids.map(id=>overlay.elementBox(id)).filter(Boolean);if(!list.length)throw Error('这些元素已不存在');
    frameBox([0,1,2].map(k=>Math.min(...list.map(b=>b[k]))).concat([3,4,5].map(k=>Math.max(...list.map(b=>b[k])))));
  },
  focusMarks(ids){
    if(ids.length===1)return this.focusMark(ids[0]);
    const box=overlay.boxOf(ids);if(!box)throw Error('这些设备已不存在');
    const d=siteSpan()/20;overlay.show(null);frameBox([box[0]-d,box[1]-d,box[2],box[3]+d,box[4]+d,box[5]]);
  },
  // Temporary colouring requested by a running application; never saved.
  async tint(node,color){
    const {ids}=await this.place(node);
    if(color!==null&&!/^#[\da-f]{6}$/i.test(color))throw Error('颜色需为 #rrggbb');
    for(const id of ids){
      const p=data.byId.get(id);if(!p)continue;
      apply(p);
      if(color){const c=new T.Color(color);for(let i=p.v;i<p.v+p.n;i++)c.toArray(colors,i*3);tinted.add(p);}else tinted.delete(p);
    }
    mesh.geometry.attributes.color.needsUpdate=true;draw();return true;
  },
  // Robust site box (middle 95 %) in source coordinates; used to line up a replacement model.
  siteBox(){
    if(isBlank())return overlay.contentBox(true)??overlay.contentBox();
    const a=[[],[],[]];for(let i=0;i<data.positions.length;i+=3*61)for(let k=0;k<3;k++)a[k].push(data.positions[i+k]);
    a.forEach(v=>v.sort((x,y)=>x-y));const q=f=>a.map((v,k)=>v[Math.min(v.length-1,Math.floor(v.length*f))]+data.origin[k]);return [...q(.025),...q(.975)];
  },
  // Copy visible geometry of model parts into an editable element.
  extract(ids,limit=80000){
    const list=ids.map(id=>data.byId.get(id)).filter(p=>p&&!changes[p.id]?.hidden).sort((a,b)=>b.length-a.length);
    let tri=0;const keep=list.filter(p=>tri+p.length/3<=limit&&(tri+=p.length/3)>0);if(!keep.length)return null;
    const n=keep.reduce((a,p)=>a+p.n,0),v=new Float64Array(n*3),c=new Float32Array(n*3),i=[];let at=0;
    for(const p of keep){
      for(let k=0;k<p.n*3;k++){v[at*3+k]=positions[p.v*3+k]+data.origin[k%3];c[at*3+k]=colors[p.v*3+k];}
      for(let k=p.start;k<p.start+p.length;k++)i.push(data.indices[k]-p.v+at);
      at+=p.n;
    }
    return {...packMesh(v,c,i),triangles:tri,parts:keep.length,total:list.length};
  },
  blankFile(name,studio){
    const b=new ArrayBuffer(4*(18+6+3*4)),u=new Uint32Array(b);u.set([0x31545341,0,1,1,1,1,3,0,0,0,1,0]);u.set([0,0,0,0xffffff,3,3],18);u.set([0,1,2],33);
    const bytes=new Uint8Array(b);return {mesh:btoa(String.fromCharCode(...bytes)),name,studio:JSON.stringify(studio)};
  },
  create(name,studio){
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{waiting=null;reject(Error('新建项目超时'));},30000);
      waiting={resolve:()=>{clearTimeout(timer);resolve();},reject:e=>{clearTimeout(timer);reject(e);}};
      native('blank',{...this.blankFile(name,studio),discard:true}).catch(e=>{clearTimeout(timer);waiting=null;reject(e);});
    });
  },
  exportItems:options=>collect({data,positions,colors,changes,overlay,native,blank:isBlank(),indexed:!!modelMeta.nodes,...options}),
  exportModel:(format,name,items,extra)=>exportModel({format,name,items,unit:overlay.state.unit,native,...extra}),
  save:()=>save(),
  // How much of the original model is in memory, and its detail blocks.
  coverage(){const s=data?.stats;return !s||isBlank()?null:{shown:s.triangles,total:Math.max(s.sourceTriangles||0,s.triangles),pages:/\.ifc$/i.test(modelMeta.name??'')?0:modelMeta.pages||0};},
  async pageItems(page){
    const size=await native('pageLoad',{page}),bytes=new Uint8Array(size);
    for(let at=0;at<size;){const s=atob(await native('pageRead',{offset:at}));if(!s)throw Error('读取分块中断');for(let i=0;i<s.length;i++)bytes[at+i]=s.charCodeAt(i);at+=s.length;}
    const block=unpack(bytes.buffer),moved=block.positions.slice();
    for(const p of block.parts)if(changes[p.id])reshape(p,changes[p.id],block.positions,moved);
    return collect({data:block,positions:moved,changes,overlay,native,blank:false,indexed:!!modelMeta.nodes,created:false});
  },
  loadedIds:()=>data.byId,
  feed:feed=>send(feed?'feed:start':'feed:stop',feed??{}),
  // Learn the nodes an application refers to before it is published.
  async learn(source){
    if(!modelMeta.nodes||!/locate|tint|scene/.test(source))return;
    const ids=[...new Set(source.match(/\b\d{3,8}\b/g)??[])].map(Number).filter(n=>n<modelMeta.nodes&&!overlay.state.places[n]).slice(0,120);
    for(const id of ids)await this.place(id).catch(()=>{});
  }
};
const sceneTints=[];let scenes=Promise.resolve();
let modelMeta={},waiting=null;
const overlay=mountOverlay({stage,draw,changed:touch,select:item=>workbench.studio?.push({event:'select',item})});
const workbench=mountWorkbench({send,execute,change:edit,highlight,status,layer,locate,view,overlay,native,touch,
  mode:offline?'published':portable?'portable':'desktop',
  selected:()=>part?{...part,state:{...changes[part.id]}}:null,states:()=>changes});
async function describe(){
  if(offline||portable||!part||!modelMeta.nodes)return workbench.ai?.refresh();
  const id=part.id;
  try{
    const n=await native('node',{node:part.node});
    if(part?.id!==id)return;
    const plain=/^(LcDgn|Smart |合成部分|lcodp|自由构件|Mesh|Solid|Cell$|\d|\(|$)/i;
    label=[n.name,...n.ancestors.map(a=>a.name)].find(x=>!plain.test(x))||n.name;labelFor=id;
  }catch{}
  workbench.ai?.refresh();
}
$('transform').onclick=()=>safely(()=>{
  const angle=$('angle').valueAsNumber,scale=$('scale').valueAsNumber;
  if(!part || !Number.isFinite(angle)||Math.abs(angle)>3600||!(scale>=.01&&scale<=100))throw Error('选择片段并填写角度和缩放（0.01–100）');
  edit({...changes[part.id],angle,scale});
});
function save(){
  if(!data)return;
  const studio=portable?undefined:JSON.stringify({...overlay.export(),app:workbench.studio.export(),chat:workbench.ai.export()});
  send('save',{changes:JSON.stringify(changes),selected:part?.id??-1,source,studio});
}
let checkedPage=0;
function verify({reopen,focus,page:chunk,carry}){
  const gl=renderer.getContext();
  draw();
  if(!renderer.info.render.triangles || gl.getError()!==0)throw Error('GPU 绘制失败');
  if(chunk){
    if(!part || changes[part.id]?.x!==500 || !changes[part.id]?.color)throw Error('跨分块修改丢失');
    checkedPage=chunk;
    $('angle').value=90;$('scale').value=1.5;$('transform').click();
    if(changes[part.id].angle!==90 || changes[part.id].scale!==1.5)throw Error('旋转缩放失败');
    execute('撤销');layer(-1);
  }else if(carry){
    const target=data.byId.get(Number(Object.keys(changes)[0]));
    if(!target || !checkedPage)throw Error('总览未恢复');
    select(target);save();
  }else if(focus>=0){
    if(part?.id!==focus)throw Error('局部层选区丢失');
    $('clip').value=55;clip();
    const level=renderer.clippingPlanes[0]?.constant;
    if(!(level>zRange.min.z && level<zRange.max.z) || gl.getError()!==0)throw Error('剖切失败');
    const sample=['timestamp,asset,mode,tonnes,kWh,compliant',
      ...Array.from({length:20},(_,i)=>`${new Date(i*3600000).toISOString()},TEST,${i%2?'B':'A'},10,${i%2?80:70},1`)].join('\n');
    const rows=readSeries(sample,'TEST');
    edit({asset:'TEST',rows});
    $('time').value=0;showPoint();
    if(!evaluate(changes[part.id].rows).confirmed || !$('point').textContent.includes('7.00'))throw Error('合成数据回放失败');
    $('formula').value='kwh / tonnes';$('tryFormula').click();
    if(!$('formulaResult').textContent.includes('结果 7'))throw Error('自定义指标未通过');
    execute('撤销');draw();
    send('verified',{stats:data.stats,selected:part.id,syntheticReplay:true,sectionPercent:55,
      gpuTriangles:renderer.info.render.triangles,png:renderer.domElement.toDataURL().split(',')[1]});
  }else if(!reopen){
    let hit;
    let best=0;
    for(const [x,y] of [[0,0],[.15,.1],[-.2,0],[.25,-.3],[0,.25],[-.3,-.3],[-.1,-.15]]){
      const p=pick(x,y);
      if(!p)continue;
      const d=bounds(p).getSize(new T.Vector3()),score=d.x*d.y+d.y*d.z+d.x*d.z;
      if(score>best){hit=p;best=score;}
    }
    if(!hit)throw Error('视图中心区域无法拾取片段');
    select(hit);execute('改为红色');execute('沿 X 移动 500');
    execute('隐藏');if(index[hit.start+1]!==hit.v)throw Error('隐藏失败');
    execute('撤销');layer(-1,0,hit.id);
  }else{
    if(!part || changes[part.id]?.color!==0xe45548 || Math.abs(positions[3*part.v]-data.positions[3*part.v]-500)>.1 ||
       !changes[part.id] || changes[part.id].hidden)throw Error('重新打开后编辑记录不一致');
    draw();
    const png=renderer.domElement.toDataURL().split(',')[1];
    $('clip').value=60;clip();
    const section=renderer.domElement.toDataURL().split(',')[1];
    if(section===png)throw Error('未观察到剖切后的画面变化');
    $('clip').value=100;clip();
    send('verified',{stats:data.stats,selected:part.id,seq:part.node,checkedPage,change:changes[part.id],gpuTriangles:renderer.info.render.triangles,
      png,section,sectionPercent:60});
  }
}
function load(meta){
  init();
  const model=unpack(building.buffer);building=null;
  let updates=JSON.parse(meta.changes);
  // Opening the original after its project copy restores the full index without losing the edits.
  const same=!!source&&source===meta.source,resume=same&&modelMeta.reopen&&!meta.reopen&&meta.focus<0&&!meta.carry;
  if(resume)updates=changes;
  if(!updates || Array.isArray(updates) || typeof updates!=='object')throw Error('项目记录无效');
  for(const [key,state] of Object.entries(updates)){
    if(!/^(0|[1-9]\d*)$/.test(key) || Number(key)>=model.stats.fragments || !state || typeof state!=='object' || Array.isArray(state) ||
       ('scale' in state && (!Number.isFinite(state.scale)||state.scale<.01||state.scale>100)) ||
       ('angle' in state && (!Number.isFinite(state.angle)||Math.abs(state.angle)>3600)) ||
       ('rows' in state && (!Array.isArray(state.rows) || typeof state.asset!=='string' ||
         state.rows.some((r,i)=>!r || typeof r.mode!=='string' || !Number.isFinite(r.stamp) ||
           Date.parse(r.time)!==r.stamp || typeof r.ok!=='boolean' || !Number.isFinite(r.load) ||
           !Number.isFinite(r.energy) || r.load<=0 || r.energy<0 ||
           (i>0 && (r.stamp<=state.rows[i-1].stamp || r.stamp-state.rows[i-1].stamp!==state.rows[1].stamp-state.rows[0].stamp))))) ||
       ['x','y','z'].some(k=>k in state && (!Number.isFinite(state[k]) || Math.abs(state[k])>1e7)) ||
       ('color' in state && (!Number.isInteger(state.color)||state.color<0||state.color>0xffffff)))throw Error('项目编辑记录无效');
    if(state.twin!==undefined)validateTwin(state.twin);
    if(state.formula!==undefined && (typeof state.formula!=='string'||state.formula.length>160))throw Error('指标格式错误');
  }
  const before=mesh&&!meta.standalone&&!portable&&!same&&!meta.studio&&!verification&&['devices','sensors','movers'].some(k=>overlay.state[k].length)?{state:overlay.export(),box:view.siteBox(),unit:overlay.state.unit}:null;
  workbench.reset(same||!!meta.carry);
  if(mesh){scene.remove(mesh,outline);mesh.geometry.dispose();mesh.material.dispose();outline.dispose();}
  data=model;source=meta.source;changes=updates;history=[];part=null;dirty=(!!meta.carry||resume) && dirty;isolated=false;spanCache=0;labelFor=-1;hitPoint=null;
  if(dirty)send('dirty');
  colors=new Float32Array(data.positions.length);positions=data.positions.slice();index=data.indices.slice();
  data.parts.forEach(apply);
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.BufferAttribute(positions,3));
  geo.setAttribute('color',new T.BufferAttribute(colors,3));
  geo.setIndex(new T.BufferAttribute(index,1));
  mesh=new T.Mesh(geo,new T.MeshStandardMaterial({vertexColors:true,flatShading:true,side:T.DoubleSide,roughness:.8}));
  mesh.userData.building=true;scene.userData.ghost=false;tinted.clear();
  outline=new T.Box3Helper(new T.Box3(),0x0080ff);outline.visible=false;
  scene.add(mesh,outline);
  $('welcome').hidden=true;$('controls').hidden=false;$('command').hidden=!portable;
  $('name').textContent=meta.name;
  const s=data.stats;
  if(isBlank())$('stats').textContent='没有源模型 · 自建项目';
  else $('stats').textContent=`${/\.ifc$/i.test(meta.name)?'IFC':'NWD 448'} · 只读原件\n${fmt(s.fragments)} 个源片段\n${fmt(s.eligible)} 个可用曲面片段\n${fmt(s.count)} 个预览片段\n${fmt(s.triangles)} 个预览三角面\n${fmt(s.skipped+s.mismatch)} 个未解出曲面`;
  $('isolate').textContent='单独查看';$('search').value='';page=0;
  $('formula').value=$('operand').value=$('formulaResult').textContent='';
  $('asset').value=$('analysis').textContent=$('point').textContent='';
  $('time').hidden=true;$('detail').textContent='在模型或列表中选择片段';
  renderer.clippingPlanes=[];$('clip').value=100;
  zRange=new T.Box3().setFromArray(positions);
  if(isBlank())renderer.clippingPlanes=[];
  if(meta.nodes)$('stats').textContent+=`\n${fmt(meta.nodes)} 个 BIM 节点\n${meta.pages} 个几何分块`;
  modelMeta=meta;projectName=meta.name;
  overlay.attach({scene,camera,controls,origin:data.origin,span:siteSpan(),spanOf:siteSpan});
  if(!meta.standalone&&!portable){
    if(meta.studio)restoreStudio(JSON.parse(meta.studio));
    else if(!same){overlay.clear();view.feed(null);}
    // Judge the unit from the whole site only; a detail layer covers just a few metres.
    if(!overlay.state.unitKnown&&!meta.carry&&!(meta.focus>=0)){const span=siteSpan();overlay.state.unit=isBlank()||/\.ifc$/i.test(meta.name)?1:span>20000?1000:1;if(/\.ifc$/i.test(meta.name))overlay.state.unitKnown=true;}
    if(before)workbench.offerSwap(before,view.siteBox());
  }
  grid.visible=isBlank();if(isBlank())frame();attachGizmo();
  list();frame();workbench.loaded(meta);workbench.sensors();
  if(data.byId.has(meta.selected))select(data.byId.get(meta.selected));
  if(meta.page && part)frame('focus');
  status(meta.warning || '拖动旋转 · 双指缩放 · 右键平移 · 点击选择片段',!!meta.warning);
  if(verification)verify(meta);
}
function restoreStudio(saved){
  overlay.load(saved);workbench.studio?.load(saved.app);if(saved.chat!==undefined||!workbench.ai?.busy)workbench.ai?.load(saved.chat);
  view.feed(null);
  // Never contact an address from an opened file without asking.
  const feed=overlay.state.feed;
  if(feed&&!offline)workbench.ask(`这个项目使用实时数据：\n${feed.url}\n\n现在连接吗？只读取，不下发指令。`).then(ok=>{if(ok)view.feed(feed);});
}
window.receive=(action,msg)=>safely(()=>{
  if(action==='reply'){
    const pair=calls.get(msg.rid);calls.delete(msg.rid);
    if(pair)msg.error!==undefined?pair[1](Error(msg.error)):pair[0](msg.result);
    return;
  }
  if(action==='feed'){overlay.feed(msg);return;}
  workbench.receive(action,msg);
  if(action==='busy'){
    document.body.classList.add('busy');
    $('open').disabled=$('choose').disabled=$('save').disabled=$('publish').disabled=true;
    status(msg);$('prompt').textContent=msg;
  }
  if(action==='begin'){verification=msg.check;building=new Uint8Array(msg.length);}
  if(action==='chunk'){
    const bytes=atob(msg.text);
    for(let i=0;i<bytes.length;i++)building[msg.offset+i]=bytes.charCodeAt(i);
  }
  if(['done','error','cancel'].includes(action)){
    document.body.classList.remove('busy');
    $('open').disabled=$('choose').disabled=false;$('prompt').textContent='打开你的工程模型';
    if(action==='done')load(msg);
    if(waiting){const w=waiting;waiting=null;action==='done'?w.resolve():w.reject(Error(action==='error'?String(msg):'已取消'));}
    $('save').disabled=!data;$('publish').disabled=!data;
    workbench.studio?.sync();
    if(action==='error')fail(msg);
  }
  if(action==='saved'){dirty=false;status('项目已保存 · '+msg);if(!portable)send('list',{token:'root'});}
  if(action==='csv'){
    const asset=$('asset').value.trim(),rows=readSeries(msg,asset);
    edit({...changes[part.id],asset,rows});status(`已绑定 ${rows.length} 条历史记录，拖动滑块回放`);
  }
});
$('open').onclick=$('choose').onclick=()=>send('open',{dirty});
if(portable)$('save').onclick=save;
$('search').oninput=()=>{if(data){page=0;list();}};
for(const [id,step] of [['prev',-1],['next',1]])$(id).onclick=()=>{if(data){page+=step;list();}};
for(const id of ['focus','home','all'])$(id).onclick=()=>frame(id,true);
$('isolate').onclick=()=>{
  if(!part)return status('请先选择片段');
  isolated=!isolated;$('isolate').textContent=isolated?'退出单独查看':'单独查看';
  select(part);if(!isolated)frame();
};
$('command').onsubmit=e=>{e.preventDefault();safely(()=>{execute($('words').value.trim());$('words').value='';});};
for(const id of ['blue','hide','undo'])$(id).onclick=()=>safely(()=>execute($(id).textContent));
$('time').oninput=showPoint;
$('csv').onclick=()=>part && $('asset').value.trim()?send('csv'):status('请选中片段并填写设备编号',true);
$('run').onclick=()=>safely(()=>{
  const result=evaluate(changes[part?.id]?.rows);
  $('analysis').textContent=`留出期 · kWh/t\n${result.mode} ${result.first.toFixed(2)} vs ${result.reference} ${result.other.toFixed(2)}\n${result.confirmed?'训练期排序在留出期保持':'未复现训练期优势'} · 不代表因果关系`;
});
const decode=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
const inflate=async bytes=>new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
async function startPublished(){
  let head,saved,mesh=null,manifest=null;
  if(offline.site){
    const get=async name=>{const r=await fetch('data/'+name);if(!r.ok)throw Error(`加载失败（${r.status}）：${name}`);return r;};
    const page=await (await get('scene.json')).json();
    manifest=await (await get('manifest.json')).json();
    head=page.head;saved=page.studio;
    if(manifest.overview){status('正在加载三维模型…');$('prompt').textContent='正在加载三维模型…';mesh=await inflate(await (await get(manifest.overview)).arrayBuffer());}
  }else{
    head=offline.head;saved=offline.studio?JSON.parse(new TextDecoder().decode(decode(offline.studio))||'{}'):{};
    if(offline.mesh){mesh=await inflate(decode(offline.mesh));offline.mesh='';}
  }
  const meta=JSON.parse(new TextDecoder().decode(decode(head)));
  document.title=meta.name;
  overlay.seed(saved.seeds??[]);
  if(mesh){building=mesh;load(meta);}else{$('welcome').hidden=true;$('name').textContent=meta.name;}
  restoreStudio(saved);
  const hasApp=!!saved.app;
  document.body.classList.toggle('app',hasApp);workbench.studio.show(hasApp?'app':'scene');
  if(mesh)frame();overlay.render();
  if(manifest?.tiles?.length&&mesh)mountTiles({tiles:manifest.tiles,scene,camera,controls,renderer,origin:data.origin,changes,draw,
    fetchTile:async name=>unpack((await inflate(await (await fetch('data/'+name)).arrayBuffer())).buffer),
    report:text=>{$('detailState').hidden=!text;$('detailState').textContent=text;}});
  if(overlay.state.feed?.kind==='server'){
    const live=new EventSource('live');
    live.onmessage=e=>overlay.feed({rows:JSON.parse(e.data)});
  }
}
if(offline)startPublished().catch(fail);
else{
  if(typeof ACCEPTANCE!=='undefined'&&ACCEPTANCE)window.acceptance={attachGizmo,gizmo:()=>gizmo,under:(x,y)=>overlay.under(caster(x,y)),view,overlay,workbench,native,changes:()=>changes,select:id=>{const p=data.byId.get(id);select(p);},save,part:()=>part,data:()=>data};
  send('ready');
  if(!portable)setTimeout(()=>workbench.ai.connect(),300);
}
