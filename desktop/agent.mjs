import {prepareFiles,fileKind} from '../file-content.mjs';
import {readTable} from './points.mjs';
import {labels} from './tools.mjs';

const recall={get(k){try{return localStorage.getItem(k);}catch{return null;}},set(k,v){try{localStorage.setItem(k,v);}catch{}}};
const preferred=['claude-sonnet-5.6','claude-sonnet-5.5','gpt-6.3-astra','claude-opus-5.6'];

// Enter that confirms an IME candidate must not send. WebKit ends composition before keydown.
export function sends(e,composedAt=0,now=Date.now()){
  return e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229&&now-composedAt>60;
}
// Small, safe Markdown subset built from text nodes only.
export function markdown(root,text){
  const dom=root.ownerDocument;root.replaceChildren();
  const inline=(el,s)=>{
    for(const bit of s.split(/(\*\*[^*]+\*\*|`[^`]+`)/)){
      if(!bit)continue;
      const tag=bit.startsWith('**')&&bit.length>4?'b':bit.startsWith('`')&&bit.length>2?'code':null;
      if(tag){const x=dom.createElement(tag);x.textContent=bit.slice(tag==='b'?2:1,tag==='b'?-2:-1);el.append(x);}
      else el.append(bit);
    }
  };
  let list=null,code=null,grid=null;
  for(const line of text.split('\n')){
    if(/^```/.test(line)){if(code)code=null;else{code=dom.createElement('pre');root.append(code);list=null;}continue;}
    if(code){code.append(line+'\n');continue;}
    if(/^\s*\|.*\|\s*$/.test(line)){
      const cells=line.trim().slice(1,-1).split('|').map(s=>s.trim());
      if(cells.every(c=>/^:?-+:?$/.test(c)))continue;
      const head=!grid;
      if(head){grid=dom.createElement('table');root.append(grid);list=null;}
      const tr=dom.createElement('tr');for(const c of cells){const td=dom.createElement(head?'th':'td');inline(td,c);tr.append(td);}grid.append(tr);continue;
    }
    grid=null;
    const item=/^\s*(?:[-*]|\d+[.)])\s+(.*)/.exec(line),head=/^#{1,4}\s+(.*)/.exec(line);
    if(item){
      const kind=/^\s*\d/.test(line)?'ol':'ul';
      if(list?.dataset.kind!==kind){list=dom.createElement(kind);list.dataset.kind=kind;root.append(list);}
      const li=dom.createElement('li');inline(li,item[1]);list.append(li);
    }else if(!line.trim())list=null;
    else{list=null;const p=dom.createElement(head?'h3':'p');inline(p,head?head[1]:line);root.append(p);}
  }
}

export function mountAgent(root,{send,status,runner,context,local,cardActions,changed,native}){
  const dom=root.ownerDocument;
  const add=(tag,props={},parent=root)=>{const el=Object.assign(dom.createElement(tag),props);parent.append(el);return el;};
  const bar=add('div',{className:'chatbar'});
  const model=add('select',{title:'大模型',disabled:true},bar);add('option',{textContent:'正在连接 Copilot…',value:''},model);
  const mode=add('select',{title:'工作模式'},bar);
  for(const [value,textContent] of [['auto','自动'],['ask','只读问答']])add('option',{value,textContent},mode);
  const fresh=add('button',{textContent:'新对话',type:'button'},bar);
  const login=add('button',{textContent:'登录 GitHub Copilot',type:'button',className:'primary wide',hidden:true});
  const log=add('div',{id:'transcript'});
  const composer=add('div',{className:'composer'});
  const consent=add('div',{className:'consent',hidden:true},composer);
  const chips=add('div',{className:'chips'},composer);
  const words=add('textarea',{rows:3,maxLength:12000,placeholder:'描述你想开发什么，回车发送'},composer);
  words.setAttribute('aria-label','开发需求');
  const tools=add('div',{className:'row'},composer);
  const picker=add('input',{type:'file',multiple:true,hidden:true},tools);
  const attach=add('button',{textContent:'＋',title:'添加图片、视频、Excel、Word 等文件',type:'button',className:'round'},tools);
  add('small',{className:'fill',textContent:'回车发送 · Shift+回车换行'},tools);
  const go=add('button',{textContent:'↑',title:'发送（回车）',type:'button',className:'round send'},tools);
  go.setAttribute('aria-label','发送');

  let models=[],job=null,sequence=0,files=[],tables=[],messages=[],composed=0,skipSelection=false,failed=0;
  const info=()=>models.find(m=>m.id===model.value);

  const thumbs=new WeakMap();
  function paintChips(){
    chips.replaceChildren();
    const c=context();
    const chip=(text,title,remove)=>{
      const el=add('span',{className:'chip',title:title||text},chips);add('span',{textContent:text},el);
      if(remove){const x=add('button',{textContent:'×',type:'button',title:'移除'},el);x.onclick=remove;}
    };
    if(c.model)chip('◇ '+c.model,'AI 可以查询和操作这个已打开的模型');
    if(c.selection&&!skipSelection)chip('◎ '+c.selection,'AI 会把“这里”理解为此处',()=>{skipSelection=true;paintChips();});
    if(c.app)chip('▣ '+c.app,'AI 可以继续修改这个应用');
    for(const f of files){
      chip(f.name,f.name,()=>{files=files.filter(x=>x!==f);paintChips();buttons();});
      if(/^image\/(png|jpe?g|webp|gif)$/.test(f.type)){if(!thumbs.has(f))thumbs.set(f,URL.createObjectURL(f));const i=dom.createElement('img');i.src=thumbs.get(f);i.alt='';chips.lastChild.prepend(i);}
    }
  }
  function buttons(){
    const running=job?.kind==='run';
    go.textContent=running?'■':'↑';go.title=running?'停止':'发送（回车）';go.classList.toggle('stop',running);
    go.disabled=!running&&!words.value.trim()&&!files.length;
    model.disabled=!!job||!models.length;mode.disabled=fresh.disabled=!!job;
  }
  const bottom=()=>{log.scrollTop=log.scrollHeight;};
  function empty(){
    if(messages.length||log.childElementCount)return;
    const box=add('div',{className:'hello'},log);
    add('b',{textContent:'今天想创造什么？'},box);
    for(const text of ['给选中的位置加一个温度传感器，用模拟数据，超过 80℃ 变红','我没有 BIM：主厂房长 120 米、宽 60 米、高 30 米，东侧一条 8 米宽的路，西侧两个储罐，请生成厂区模型','这个模型里有哪些主要设备系统？']){
      const b=add('button',{textContent:text,type:'button'},box);b.onclick=()=>{words.value=text;words.focus();buttons();};
    }
  }
  function drawUser(m){
    const el=add('div',{className:'bubble me'},log);add('div',{textContent:m.text},el);
    if(m.files?.length)add('small',{textContent:m.files.join('　')},el);
    return el;
  }
  function drawCard(card,parent){
    const el=add('div',{className:'card'},parent);
    const icon={app:'▣',file:'📄',publish:'🌐',note:'🔌',scene:'◇'}[card.kind]||'◇';
    if(card.thumb&&/^data:image\/jpeg;base64,/.test(card.thumb))add('img',{src:card.thumb,alt:card.title},el);
    else add('div',{className:'icon',textContent:card.kind==='file'?({docx:'W',csv:'表',html:'网'}[card.format]||'文'):icon},el);
    const body=add('div',{className:'cardbody'},el);
    add('b',{textContent:card.title},body);if(card.note)add('small',{textContent:card.note},body);
    if(card.secret)add('small',{textContent:card.secret,className:'secret'},body);
    const row=add('div',{className:'row wrap'},body);
    for(const [text,action] of cardActions(card)){
      const b=add('button',{textContent:text,type:'button'},row);
      b.onclick=async()=>{
        try{const label=await action();if(label){b.textContent=label;b.disabled=true;card.done=true;}}
        catch(error){status(error.message,true);}
      };
    }
    const img=el.querySelector?.('img');if(img)img.onclick=()=>row.querySelector('button')?.click();
    return el;
  }
  function drawReply(m,live=false){
    const el=add('div',{className:'bubble ai'},log);
    const steps=add('div',{className:'steps'},el),body=add('div',{className:'text'},el),cards=add('div',{className:'cards'},el);
    if(m.text)markdown(body,m.text);
    if(!live&&m.steps?.length)add('small',{textContent:m.steps.map(s=>(s.ok===false?'✗ ':'✓ ')+s.text).join('　')},steps);
    for(const card of m.cards??[])drawCard(card,cards);
    return {el,steps,body,cards};
  }
  function redraw(){
    log.replaceChildren();
    for(const m of messages)m.role==='user'?drawUser(m):drawReply(m);
    empty();bottom();
  }
  // Earlier turns as compact text; large sources are read again through tools.
  function historyText(){
    return messages.slice(-12).map(m=>m.role==='user'?`用户：${m.text.slice(0,2000)}${m.files?.length?`（附件：${m.files.join('、')}）`:''}`:
      `助手：${(m.text||'').slice(0,2000)}${m.cards?.length?`\n[已完成：${m.cards.map(c=>c.title+(c.undone?'（已撤销）':'')).join('；')}]`:''}`).join('\n');
  }
  function agree(){
    if(recall.get('aisystwin-consent')==='1')return true;
    consent.replaceChildren();consent.hidden=false;
    add('div',{textContent:'为了操作你的模型，AI 会把需求、附件、查到的构件名称与属性、三维和应用截图发送给 GitHub Copilot，可能消耗账号额度。AI 可以按名称查找你打开的项目文件夹，读取其中的文件内容前会再问你。模型原件不会上传。'},consent);
    const row=add('div',{className:'row'},consent);
    const yes=add('button',{textContent:'同意并发送',type:'button',className:'primary'},row),no=add('button',{textContent:'取消',type:'button'},row);
    yes.onclick=()=>{recall.set('aisystwin-consent','1');agreed=true;consent.hidden=true;submit();};
    no.onclick=()=>{consent.hidden=true;};
    return false;
  }
  let agreed=false;

  async function submit(){
    const text=words.value.trim();
    if(!text&&!files.length)return;
    if(job){if(job.kind!=='run')job.pending=true;return;}
    if(!files.length&&local(text)){messages.push({role:'user',text},{role:'ai',text:'已在本机执行，未使用 AI。'});words.value='';redraw();buttons();return;}
    if(!models.length){status('Copilot 尚未连接',true);if(login.hidden)connect();return;}
    if(!agreed&&!agree())return;
    const sent=files,question={role:'user',text:text||'请根据附件完成开发',files:sent.map(f=>f.name)},earlier=historyText();
    const current=job={id:`run-${Date.now()}-${++sequence}`,kind:'run',question,sent,raw:'',done:'',reply:{role:'ai',text:'',steps:[],cards:[]}};
    if(!messages.length)log.replaceChildren();
    drawUser(question);messages.push(question);
    words.value='';files=[];paintChips();buttons();
    current.ui=drawReply(current.reply,true);
    current.wait=add('div',{className:'step busy',textContent:sent.length?'正在读取附件…':'正在思考…'},current.ui.steps);
    bottom();
    try{
      const {payload,images}=await prepare(question.text,sent,earlier);
      if(job!==current)return;
      if(current.stopped)return finish('已停止');
      send('ai:run',{requestId:current.id,model:model.value,mode:mode.value,text:payload,images,allowImages:true});
    }catch(error){finish(null,error.message);}
  }
  // PDF pages become pictures plus their text, so drawings can be read and used as an underlay.
  const base64=async file=>{const b=new Uint8Array(await file.arrayBuffer());let s='';for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode(...b.subarray(i,i+32768));return btoa(s);};
  async function expand(list){
    const out=[];
    for(const f of list){
      if(!/\.pdf$/i.test(f.name)){out.push(f);continue;}
      if(f.size>60<<20)throw Error(`${f.name} 超过 60 MB`);
      const pdf=await native('pdf',{data:await base64(f)}),bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
      pdf.pages.forEach((p,i)=>out.push(new File([bytes(p)],`${f.name} 第${i+1}页.jpg`,{type:'image/jpeg'})));
      if(pdf.text.trim())out.push(new File([`共 ${pdf.count} 页${pdf.count>4?'，仅前 4 页有图像':''}\n${pdf.text}`],`${f.name} 文字.txt`,{type:'text/plain'}));
      if(!pdf.pages.length)throw Error(`${f.name} 没有可读取的页面`);
    }
    return out;
  }
  // Pictures stay available by name for the rest of the conversation.
  const album=new Map();
  async function picture(name){
    const key=[...album.keys()].find(k=>k===name)??[...album.keys()].find(k=>k.includes(name)||name.includes(k))??(album.size===1?[...album.keys()][0]:null);
    if(!key)throw Error(`没有找到图片 ${name}，可用：${[...album.keys()].join('、')||'无'}`);
    const url=URL.createObjectURL(album.get(key));
    try{
      const img=new Image();await new Promise((ok,no)=>{img.onload=ok;img.onerror=()=>no(Error('无法读取图片'));img.src=url;});
      const k=Math.min(1,2000/Math.max(img.naturalWidth,img.naturalHeight)),c=dom.createElement('canvas');c.width=Math.round(img.naturalWidth*k);c.height=Math.round(img.naturalHeight*k);
      const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);return {data:c.toDataURL('image/jpeg',.82),width:c.width,height:c.height};
    }finally{URL.revokeObjectURL(url);}
  }
  // The assistant lists what it understood; the user accepts or answers in words.
  let answering=null;
  function choose({title,items=[],question}){
    const current=job;if(!current?.ui)return Promise.resolve({accepted:false,comment:''});
    current.wait?.remove();
    return new Promise(resolve=>{
      const box=add('div',{className:'choice'},current.ui.el);add('b',{textContent:title||'请确认'},box);
      const ul=add('ul',{},box);for(const i of items){const li=add('li',{className:i.assumed?'guess':''},ul);add('b',{textContent:i.name},li);li.append(` ${i.detail}${i.assumed?'（推测）':''}`);}
      if(question)add('small',{textContent:question},box);
      const input=add('textarea',{rows:2,placeholder:'可补充或更正，例如：主厂房实际长 120 米'},box),row=add('div',{className:'row'},box);
      const done=accepted=>{answering=null;const comment=input.value.trim();for(const e of [input,...row.children])e.disabled=true;row.replaceChildren();add('small',{textContent:accepted?'✓ 已确认'+(comment?'：'+comment:''):'已要求修改'+(comment?'：'+comment:'')},row);input.remove();resolve({accepted,comment});};
      const yes=add('button',{textContent:'确认，开始生成',type:'button',className:'primary'},row),no=add('button',{textContent:'按意见修改',type:'button'},row);
      yes.onclick=()=>done(true);no.onclick=()=>input.value.trim()?done(false):(input.focus(),status('请先写下要修改的地方',true));
      input.onkeydown=e=>{if(sends(e,0)){e.preventDefault();done(true);}};
      answering=()=>{box.remove();answering=null;resolve({accepted:false,comment:'用户已停止'});};bottom();
    });
  }
  // Contents of a project file go to the model only after the user agrees.
  const allowed=new Set();let allowAll=false;
  function permit(name){
    if(allowAll||allowed.has(name))return Promise.resolve(true);
    const current=job;if(!current?.ui)return Promise.resolve(false);
    current.wait?.remove();
    return new Promise(resolve=>{
      const box=add('div',{className:'choice'},current.ui.el);add('b',{textContent:`允许 AI 读取“${name}”吗？`},box);add('small',{textContent:'内容会发送给 GitHub Copilot。'},box);
      const row=add('div',{className:'row wrap'},box),done=(ok,text)=>{answering=null;box.remove();add('div',{className:'step '+(ok?'ok':'bad'),textContent:`${text} · ${name}`},current.ui.steps);if(ok)allowed.add(name);resolve(ok);};
      add('button',{textContent:'允许',type:'button',className:'primary'},row).onclick=()=>done(true,'已允许读取');
      add('button',{textContent:'本次对话都允许',type:'button'},row).onclick=()=>{allowAll=true;done(true,'本次对话都允许读取');};
      add('button',{textContent:'不允许',type:'button'},row).onclick=()=>done(false,'未允许读取');
      answering=()=>{box.remove();answering=null;resolve(false);};bottom();
    });
  }
  async function prepare(request,given,earlier){
    const sent=await expand(given);for(const f of sent)if(fileKind(f)==='image')album.set(f.name,f);
    const sheets=sent.filter(f=>/\.(csv|tsv|xlsx)$/i.test(f.name)),others=sent.filter(f=>!sheets.includes(f));
    for(const f of sheets){const t=await readTable(f);tables=[...tables.filter(x=>x.name!==t.name),t].slice(-6);}
    const items=others.map(file=>({file,path:file.name,kind:fileKind(file),url:URL.createObjectURL(file)}));
    let batch={files:[],images:[]};
    try{if(items.length)batch=await prepareFiles({items},{vision:!!info()?.vision},false);}
    finally{for(const i of items)URL.revokeObjectURL(i.url);}
    const missing=batch.files.find(f=>!f.text&&!/^(图片 |视频抽帧)/.test(f.detail));
    if(missing)throw Error(`${missing.name}：${missing.detail}。请移除或转换后重试。`);
    const parts=[];
    if(earlier)parts.push('【之前的对话】\n'+earlier);
    if(sheets.length)parts.push('【附加的表格】'+sheets.map(f=>{const t=tables.find(t=>t.name===f.name);return `${t.name}，${t.total} 行，表头：${t.header.join(' | ')}`;}).join('\n')+'\n用 read_table 或 import_sensor_table 处理。');
    if(batch.files.length)parts.push('【附件资料】\n'+batch.files.map(f=>`${f.name}（${f.detail}）\n${f.text??''}`).join('\n\n'));
    const c=context();
    if(album.size)parts.push('【可作底图的图片】'+[...album.keys()].join('、'));
    parts.push(`【当前状态】模型：${c.model||'未打开（没有 BIM 时可用 create_model 新建）'}；自建元素：${c.elements} 个；选中：${c.selection&&!skipSelection?c.selection:'无（不要使用选中对象）'}；应用：${c.app||'无'}；传感器：${c.sensors} 个`);
    parts.push('【用户需求】\n'+request);
    return {payload:parts.join('\n\n'),images:batch.images};
  }
  function finish(text,error){
    const current=job;if(!current)return;
    job=null;current.wait?.remove();
    const m=current.reply;
    if(text!==null&&text!==undefined)m.text=text||m.text;
    if(error){
      m.text=(m.text?m.text+'\n\n':'')+`**没有完成：**${error}`;
    }
    m.text||=m.cards.length?'已完成。':'没有收到回复。';
    markdown(current.ui.body,m.text);
    if(error||current.stopped){
      const retry=add('button',{textContent:'重试',type:'button'},current.ui.el);
      retry.onclick=()=>{if(job)return;words.value=current.question.text;files=current.sent;paintChips();submit();};
    }
    messages.push(m);if(messages.length>80)messages=messages.slice(-80);
    skipSelection=false;paintChips();buttons();bottom();changed();
    status(error?`AI 未完成：${error}`:'AI 已完成',!!error);
  }
  async function useTool(current,{callId,name,args}){
    const step={text:labels[name]||name};
    const hint=args?.query||args?.path||args?.title||args?.sensors?.[0]?.name||'';
    if(hint)step.text+=` “${String(hint).slice(0,24)}”`;
    current.reply.steps.push(step);
    current.wait?.remove();
    const line=add('div',{className:'step busy',textContent:step.text},current.ui.steps);bottom();
    let reply;
    try{
      const {result,image,card}=await runner.run(name,args);
      reply={result,...(image?{image}:{})};
      if(card&&job===current){
        const old=card.merge?current.reply.cards.findIndex(c=>c.merge===card.merge):-1;
        if(old>=0){current.reply.cards[old]=card;current.ui.cards.children[old].replaceWith(drawCard(card,current.ui.cards));}
        else{current.reply.cards.push(card);drawCard(card,current.ui.cards);}
        changed();
      }
      line.className='step ok';
    }catch(error){step.ok=false;reply={error:String(error.message||error).slice(0,1000)};line.className='step bad';line.title=reply.error;line.textContent+=` · ${reply.error.slice(0,60)}`;}
    if(job!==current)return;
    send('ai:tool',{requestId:current.id,callId,...reply});
    current.wait?.remove();
    current.wait=add('div',{className:'step busy',textContent:'正在思考…'},current.ui.steps);bottom();
  }
  function connect(action='ai:catalog'){
    if(job)return;
    job={id:`c-${Date.now()}-${++sequence}`,kind:action};buttons();
    status(action==='ai:login'?'请在浏览器完成 GitHub 授权…':'正在连接 Copilot…');
    send(action,{requestId:job.id});
  }
  function receive(msg){
    const current=job;
    if(!current||msg?.requestId!==current.id)return;
    if(current.kind!=='run'){
      if(msg.type==='closed'){job=null;buttons();if(current.pending)submit();return;}
      if(msg.type==='catalog'){
        models=msg.signedIn&&Array.isArray(msg.models)?msg.models:[];login.hidden=!!msg.signedIn;
        model.replaceChildren();
        for(const m of models)add('option',{value:m.id,textContent:m.name+(m.vision?' · 视觉':'')},model);
        if(models.length){
          const saved=recall.get('aisystwin-model');
          model.value=[saved,...preferred].find(id=>models.some(m=>m.id===id))??(models.find(m=>m.vision)??models[0]).id;
          status('Copilot 已连接');
        }else{add('option',{textContent:msg.signedIn?'账号暂无可用模型':'未登录 Copilot',value:''},model);status(msg.signedIn?'账号暂无可用模型':'请登录 GitHub Copilot',true);}
      }else if(msg.type==='error'){
        model.replaceChildren();add('option',{textContent:'连接失败，点下方按钮重试',value:''},model);
        login.hidden=false;login.textContent=/登录/.test(msg.text)?'登录 GitHub Copilot':'重新连接';status(msg.text,true);
      }
      return;
    }
    if(msg.type==='delta'){
      current.wait?.remove();current.raw+=msg.text;
      if(!current.timer)current.timer=setTimeout(()=>{current.timer=0;if(job===current){markdown(current.ui.body,[current.done,current.raw].filter(Boolean).join('\n\n'));bottom();}},60);
    }else if(msg.type==='message'){if(msg.text)current.done=[current.done,msg.text].filter(Boolean).join('\n\n');current.raw='';}
    else if(msg.type==='tool')useTool(current,msg);
    else if(msg.type==='done'){current.stopped||=msg.stopped;current.final=msg;}
    else if(msg.type==='error')current.error=msg.text;
    // Wait for the helper to exit so that the next request can start at once.
    else if(msg.type==='closed')finish(current.error?current.done:current.final?.text||current.done||(current.stopped?'已停止。':''),current.error);
  }
  go.onclick=()=>{
    if(job?.kind!=='run')return submit();
    if(job.stopped)return;
    job.stopped=true;answering?.();send('ai:stop',{requestId:job.id});status('正在停止…');
  };
  words.oninput=buttons;
  words.addEventListener('compositionend',()=>{composed=Date.now();});
  words.onkeydown=e=>{if(sends(e,composed)){e.preventDefault();if(job?.kind==='run')status('AI 正在工作，可先点 ■ 停止',true);else submit();}};
  const take=list=>{
    const before=files.length;files=[...files,...list];
    if(files.length>6){files=files.slice(0,6);status('一次最多 6 个附件，多出的没有加入',true);}
    paintChips();buttons();return files.length===before+list.length?list.length:0;
  };
  attach.onclick=()=>picker.click();
  picker.onchange=()=>{take(picker.files);picker.value='';};
  words.onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();take(e.clipboardData.files);}};
  root.ondragover=e=>{e.preventDefault();root.classList.add('drop');};root.ondragleave=e=>{if(!root.contains(e.relatedTarget))root.classList.remove('drop');};
  root.ondrop=e=>{e.preventDefault();root.classList.remove('drop');take(e.dataTransfer.files);};
  model.onchange=()=>recall.set('aisystwin-model',model.value);
  login.onclick=()=>connect(login.textContent==='重新连接'?'ai:catalog':'ai:login');
  fresh.onclick=()=>{messages=[];tables=[];album.clear();files=[];allowed.clear();allowAll=false;redraw();paintChips();buttons();changed();words.focus();};
  paintChips();buttons();empty();
  return {
    receive,connect,refresh:paintChips,
    selected(){skipSelection=false;paintChips();},
    tables:()=>tables,picture,choose,permit,attach:take,
    keep(f){album.set(f.name,f);},addTable(t){tables=[...tables.filter(x=>x.name!==t.name),t].slice(-6);},get attached(){return files.map(f=>f.name);},
    propose(text){words.value=text;buttons();words.focus();},
    export:()=>messages.map(m=>({...m,cards:m.cards?.map(({secret,undo,...c})=>c)})),
    load(list){
      messages=(Array.isArray(list)?list:[]).slice(-80).filter(m=>m&&['user','ai'].includes(m.role)&&typeof m.text==='string');
      redraw();paintChips();
    },
    get busy(){return job?.kind==='run';},get connecting(){return !!job&&job.kind!=='run';},
    // Used by the acceptance driver through the same path as a person typing.
    type(text,list=[]){agreed=true;take(list);words.value=text;buttons();return submit();},
    last:()=>messages.at(-1),model:id=>{model.value=id;}
  };
}
