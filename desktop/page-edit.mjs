// Direct editing of generated pages. Edits are stored as rules beside the source, so they survive
// re-rendering by the page's own script and never require parsing that script.
export const validRules=raw=>({
  texts:(Array.isArray(raw?.texts)?raw.texts:[]).filter(t=>typeof t?.from==='string'&&t.from&&typeof t.to==='string'&&t.to.length<=400).slice(0,400).map(t=>({from:t.from.slice(0,400),to:t.to})),
  blocks:(Array.isArray(raw?.blocks)?raw.blocks:[]).filter(b=>typeof b?.path==='string'&&b.path.length<600&&b.css&&typeof b.css==='object').slice(0,300).map(b=>({path:b.path,head:String(b.head??'').slice(0,40),css:styles(b.css)})),
  notes:(Array.isArray(raw?.notes)?raw.notes:[]).filter(n=>typeof n?.path==='string'&&typeof n.text==='string').slice(0,60).map(n=>({id:String(n.id).replace(/\W/g,'').slice(0,20),path:n.path.slice(0,600),head:String(n.head??'').slice(0,40),text:n.text.slice(0,600)}))
});
const allowed=['display','order','flex-direction','grid-template-columns','flex','width','max-width','font-size','color','background-color'];
function styles(css){const out={};for(const [k,v] of Object.entries(css))if(allowed.includes(k)&&/^[\w\s.,%#()-]{1,300}$/.test(String(v)))out[k]=String(v);return out;}
export function addText(rules,from,to){
  const texts=rules.texts.filter(t=>t.from!==from);if(to!==from)texts.push({from,to});return {...rules,texts};
}
export function addBlocks(rules,list){
  const blocks=[...rules.blocks];
  for(const b of list){const i=blocks.findIndex(x=>x.path===b.path&&x.head===b.head),css={...(i<0?{}:blocks[i].css),...b.css};if(i<0)blocks.push({path:b.path,head:b.head,css});else blocks[i]={...blocks[i],css};}
  return validRules({...rules,blocks});
}
// Runs inside the sandbox; serialised, so it must be self-contained.
export function pageEditor(post,start){
  let rules=start,editing=false,chosen=null,ui=null,field=null;
  const made=new WeakMap(),tidy=s=>s.replace(/\s+/g,' ').trim(),own=e=>!!e?.closest?.('[data-twin-ui]');
  const pathOf=e=>{const out=[];for(;e&&e!==document.body;e=e.parentElement){if(e.id&&document.querySelectorAll('#'+CSS.escape(e.id)).length===1){out.unshift('#'+CSS.escape(e.id));return out.join('>');}const same=[...e.parentElement.children].filter(x=>x.tagName===e.tagName);out.unshift(e.tagName.toLowerCase()+':nth-of-type('+(same.indexOf(e)+1)+')');}return ['body',...out].join('>');};
  const headOf=e=>tidy((e.querySelector('h1,h2,h3,h4,h5,summary,legend,b,strong')||e).textContent||'').replace(/[\d.,:%-]+/g,'').slice(0,40);
  const sheet=document.createElement('style');sheet.setAttribute('data-twin-ui','');
  function apply(){
    if(!document.body)return;
    if(!sheet.isConnected)document.head.append(sheet);
    const texts=new Map(rules.texts.map(t=>[t.from,t.to]));
    const walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    for(let n;(n=walk.nextNode());){
      if(/^(SCRIPT|STYLE|TEXTAREA)$/.test(n.parentElement?.tagName)||own(n.parentElement))continue;
      const now=tidy(n.data);if(!now)continue;
      const old=made.get(n);
      if(old&&now===old.to){if(texts.get(old.from)===old.to)continue;const back=texts.get(old.from)??old.from;n.data=n.data.replace(n.data.trim(),()=>back);texts.has(old.from)?made.set(n,{from:old.from,to:back}):made.delete(n);continue;}
      const to=texts.get(now);if(to!==undefined&&to!==now){n.data=n.data.replace(n.data.trim(),()=>to);made.set(n,{from:now,to});}
    }
    let css='';
    rules.blocks.forEach((b,i)=>{
      let list=[];try{list=[...document.querySelectorAll(b.path)].filter(e=>headOf(e)===b.head||e===document.body);}catch{}
      const tag='b'+i;
      for(const e of document.querySelectorAll(`[data-twin-edit~="${tag}"]`))if(!list.includes(e))mark(e,tag,false);
      for(const e of list)mark(e,tag,true);
      css+=`[data-twin-edit~="${tag}"]{${Object.entries(b.css).map(([k,v])=>`${k}:${v}!important`).join(';')}}\n`;
    });
    for(const e of document.querySelectorAll('[data-twin-edit]'))for(const t of e.dataset.twinEdit.split(' '))if(Number(t.slice(1))>=rules.blocks.length)mark(e,t,false);
    if(editing)css+='[data-twin-chosen]{outline:3px solid #18e0ff!important;outline-offset:-3px}';
    if(sheet.textContent!==css)sheet.textContent=css;
    for(const e of document.querySelectorAll('[data-twin-note]'))if(!rules.notes.some(n=>n.id===e.dataset.twinNote))e.remove();
    for(const n of rules.notes){
      let host=null;try{host=[...document.querySelectorAll(n.path)].find(e=>headOf(e)===n.head||e===document.body);}catch{}
      let e=document.querySelector(`[data-twin-note="${n.id}"]`);
      if(!host){e?.remove();continue;}
      if(!e||e.parentElement!==host){e?.remove();e=document.createElement('div');e.dataset.twinNote=n.id;e.style.cssText='padding:10px 14px;margin:8px 0;border-radius:8px;border:1px solid #6b8fb0;white-space:pre-wrap';host.append(e);}
      if(e.textContent!==n.text)e.textContent=n.text;
    }
  }
  function mark(e,tag,on){const s=new Set((e.dataset.twinEdit||'').split(' ').filter(Boolean));if(s.has(tag)===on)return;on?s.add(tag):s.delete(tag);if(s.size)e.dataset.twinEdit=[...s].join(' ');else delete e.dataset.twinEdit;}
  new MutationObserver(apply).observe(document,{subtree:true,childList:true,characterData:true});
  const blockOf=e=>{for(;e&&e!==document.body;e=e.parentElement){const r=e.getBoundingClientRect(),d=getComputedStyle(e).display;if(r.width>70&&r.height>26&&/^(block|flex|grid|list-item|table)$/.test(d)&&e.parentElement.children.length>1&&!e.matches('button,a,input,select,tr,td,th,li'))return e;}return null;};
  const kids=p=>[...p.children].filter(e=>!own(e)&&!/^(SCRIPT|STYLE|LINK|META)$/.test(e.tagName));
  const rule=(e,css)=>({path:pathOf(e),head:headOf(e),css});
  const send=(type,data)=>post({edit:{type,...data}});
  function choose(e){
    document.querySelector('[data-twin-chosen]')?.removeAttribute('data-twin-chosen');ui?.remove();ui=null;chosen=e;if(!e)return;
    e.setAttribute('data-twin-chosen','');
    ui=document.createElement('div');ui.setAttribute('data-twin-ui','');ui.style.cssText='position:fixed;z-index:2147483647;display:flex;gap:4px;padding:5px;border-radius:8px;background:#0c1620;box-shadow:0 4px 18px #000a;font:13px system-ui';
    const add=(text,title,f)=>{const b=document.createElement('button');b.textContent=text;b.title=title;b.style.cssText='all:unset;cursor:pointer;color:#dff6f2;background:#22394a;border-radius:5px;padding:4px 8px';b.onclick=x=>{x.stopPropagation();f();};ui.append(b);};
    add('↑','上移',()=>shift(-1));add('↓','下移',()=>shift(1));add('宽＋','加宽',()=>widen(1.15));add('宽－','变窄',()=>widen(1/1.15));
    add('字＋','放大文字',()=>send('blocks',{list:[rule(e,{'font-size':(parseFloat(getComputedStyle(e).fontSize)*1.1).toFixed(1)+'px'})]}));add('字－','缩小文字',()=>send('blocks',{list:[rule(e,{'font-size':(parseFloat(getComputedStyle(e).fontSize)/1.1).toFixed(1)+'px'})]}));
    add('隐藏','隐藏这个面板',()=>{const r=rule(e,{display:'none'});choose(null);send('blocks',{list:[r]});});add('＋文字','在这里加一段文字',()=>send('note',{path:pathOf(e),head:headOf(e)}));
    add('选外层','选择外面一层',()=>{const p=blockOf(e.parentElement);if(p)choose(p);});add('×','取消选择',()=>choose(null));
    document.body.append(ui);const r=e.getBoundingClientRect();ui.style.left=Math.max(6,Math.min(innerWidth-ui.offsetWidth-6,r.left))+'px';ui.style.top=(r.top>46?r.top-40:Math.min(innerHeight-44,r.bottom+6))+'px';
  }
  function shift(step){
    const p=chosen.parentElement,cs=getComputedStyle(p),list=kids(p).map((e,i)=>({e,o:Number(getComputedStyle(e).order)||0,i})).sort((a,b)=>a.o-b.o||a.i-b.i).map(x=>x.e),at=list.indexOf(chosen),to=at+step;
    if(to<0||to>=list.length||list.length>40)return;
    [list[at],list[to]]=[list[to],list[at]];
    const out=list.map((e,i)=>rule(e,{order:String(i+1)}));
    if(!/flex|grid/.test(cs.display))out.push(rule(p,{display:'flex','flex-direction':'column'}));
    send('blocks',{list:out});setTimeout(()=>chosen&&choose(chosen),120);
  }
  // Widening acts on the nearest side-by-side layout, which is what a person means by “this panel”.
  function widen(k){
    let e=chosen,p;
    for(;e&&e!==document.body;e=p){p=e.parentElement;const r=e.getBoundingClientRect();if(kids(p).some(x=>{const q=x.getBoundingClientRect();return x!==e&&q.width>40&&q.height>20&&(q.left>=r.right-2||q.right<=r.left+2)&&q.top<r.bottom&&q.bottom>r.top;}))break;}
    if(!e||e===document.body)return;
    const cs=getComputedStyle(p);
    if(/grid/.test(cs.display)){
      const t=cs.gridTemplateColumns.split(' ').map(parseFloat),r=e.getBoundingClientRect();let x=p.getBoundingClientRect().left+parseFloat(cs.paddingLeft||0),n=0;
      for(;n<t.length-1&&x+t[n]/2<r.left;n++)x+=t[n]+(parseFloat(cs.columnGap)||0);
      const sum=t.reduce((a,b)=>a+b,0),next=Math.min(sum*.85,Math.max(sum*.08,t[n]*k)),rest=(sum-next)/(sum-t[n]||1);
      send('blocks',{list:[rule(p,{'grid-template-columns':t.map((v,i)=>`minmax(0,${(i===n?next:v*rest).toFixed(1)}fr)`).join(' ')})]});
    }else send('blocks',{list:[rule(e,{flex:`0 0 ${(e.getBoundingClientRect().width*k).toFixed(0)}px`,width:(e.getBoundingClientRect().width*k).toFixed(0)+'px','max-width':'none'})]});
    setTimeout(()=>chosen&&choose(chosen),160);
  }
  function rename(node){
    field?.remove();
    const range=document.createRange();range.selectNodeContents(node);const r=range.getBoundingClientRect(),cs=getComputedStyle(node.parentElement),shown=tidy(node.data),from=made.get(node)?.from??shown,note=node.parentElement.closest('[data-twin-note]');
    field=document.createElement('input');field.setAttribute('data-twin-ui','');field.value=shown;
    field.style.cssText=`all:initial;position:fixed;z-index:2147483647;left:${Math.max(2,r.left-6)}px;top:${r.top-5}px;width:${Math.max(120,r.width+40)}px;height:${r.height+10}px;font:${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily};background:#fff;color:#0b1a24;border:2px solid #18e0ff;border-radius:5px;padding:0 5px;box-sizing:border-box`;
    const done=save=>{const f=field;field=null;if(!f)return;const to=f.value.trim();f.remove();if(save&&to&&to!==shown){note?send('noteText',{id:note.dataset.twinNote,text:to}):send('text',{from,to});}};
    field.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229)done(true);if(e.key==='Escape')done(false);};field.onblur=()=>done(true);
    document.body.append(field);field.focus();field.select();
  }
  document.addEventListener('dblclick',e=>{
    if(!editing||own(e.target))return;
    e.preventDefault();e.stopPropagation();
    let n=document.caretRangeFromPoint?.(e.clientX,e.clientY)?.startContainer;
    if(n?.nodeType!==3||!e.target.contains(n))n=[...e.target.childNodes].find(x=>x.nodeType===3&&x.data.trim());
    if(n&&tidy(n.data))rename(n);
  },true);
  document.addEventListener('click',e=>{if(!editing||own(e.target)||e.target.closest('button,a,input,select,summary,[role=tab]'))return;choose(blockOf(e.target));},true);
  document.addEventListener('scroll',()=>{if(ui&&chosen?.isConnected)choose(chosen);},true);
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',apply);else apply();
  return {set(next){rules=next;apply();},mode(on){editing=on;if(!on){choose(null);field?.remove();}apply();}};
}
