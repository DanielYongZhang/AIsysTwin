// Application versions, the sandboxed runtime and its narrow bridge to the 3D view.
import {addBlocks,addText,pageEditor,validRules} from './page-edit.mjs';

const $=id=>document.getElementById(id);
const policy=`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'`;
export const sourceLimit=300000;

export function checkSource(source){
  if(typeof source!=='string'||!source.trim()||source.length>sourceLimit)throw Error(`应用源码需为 1–${sourceLimit} 字。`);
  return source;
}
export function readArchive(text){
  const {format,sources,index}=JSON.parse(text);
  if(format!=='AIsysTwin-Studio-1'||!Array.isArray(sources)||!Number.isInteger(index)||
     index<0||index>=sources.length||sources.length>20)throw Error('应用版本包无效。');
  return {sources:sources.map(checkSource),index};
}
export function applyEdits(source,edits){
  for(const [i,{find,replace}] of edits.entries()){
    if(typeof find!=='string'||!find||typeof replace!=='string')throw Error(`第 ${i+1} 处修改无效`);
    const count=source.split(find).length-1;
    if(count!==1)throw Error(`第 ${i+1} 处原文在源码中出现 ${count} 次，需要恰好 1 次。请提供更长的上下文`);
    source=source.replace(find,()=>replace);
  }
  return checkSource(source);
}

// Serialised into the sandbox; must not reference anything outside itself.
function bridge(initial,pageEditor){
  let pressed='',n=0,last=initial.sensors,devices=initial.devices,rect='';
  const wait=new Map(),data=[],watch=[],picked=[],post=m=>parent.postMessage({twin:1,...m},'*');
  const call=(method,...args)=>new Promise((ok,no)=>{const id=++n;wait.set(id,[ok,no]);post({id,method,args,after:pressed});});
  addEventListener('message',e=>{
    if(e.source!==parent||!e.data||e.data.twin!==1)return;
    const m=e.data;
    if(m.id){const w=wait.get(m.id);wait.delete(m.id);if(w)m.error?w[1](Error(m.error)):w[0](m.result);}
    else if(m.event==='data'){last=m.sensors;for(const f of data)f(last);}
    else if(m.event==='devices'){devices=m.devices;for(const f of watch)f(devices);}
    else if(m.event==='rules')editor.set(m.rules);
    else if(m.event==='editing')editor.mode(m.on);
    else if(m.event==='press')post({pressed:press(m.key,m.nth)});
    else if(m.event==='select')for(const f of picked)f(m.item);
    else if(m.event==='probe')post({probe:{text:(document.body?.innerText||'').slice(0,4000),width:innerWidth,
      overflow:document.documentElement.scrollWidth-innerWidth,view:!!document.querySelector('[data-twin-view]'),
      buttons:document.querySelectorAll('button').length}});
  });
  // Anything a person would recognise as clickable, including styled spans and rows.
  const buttons=()=>[...document.querySelectorAll('body *')].filter(e=>{
    if(!e.offsetParent||e.disabled||/^(INPUT|SELECT|OPTION|TEXTAREA|LABEL)$/.test(e.tagName))return false;
    if(e.matches('button,[role=button],[role=tab],a,summary,[onclick]'))return !e.parentElement.closest('button');
    return getComputedStyle(e).cursor==='pointer'&&getComputedStyle(e.parentElement).cursor!=='pointer';
  });
  const editor=pageEditor(post,initial.rules);
  addEventListener('click',e=>{if(e.target.closest?.('[data-twin-ui]'))return;const b=e.target.closest?.('button,[role=tab],[role=button],a,summary');if(b)pressed=(b.textContent||'').replace(/\s+/g,' ').trim().slice(0,40);},true);
  const title=e=>(e.textContent||e.title||'').replace(/\s+/g,' ').trim().slice(0,40);
  // Rows show live values, so identify them by their data attributes when they have any.
  const key=e=>{const d=Object.entries(e.dataset).map(([k,v])=>k+'='+v).join('&');return d?e.tagName+':'+d:e.tagName+':'+title(e);};
  const calm=()=>(document.body?.innerText||'').replace(/[\d.:%-]+/g,'').slice(0,9000)+[...document.querySelectorAll('.active,.on,.sel,.selected,.cur,.current,[aria-selected=true],[aria-current]')].map(key).join();
  // Self-check: click one control and report what can be clicked now.
  const press=(id,nth=0)=>{
    const el=id===undefined?null:buttons().filter(e=>key(e)===id)[nth];
    if(el)el.click();
    return {clicked:!!el,panel:calm(),items:buttons().map(e=>({key:key(e),label:title(e),group:e.tagName+[...e.classList].filter(c=>!/^(on|active|sel|selected|cur|current)$/.test(c))  .join('.')+Object.entries(e.dataset).map(([k,v],i)=>i?k:k+'='+v).join()}))};
  };
  const fault=text=>post({fault:String(text).slice(0,400)});
  // Report real messages from callbacks: WebKit masks uncaught errors in this sandbox.
  const known=new WeakMap(),guard=f=>{
    if(typeof f!=='function')return f;
    if(!known.has(f))known.set(f,function(...a){try{return f.apply(this,a);}catch(e){fault(e?.message||e);}});
    return known.get(f);
  };
  const listen=EventTarget.prototype.addEventListener,unlisten=EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener=function(type,f,o){return listen.call(this,type,guard(f),o);};
  EventTarget.prototype.removeEventListener=function(type,f,o){return unlisten.call(this,type,guard(f),o);};
  for(const name of ['setTimeout','setInterval','requestAnimationFrame']){const real=window[name];window[name]=(f,...a)=>real.call(window,guard(f),...a);}
  window.twinFault=e=>fault(e?.message||e);
  listen.call(window,'error',e=>fault(e.message+(e.lineno?' · 行 '+e.lineno:'')));
  addEventListener('unhandledrejection',e=>fault(e.reason?.message||e.reason));
  const complain=console.error;console.error=(...a)=>{fault(a.map(x=>x?.message||x).join(' '));complain(...a);};
  window.twin=Object.freeze({
    sensors:()=>last,onData:f=>{f=guard(f);data.push(f);setTimeout(()=>f(last));},onSelect:f=>{picked.push(guard(f));},
    devices:()=>devices,onDevices:f=>{f=guard(f);watch.push(f);setTimeout(()=>f(devices));},device:id=>call('device',id),
    update:(id,values)=>{const d=devices.find(d=>d.id===id);if(d&&values){if(values.status!==undefined)d.status=values.status;Object.assign(d.fields,values.fields);}return call('update',id,values);},
    scene:spec=>call('scene',spec),
    trend:id=>call('trend',id),focus:id=>call('focus',id),view:name=>call('view',name),locate:node=>call('locate',node),
    tint:(node,color)=>call('tint',node,color??null),setMovers:list=>call('setMovers',list)
  });
  const follow=()=>{
    const el=document.querySelector('[data-twin-view]'),r=el?.getBoundingClientRect();
    const next=r&&r.width>8&&r.height>8?{x:r.left,y:r.top,w:r.width,h:r.height}:null,key=JSON.stringify(next);
    if(key!==rect){rect=key;post({slot:next});}
  };
  // The timer keeps the layout correct while frames are paused in a background window.
  setInterval(follow,150);(function frame(){follow();requestAnimationFrame(frame);})();
}
export const scripts=source=>[...source.matchAll(/<script(?![^>]*\b(?:src|type)\s*=)[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>m[1]);
// Diagnostic copy: catches what a top-level script throws so that its message can be read.
const traced=source=>source.replace(/(<script(?![^>]*\b(?:src|type)\s*=)[^>]*>)([\s\S]*?)(<\/script>)/gi,(_,a,body,b)=>`${a}try{${body}\n}catch(e){twinFault(e)}${b}`);
export function documentHTML(source,initial={},three=''){
  initial={sensors:[],devices:[],rules:validRules(),...initial};
  const safe=JSON.stringify(initial).replace(/</g,'\\u003c');
  const library=three&&/\bTHREE\b/.test(source)?`<script>${three}</script>`:'';
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">`+
    `<script>(${bridge})(${safe},${pageEditor})</script>${library}`+checkSource(source);
}

const example=`<!doctype html><html lang="zh-CN"><style>
*{box-sizing:border-box}body{margin:0;height:100vh;display:grid;grid-template-columns:1fr 270px;background:#0d1a26;color:#e6f4f1;font:14px system-ui}
aside{padding:18px;overflow:auto}h1{font-size:18px;margin:0 0 4px}small{color:#8fa7b8}article{background:#152736;border-radius:10px;padding:11px 14px;margin-top:10px;cursor:pointer}
b{font-size:22px;color:#69dfca}.warn b{color:#ff8a6b}</style><body><div data-twin-view></div>
<aside><h1>厂区监测</h1><small>示例应用 · 点击卡片定位</small><div id="list"></div></aside>
<script>twin.onData(rows=>{const list=document.querySelector('#list');list.replaceChildren(...rows.map(r=>{const a=document.createElement('article');
a.className=r.level==='正常'?'':'warn';a.innerHTML='<div></div><b></b> <span></span><br><small></small>';a.children[0].textContent=r.name;
a.children[1].textContent=r.value??'--';a.children[2].textContent=r.unit;a.children[4].textContent=r.level+(r.simulated?' · 模拟数据':'');a.onclick=()=>twin.focus(r.id);return a}));
if(!rows.length)list.textContent='还没有传感器。先在 AI 助手里说：给选中的设备加一个温度传感器。'})</script></body></html>`;

export function mountStudio({send,status,native,overlay,actions,changed,published}){
  const code=$('sourceCode'),frame=$('previewApp'),versions=$('versions'),stage=$('stage'),deck=$('deck');
  const three=$('threeLib')?.textContent??'';
  let sources=[],index=-1,title='',tab='scene',loaded=false,faults=[],slot=null,probe=null,booted=0,pressed=null,asked=0,refused=[],hush=0,rules=validRules(),links={},editing=false,lastScene=null,view=()=>{};
  const current=()=>sources[index]??'';
  const draft=()=>code.value!==current();
  const safe=fn=>async()=>{try{await fn();}catch(error){status(error.message,true);}};
  function place(){
    const visible=tab==='scene'||(tab==='app'&&!!slot);
    stage.hidden=!visible;
    stage.classList.toggle('slotted',tab==='app');
    Object.assign(stage.style,tab==='app'&&slot?{left:slot.x+'px',top:slot.y+'px',width:slot.w+'px',height:slot.h+'px',right:'auto',bottom:'auto'}:
      {left:'',top:'',width:'',height:'',right:'',bottom:''});
  }
  function show(next){
    if(next==='app'&&index<0||next==='file'&&$('fileTab').hidden)next='scene';
    const was=tab;tab=next;
    document.body.classList.remove('running');
    $('play').textContent='▶ 运行';
    for(const key of ['scene','app','source','file'])$(key+'Tab').classList.toggle('active',key===tab);
    if(was==='app'&&next!=='app'){actions.clear();frame.removeAttribute('srcdoc');}
    $('studio').hidden=tab==='scene'||tab==='file';$('filePane').hidden=tab!=='file';$('editor').hidden=tab!=='source';frame.hidden=tab!=='app';
    $('play').disabled=tab==='scene'?!loaded:tab!=='app';
    $('publish').disabled=!loaded&&index<0;$('editPage').hidden=tab!=='app';if(tab!=='app'&&editing)editMode(false);
    $('runtimeIssue').hidden=tab!=='app'||!faults.length;
    if(tab==='app'&&!frame.hasAttribute('srcdoc'))boot();
    place();view(tab);
  }
  const payload=()=>({sensors:overlay.snapshot(),devices:overlay.toApp(overlay.deviceSnapshot()),rules});
  const setRules=next=>{rules=next;push({event:'rules',rules});changed();};
  function boot(){
    actions.clear();
    faults=[];slot=null;booted=Date.now();$('runtimeIssue').hidden=true;
    frame.srcdoc=documentHTML(current(),payload(),three);
    if(editing)setTimeout(()=>push({event:'editing',on:true}),900);
  }
  function selectVersion(i){
    index=i;code.value=current();
    versions.replaceChildren(...sources.map((_,n)=>new Option(`版本 ${n+1}`,String(n))));
    if(index<0)versions.replaceChildren(new Option('版本历史','-1'));
    versions.selectedIndex=Math.max(0,index);
    versions.disabled=$('archive').disabled=$('appTab').disabled=index<0;
    $('appTab').textContent=title||'应用预览';
    frame.removeAttribute('srcdoc');overlay.preview(null);
  }
  function requireClean(){
    if(draft())throw Error('源码有未保存的修改，请先保存新版本或放弃草稿。');
  }
  function add(source,name){
    checkSource(source);
    if(name)title=String(name).trim().slice(0,40);
    sources.push(source);if(sources.length>20)sources.shift();
    selectVersion(sources.length-1);show('app');changed();
    return index;
  }
  const allowed={
    trend:id=>overlay.trend(String(id)),focus:id=>actions.focus(String(id)),device:id=>actions.focus(String(id)),view:name=>actions.view(name),
    update:(id,values)=>overlay.update(String(id),values),scene:(spec,after)=>{
      const key=String(spec?.name||after||'进入页面').slice(0,40);lastScene=spec?{key,spec}:null;
      const link=links[key],base=overlay.toModel(spec);
      return actions.scene(spec&&link?{...base,...(link.highlight?{highlight:link.highlight}:{}),...(link.camera?{camera:link.camera}:{}),...(link.ghost!==undefined?{ghost:link.ghost}:{})}:base);
    },
    locate:node=>actions.focusNode(Number(node)),tint:(node,color)=>actions.tint(Number(node),color),
    setMovers:rows=>{overlay.preview(rows?overlay.toModel({movers:rows}).movers:null);return true;}
  };
  addEventListener('message',async({source,data})=>{
    if(source!==frame.contentWindow||data?.twin!==1)return;
    if('slot' in data){
      const s=data.slot;
      slot=s&&['x','y','w','h'].every(k=>Number.isFinite(s[k]))?s:null;place();
    }else if(data.edit){if(editing)pageEdit(data.edit).catch(e=>status(e.message,true));}
    else if(data.probe)probe?.(data.probe);
    else if(data.pressed)pressed?.(data.pressed);
    else if(typeof data.fault==='string'){
      if(faults.length<12)faults.push(data.fault.slice(0,400));
      $('issueText').textContent='应用错误：'+faults[0];$('runtimeIssue').hidden=tab!=='app'||published;
    }else if(data.method){
      const reply={twin:1,id:data.id};
      try{
        if(!Object.hasOwn(allowed,data.method))throw Error('不支持的接口');
        reply.result=await allowed[data.method](...(Array.isArray(data.args)?data.args:[]),...(data.method==='scene'?[data.after]:[]));
        if(data.method!=='trend')asked++;
      }catch(error){
        reply.error=error.message;refused.push(`${data.method}：${error.message}`);if(refused.length>40)refused.shift();
        // Never fail silently: applications often ignore rejected calls.
        const box=$('linkNotice');box.textContent='三维联动没有成功：'+error.message;box.hidden=false;clearTimeout(hush);hush=setTimeout(()=>{box.hidden=true;},5000);
      }
      frame.contentWindow?.postMessage(reply,'*');
    }
  });
  const push=message=>{if(tab==='app')frame.contentWindow?.postMessage({twin:1,...message},'*');};
  overlay.onData(sensors=>push({event:'data',sensors}));
  overlay.onDevices(devices=>push({event:'devices',devices:overlay.toApp(devices)}));
  // A page edit may really be about shared data: renaming a device renames it everywhere.
  async function pageEdit(e){
    if(e.type==='text'){
      const from=String(e.from).slice(0,400),to=String(e.to).slice(0,400);
      if(actions.rename(from,to))return;
      actions.record('修改页面文字');setRules(addText(rules,from,to));
      // Values written by a script every second cannot be pinned to a fixed text.
      setTimeout(()=>status('页面文字已修改 · 如果它又变回去，说明由数据生成，请在设备属性里改'),50);
    }else if(e.type==='blocks'){actions.record('调整页面布局');setRules(addBlocks(rules,e.list??[]));status('页面布局已修改 · 可撤销');}
    else if(e.type==='note'){actions.record('添加页面文字');setRules(validRules({...rules,notes:[...rules.notes,{id:'n'+Date.now().toString(36),path:e.path,head:e.head,text:'双击这里修改文字'}]}));}
    else if(e.type==='noteText'){actions.record('修改页面文字');setRules({...rules,notes:rules.notes.map(n=>n.id===e.id?{...n,text:String(e.text).slice(0,600)}:n)});}
  }
  const editMode=on=>{editing=on;$('editPage').classList.toggle('on',on);$('editPage').textContent=on?'完成编辑':'编辑页面';$('editLink').hidden=$('resetPage').hidden=!on;push({event:'editing',on});if(on)status('双击文字直接修改 · 点面板可移动、调宽、隐藏 · 按钮仍可点击');};
  $('editPage').onclick=()=>{if(tab!=='app')show('app');editMode(!editing);};
  $('resetPage').onclick=()=>{actions.record('还原页面');setRules(validRules());links={};changed();if(lastScene)allowed.scene(lastScene.spec,lastScene.key);status('页面已还原为 AI 生成的样子 · 可撤销');};
  $('editLink').onclick=()=>{
    if(!lastScene)return status('先点一个菜单，再设置它的三维联动',true);
    actions.link(lastScene,links[lastScene.key],next=>{
      actions.record('修改菜单联动');if(next)links={...links,[lastScene.key]:next};else{links={...links};delete links[lastScene.key];}
      changed();return allowed.scene(lastScene.spec,lastScene.key);
    });
  };

  for(const key of ['scene','app','source','file'])$(key+'Tab').onclick=()=>show(key);
  $('example').onclick=safe(()=>{requireClean();add(example,'厂区监测');});
  $('compile').onclick=safe(()=>add(code.value));
  $('discardDraft').onclick=()=>{code.value=current();show(index<0?'scene':'app');};
  versions.onchange=safe(()=>{
    const i=versions.selectedIndex;versions.selectedIndex=index;
    requireClean();selectVersion(i);show('app');changed();
  });
  $('importApp').onchange=safe(async()=>{
    const input=$('importApp'),file=input.files[0];input.value='';
    if(!file)return;
    if(file.size>12000000)throw Error('应用版本包超过 12 MB。');
    const archive=readArchive(await file.text());
    requireClean();
    if(sources.length&&!await actions.ask('打开版本包会替换当前应用的所有版本，继续吗？'))return;
    sources=archive.sources;selectVersion(archive.index);show('app');changed();
  });
  $('archive').onclick=safe(()=>{requireClean();send('studio:export',{kind:'json',text:JSON.stringify({format:'AIsysTwin-Studio-1',sources,index})});});
  $('play').onclick=()=>{
    const running=document.body.classList.toggle('running');
    $('play').textContent=running?'退出运行':'▶ 运行';
  };
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.body.classList.contains('running'))$('play').click();});
  place();
  return {
    show,add,current,requireClean,push,deck,
    get tab(){return tab;},get index(){return index;},get title(){return title;},
    onShow(fn){view=fn;},
    open(i){requireClean();if(i<0||i>=sources.length)throw Error('该版本已不在最近 20 版中');if(i!==index)selectVersion(i);show('app');},
    scene(){loaded=true;if(tab!=='app')show('scene');else show('app');},
    sync(){show(tab);},
    // Run for a moment and report what a user would see.
    async check(){
      show('app');
      if(Date.now()-booted>200)boot();
      place();
      await new Promise(r=>setTimeout(r,2600));
      const page=await new Promise(resolve=>{
        const timer=setTimeout(()=>resolve(null),1500);
        probe=value=>{clearTimeout(timer);resolve(value);};
        push({event:'probe'});
      });
      probe=null;
      const syntax=[];
      for(const [i,text] of scripts(current()).entries()){const issue=await native('syntax',{source:text}).catch(()=>'');if(issue)syntax.push(`第 ${i+1} 个脚本：${issue}`);}
      if(!syntax.length&&faults.some(f=>/^Script error/.test(f))){
        const masked=faults;faults=[];
        frame.srcdoc=documentHTML(traced(current()),payload(),three);
        await new Promise(r=>setTimeout(r,1500));
        faults=faults.length?faults:masked;
        const found=faults;frame.srcdoc=documentHTML(current(),payload(),three);
        await new Promise(r=>setTimeout(r,600));faults=found;
      }
      const problems=[...new Set([...syntax,...faults.filter(f=>!syntax.length||!/^Script error/.test(f))])];
      if(!page)problems.push('页面没有响应，可能存在死循环');
      else if(page.overflow>4)problems.push(`页面横向溢出 ${page.overflow} 像素（窗口宽 ${page.width}）`);
      return {ok:!problems.length,errors:problems,visibleText:page?.text,usesModelView:page?.view,buttons:page?.buttons};
    },
    // Click every control, and one device of each type in the model, and see what actually responds.
    async links(limit=100){
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      show('app');boot();place();await wait(1700);
      const press=(key,nth)=>new Promise(resolve=>{const timer=setTimeout(()=>resolve(null),2500);pressed=v=>{clearTimeout(timer);resolve(v);};push({event:'press',key,nth});});
      const start=await press();if(!start)throw Error('应用没有响应');
      // Pages that update the model by themselves would make every click look linked.
      const idle=actions.print();await wait(1500);const busy=actions.print()!==idle;
      const seen=new Set(),groups={},queue=[],rows=[];
      const add=(items,parent)=>{
        const count={};
        for(const {key,label,group} of items){
          const nth=count[key]=(count[key]??-1)+1,id=key+'#'+nth;
          if(!label||nth>1||seen.has(id)||seen.size>=limit)continue;
          // A long list needs a sample, not every row.
          if((groups[group]=(groups[group]??0)+1)>(/device|id/i.test(group)?8:40))continue;
          seen.add(id);queue.push({key,nth,label,parent});
        }
      };
      add(start.items,null);
      while(queue.length){
        const job=queue.shift(),route=[];
        for(let p=job.parent;p;p=p.parent)route.unshift(p);
        let now=await press();
        if(now&&!now.items.some(x=>x.key===job.key))for(const p of route){await press(p.key,p.nth);await wait(760);}
        const old=await press(),before=actions.print(busy),count=asked,wrong=refused.length,fault=faults.length,done=await press(job.key,job.nth);
        if(!done?.clicked){rows.push({label:job.label,result:done?'已不可见':'无响应'});continue;}
        await wait(760);
        const after=actions.print(busy),errors=[...refused.slice(wrong),...faults.slice(fault)];
        rows.push({label:job.label,result:errors.length?'失败':after!==before?'三维已变化':asked>count?'已联动':'仅页面变化',...(errors.length?{errors:[...new Set(errors)].slice(0,3)}:{})});
        add(done.items,job);
      }
      const modelToPage={responded:[],ignored:[]},kinds=new Map(overlay.deviceSnapshot().map(d=>[d.type,d]));
      for(const d of kinds.values()){
        const old=await press();push({event:'select',item:{device:d.id,type:d.type,typeName:d.typeName}});await wait(500);
        const now=await press();modelToPage[now?.panel!==old?.panel||now?.panel.includes(d.id)?'responded':'ignored'].push(d.typeName);
      }
      pressed=null;boot();place();
      const group=r=>rows.filter(x=>x.result===r).map(x=>x.label);
      return {tested:rows.length,linked:[...group('三维已变化'),...group('已联动')],pageOnly:group('仅页面变化'),failed:rows.filter(x=>['失败','无响应'].includes(x.result)),notReached:group('已不可见'),modelToPage};
    },
    rect(){const r=deck.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};},
    export(){return index<0?null:{title,sources,index,rules,links};},
    snapshot:()=>({title,sources:[...sources],index,rules,links}),
    // Undo and redo. The running page is restarted only when its source changed.
    restore(s){
      const same=s.index===index&&s.sources.length===sources.length&&s.sources.every((x,i)=>x===sources[i]),was=tab;
      sources=[...s.sources];title=s.title;rules=s.rules;links=s.links;
      if(!same){selectVersion(s.index);if(was==='app')show(index<0?'scene':'app');}
      else{push({event:'rules',rules});if(tab==='app'&&lastScene)allowed.scene(lastScene.spec,lastScene.key);}
    },
    mapLinks(f){links=Object.fromEntries(Object.entries(links).map(([k,l])=>[k,l.camera?{...l,camera:{position:f(l.camera.position),target:f(l.camera.target)}}:l]));},
    get rules(){return rules;},editMode,
    load(raw){
      sources=[];index=-1;title='';rules=validRules(raw?.rules);links={};lastScene=null;
      for(const [k,l] of Object.entries(raw?.links??{}).slice(0,60))if(l&&typeof l==='object')links[k.slice(0,40)]=l;
      if(raw?.sources?.length){
        const list=raw.sources.slice(-20).map(checkSource);
        title=String(raw.title??'').slice(0,40);sources=list;
        selectVersion(Math.min(list.length-1,Math.max(0,Number(raw.index)||0)));
      }else selectVersion(-1);
    }
  };
}
