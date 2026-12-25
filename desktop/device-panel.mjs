import {types} from './devices.mjs';

const $=id=>document.getElementById(id);
const svg=path=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
// Device list, layer switches, placing, dragging and the icon editor.
import {kinds} from './elements.mjs';
import {library} from './library.mjs';
export function mountDevices({overlay,view,status,ask,history,studio,editable,row,touch,inspect}){
  let editing=null,icon=null,colour=null,signature='';
  const find=id=>overlay.state.devices.find(d=>d.id===id);
  const change=(rows,text)=>{history().record(text);overlay.putDevices(rows);touch();status(text+' · 可撤销');overlay.refreshCard();};
  const place=(text,done)=>{studio.show('scene');view.ask(done);status(text+'，按 Esc 取消');};

  function refresh(){
    const by=new Map();
    for(const d of overlay.state.devices){if(!by.has(d.type))by.set(d.type,[]);by.get(d.type).push(d);}
    $('viewLock').hidden=!overlay.state.devices.length&&!studio.export();
    const next=JSON.stringify([overlay.state.devices.map(d=>[d.id,d.name,d.type,d.suggested]),overlay.state.hidden,overlay.state.elements.map(e=>[e.id,e.name,e.kind,e.assumed]),overlay.state.movers.map(m=>[m.id,m.name])]);
    if(next===signature)return;
    signature=next;
    const el=$('elementList'),groups=new Map(),open=new Set([...el.querySelectorAll('details[open]')].map(d=>d.dataset.kind));el.replaceChildren();
    for(const e of overlay.state.elements){if(!groups.has(e.kind))groups.set(e.kind,[]);groups.get(e.kind).push(e);}
    for(const [kind,list] of groups){
      const g=document.createElement('details'),h=document.createElement('summary');g.dataset.kind=kind;g.open=open.has(kind)||groups.size<3;h.textContent=`${kinds[kind]}　${list.length}`;g.append(h);
      for(const e of list.slice(0,300)){const b=row(g,e.name,()=>{studio.show('scene');overlay.show(null);overlay.choose(e.id);view.regrip();view.frameBox(overlay.elementBox(e.id));inspect('e:'+e.id);},e.note);if(e.assumed)b.classList.add('guess');}
      el.append(g);
    }
    if(!groups.size)el.textContent='还没有自建元素';
    const mv=$('moverList');mv.replaceChildren();for(const m of overlay.state.movers)row(mv,`${m.name} · ${m.count} 个`,()=>{studio.show('scene');inspect('m:'+m.id);});
    if(!overlay.state.movers.length)mv.textContent='还没有移动对象';
    const box=$('deviceList'),opened=new Set([...box.querySelectorAll('details[open]')].map(d=>d.dataset.type));box.replaceChildren();$('layerBox').replaceChildren();
    for(const [type,list] of by){
      const flag=()=>{const c=document.createElement('input');c.type='checkbox';c.checked=!overlay.state.hidden.includes(type);c.title='在模型里显示';c.onclick=e=>e.stopPropagation();c.onchange=()=>{overlay.setHidden(type,!c.checked);refresh();};return c;};
      const group=document.createElement('details'),head=document.createElement('summary'),name=document.createElement('b');
      group.dataset.type=type;group.open=opened.has(type);head.className='type';name.textContent=`${types[type].name}　${list.length}`;head.append(flag(),name);group.append(head);
      for(const d of list){const b=row(group,`${d.name} · ${d.id}`,()=>{studio.show('scene');view.focusMark(d.id);},d.host||d.note);if(d.suggested)b.classList.add('guess');}
      box.append(group);
      const label=document.createElement('label');label.append(flag(),`${types[type].name}（${list.length}）`);$('layerBox').append(label);
    }
    if(!by.size){box.textContent=$('layerBox').textContent='还没有设备，可在 AI 助手里添加';}
  }
  $('layersToggle').onclick=()=>{$('layerBox').hidden=!$('layerBox').hidden;$('layersToggle').classList.toggle('on',!$('layerBox').hidden);};
  $('viewLock').onclick=()=>{const on=!view.locked();view.lock(on);$('viewLock').textContent=on?'🔒 视角已锁定':'🔓 视角跟随';};

  function open(id){
    const d=find(id);editing=id;icon=d.icon??null;colour=d.color??null;
    $('deviceTitle').textContent=`编辑 ${d.name}`;$('deviceName').value=d.name;$('deviceColor').value=colour??types[d.type].color;$('deviceSize').value=d.size??1;$('wholeType').checked=false;
    $('wholeText').textContent=`图标、颜色和大小应用到全部${types[d.type].name}（${overlay.state.devices.filter(x=>x.type===d.type).length} 台）`;
    grid(d);$('deviceBox').showModal();
  }
  function grid(d){
    const box=$('iconGrid');box.replaceChildren();
    const add=(id,html,title)=>{
      const b=document.createElement('button');b.type='button';b.title=title;b.className=(icon??d.type)===id?'on':'';
      if(html instanceof Node)b.append(html);else b.innerHTML=html;
      b.onclick=()=>{icon=id===d.type?null:id;grid(d);};box.append(b);
    };
    for(const [id,src] of Object.entries(overlay.state.icons)){const img=new Image();img.src=src;add(id,img,'已上传');}
    for(const [id,t] of Object.entries(types))add(id,svg(t.icon),t.name);
  }
  // Any picture becomes a small PNG, so nothing executable is stored in the project.
  async function addIcon(file){
    if(file.size>5<<20)throw Error('图标不能超过 5 MB');
    const url=URL.createObjectURL(file);
    try{
      const img=new Image();await new Promise((ok,no)=>{img.onload=ok;img.onerror=()=>no(Error('无法读取这张图片'));img.src=url;});
      const c=document.createElement('canvas'),w=img.naturalWidth||128,h=img.naturalHeight||128,k=128/Math.max(w,h);c.width=c.height=128;
      c.getContext('2d').drawImage(img,(128-w*k)/2,(128-h*k)/2,w*k,h*k);
      const id='icon-'+Date.now().toString(36);overlay.addIcon(id,c.toDataURL('image/png'));return id;
    }finally{URL.revokeObjectURL(url);}
  }
  async function upload(file){icon=await addIcon(file);grid(find(editing));}
  // A picture from the project folder: used at once when a device is selected.
  async function giveIcon(file){
    const d=find(overlay.open),id=await addIcon(file);touch();
    if(d){open(d.id);icon=id;grid(d);status('已选用这张图片，点“保存”应用到设备');}
    else status('已加入图标库。点模型里的设备 →“改图标”即可选用');
  }
  if(editable){
    for(const [id,t] of Object.entries(types))$('newType').append(new Option(t.name,id));
    $('placeNew').onclick=()=>{
      const type=$('newType').value;
      if(!view.ready())return status('请先打开三维模型',true);
      place(`在模型上点一下，放置${types[type].name}`,(at,part)=>{
        let n=1;while(find(`${type}-${n}`))n++;
        change([{id:`${type}-${n}`,name:`${types[type].name}${n}`,type,at,...(part?{fragment:part.id,node:part.node}:{})}],`已放置${types[type].name}${n}`);overlay.show(`${type}-${n}`);
      });
    };
    $('editDevices').onclick=()=>{
      const on=!$('editDevices').classList.contains('on');
      $('editDevices').classList.toggle('on',on);$('editDevices').textContent=on?'完成编辑':'编辑';view.edit(on);
      status(on?'点元素出现手柄可移动、旋转、缩放 · 拖动图标可移动设备 · 双击改名':'已退出编辑');overlay.refreshCard();
    };
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'){view.ask(null);view.trace(null);}
      if(e.key==='Enter'&&view.tracing()?.points.length>1&&!/^(INPUT|TEXTAREA)$/.test(e.target.tagName)){e.preventDefault();view.tracing().finish();}
    });
    for(const [k,t] of Object.entries(kinds))if(!['mesh','plan','equipment'].includes(k))$('newKind').append(new Option(t,k));
    for(const [k,m] of Object.entries(library))$('newKind').append(new Option('设备 · '+m.name,'model:'+k));
    $('drawNew').onclick=()=>{
      if(!view.ready())return status('请先打开模型，或在 AI 助手里新建项目',true);
      const value=$('newKind').value,kind=value.startsWith('model:')?'equipment':value,model=value.slice(6),label=kind==='equipment'?library[model].name:kinds[kind];
      const add=raw=>{
        let n=1;while(overlay.state.elements.some(e=>e.id===`${kind}-${n}`))n++;const id=`${kind}-${n}`,token=history().record('新建'+label);
        try{overlay.putElements([{id,kind,name:label+n,...raw}]);}catch(e){history().discard(token);throw e;}
        touch();overlay.choose(id);view.regrip();inspect('e:'+id,true);status(`已新建${label}${n} · 可在属性里修改`);
      };
      if(['road','area','wall'].includes(kind)){studio.show('scene');status(`依次点击${label}的${kind==='area'?'各个角':'经过点'} · 双击或回车完成 · Esc 取消`);view.trace(p=>add({points:p}));}
      else place(`在模型上点一下，放置${label}`,at=>add({at,...(kind==='equipment'?{model}:kind==='text'?{text:'双击修改文字',at:[at[0],at[1],at[2]+4*overlay.state.unit]}:{})}));
    };
    $('deviceCancel').onclick=()=>$('deviceBox').close();
    $('iconUpload').onclick=()=>$('iconFile').click();
    $('iconFile').onchange=()=>{const f=$('iconFile').files[0];$('iconFile').value='';if(f)upload(f).catch(e=>status(e.message,true));};
    $('deviceColor').oninput=()=>{colour=$('deviceColor').value;};
    $('colorReset').onclick=()=>{colour=null;$('deviceColor').value=types[find(editing).type].color;};
    $('deviceSave').onclick=()=>{
      try{
        const d=find(editing),look={icon,color:colour,size:Number($('deviceSize').value)};
        const rows=($('wholeType').checked?overlay.state.devices.filter(x=>x.type===d.type):[d]).map(x=>({id:x.id,...look}));
        rows.find(x=>x.id===d.id).name=$('deviceName').value;
        change(rows,rows.length>1?`已修改 ${rows.length} 台${types[d.type].name}`:'已修改设备');$('deviceBox').close();
      }catch(e){status(e.message,true);}
    };
    $('deviceDelete').onclick=async()=>{const id=editing;$('deviceBox').close();if(await ask(`删除“${find(id).name}”？可以撤销。`)){history().record('删除设备');overlay.removeDevices([id]);touch();}};
    overlay.setCardActions((s,isDevice)=>{
      const list=[];
      if(isDevice){
        if(s.suggested)list.push(['确认位置',()=>change([{id:s.id,suggested:false}],'已确认位置')]);
        list.push(['改图标',()=>open(s.id)]);
      }
      if(!overlay.moving(s.id))list.push(['重新放置',()=>place(`在模型上点一下，移动“${s.name}”`,at=>api.move((isDevice?'d:':'s:')+s.id,at))]);
      return list;
    });
  }
  const api={
    refresh,open,giveIcon,
    markOf(id){const key=id.slice(2),s=id[0]==='d'?find(key):overlay.state.sensors.find(x=>x.id===key);return {...s,moving:overlay.moving(key)};},
    move(id,at){
      const key=id.slice(2);
      if(id[0]==='d')change([{id:key,at,suggested:false}],`已移动“${find(key).name}”`);
      else{history().record('移动传感器');overlay.put([{id:key,at}]);touch();status('已移动传感器 · 可撤销');}
    }
  };
  return api;
}
