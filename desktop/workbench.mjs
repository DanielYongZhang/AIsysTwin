import {mountAgent} from './agent.mjs';
import {mountStudio} from './studio.mjs';
import {createRunner} from './runner.mjs';
import {mountDevices} from './device-panel.mjs';
import {mountInspector} from './inspector.mjs';
import {createHistory} from './history.mjs';
import {types} from './devices.mjs';
import {mountTwin} from './twin.mjs';
import {mountFiles} from './files.mjs';
import {exportText} from './export.mjs';
import {convertBat,convertScript,guide,safeName} from './handoff.mjs';
const $=id=>document.getElementById(id);
const icons={
  files:'M8 3H16L20 7V18H8Z M15 3V8H20 M4 7V22H16',
  search:'M17 10A7 7 0 1 1 3 10A7 7 0 1 1 17 10 M15 15L22 22',
  cube:'M12 2L22 7V17L12 22L2 17V7Z M2 7L12 12L22 7 M12 12V22',
  devices:'M8 2H16V8H8Z M2 16H10V22H2Z M14 16H22V22H14Z M12 8V12M6 16V12H18V16',
  wave:'M2 12H7L10 4L14 20L17 12H22',
  github:'M9 21C3 23 3 18 1 18M15 22V18C15 17 15 16 14 15C18 15 21 13 21 9C21 7 20 6 20 6C20 6 21 4 20 2C18 2 16 3 15 4C13 3 11 3 9 4C7 3 6 2 4 2C3 4 4 6 4 6C3 7 3 8 3 9C3 13 6 15 10 15C9 16 9 17 9 18V22',
  left:'M3 3H21V21H3Z M9 3V21',right:'M3 3H21V21H3Z M15 3V21',
  refresh:'M21 3V9H15 M21 9A9 9 0 1 0 21 15',
  collapse:'M3 8H16V21H3Z M7 3H21V16 M6 14H13',
  filter:'M2 4H22L14 13V21L10 18V13Z'
};
function row(parent,text,action,title=text){
  const el=document.createElement('button');
  el.textContent=text;el.title=title;el.onclick=action;parent.append(el);return el;
}
export function mountWorkbench({send,selected,execute,change,highlight,status,layer,locate,states,view,overlay,native,touch,mode}){
  for(const button of document.querySelectorAll('[data-icon]')){
    button.setAttribute('aria-label',button.title);
    button.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[button.dataset.icon]}"/></svg>`;
  }
  const left={explorer:'资源管理器',lookup:'搜索 BIM 属性',layers:'模型分块',devices:'设备管理'};
  function pane(side,key){
    const panel=side==='left'?$('primary'):$('aux');
    panel.hidden=false;
    for(const item of panel.querySelectorAll('.pane'))item.hidden=item.id!==key;
    for(const btn of document.querySelectorAll(`nav [data-${side}],.tabs [data-${side}]`))btn.classList.toggle('active',btn.dataset[side]===key);
    if(side==='left')$('leftTitle').textContent=left[key];
    if(key==='lookup')$('query').focus();
  }
  for(const button of document.querySelectorAll('[data-click]'))button.onclick=()=>$(button.dataset.click).click();
  for(const side of ['left','right']){
    const panel=side==='left'?$('primary'):$('aux');
    $(side+'Toggle').onclick=()=>panel.hidden=!panel.hidden;
    for(const btn of document.querySelectorAll(`[data-${side}]`))btn.onclick=()=>{
      if(btn.closest('nav') && btn.classList.contains('active') && !panel.hidden)panel.hidden=true;
      else pane(side,btn.dataset[side]);
    };
  }
  const full=mode==='desktop';
  const ask=text=>new Promise(resolve=>{
    const box=$('askBox');$('askText').textContent=text;
    const done=value=>{box.onclose=null;if(box.open)box.close();resolve(value);};
    $('askYes').onclick=()=>done(true);$('askNo').onclick=()=>done(false);box.onclose=()=>done(false);
    box.showModal();
  });
  const studio=mode==='portable'?null:mountStudio({send,status,native,overlay,changed:touch,published:!full,actions:{ask,
    focus:id=>view.focusMark(id),view:name=>view.preset(name),focusNode:node=>view.focusNode(node),tint:(node,color)=>view.tint(node,color),
    record:label=>history?.record(label),
    // Text that is really a device or sensor name is renamed at its source.
    rename(from,to){
      const d=overlay.state.devices.find(d=>d.name===from),s=!d&&overlay.state.sensors.find(s=>s.name===from);if(!d&&!s)return false;
      history.record('重命名');d?overlay.putDevices([{id:d.id,name:to}]):overlay.put([{id:s.id,name:to}]);touch();status('已改名，模型和页面同步更新 · 可撤销');return true;
    },
    link({key,spec},old,save){
      if(!view.ready())return status('先打开或生成一个模型，再设置菜单联动',true);
      $('linkTitle').textContent=`点“${key}”之后`;$('linkCamera').checked=true;$('linkGhost').checked=old?.ghost??!!spec.ghost;
      const on=new Set([old?.highlight??spec.highlight??[]].flat()),box=$('linkTypes');box.replaceChildren();
      for(const type of new Set(overlay.state.devices.map(d=>d.type))){
        const label=document.createElement('label'),c=document.createElement('input');c.type='checkbox';c.value=type;
        c.checked=on.has(type)||on.has(types[type].name)||overlay.state.devices.some(d=>d.type===type&&on.has(d.id));label.append(c,types[type].name);box.append(label);
      }
      const camera=view.camera(),done=next=>{$('linkBox').close();Promise.resolve(save(next)).catch(e=>status(e.message,true));};
      $('linkSave').onclick=()=>done({highlight:[...box.querySelectorAll('input:checked')].map(c=>c.value),ghost:$('linkGhost').checked,...($('linkCamera').checked?{camera}:old?.camera?{camera:old.camera}:{})});
      $('linkReset').onclick=()=>done(null);$('linkCancel').onclick=()=>$('linkBox').close();$('linkBox').showModal();
    },
    scene:spec=>view.applyScene(spec),clear:()=>view.clearApp(),print:busy=>view.print(busy)}});
  let ai=null,runner=null,inspector=null;
  const history=!full?null:createHistory({
    capture:()=>({changes:structuredClone(states()),overlay:overlay.snapshotState(),app:studio.snapshot()}),
    apply(s){if(view.ready())view.restore(structuredClone(s.changes));overlay.restore(structuredClone(s.overlay));studio.restore(s.app);view.regrip();inspector?.render();touch();},
    changed(){$('undoAll').disabled=!history?.canUndo;$('redoAll').disabled=!history?.canRedo;$('undoAll').title=`撤销${history?.next?'：'+history.next:''} (⌘Z)`;}
  });
  const step=f=>{try{status(f());}catch(e){status(e.message,true);}};
  if(full){
    $('undoAll').onclick=()=>step(()=>'已撤销：'+history.undo());$('redoAll').onclick=()=>step(()=>'已重做：'+history.redo());
    document.addEventListener('keydown',e=>{
      if(!(e.metaKey||e.ctrlKey)||e.key.toLowerCase()!=='z'||/^(INPUT|TEXTAREA)$/.test(e.target.tagName))return;
      e.preventDefault();$(e.shiftKey?'redoAll':'undoAll').click();
    });
    inspector=mountInspector({overlay,view,status,history,native,touch,studio,pane,openIcon:id=>devices.open(id)});
    $('noModel').onclick=()=>{pane('right','assistant');ai.propose('');$('aiPanel').querySelector('textarea').placeholder='拖入平面图、PDF 或效果图，或直接描述厂区，例如：主厂房 120×60 米，高 30 米，东侧有一条 8 米宽的路……';};
    const measure=()=>{
      studio.show('scene');status('在模型上依次点两个点，它们的实际距离你要知道');
      view.trace(p=>{
        if(p.length<2)throw Error('请点两个点');
        const [a,b]=[p[0],p.at(-1)],d=Math.hypot(...a.map((v,k)=>v-b[k])),now=d/overlay.state.unit;
        $('lengthText').textContent=`这两点现在是 ${now.toFixed(2)} 米。`;$('lengthValue').value='';$('lengthBox').showModal();
        $('lengthCancel').onclick=()=>$('lengthBox').close();
        $('lengthSave').onclick=()=>{const real=$('lengthValue').valueAsNumber;if(!(real>0))return;$('lengthBox').close();step(()=>calibrate(real/now));};
      });
    };
    $('calibrate').onclick=()=>view.ready()?measure():status('请先打开或新建模型',true);
    $('exportModel').onclick=()=>openExport();
    $('exportCancel').onclick=()=>{if(exporting){stopExport=true;$('exportStep').textContent='正在停止…';}else $('exportBox').close();};
    $('exportBox').oncancel=e=>{if(exporting)e.preventDefault();};
    $('saveNative').onclick=()=>{$('exportBox').close();view.save();};
    for(const b of $('exportBox').querySelectorAll('[data-export]'))b.onclick=async()=>{
      try{const {result}=await exportScope(b.dataset.export,$('exportScope').value);$('exportBox').close();await ask(`${result.name}\n${result.summary}${result.next?'\n\n'+result.next:''}\n\n现在在访达中显示吗？`)&&native('reveal');}
      catch(e){status(e.message,true);if($('exportBox').open)$('exportNote').textContent=e.message;}
    };
  }
  // Real length / current length. Own projects are resized; an original model only gets its unit corrected.
  function calibrate(k){
    if(!(k>0)||k>1e6||k<1e-6)throw Error('校准比例无效');
    history.record('尺寸校准');
    if(view.blank()){const m={scale:k,angle:0,move:[0,0,0]};overlay.transform(m);studio.mapLinks(p=>p.map(v=>v*k));overlay.setUnit(1);view.preset('home');}
    else overlay.setUnit(overlay.state.unit/k);
    touch();inspector.render();return `已校准，比例 ×${Number(k.toPrecision(5))} · 可撤销`;
  }
  let exporting=false,stopExport=false,wanted=null;
  const percent=(part,all)=>`${(part/all*100).toFixed(part/all<.1?1:0)}%`;
  function openExport(){
    if(!view.ready()&&!studio.export())return status('没有可保存的项目',true);
    const c=view.coverage(),some=c&&c.shown<c.total*.995,whole=$('exportScope').querySelector('[value=full]');
    whole.disabled=!some||!c.pages;if(whole.disabled&&$('exportScope').value==='full')$('exportScope').value='all';
    $('exportNote').textContent=!some?'':c.pages?`当前画面含原模型 ${percent(c.shown,c.total)} 的细节。要全部构件，请选“完整原模型”。`:`这个项目含原模型 ${percent(c.shown,c.total)} 的细节。要导出全部构件，请先打开原始 NWD。`;
    $('exportBox').showModal();$('saveNative').focus();
  }
  function progress(text,part){status(text);$('exportStep').textContent=text;$('exportBar').value=part??0;}
  async function exportScope(format,scope,nodes=null){
    if(exporting)throw Error('正在导出，请等待完成');
    exporting=true;stopExport=false;$('exportList').hidden=true;$('exportWork').hidden=false;$('exportNote').textContent='';progress('正在准备导出…',0);
    try{return format==='nwd'||format==='rvt'||scope==='full'?await exportSet(format,scope,nodes):await exportOne(format,scope,nodes);}
    finally{exporting=false;$('exportList').hidden=false;$('exportWork').hidden=true;}
  }
  const baseName=()=>safeName(String(studio.title||view.name()||'模型').replace(/\.(nwd|ifc|aistwin)$/i,''));
  const leftOut=(skipped,partial)=>[partial&&'部分过大构件的细节',skipped.texts&&`${skipped.texts} 个文字牌`,skipped.icons&&`${skipped.icons} 台仅有图标的设备`].filter(Boolean).join('、');
  // A folder: one IFC, or the whole original model as several, plus what Navisworks or Revit needs.
  async function exportSet(format,scope,nodes){
    const kit=format==='nwd'||format==='rvt',base=baseName(),limit=900000,c=view.coverage();
    if(format==='glb')throw Error('完整原模型请导出为 IFC 或 NWD');
    if(scope==='full'&&(!c?.pages))throw Error('要导出完整模型，请先打开原始 NWD');
    const guess=c?.total*30,minutes=Math.max(1,Math.round(c?.total/28e6));
    if(scope==='full'&&guess>2e8&&!await ask(`完整模型约 ${Math.round(c.total/10000)} 万个三角面。\n\n预计生成 ${Math.ceil(c.total/limit)} 个以上 IFC，合计约 ${(guess/1e9).toFixed(1)} GB，大约需要 ${minutes} 分钟，期间可以停止。Navisworks 转换也会较慢。\n如果只需要一部分，建议选中构件后导出。\n\n继续导出完整模型吗？`))throw Error('已取消导出');
    const folder=await native('exportFolder',{name:base+(format==='nwd'?'-转NWD':format==='rvt'?'-转RVT':scope==='full'?'-完整IFC':'-IFC')});
    let files=0,bytes=0,objects=0,triangles=0,note='';
    try{
      if(scope==='full'&&folder.free&&folder.free<guess*1.3)throw Error(`磁盘空间不足，预计需要 ${(guess/1e9).toFixed(1)} GB`);
      let queue=[],load=0;
      const flush=async()=>{
        if(!queue.length)return;files++;const items=queue;queue=[];load=0;
        const done=await view.exportModel('ifc',(kit?'model':base)+'-'+String(files).padStart(scope==='full'?3:2,'0'),items,{folder:true,title:base});bytes+=done.bytes;objects+=items.length;
      };
      const add=async got=>{
        for(const item of got.items){
          const n=item.parts.reduce((s,p)=>s+p.i.length/3,0);if(load&&load+n>limit)await flush();
          if(stopExport)throw Error('已停止导出');
          queue.push(item);load+=n;triangles+=n;
        }
      };
      if(scope==='full'){
        for(let p=1;p<=c.pages;p++){progress(`正在导出完整模型 ${p} / ${c.pages}　已写 ${(bytes/1e6).toFixed(0)} MB`,(p-1)/c.pages);await add(await view.pageItems(p));}
        const own=await view.exportItems({only:false,created:true});note=leftOut(own.skipped);await add(own);
      }else{const got=await pick(scope,nodes);note=leftOut(got.skipped,got.partial);await add(got);}
      await flush();if(!files)throw Error('没有可导出的三维内容');
      if(kit){
        if(format==='nwd'){await exportText({name:'转换为NWD',ext:'bat',text:convertBat(),native});await exportText({name:'convert',ext:'ps1',text:convertScript(base),native});}
        await exportText({name:'使用说明',ext:'txt',text:guide(format,base,files),native});
      }
      await native('exportFolderEnd');
    }catch(e){await native('exportFolderEnd',{cancel:true}).catch(()=>{});throw e;}
    const size=bytes>1e9?(bytes/1e9).toFixed(2)+' GB':(bytes/1e6).toFixed(1)+' MB';status('已导出：'+folder.name);
    return {result:{name:folder.name,size,objects,files,triangles:Math.round(triangles),notExported:note||undefined,summary:`${files} 个 IFC · ${objects} 个对象 · ${size}${note?` · 未导出 ${note}`:''}`,
      next:format==='nwd'?'下一步：把整个文件夹复制到装有 Navisworks Manage 或 Simulate 的 Windows 电脑，双击“转换为NWD.bat”。':format==='rvt'?'下一步：把整个文件夹复制到装有 Revit 的 Windows 电脑，按“使用说明.txt”打开 IFC 并另存为 RVT。':undefined}};
  }
  async function pick(scope,nodes){
    let got;
    if(scope==='selection'){
      const list=nodes?.length?nodes:view.selected()?[view.selected().node]:[];if(!list.length)throw Error('请先在模型上点选要导出的构件');
      got={items:[],skipped:{},triangles:0};let moved=false;
      for(const node of list){
        const n=view.indexed()?await native('node',{node,limit:40000}):{fragments:[view.selected().id]},loaded=()=>n.fragments.filter(id=>view.loadedIds().has(id)).length/n.fragments.length;
        // Parts outside the overview are fetched before they are written.
        if(view.indexed()&&loaded()<.7&&n.place?.count){await view.layer(n.place.first);moved=true;}
        const part=await view.exportItems({only:new Set(n.fragments),created:false});
        if(!part.items.length)throw Error(`构件“${n.name??node}”的外形无法加载`);
        if(loaded()<.98)got.partial=true;got.items.push(...part.items);got.triangles+=part.triangles;
      }
      if(moved)await view.layer(-1);
    }else got=await view.exportItems({only:scope==='created'?false:null,created:true});
    if(!got.items.length)throw Error('没有可导出的三维内容');
    return got;
  }
  async function exportOne(format,scope,nodes){
    const got=await pick(scope,nodes),{items,skipped,triangles}=got;
    // Large pictures become several files that line up when opened together.
    if(format==='ifc'&&triangles>900000)return exportSet('ifc',scope,nodes);
    const done=await view.exportModel(format,baseName(),items);
    const size=(done.bytes/1e6).toFixed(1)+' MB',left=leftOut(skipped,got.partial);
    status('已导出：'+done.name);
    return {result:{name:done.name,size,objects:items.length,triangles:Math.round(triangles),notExported:left||undefined,summary:`${items.length} 个对象 · ${size}${left?` · 未导出 ${left}`:''}`}};
  }
  // Another source was opened while devices exist: line them up by site centre and size of the unit.
  function offerSwap(old,site){
    const text=`已打开新的模型。\n\n原项目有 ${old.state.devices.length} 台设备、${old.state.sensors.length} 个传感器${studio.export()?'和一个应用':''}。\n要把它们保留到新模型里吗？概念建筑会移除，位置按厂区中心对齐并标为“待确认”。`;
    ask(text).then(ok=>{
      if(!ok)return;
      const unit=overlay.state.unit,k=unit/old.unit,a=old.box,b=site,mid=(q,i)=>(q[i]+q[i+3])/2,m={scale:k,angle:0,move:[0,1].map(i=>mid(b,i)-k*mid(a,i)).concat(b[2]-k*a[2])};
      overlay.load({...old.state,elements:old.state.elements.filter(e=>e.kind==='text'),info:{},unit:old.unit});
      overlay.transform(m,{suggest:true});overlay.setUnit(unit);studio.mapLinks(p=>p.map((v,i)=>v*k+m.move[i]));studio.sync();touch();
      history.reset();view.preset('home');status('设备和应用已保留，请核对带“?”的位置，可整体平移或逐个拖动');
    });
  }
  if(full){
    const publish=async(format,title)=>{
      studio.requireClean();
      if(!view.ready()&&!studio.export())throw Error('还没有可发布的模型或应用');
      const app=studio.export(),name=String(title||studio.title||view.name()||'AIsysTwin').replace(/\.(nwd|ifc|aistwin)$/i,'').slice(0,60);
      const state=overlay.export(),seeds=overlay.live().map(({key,value,time})=>({key,value,time}));
      if(format==='html'){state.feed=null;state.frozen=true;for(const s of state.sensors)if(s.source.type==='feed')s.snapshot=true;}
      if(app)await view.learn(studio.current());
      const payload={...state,seeds,app:app?{title:app.title,sources:[studio.current()],index:0,rules:app.rules,links:app.links}:null};
      status('正在发布…');
      const done=await native('publish',{format,title:name,studio:JSON.stringify(payload),changes:JSON.stringify(states()),selected:-1});
      const size=done.bytes>1e9?(done.bytes/1e9).toFixed(1)+' GB':(done.bytes/1e6).toFixed(1)+' MB';
      status('已发布：'+done.name);
      const card={kind:'publish',title:done.name,note:format==='site'?`网站版 · ${size} · ${done.tiles} 个细节分块`:`单个网页 · ${size}`,thumb:view.ready()?view.capture(360):null,
        secret:format==='site'?`登录账号 ${done.user}\n密码 ${done.password}\n只显示这一次，请现在记下`:undefined};
      return {card,result:{published:true,name:done.name,size,detailTiles:done.tiles,note:format==='site'?'登录密码已显示在用户的卡片上；运行其中的“启动网站.command”即可在本机访问':'双击即可用浏览器打开'}};
    };
    runner=createRunner({native,view,overlay,studio,history,tables:()=>ai.tables(),pictures:name=>ai.picture(name),choose:plan=>ai.choose(plan),files:()=>files,permit:name=>ai.permit(name),keep:f=>ai.keep(f),addTable:t=>ai.addTable(t),ask,publish,calibrate,exportScope});
    ai=mountAgent($('aiPanel'),{send,status,runner,native,changed:touch,
      context:()=>({model:view.ready()?view.name():'',selection:view.selectedLabel(),app:studio.export()?`${studio.title||'应用'} v${studio.index+1}`:'',sensors:overlay.state.sensors.length,elements:overlay.state.elements.length}),
      local:text=>{
        if(!/^(改(成|为)|设为|沿|隐藏$|显示$|还原$|撤销$|定位$|单独查看$|厂区视角$)/.test(text)||!selected())return false;
        try{execute(text);studio.show('scene');return true;}catch{return false;}
      },
      cardActions:card=>{
        const list=[];
        if(card.kind==='scene'){
          if(card.elements?.length||card.marks?.length||card.sensors?.length||Number.isInteger(card.node)||Number.isInteger(card.fragment))list.push(['定位',async()=>{
            studio.show('scene');await view.settle();
            if(card.elements?.length)view.focusElements(card.elements);else if(card.marks?.length)view.focusMarks(card.marks);else if(card.sensors?.length)view.focusSensors(card.sensors);else if(Number.isInteger(card.node))await view.focusNode(card.node);else locate(card.fragment);
          }]);
          if(card.marks?.length)list.push(['修改',()=>{ai.propose(`把 ${card.marks.slice(0,5).join('、')}${card.marks.length>5?' 等':''} `);}]);
          if(card.sensors?.length)list.push(['修改',()=>{ai.propose(`把 ${card.sensors.slice(0,5).join('、')}${card.sensors.length>5?' 等':''} `);}]);
          if(card.undo&&!card.undone)list.push(['撤销',()=>{runner.undo(card.undo);card.undone=true;touch();status('已撤销');return '已撤销';}]);
        }
        if(card.kind==='app')list.push(['打开',()=>studio.open(card.version)],['修改',()=>{studio.open(card.version);ai.propose('把应用改成：');}]);
        if(card.kind==='file'&&card.content)list.push(['另存',()=>{send('studio:export',{kind:card.format,name:card.title,text:card.content});}]);
        if(card.kind==='publish'&&card.secret!==undefined||card.kind==='publish')list.push(['打开',()=>native('browse')],['显示位置',()=>native('reveal')]);
        return list;
      }});
    $('publish').onclick=()=>{$('publishTitle').value=(studio.title||view.name()||'数字孪生').replace(/\.(nwd|ifc|aistwin)$/i,'');$('publishBox').showModal();};
    $('publishCancel').onclick=()=>$('publishBox').close();
    for(const b of $('publishBox').querySelectorAll('[data-format]'))b.onclick=async()=>{
      $('publishBox').close();
      try{const {card}=await publish(b.dataset.format,$('publishTitle').value);await ask(`${card.title}\n${card.note}${card.secret?'\n\n'+card.secret:''}\n\n现在打开查看吗？`)&&native('browse');}
      catch(error){status(error.message,true);}
    };
    $('askFix').onclick=()=>{pane('right','assistant');ai.propose('请修复当前应用的运行错误：'+$('issueText').textContent);};
    for(const grip of document.querySelectorAll('.grip')){
      const key=grip.dataset.grip,panel=$(key),store='aisystwin-width-'+key,least=key==='aux'?290:200;
      const set=w=>{panel.style.width=Math.round(Math.max(least,Math.min(w,innerWidth*(key==='aux'?.6:.4))))+'px';};
      try{const saved=Number(localStorage.getItem(store));if(saved)set(saved);}catch{}
      grip.onpointerdown=e=>{
        if(panel.hidden)return;
        e.preventDefault();grip.setPointerCapture(e.pointerId);grip.classList.add('active');document.body.classList.add('dragging');
        const from=e.clientX,width=panel.getBoundingClientRect().width;
        grip.onpointermove=m=>set(width+(key==='aux'?from-m.clientX:m.clientX-from));
        grip.onpointerup=grip.onpointercancel=()=>{grip.onpointermove=grip.onpointerup=grip.onpointercancel=null;grip.classList.remove('active');document.body.classList.remove('dragging');try{localStorage.setItem(store,parseInt(panel.style.width));}catch{}};
      };
      grip.ondblclick=()=>{panel.style.width='';try{localStorage.removeItem(store);}catch{}};
    }
  }
  pane('left','explorer');pane('right',full?'assistant':'inspect');
  const twin=mountTwin({device:$('devicePanel'),lab:$('labPanel'),send,selected,change,highlight,status});
  let meta={},properties=[],resume=-1;
  // A drawing laid on the ground, with or without a project already open.
  function placePlan(file){
    ai.keep(file);$('widthBox').showModal();$('widthCancel').onclick=()=>$('widthBox').close();
    $('widthSave').onclick=async()=>{
      const width=$('widthValue').valueAsNumber;if(!(width>0))return;$('widthBox').close();
      try{
        if(!view.ready())await runner.run('create_model',{name:file.name.replace(/\.[^.]+$/,'')});
        await runner.run('place_plan',{picture:file.name,width_m:width});studio.show('scene');status('底图已放进模型 · 可撤销');
      }catch(e){status(e.message,true);}
    };
  }
  const files=!full?null:mountFiles({$,native,send,status,studio,view,ai:()=>ai,pane,placePlan,addIcon:f=>devices.giveIcon(f),
    exportAs(item){wanted=item.name;status(`正在打开 ${item.name}，随后选择导出格式`);send('file',{token:item.token});}});
  if(full){studio.onShow(()=>files.shown());$('save').onclick=openExport;}
  for(const id of ['newProject','folder'])$(id).onclick=()=>send(id);
  $('reload').onclick=()=>{files?.reload();refresh();};
  $('collapse').onclick=()=>{for(const el of $('primary').querySelectorAll('details'))el.open=false;};
  function showProperties(){
    $('props').replaceChildren();
    const filter=$('filterText').value.trim().toLowerCase();
    for(const text of properties){
      if(!text || !text.toLowerCase().includes(filter))continue;
      const line=document.createElement('div');line.textContent=text;$('props').append(line);
    }
    if(!$('props').childElementCount)$('props').textContent='无匹配属性';
  }
  $('filterText').oninput=showProperties;
  $('filter').onclick=()=>{
    pane('right','inspect');const field=$('filterText');field.hidden=!field.hidden;
    field.value='';if(!field.hidden)field.focus();showProperties();
  };
  function refresh(){
    const p=selected();twin.refresh();
    if(p && meta.nodes)send('info',{id:p.id,seq:p.node});
    else $('props').textContent=meta.nodes?'选择片段查看属性':'打开 NWD 获取原始属性';
    $('registry').replaceChildren();
    for(const [id,state] of Object.entries(states())){
      const asset=state.twin?.asset || state.asset;
      if(asset)row($('registry'),`${state.twin?.group||'未分组'} / ${state.twin?.name||asset} · #${id}`,()=>{
        locate(Number(id));pane('right','equipment');
      });
    }
    if(!$('registry').childElementCount)$('registry').textContent='暂无已绑定设备';
  }
  const devices=mode==='portable'?null:mountDevices({overlay,view,status,ask,history:()=>history,studio,editable:full,row,touch,inspect:(key,open)=>inspect(key,open)});
  function inspect(key,open=true){inspector?.show(key);if(open&&inspector&&key)pane('right','inspect');}
  function sensors(){
    devices?.refresh();if(full){const u=overlay.state.unit;$('unitNote').textContent=view.ready()?`1 米 = ${Number((u).toPrecision(5))} 模型单位${overlay.state.unitKnown||view.blank()?'':'（估计，未校准）'}`:'';}
    $('sensorList').replaceChildren();
    for(const s of overlay.state.sensors.slice(0,500))row($('sensorList'),`${s.name} · ${s.id}`,()=>{studio?.show('scene');view.focusSensor(s.id);},s.host);
    if(!overlay.state.sensors.length)$('sensorList').textContent='还没有传感器，可在 AI 助手里添加';
  }
  $('redoInfo').onclick=()=>{refresh();inspector?.render();};
  function search(from){
    const query=$('query').value.trim();
    if(!query || !meta.nodes)return status('请打开原始 NWD 并输入搜索内容',true);
    $('queryHint').textContent='索引查询中…';$('more').hidden=true;
    send('search',{query,from});
  }
  $('queryForm').onsubmit=e=>{e.preventDefault();search(0);};
  $('more').onclick=()=>search(resume);
  $('seek').onsubmit=e=>{
    e.preventDefault();const text=$('fragment').value.trim();
    if(/^\d{1,8}$/.test(text))locate(Number(text));else status('请输入源片段编号',true);
  };
  for(const [key,d] of [['backPage',-1],['goPage',0],['forwardPage',1]])$(key).onclick=()=>{
    const page=Number($('chunk').value)+d;
    if(!Number.isInteger(page)||page<1||page>(meta.pages||1))return status('分块编号无效',true);
    layer(-1,page);
  };
  function receive(action,msg){
    if(action==='ai:event')ai?.receive(msg);
    if(action.startsWith('twin:'))twin.receive(action,msg);
    if(action==='shortcut')$(msg)?.click();
    if(action==='folder')files?.folder(msg);
    if(action==='filesChanged')files?.reload();
    if(action==='notice')status(msg);
    if(action==='info' && msg.seq===selected()?.node){
      properties=[`${msg.name} · ${msg.kind}`,`分块 ${msg.page} · 节点 ${msg.seq}`,msg.path,...msg.summary.split('; ')];
      showProperties();
    }
    if(action==='results' && msg.query===$('query').value.trim()){
      $('results').replaceChildren();resume=msg.next;$('more').hidden=resume<0;
      $('queryHint').textContent=`本页 ${msg.items.length} 个含曲面的节点 · 点击定位首个片段`;
      for(const info of msg.items)row($('results'),`${info.name||info.kind} · ${info.seq}`,()=>{
        locate(info.ids[0]);pane('right','inspect');
      },info.path+'\n'+info.summary);
    }
  }
  sensors();
  if(mode==='published'){const box=document.createElement('div'),title=document.createElement('h2');title.textContent='传感器';box.append(title,$('sensorList'));$('inspect').prepend(box);}
  return {files,openExport,refresh,receive,studio,sensors,ask,markOf:id=>devices.markOf(id),moveMark:(id,at)=>{devices.move(id,at);inspector?.render();},history,offerSwap,
    // A click in the model shows properties without taking the user away from the assistant.
    inspect(key){inspector?.show(key);if(key&&view.editing())pane('right','inspect');},
    reshape(id,{at,angle,scale,mode}){
      const e=overlay.state.elements.find(e=>e.id===id);if(!e)return;
      const v=mode==='rotate'?{angle:Math.round(angle*100)/100}:mode==='scale'?{size:e.size.map((s,k)=>s*scale[k]),...(e.letter?{letter:e.letter*scale[2]}:{})}:{at};
      inspector.commit({rotate:'旋转',scale:'缩放'}[mode]??'移动',()=>overlay.putElements([{id,...v}]));
    },
    renameAt(id,x,y){
      const key=id.slice(2),kind=id[0],item=kind==='e'?overlay.state.elements.find(e=>e.id===key):kind==='d'?overlay.state.devices.find(d=>d.id===key):overlay.state.sensors.find(s=>s.id===key);if(!item||!inspector)return;
      const box=$('renameBox'),text=item.kind==='text'&&kind==='e';box.value=(text?item.text:item.name).replace(/\n/g,' ↵ ');box.hidden=false;box.style.left=Math.min(innerWidth-250,x-20)+'px';box.style.top=y-18+'px';box.focus();box.select();
      const done=save=>{
        if(box.hidden)return;box.hidden=true;const v=box.value.trim().replace(/ ?↵ ?/g,'\n');if(!save||!v||v===(text?item.text:item.name))return;
        inspector.commit('修改文字',()=>kind==='e'?overlay.putElements([{id:key,...(text?{text:v}:{name:v})}]):kind==='d'?overlay.putDevices([{id:key,name:v}]):overlay.put([{id:key,name:v}]));
      };
      box.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229)done(true);if(e.key==='Escape')done(false);};box.onblur=()=>done(true);
    },get ai(){return ai;},get runner(){return runner;},reset(keep=false){
    twin.receive('twin:reset');if(!keep){history?.reset();inspector?.show(null);}
  },loaded(m){
    studio?.scene();
    if(wanted){const mine=wanted===m.name;wanted=null;if(mine)setTimeout(openExport,300);}
    meta=m;properties=[];
    if(!m.carry){$('results').replaceChildren();$('query').value='';$('more').hidden=true;}
    $('modelName').textContent='◇　'+m.name;$('modelName').title=m.name;
    $('queryHint').textContent=m.nodes?`索引 ${m.nodes.toLocaleString()} 个节点 · 按原文匹配`:'请打开原始 NWD 以加载索引';
    $('chunk').value=m.page||1;$('chunk').max=m.pages||1;
    $('range').textContent=m.pages?`共 ${m.pages} 个分块 · 每次加载一个`:'切换时将提示选择原件';
    $('mode').textContent=m.standalone?'离线浏览':m.page?`分块 ${m.page} / ${m.pages}`:view.blank()?'自建项目':m.focus>=0?'局部细节':m.reopen?'项目副本':'厂区总览';
    refresh();
  }};
}
