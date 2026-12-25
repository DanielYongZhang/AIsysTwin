import {readTable,sheets,decode} from './points.mjs';
import {markdown} from './agent.mjs';

// Project folder: tree, search, preview and hand-over to the assistant.
const table={
  model:'nwd ifc aistwin',image:'png jpg jpeg gif webp bmp heic avif svg tif tiff',pdf:'pdf',office:'doc docx ppt pptx xls rtf odt pages numbers key',table:'csv tsv xlsx',
  text:'txt md json xml log yaml yml geojson js mjs ts py css sql ini srt vtt',web:'html htm',video:'mp4 mov m4v webm',audio:'mp3 m4a wav aac',cad:'dwg dxf rvt rfa nwc nwf dgn skp step stp'
};
const lookup=new Map(Object.entries(table).flatMap(([k,v])=>v.split(' ').map(e=>[e,k])));
export const extOf=name=>/\.([^.]+)$/.exec(name)?.[1].toLowerCase()??'';
export const kindOf=name=>lookup.get(extOf(name))??'other';
const badge={model:'◇',image:'图',pdf:'PDF',office:'文',table:'表',text:'文',web:'网',video:'▶',audio:'♪',cad:'CAD',other:'·'};
const office={doc:'W',docx:'W',rtf:'W',odt:'W',pages:'W',ppt:'P',pptx:'P',key:'P',xls:'X',numbers:'X'};
const mime={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',heic:'image/heic',avif:'image/avif',svg:'image/svg+xml',tif:'image/tiff',tiff:'image/tiff',
  mp4:'video/mp4',mov:'video/quicktime',m4v:'video/mp4',webm:'video/webm',mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav',aac:'audio/aac'};
// Formats that have to be converted first, with the shortest way to do it.
export const advice={
  dwg:'DWG 是 AutoCAD 图纸，暂不能预览。请在 CAD 里导出 PDF 放进这个文件夹，就能预览并按图建模。',dxf:'DXF 暂不能预览图形，可以加入对话，AI 能读到图层和文字。要按图建模请导出 PDF。',
  rvt:'RVT 是 Revit 私有格式，暂不能打开。请在 Revit 里“导出 → IFC”，再打开 IFC。',rfa:'RFA 是 Revit 族文件，暂不能打开。请在 Revit 里导出 IFC。',
  nwc:'NWC 是 Navisworks 缓存，暂不能打开。请在 Navisworks 里另存为 NWD。',nwf:'NWF 只保存引用，不含模型。请在 Navisworks 里另存为 NWD。',
  xls:'旧版 XLS 可以预览。要加入对话或导入点表，请先另存为 XLSX。',ppt:'旧版 PPT 可以预览。要加入对话，请先另存为 PPTX。'
};
const joins=item=>{const k=kindOf(item.name),e=extOf(item.name);return ['image','pdf','table','text','web','video'].includes(k)||['docx','pptx','doc','rtf','odt','dxf'].includes(e);};
export const sizeOf=n=>n<1024?n+' B':n<1<<20?Math.round(n/1024)+' KB':n<1<<30?(n/1048576).toFixed(1)+' MB':(n/1073741824).toFixed(2)+' GB';
const bytesOf=text=>{const s=atob(text),b=new Uint8Array(s.length);for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i);return b;};
const imageOf=async(blob)=>{const url=URL.createObjectURL(blob);try{const img=new Image();await new Promise((ok,no)=>{img.onload=ok;img.onerror=()=>no(Error('无法显示这张图片，文件可能已损坏'));img.src=url;});return {img,url};}catch(e){URL.revokeObjectURL(url);throw e;}};
async function repaint(blob,name,type='image/png'){
  const {img,url}=await imageOf(blob),w=img.naturalWidth||1200,h=img.naturalHeight||900,k=Math.min(1,3000/Math.max(w,h)),c=document.createElement('canvas');
  c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);
  return new File([await new Promise(r=>c.toBlob(r,type,.88))],name,{type});
}

export function mountFiles({$,native,send,status,studio,view,ai,pane,placePlan,addIcon,exportAs}){
  const dirs=new Map(),open=new Set(),picked=new Map();let root='',found=null,dragging=null,current=null,cleanup=[],sequence=0;
  const guard=f=>async(...a)=>{try{return await f(...a);}catch(e){status(e.message,true);}};
  const el=(tag,props={},parent)=>{const x=Object.assign(document.createElement(tag),props);parent?.append(x);return x;};

  // ---- reading -------------------------------------------------------------
  async function bytes(item,limit=60<<20){
    let out=null,at=0;
    for(;;){
      const r=await native('fileRead',{token:item.token,offset:at,length:4<<20});
      if(!out){if(r.size>limit)throw Error(`${item.name} 有 ${sizeOf(r.size)}，超过 ${sizeOf(limit)} 上限`);out=new Uint8Array(r.size);}
      const b=bytesOf(r.data);if(at+b.length>out.length)throw Error('文件正在被修改，请稍后重试');out.set(b,at);at+=b.length;
      if(at>=out.length)return out;if(!b.length)throw Error('文件读取中断');
      if(out.length>20<<20)status(`正在读取 ${item.name} · ${Math.round(at/out.length*100)}%`);
    }
  }
  const raw=async(item,limit)=>new File([await bytes(item,limit)],item.name,{type:mime[extOf(item.name)]??''});
  async function pages(item,list){
    const out=[];
    for(const i of list)out.push(new File([bytesOf(await native('pdfPage',{token:item.token,index:i,width:1900}))],`${item.name} 第${i+1}页.jpg`,{type:'image/jpeg'}));
    const text=await native('pdfText',{token:item.token,pages:list});
    return {pictures:out,text};
  }
  // Files in the form the assistant accepts.
  async function toFiles(item,{chosen,sheet}={}){
    const kind=kindOf(item.name),ext=extOf(item.name);
    if(advice[ext]&&ext!=='dxf')throw Error(advice[ext]);
    if(!joins(item))throw Error(`${item.name} 不能加入对话`);
    if(kind==='pdf'){
      const info=await native('pdfOpen',{token:item.token}),list=chosen?.length?chosen:[...Array(Math.min(4,info.count)).keys()],{pictures,text}=await pages(item,list);
      if(!chosen?.length&&info.count>4)status(`${item.name} 共 ${info.count} 页，已加入前 4 页。要选其他页，请先点开预览`);
      if(text.replace(/【第 \d+ 页】/g,'').trim())pictures.push(new File([text],`${item.name} 文字.txt`,{type:'text/plain'}));
      return pictures;
    }
    if(['svg','tif','tiff','heic'].includes(ext))return [await repaint(await raw(item),item.name.replace(/\.[^.]+$/,'')+'.png')];
    if(['doc','rtf','odt'].includes(ext))return [new File([await native('fileText',{token:item.token})],item.name+'.txt',{type:'text/plain'})];
    if(kind==='text'||kind==='web'||ext==='csv'||ext==='tsv')return [new File([decode(await bytes(item,16<<20))],item.name,{type:'text/plain'})];
    if(ext==='xlsx'&&sheet){const t=await readTable(await raw(item,16<<20),sheet);return [new File([[t.header,...t.rows].map(r=>r.map(c=>/[",\n]/.test(c)?`"${c.replace(/"/g,'""')}"`:c).join(',')).join('\n')],`${item.name} ${sheet}.csv`,{type:'text/plain'})];}
    return [await raw(item,kind==='video'?200<<20:ext==='docx'||ext==='pptx'||ext==='xlsx'?16<<20:32<<20)];
  }
  async function attach(items,options){
    const list=[];for(const item of items)list.push(...await toFiles(item,options));
    pane('right','assistant');const n=ai().attach(list);
    if(n)status(`已加入对话：${items.map(i=>i.name).join('、')}`);
    picked.clear();render();return list;
  }

  // ---- tree ----------------------------------------------------------------
  function line(parent,item,note=''){
    const kind=kindOf(item.name),ext=extOf(item.name),box=el('div',{className:`file k-${kind}${picked.has(item.token)?' picked':''}${current?.token===item.token?' active':''}`,draggable:joins(item)},parent);
    el('span',{className:'badge',textContent:office[ext]??badge[kind]},box);
    const name=el('button',{className:'fname',title:`${item.path??item.name}\n${sizeOf(item.size??0)}`},box);el('span',{textContent:item.name},name);if(note)el('small',{textContent:note},name);
    name.onclick=guard(async e=>{
      if(e.metaKey||e.ctrlKey){if(!joins(item))return status(`${item.name} 不能加入对话`,true);picked.has(item.token)?picked.delete(item.token):picked.set(item.token,item);return render();}
      if(kind==='model')return send('file',{token:item.token});
      if(kind==='web'){await native('fileOpen',{token:item.token});return status(`已在浏览器打开 ${item.name}`);}
      await preview(item);
    });
    if(joins(item)){const b=el('button',{className:'mini',textContent:'＋',title:'加入对话'},box);b.onclick=guard(()=>attach([item]));}
    if(ext==='aistwin'){const b=el('button',{className:'mini',textContent:'⇪',title:'导出为 IFC、NWD、RVT、GLB…'},box);b.onclick=()=>exportAs(item);}
    box.ondragstart=e=>{
      dragging=picked.has(item.token)?[...picked.values()]:[item];e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('text/plain',dragging.map(i=>i.name).join('\n'));
      $('aiPanel').classList.add('drop');pane('right','assistant');
    };
    box.ondragend=()=>{dragging=null;$('aiPanel').classList.remove('drop');};
  }
  function branch(parent,token){
    const d=dirs.get(token);if(!d){el('small',{textContent:'正在读取…'},parent);return;}
    for(const item of d.items){
      if(!item.folder){line(parent,item);continue;}
      const node=el('details',{open:open.has(item.token)},parent);el('summary',{textContent:item.name},node);
      const inner=el('div',{},node);if(open.has(item.token))branch(inner,item.token);
      node.ontoggle=()=>{
        if(node.open===open.has(item.token))return;
        if(node.open){open.add(item.token);send('list',{token:item.token});}else open.delete(item.token);
      };
    }
    if(!d.items.length)el('small',{textContent:'空文件夹'},parent);
    if(d.truncated)el('small',{textContent:'仅显示前 2,000 项，可用上方搜索'},parent);
  }
  function render(){
    const box=$('files'),top=box.scrollTop;box.replaceChildren();$('fileFind').hidden=!root;
    const bar=$('filePicked');bar.hidden=!picked.size;
    if(picked.size){bar.replaceChildren();const b=el('button',{className:'primary',textContent:`加入对话（${picked.size}）`},bar);b.onclick=guard(()=>attach([...picked.values()]));el('button',{textContent:'取消选择',onclick(){picked.clear();render();}},bar);}
    if(!root){el('small',{textContent:'尚未打开项目文件夹'},box);return;}
    if(found){
      if(!found.items.length)el('small',{textContent:'没有匹配的文件'},box);
      for(const i of found.items)line(box,i,i.path?.includes('/')?i.path.slice(0,i.path.lastIndexOf('/')):'');
      if(found.more)el('small',{textContent:'结果较多，请输入更具体的名称'},box);
    }else{el('b',{textContent:dirs.get('root')?.name??''},box);branch(box,'root');}
    box.scrollTop=top;
  }
  function folder({token,name,items,truncated,root:path}){
    if(token==='root'&&path!==root){
      root=path;dirs.clear();open.clear();picked.clear();found=null;$('fileFind').value='';closePreview();
      pane('left','explorer');$('explorer').querySelector('details:not(:first-child)').open=true;
    }
    dirs.set(token,{name,truncated,items:[...items].sort((a,b)=>Number(b.folder)-Number(a.folder))});render();
  }
  function reload(){if(!root)return;for(const t of ['root',...open])send('list',{token:t});if(found)find();}
  const find=guard(async()=>{
    const query=$('fileFind').value.trim(),mine=++sequence;if(!query){found=null;return render();}
    const r=await native('files',{query,limit:300});if(mine===sequence){found=r;render();}
  });
  let wait=0;$('fileFind').oninput=()=>{clearTimeout(wait);wait=setTimeout(find,200);};
  $('fileFind').onkeydown=e=>{if(e.key==='Escape'){$('fileFind').value='';find();}};
  // Rows dropped on the assistant. Files from Finder keep their own path in agent.mjs.
  $('aiPanel').addEventListener('drop',e=>{if(!dragging)return;e.preventDefault();e.stopPropagation();const list=dragging;dragging=null;$('aiPanel').classList.remove('drop');guard(attach)(list);},true);

  // ---- preview -------------------------------------------------------------
  function closePreview(){
    for(const f of cleanup.splice(0))f();
    current=null;$('fileTab').hidden=$('fileClose').hidden=true;$('fileBody').replaceChildren();$('fileBar').replaceChildren();
    if(studio.tab==='file')studio.show('scene');
  }
  $('fileClose').onclick=()=>{closePreview();render();};
  const zoomable=(item,box,apply)=>{
    let k=1;const set=v=>{k=Math.min(8,Math.max(.2,v));apply(k);label.textContent=Math.round(k*100)+'%';};
    const tools=el('div',{className:'row zoom'},item.bar);
    el('button',{textContent:'－',title:'缩小',onclick:()=>set(k/1.25)},tools);const label=el('button',{textContent:'100%',title:'适合窗口',onclick:()=>set(1)},tools);el('button',{textContent:'＋',title:'放大',onclick:()=>set(k*1.25)},tools);
    box.onwheel=e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();const r=box.getBoundingClientRect(),x=e.clientX-r.x,y=e.clientY-r.y,ox=(box.scrollLeft+x)/k,oy=(box.scrollTop+y)/k;set(k*Math.exp(-e.deltaY/200));box.scrollLeft=ox*k-x;box.scrollTop=oy*k-y;};
    return set;
  };
  const showers={
    async image(item,body){
      const {img,url}=await imageOf(await raw(item));cleanup.push(()=>URL.revokeObjectURL(url));
      const box=el('div',{className:'scroll'},body);img.className='picture';box.append(img);img.alt=item.name;
      zoomable(item,box,k=>{img.style.maxWidth=img.style.maxHeight=k===1?'':'none';img.style.width=k===1?'':fit()*k+'px';});
      const fit=()=>Math.min(img.naturalWidth||1200,box.clientWidth-32,(box.clientHeight-32)*(img.naturalWidth||4)/(img.naturalHeight||3));
      return `${img.naturalWidth} × ${img.naturalHeight}`;
    },
    async pdf(item,body){
      const info=await native('pdfOpen',{token:item.token}),box=el('div',{className:'scroll pdf'},body),chosen=item.pages=new Set();let width=1;
      const size=()=>{for(const p of box.children)p.style.width=Math.max(120,Math.min(980,box.clientWidth-40)*width)+'px';};
      const seen=new IntersectionObserver(list=>{for(const x of list)if(x.isIntersecting&&!x.target.dataset.ready){
        x.target.dataset.ready=1;const i=Number(x.target.dataset.index);
        native('pdfPage',{token:item.token,index:i,width:1500}).then(d=>{x.target.querySelector('img').src='data:image/jpeg;base64,'+d;}).catch(e=>{x.target.append(e.message);});
      }},{root:box,rootMargin:'600px'});
      info.sizes.forEach(([w,h],i)=>{
        const p=el('div',{className:'sheet'},box);p.dataset.index=i;const img=el('img',{alt:`第 ${i+1} 页`},p);img.style.aspectRatio=`${w}/${h}`;
        const tick=el('label',{className:'tick'},p),c=el('input',{type:'checkbox'},tick);tick.append(`第 ${i+1} 页`);
        c.onchange=()=>{if(c.checked&&chosen.size>=4){c.checked=false;return status('一次最多选 4 页',true);}c.checked?chosen.add(i):chosen.delete(i);p.classList.toggle('on',c.checked);item.note.textContent=chosen.size?`已选 ${chosen.size} 页`:`共 ${info.count} 页 · 勾选要用的页，不选则用前 ${Math.min(4,info.count)} 页`;};
        seen.observe(p);
      });
      size();const watch=new ResizeObserver(size);watch.observe(box);cleanup.push(()=>{seen.disconnect();watch.disconnect();});
      zoomable(item,box,k=>{width=k;size();});
      return `共 ${info.count} 页 · 勾选要用的页，不选则用前 ${Math.min(4,info.count)} 页`;
    },
    async office(item,body){
      const hole=el('div',{className:'hole',textContent:'正在打开预览…'},body);let last='';
      const place=()=>{
        const r=hole.getBoundingClientRect(),hide=!hole.isConnected||studio.tab!=='file'||document.querySelector('dialog[open]')||r.width<30,key=hide?'':[r.x,r.y,r.width,r.height].map(Math.round).join();
        if(key===last)return;last=key;native('look',hide?{}:{token:item.token,x:r.x,y:r.y,w:r.width,h:r.height}).catch(e=>{hole.textContent=e.message;});
      };
      const size=new ResizeObserver(place),dialogs=new MutationObserver(place);size.observe(hole);addEventListener('resize',place);
      for(const d of document.querySelectorAll('dialog'))dialogs.observe(d,{attributes:true,attributeFilter:['open']});
      item.shown=place;place();cleanup.push(()=>{size.disconnect();dialogs.disconnect();removeEventListener('resize',place);native('look',{close:true}).catch(()=>{});});
      return advice[extOf(item.name)]??'只读预览';
    },
    async table(item,body){
      const file=await raw(item,16<<20),names=await sheets(file),tabs=el('div',{className:'row wrap sheets'},body),box=el('div',{className:'scroll'},body);tabs.hidden=names.length<2;
      const paint=async name=>{
        item.sheet=name;for(const b of tabs.children)b.classList.toggle('active',b.textContent===name);
        const t=await readTable(file,name),grid=el('table');box.replaceChildren(grid);
        const add=(cells,tag)=>{const tr=el('tr',{},grid);for(const c of cells.slice(0,60))el(tag,{textContent:c},tr);};
        add(t.header,'th');for(const r of t.rows.slice(0,500))add(r,'td');
        item.info=item.note.textContent=`${t.total} 行 · ${t.header.length} 列${t.total>500?' · 预览前 500 行':''}`;
      };
      for(const n of names)el('button',{textContent:n,onclick:guard(()=>paint(n))},tabs);
      await paint(names[0]);return item.info;
    },
    async text(item,body){
      const text=decode(await bytes(item,16<<20)),box=el('div',{className:'scroll'},body),ext=extOf(item.name),part=text.slice(0,200000);
      if(ext==='md'){const m=el('div',{className:'bubble doc'},box);markdown(m,part);}
      else{let show=part;if(/^(json|geojson)$/.test(ext)&&text.length<200000)try{show=JSON.stringify(JSON.parse(text),null,2);}catch{}el('pre',{textContent:show},box);}
      return `${text.split('\n').length} 行${text.length>200000?' · 预览前 20 万字':''}`;
    },
    async video(item,body){return media('video',item,body);},async audio(item,body){return media('audio',item,body);},
    async cad(item,body){el('p',{className:'cannot',textContent:advice[extOf(item.name)]??`暂不能预览 ${extOf(item.name).toUpperCase()}。三维模型请转为 IFC，图纸请导出 PDF。`},body);return '';},
    async other(item,body){el('p',{className:'cannot',textContent:'暂不支持预览这种文件。可以在访达中显示，用对应的软件打开。'},body);return '';}
  };
  async function media(tag,item,body){
    const url=URL.createObjectURL(await raw(item,300<<20)),m=el(tag,{controls:true,src:url},body);cleanup.push(()=>{m.pause();m.removeAttribute('src');URL.revokeObjectURL(url);});
    await new Promise((ok,no)=>{m.onloadedmetadata=ok;m.onerror=()=>no(Error('无法播放这个文件，编码不受支持'));});
    return Number.isFinite(m.duration)?`${Math.round(m.duration)} 秒`:'';
  }
  async function firstPicture(item){
    if(kindOf(item.name)==='pdf')return (await pages(item,[[...item.pages??[]][0]??0])).pictures[0];
    return (await toFiles(item))[0];
  }
  async function preview(item){
    closePreview();current=item={...item};const kind=kindOf(item.name),bar=item.bar=el('div',{className:'row wrap'},$('fileBar')),body=el('div',{className:'view'},$('fileBody'));
    $('fileTab').hidden=$('fileClose').hidden=false;$('fileTab').textContent=item.name;$('fileTab').title=item.path??item.name;studio.show('file');render();
    const acts=el('div',{className:'row wrap acts'},bar),act=(text,f,primary)=>{const b=el('button',{textContent:text,className:primary?'primary':''},acts);b.onclick=guard(async()=>{b.disabled=true;try{await f();}finally{b.disabled=false;}});};
    const use=()=>({chosen:[...item.pages??[]].sort((a,b)=>a-b),sheet:item.sheet});
    if(joins(item))act('加入对话',()=>attach([item],use()),true);
    if(kind==='image'||kind==='pdf'){
      act('按这张图生成模型',async()=>{await attach([item],use());ai().propose('按这张图生成厂区三维模型。图中总长是 ___ 米。');status('请把实际长度填进输入框，再按回车发送');});
      act('作为底图放进模型',async()=>placePlan(await firstPicture(item)));
    }
    if(kind==='image')act('用作设备图标',async()=>addIcon(await firstPicture(item)));
    if(kind==='table')act('导入为设备点表',async()=>{await attach([item],use());ai().propose('把这个表导入为设备和测点，按名称匹配到模型里的构件。找不到或有多个候选的，列出来让我确认。');});
    if(kind!=='cad'&&kind!=='other')act('用默认软件打开',()=>native('fileOpen',{token:item.token}));
    act('在访达中显示',()=>native('fileReveal',{token:item.token}));
    const note=item.note=el('small',{textContent:'正在读取…'},bar);
    try{const text=await showers[kind](item,body);if(current===item)note.textContent=[sizeOf(item.size??0),text].filter(Boolean).join(' · ');}
    catch(e){if(current===item){note.textContent=sizeOf(item.size??0);body.replaceChildren();el('p',{className:'cannot',textContent:e.message},body);}}
  }
  render();
  return {
    folder,reload,preview,close:closePreview,attach,get current(){return current;},get root(){return root;},shown:()=>current?.shown?.(),
    // For the assistant: names only until the user allows the contents.
    async search(query){const r=await native('files',{query:query??'',limit:200});if(!r.open)throw Error('还没有打开项目文件夹，请用户点“打开文件夹”');return r;},
    async item(path){
      const r=await native('files',{query:path,limit:200}),exact=r.items?.find(i=>i.path===path)??(r.items?.filter(i=>i.name===path).length===1?r.items.find(i=>i.name===path):null);
      if(!r.open)throw Error('还没有打开项目文件夹，请用户点“打开文件夹”');
      if(!exact)throw Error(`没有找到 ${path}，请用 list_files 返回的 path`);return exact;
    },
    toFiles,kindOf,pageCount:async item=>(await native('pdfOpen',{token:item.token})).count
  };
}
