import {types} from './devices.mjs';
import {kinds} from './elements.mjs';
import {bodyOf,library} from './library.mjs';

const $=id=>document.getElementById(id);
const round=(v,d=3)=>Math.round(v*10**d)/10**d;
// Properties of whatever is selected. Every field commits on change and is one undo step.
export function mountInspector({overlay,view,status,history,native,touch,studio,openIcon,pane,exporter}){
  const root=$('inspector');let current=null;
  const m=()=>overlay.state.unit;
  const commit=(label,run)=>{const token=history.record(label);try{const out=run();touch();view.regrip();status(label+' · 可撤销');overlay.refreshCard();return out;}catch(e){history.discard(token);status(e.message,true);}finally{render();}};
  const make=(tag,props={},parent=root)=>{const e=Object.assign(document.createElement(tag),props);parent.append(e);return e;};
  function field(parent,label,value,set,{type='text',step='any',options,rows,placeholder}={}){
    const box=make('label',{className:'f'},parent);make('span',{textContent:label},box);
    const input=make(options?'select':rows?'textarea':'input',{},box);
    if(options)for(const [v,t] of options)input.append(new Option(t,v));
    if(!options&&!rows)input.type=type;if(type==='number')input.step=step;if(rows)input.rows=rows;if(placeholder)input.placeholder=placeholder;
    if(type==='checkbox')input.checked=!!value;else input.value=value??'';
    input.onchange=()=>set(type==='checkbox'?input.checked:type==='number'?(input.value===''?null:input.valueAsNumber):input.value);
    if(!options&&!rows)input.onkeydown=e=>{if(e.key==='Enter')input.blur();};
    return input;
  }
  const group=(name,...parts)=>{make('h3',{textContent:name});const g=make('div',{className:'grid'});return g;};
  const buttons=list=>{const row=make('div',{className:'row wrap acts'});for(const [t,f] of list)make('button',{textContent:t,type:'button',onclick:f},row);};
  const place=(item,put)=>{
    const g=group('位置（米）');
    ['X','Y','Z'].forEach((n,k)=>field(g,n,round(item.at[k]/m()),v=>{if(v===null)return render();const at=[...item.at];at[k]=v*m();put({at});},{type:'number'}));
  };
  function properties(props,put){
    const g=make('div',{className:'props'});make('h3',{textContent:'自定义属性'},g);
    for(const [k,v] of Object.entries(props??{})){
      const row=make('div',{className:'row'},g);make('small',{textContent:k},row);
      const i=make('input',{value:v},row);i.onchange=()=>put({...props,[k]:i.value});
      make('button',{textContent:'×',title:'删除属性',onclick(){const next={...props};delete next[k];put(next);}},row);
    }
    const row=make('div',{className:'row'},g),k=make('input',{placeholder:'名称'},row),v=make('input',{placeholder:'内容'},row);
    make('button',{textContent:'添加',onclick(){if(k.value.trim()&&v.value.trim())put({...props,[k.value.trim()]:v.value.trim()});}},row);
  }
  const copyId=(id,taken)=>{const base=id.replace(/-\d+$/,'');let n=2;while(taken.has(`${base}-${n}`))n++;return `${base}-${n}`;};

  function element(e){
    const put=(v,label='修改'+kinds[e.kind])=>commit(label,()=>overlay.putElements([{id:e.id,...v}]));
    make('h2',{textContent:kinds[e.kind]+(e.assumed?' · 推测':'')});
    const g=make('div',{className:'grid one'});
    if(e.kind==='text')field(g,'文字',e.text,v=>put({text:v}),{rows:2});
    field(g,'名称',e.name,v=>put({name:v}));
    if(e.kind==='equipment')field(g,'外形',e.model,v=>put({model:v}),{options:Object.entries(library).map(([k,x])=>[k,x.name])});
    place(e,put);
    const s=group(e.kind==='text'?'外观':'尺寸（米）');
    if(e.kind==='text'){
      field(s,'字高（米）',round(e.letter/m()),v=>put({letter:v*m()}),{type:'number'});field(s,'文字色',e.color,v=>put({color:v}),{type:'color'});field(s,'背景色',e.back,v=>put({back:v}),{type:'color'});
      field(s,'固定朝向',e.fixed,v=>put({fixed:v}),{type:'checkbox'});
    }else{
      const names=e.kind==='cylinder'||e.kind==='sphere'?['直径 X','直径 Y','高']:['长','宽','高'];
      names.forEach((n,k)=>{if((e.kind==='plan'&&k===2)||(e.kind==='road'&&k===2))return;field(s,n,round(e.size[k]/m()),v=>{if(!(v>0))return render();const size=[...e.size];size[k]=v*m();put({size});},{type:'number'});});
      if(e.width)field(s,e.kind==='road'?'路宽':'厚度',round(e.width/m()),v=>put({width:v*m()}),{type:'number'});
      if(e.kind==='building'){field(s,'层数',e.floors,v=>put({floors:v}),{type:'number',step:1});if(!e.outline)field(s,'屋顶',e.roof,v=>put({roof:v}),{options:[['flat','平顶'],['gable','双坡'],['shed','单坡'],['barrel','拱形']]});}
    }
    field(s,'角度',e.angle??0,v=>put({angle:v}),{type:'number'});
    if(e.kind!=='text'&&e.kind!=='plan')field(s,'颜色',e.color,v=>put({color:v}),{type:'color'});
    if(e.kind!=='text')field(s,'不透明度',e.opacity??1,v=>put({opacity:v}),{type:'number',step:.1});
    buttons([['定位',()=>view.frameBox(overlay.elementBox(e.id))],['复制',()=>commit('复制'+e.name,()=>{const id=copyId(e.id,new Set(overlay.state.elements.map(x=>x.id))),d=Math.max(e.size[0],e.size[1],m())*1.15,{id:_,...rest}=structuredClone(e);overlay.putElements([{...rest,id,at:[e.at[0]+d,e.at[1],e.at[2]]}]);overlay.choose(id);current='e:'+id;})],
      ...(e.assumed?[['确认内容',()=>put({assumed:false},'已确认')]]:[]),['删除',()=>commit('删除'+e.name,()=>{overlay.removeElements([e.id]);current=null;})]]);
    properties(e.props,v=>put({replaceProps:v},'修改属性'));
  }
  function device(d){
    const put=(v,label='修改设备')=>commit(label,()=>overlay.putDevices([{id:d.id,...v}]));
    make('h2',{textContent:`${types[d.type].name} · ${d.id}`});
    const g=make('div',{className:'grid one'});
    field(g,'名称',d.name,v=>put({name:v}));field(g,'类型',d.type,v=>put({type:v}),{options:Object.entries(types).map(([k,t])=>[k,t.name])});
    field(g,'备注',d.note,v=>put({note:v}));
    if(overlay.moving(d.id))make('small',{textContent:'它沿路线行驶，位置由路线决定。'});else place(d,v=>put({...v,suggested:false}));
    const s=group('外形');
    field(s,'显示',d.body?'solid':'icon',v=>put(v==='solid'?{body:{model:bodyOf[d.type]??'pump'}}:{body:null}),{options:[['icon','图标'],['solid','三维实体＋图标']]});
    if(d.body){
      field(s,'实体',d.body.model,v=>put({body:{model:v}}),{options:Object.entries(library).map(([k,x])=>[k,x.name])});
      const size=d.body.size??library[d.body.model].size.map(v=>v*m());['长','宽','高'].forEach((n,k)=>field(s,n+'（米）',round(size[k]/m()),v=>{if(!(v>0))return render();const next=[...size];next[k]=v*m();put({body:{...d.body,size:next}});},{type:'number'}));
      field(s,'实体颜色',d.body.color??library[d.body.model].color,v=>put({body:{...d.body,color:v}}),{type:'color'});field(s,'方向°',d.angle??0,v=>put({angle:v??0}),{type:'number'});
    }
    make('h3',{textContent:'状态与数据'});
    const st=make('div',{className:'grid one'});field(st,'模拟状态（用顿号分隔）',d.status.join('、'),v=>put({status:v.split(/[、,，]/).map(x=>x.trim()).filter(Boolean)}));
    d.fields.forEach((f,n)=>{
      const box=make('details',{className:'datum'});make('summary',{textContent:`${f.label}${f.unit?`（${f.unit}）`:''}`},box);const b=make('div',{className:'grid'},box);
      const set=v=>{const fields=structuredClone(d.fields);Object.assign(fields[n],v);put({fields},'修改数据');};
      field(b,'名称',f.label,v=>set({label:v}));field(b,'单位',f.unit,v=>set({unit:v}));
      field(b,'来源',f.source.type,v=>set({source:v==='feed'?{type:v,key:`${d.id}.${f.key}`}:v==='fixed'?{type:v,value:0}:v==='cycle'?{type:v,values:['A','B']}:{type:v}}),{options:[['simulate','模拟数值'],['cycle','模拟文字'],['fixed','固定值'],['feed','实时数据']]});
      if(f.source.type==='simulate'){field(b,'基准',f.source.base,v=>set({source:{...f.source,base:v}}),{type:'number'});field(b,'波动',f.source.amplitude,v=>set({source:{...f.source,amplitude:v}}),{type:'number'});}
      if(f.source.type==='fixed')field(b,'数值',f.source.value,v=>set({source:{type:'fixed',value:v!==''&&Number.isFinite(Number(v))?Number(v):v}}));
      if(f.source.type==='cycle')field(b,'文字',f.source.values.join('、'),v=>set({source:{...f.source,values:v.split(/[、,，]/).map(x=>x.trim()).filter(Boolean)}}));
      if(f.source.type==='feed')field(b,'数据 id',f.source.key,v=>set({source:{type:'feed',key:v}}));
      field(b,'低限',f.low,v=>set({low:v}),{type:'number'});field(b,'高限',f.high,v=>set({high:v}),{type:'number'});
      make('button',{textContent:'删除这项数据',onclick:()=>put({fields:d.fields.filter((_,k)=>k!==n)},'删除数据')},box);
    });
    buttons([['＋ 数据',()=>{let n=1;while(d.fields.some(f=>f.key==='value'+n))n++;put({fields:[...d.fields,{key:'value'+n,label:'新数据',unit:'',source:{type:'simulate'}}]},'添加数据');}],['改图标',()=>openIcon(d.id)],['定位',()=>view.focusMark(d.id)],
      ...(overlay.moving(d.id)?[]:[['复制',()=>commit('复制'+d.name,()=>{const id=copyId(d.id,new Set(overlay.state.devices.map(x=>x.id))),{id:_,...rest}=structuredClone(d);overlay.putDevices([{...rest,id,name:d.name+' 副本',at:[d.at[0]+view.span()/40,d.at[1],d.at[2]]}]);current='d:'+id;overlay.show('d:'+id);})]]),
      ['删除',()=>commit('删除'+d.name,()=>{overlay.removeDevices([d.id]);current=null;})]]);
  }
  function sensor(s){
    const put=(v,label='修改传感器')=>commit(label,()=>overlay.put([{id:s.id,...v}]));
    make('h2',{textContent:`传感器 · ${s.id}`});
    const g=make('div',{className:'grid'});
    field(g,'名称',s.name,v=>put({name:v}));field(g,'类型',s.kind,v=>put({kind:v}));field(g,'单位',s.unit,v=>put({unit:v}));
    field(g,'低限',s.low,v=>put({low:v}),{type:'number'});field(g,'高限',s.high,v=>put({high:v}),{type:'number'});
    field(g,'数据',s.source.type,v=>put({source:v==='feed'?{type:'feed',key:s.id}:{type:'simulate'}}),{options:[['simulate','模拟'],['feed','实时']]});
    if(s.source.type==='feed')field(g,'数据 id',s.source.key,v=>put({source:{type:'feed',key:v}}));
    else{field(g,'基准',round(s.source.base),v=>put({source:{...s.source,base:v}}),{type:'number'});field(g,'波动',round(s.source.amplitude),v=>put({source:{...s.source,amplitude:v}}),{type:'number'});field(g,'周期（秒）',s.source.period,v=>put({source:{...s.source,period:v}}),{type:'number'});}
    field(g,'备注',s.note,v=>put({note:v}));place(s,put);
    buttons([['定位',()=>view.focusSensor(s.id)],['删除',()=>commit('删除'+s.name,()=>{overlay.remove([s.id]);current=null;})]]);
  }
  function mover(v){
    const put=(x,label='修改路线对象')=>commit(label,()=>overlay.setMovers(overlay.state.movers.map(q=>q.id===v.id?{...q,...x}:q)));
    make('h2',{textContent:'移动对象 · '+v.name});
    const g=make('div',{className:'grid'});
    field(g,'名称',v.name,x=>put({name:x}));field(g,'外形',v.shape,x=>put({shape:x}),{options:[['truck','卡车'],['ship','船舶'],['box','方块'],...Object.entries(library).filter(([k])=>!['truck','ship'].includes(k)).map(([k,x])=>[k,x.name])]});
    field(g,'颜色',v.color,x=>put({color:x}),{type:'color'});field(g,'速度（公里/时）',round(v.speed/m()*3.6,1),x=>x>0?put({speed:x/3.6*m()}):render(),{type:'number'});
    if(v.devices)make('small',{textContent:`跟随设备：${v.devices.join('、')}`});else field(g,'数量',v.count,x=>put({count:x}),{type:'number',step:1});
    field(g,'长度（米）',round((v.size||view.span()/70)/m()),x=>x>0?put({size:x*m()}):render(),{type:'number'});field(g,'到终点后',v.loop,x=>put({loop:x}),{options:[['loop','回到起点'],['back','原路返回']]});
    buttons([['看路线',()=>{overlay.setDraft(v.path);const b=[0,1,2].map(k=>Math.min(...v.path.map(p=>p[k]))).concat([0,1,2].map(k=>Math.max(...v.path.map(p=>p[k]))));view.frameBox(b);setTimeout(()=>{if(!view.tracing())overlay.setDraft(null);},4000);}],
      ['重画路线',()=>{studio.show('scene');status('依次点击路线经过的位置 · 双击或回车完成 · Esc 取消');view.trace(p=>{if(p.length<2)throw Error('路线至少需要两个点');put({path:p},'重画路线');});}],
      ['删除',()=>commit('删除'+v.name,()=>{overlay.setMovers(overlay.state.movers.filter(q=>q.id!==v.id));current=null;})]]);
  }
  async function part(node){
    const info=overlay.state.info[node]??{},s=view.selected();
    const put=v=>commit('修改构件信息',()=>overlay.setInfo(node,{...info,...v}));
    make('h2',{textContent:'原模型构件'});
    const g=make('div',{className:'grid one'});field(g,'自定义名称',info.name??'',v=>put({name:v}),{placeholder:view.selectedLabel()});
    const c=make('div',{className:'grid'});
    if(s)field(c,'颜色','#'+(s.state.color??s.color).toString(16).padStart(6,'0'),v=>commit('修改颜色',()=>view.patch([s.id],o=>({...o,color:parseInt(v.slice(1),16)}))),{type:'color'});
    const ids=async()=>view.indexed()?(await native('node',{node,limit:40000})).fragments:[s.id];
    buttons([['复制为可编辑元素',async()=>{try{const list=await ids(),got=view.extract(list);if(!got)throw Error('当前画面没有这个构件的外形');
        commit('复制构件',()=>{const id='copy-'+Date.now().toString(36);overlay.addMesh(id,got.data);overlay.putElements([{id,kind:'mesh',mesh:id,name:(info.name||view.selectedLabel())+' 副本',at:[got.at[0]+got.size[0]*1.15,got.at[1],got.at[2]],size:got.size}]);overlay.choose(id);current='e:'+id;});}catch(e){status(e.message,true);}}],
      ['删除',async()=>{const list=await ids();commit('删除构件（原件不变）',()=>view.patch(list,o=>({...o,hidden:true})));}],['恢复原样',async()=>{const list=await ids();commit('恢复构件',()=>view.patch(list,({color,hidden,x,y,z,scale,angle,...rest})=>rest));}]]);
    properties(info.props,v=>put({props:v}));
  }
  function render(){
    root.replaceChildren();
    const [kind,id]=current?[current[0],current.slice(2)]:[];
    const item=kind==='e'?overlay.state.elements.find(e=>e.id===id):kind==='d'?overlay.state.devices.find(d=>d.id===id):kind==='s'?overlay.state.sensors.find(s=>s.id===id):kind==='m'?overlay.state.movers.find(v=>v.id===id):kind==='p'?{node:Number(id)}:null;
    $('partTools').hidden=kind!=='p'&&!!current;
    if(!item){current=null;make('small',{textContent:'点选模型里的任何对象，在这里修改。也可以对 AI 说。'});$('partTools').hidden=false;return;}
    ({e:element,d:device,s:sensor,m:mover,p:x=>part(x.node)})[kind](item);
  }
  render();
  return {show(key,reveal=false){current=key;render();if(reveal)pane('right','inspect');},render,get current(){return current;},commit};
}
