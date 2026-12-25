import {simulate} from './sensors.mjs';
import {library,modelKey} from './library.mjs';

// One record per device: the model, menus and panels all read it. No DOM or Three.js here.
const n=(key,label,unit,base,amplitude,extra={})=>({key,label,unit,source:{type:'simulate',base,amplitude,period:90},...extra});
const pick=(key,label,values,extra={})=>({key,label,unit:'',source:{type:'cycle',values,period:45},...extra});
const plates=['粤ZK218港','粤ZH506港','NV 3817','PX 6602','TL 9154'],boxes=['CSCU 418206-3','TGHU 702551-8','MSKU 330914-0','OOLU 865127-4'];
export const types={
  berth:{name:'泊位',color:'#4d8dff',status:['靠泊作业','靠泊作业','空闲'],icon:'M12 8V21M12 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M5 13c0 5 3 8 7 8s7-3 7-8M8 11h8',
    fields:[pick('ship','船舶',['IETS-B03','WKTS-B11'],{when:['靠泊作业']}),n('unloaded','已卸','箱',36,18,{when:['靠泊作业'],digits:0})]},
  quay_crane:{name:'岸桥',color:'#22c7a9',status:['作业','作业','待机'],icon:'M4 21V7M10 21V7M2 7h20M4 7l4-4M8 3l12 4M18 7v6M15.5 13h5v4h-5zM4 14h6',
    fields:[n('rate','效率','箱/时',27,4,{when:['作业'],digits:0})]},
  gantry:{name:'龙门吊',color:'#22c7a9',status:['作业','待机'],icon:'M4 21V5h16v16M2 21h4M18 21h4M12 5v5M8.5 10h7v5h-7z',fields:[n('rate','吊运','箱/时',18,4,{when:['作业'],digits:0})]},
  agv:{name:'无人车',color:'#19b8e0',status:['重载','空载'],icon:'M2 7h12v9H2zM14 10h4l3 3v3h-7zM6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
    fields:[n('battery','电量','%',62,30,{digits:0,low:25}),n('load','载重','t',16,3,{when:['重载'],digits:1})]},
  charger:{name:'充电桩',color:'#35c56b',status:['充电中','充电中','空闲'],icon:'M5 21V4h9v17M3 21h13M14 11h2a2 2 0 0 1 2 2v3a1.5 1.5 0 0 0 3 0V9l-3-3M10 7l-2 4h3l-2 4',
    fields:[n('soc','车辆电量','%',58,30,{when:['充电中'],digits:0}),n('power','功率','kW',85,30,{when:['充电中'],digits:0})]},
  gate:{name:'闸口',color:'#ff9f43',status:['开启'],icon:'M4 21V9h4v12M8 12L21 6M8 15L21 9M21 6v3M2 21h8',fields:[n('queue','排队','辆',4,3.4,{digits:0,high:6})]},
  light:{name:'红绿灯',color:'#f2c230',status:['绿灯','绿灯','黄灯','红灯'],icon:'M8 2h8v16H8zM12 18v4M13.4 5.6a1.4 1.4 0 1 1-2.8 0 1.4 1.4 0 0 1 2.8 0M13.4 10a1.4 1.4 0 1 1-2.8 0 1.4 1.4 0 0 1 2.8 0M13.4 14.4a1.4 1.4 0 1 1-2.8 0 1.4 1.4 0 0 1 2.8 0',period:20,fields:[]},
  traffic_camera:{name:'交通摄像机',color:'#8f7bff',status:['在线'],icon:'M12 22V8M3 4h9v6H3zM12 6l5-2v6l-5-2M9 22h6',fields:[n('flow','车流','辆/时',46,18,{digits:0})]},
  camera:{name:'摄像机',color:'#8f7bff',status:['在线'],icon:'M3 7l13-3 2 6-13 3zM18 7l3 1M8 12v5H4M4 14v7',fields:[pick('plate','车牌',plates),pick('box','箱号',boxes)]},
  scale:{name:'地磅',color:'#ffb020',status:['称重中','称重中','空闲'],icon:'M3 17h18v4H3zM6 17V8h12v9M9 12a3 3 0 0 1 6 0M12 12l1.5-2',
    fields:[n('weight','重量','t',31,6,{when:['称重中'],digits:2}),pick('plate','车牌',plates,{when:['称重中']})]},
  door:{name:'卸料门',color:'#2f9bff',status:['开启','开启','作业中'],icon:'M3 21V5h18v16M6 21V9h12v12M6 12h12M6 15h12M6 18h12',fields:[]},
  arm:{name:'机械臂',color:'#22c7a9',status:['作业','待机'],icon:'M4 21h8M8 21v-5M8 16l3-8M11 8l7 2M18 10v3M16 13h4M16 13v3M20 13v3',fields:[n('count','本班次数','次',120,14,{digits:0})]},
  shredder:{name:'破碎机',color:'#ff7a59',status:['运行'],icon:'M4 4h16l-4 7H8zM8 11v4h8v-4M6 15h12M9 18v1M12 20v1M15 18v1M8 4l2 4M12 4v4M16 4l-2 4',fields:[n('load','负荷','%',68,20,{digits:0,high:92})]},
  grab:{name:'垃圾吊',color:'#ff7a59',status:['抓料','投料','待机'],icon:'M2 4h20M12 4v6M8 10h8M8 10c-3 3-3 6-1 9l4-4M16 10c3 3 3 6 1 9l-4-4',fields:[n('grab','抓料','t',6.4,1.2,{when:['抓料','投料'],digits:1})]},
  wash:{name:'洗车洗箱线',color:'#19b8e0',status:['清洗中','空闲'],icon:'M4 14h16v5H4zM7 14l2-4h6l2 4M6 3v3M10 2v3M14 2v3M18 3v3',fields:[n('queue','排队','辆',2,1.8,{digits:0})]},
  pit:{name:'垃圾坑仓区',color:'#8bd450',status:['正常'],icon:'M4 6v14h16V6M4 12c3-2 5 2 8 0s5 2 8 0',column:true,fields:[n('level','料位','%',66,8,{digits:0,high:85})]},
  device:{name:'设备',color:'#5aa9ff',status:['正常'],icon:'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',fields:[]}
};
// Words to look for in a model; names mix Chinese, English and abbreviations.
export const keywords={berth:['泊位','berth','jetty','fender'],quay_crane:['岸桥','quay crane','ship to shore'],gantry:['龙门吊','龙门','gantry','RTG'],agv:['无人车','AGV','IGV'],
  charger:['充电桩','充电','charging pile','EV charger','charging station'],gate:['闸口','道闸','门岗','barrier gate','gatehouse','guard house'],light:['红绿灯','信号灯','traffic light','traffic signal'],
  traffic_camera:['交通摄像','traffic camera'],camera:['摄像','CCTV','camera'],scale:['地磅','汽车衡','weigh'],door:['卸料门','卸料','卷帘门','tipping','overhead-rolling','roller shutter'],arm:['机械臂','机械手','robot','manipulator'],
  shredder:['破碎机','shredder','crusher'],grab:['垃圾吊','抓斗','起重机','grab','Equip_Crane','refuse crane'],wash:['洗车','洗箱','冲洗','wash bay','vehicle wash','wheel wash'],pit:['垃圾坑','料坑','bunker','refuse pit','waste pit']};
export const palette={good:'#2fd39a',warn:'#ffc53d',bad:'#ff5a4f',off:'#8b98a5'};
// A red signal is normal operation, not an alarm.
const signal={红灯:palette.bad,黄灯:palette.warn};
export function tone(status){
  if(/故障|报警|异常|满仓|超/.test(status))return 'bad';
  if(/停用|关闭|离线|停航|无数据/.test(status))return 'off';
  if(/预警|排队|占用|拥堵|待确认/.test(status))return 'warn';
  return 'good';
}

const fail=text=>{throw Error(text);};
const text=(v,max,label,required=false)=>{
  const s=v==null?'':String(v).trim();
  if(s.length>max||/[\u0000-\u001f]/.test(s)||(required&&!s))fail(`${label}无效（最多 ${max} 字）`);
  return s;
};
const number=(v,label)=>{if(v===undefined||v===null||v==='')return null;const x=Number(v);return Number.isFinite(x)?x:fail(`${label}必须是数字`);};
const point=p=>Array.isArray(p)&&p.length===3&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<1e10)?p.map(Number):fail('设备位置需要 [x,y,z]');
const words=(list,label)=>Array.isArray(list)&&list.length&&list.length<=30?list.map(v=>text(v,40,label,true)):fail(`${label}需要 1–30 项`);
export function field(raw){
  const f={key:text(raw.key,32,'数据字段',true),label:text(raw.label,24,'数据名称')||text(raw.key,32,'数据字段'),unit:text(raw.unit,16,'单位'),
    low:number(raw.low,'下限'),high:number(raw.high,'上限')};
  if(!/^[\w\u4e00-\u9fff-]+$/.test(f.key))fail('数据字段只能包含文字、数字和下划线');
  if(raw.when)f.when=words(raw.when,'显示条件');
  if(raw.digits!==undefined)f.digits=Math.min(4,Math.max(0,Math.round(number(raw.digits,'小数位')??0)));
  const s=raw.source??(raw.value!==undefined?{type:'fixed',value:raw.value}:{});
  if(s.type==='feed')f.source={type:'feed',key:text(s.key,64,'数据标识',true)};
  else if(s.type==='cycle')f.source={type:'cycle',values:words(s.values,'循环值'),period:Math.min(86400,Math.max(2,number(s.period,'周期')??45))};
  else if(s.type==='fixed')f.source={type:'fixed',value:typeof s.value==='number'&&Number.isFinite(s.value)?s.value:text(s.value,60,'数据值')};
  else f.source={type:'simulate',base:number(s.base,'基准')??50,amplitude:Math.abs(number(s.amplitude,'幅度')??20),period:Math.min(86400,Math.max(5,number(s.period,'周期')??90))};
  return f;
}
export function device(raw,old){
  const d={...old,...Object.fromEntries(Object.entries(raw).filter(([,v])=>v!==undefined))};
  const kind=Object.hasOwn(types,d.type)?d.type:Object.keys(types).find(k=>types[k].name===d.type)??fail(`没有设备类型“${d.type}”，可用：${Object.entries(types).map(([k,t])=>`${k} ${t.name}`).join('、')}`);
  const preset=types[kind],changed=old&&raw.type&&old.type!==kind;
  const out={id:text(d.id,64,'设备编号',true),name:text(d.name,64,'名称')||text(d.id,64,'编号'),type:kind,at:point(d.at),
    status:words(changed&&!raw.status?preset.status:typeof d.status==='string'?[d.status]:d.status??preset.status,'状态'),
    period:Math.min(86400,Math.max(2,number(d.period,'状态周期')??preset.period??60)),fields:(changed&&!raw.fields?preset.fields:d.fields??preset.fields).slice(0,12).map(field),
    host:text(d.host,120,'所属构件'),note:text(d.note,200,'备注')};
  if(new Set(out.fields.map(f=>f.key)).size!==out.fields.length)fail(`${out.id}：数据字段重复`);
  if(d.statusKey)out.statusKey=text(d.statusKey,64,'状态数据标识');
  if(d.color){if(!/^#[\da-f]{6}$/i.test(d.color))fail('颜色需为 #rrggbb');out.color=d.color;}
  if(d.icon)out.icon=text(d.icon,64,'图标',true);
  const size=number(d.size,'图标大小');if(size!==null&&size!==1)out.size=Math.min(3,Math.max(.5,size));
  if(d.suggested)out.suggested=true;
  // Optional solid body standing at the device position, in model units.
  if(d.body){
    const b=typeof d.body==='string'?{model:d.body}:d.body,model=modelKey(b.model)??fail('缺少设备模型'),s=Array.isArray(b.size)&&b.size.length===3?b.size.map(v=>Math.abs(number(v,'尺寸')??0)):null;
    out.body={model,...(s&&s.every(v=>v>0)?{size:s}:{})};
    const color=b.color;if(color){if(!/^#[\da-f]{6}$/i.test(color))fail('颜色需为 #rrggbb');out.body.color=color;}
  }
  const angle=number(d.angle,'方向');if(angle)out.angle=((angle%360)+360)%360;
  if(preset.column||d.column){
    const c=(d.column&&typeof d.column==='object')?d.column:{};
    out.column={w:Math.abs(number(c.w,'宽')??0),d:Math.abs(number(c.d,'长')??0),h:Math.abs(number(c.h,'高')??0)};
  }
  for(const key of ['node','fragment'])if(Number.isInteger(d[key])&&d[key]>=0)out[key]=d[key];
  return out;
}
export const deviceLimit=1000;

const seed=id=>[...id].reduce((h,c)=>(h*31+c.charCodeAt(0))%9973,7);
const turn=(id,values,period,now)=>values[Math.floor(now/1000/period+seed(id)/97)%values.length];
// `live` maps gateway keys to {value,time}; `override` is what a running application set.
export function readDevice(d,{live=new Map(),override={},now=Date.now(),stale=30000,snapshot=false}={}){
  const fresh=key=>{const v=live.get(key);return v&&(snapshot||now-v.time<=stale)?v.value:null;};
  let status=override.status??(d.statusKey?(fresh(d.statusKey)??'无数据'):turn(d.id,d.status,d.period,now));
  status=String(status).slice(0,40);
  const values={},shown=[];// Anything that does not come from a gateway is presented as simulated.
  const given=override.status!==undefined||override.fields;
  let simulated=given?override.simulated!==false:!d.statusKey,level=tone(status);
  for(const f of d.fields){
    const own=override.fields&&Object.hasOwn(override.fields,f.key);
    if(!own&&f.when&&!f.when.includes(status))continue;
    let value;
    if(own)value=override.fields[f.key];
    else if(f.source.type==='feed')value=fresh(f.source.key);
    else if(f.source.type==='fixed')value=f.source.value;
    else if(f.source.type==='cycle'){value=turn(d.id+f.key,f.source.values,f.source.period,now);simulated=true;}
    else{value=Number(simulate({id:d.id+f.key,source:f.source},now).toFixed(f.digits??1));simulated=true;}
    if(typeof value==='number'&&level!=='bad'&&((f.high!==null&&value>f.high)||(f.low!==null&&value<f.low)))level=f.high!==null&&value>f.high?'bad':'warn';
    values[f.key]=value;shown.push({key:f.key,label:f.label,unit:f.unit,value});
  }
  if(override.level&&Object.hasOwn(palette,override.level))level=override.level;
  return {status,level,values,shown,simulated,color:level==='good'?signal[status]??palette.good:palette[level],text:[status,...shown.slice(0,1).map(f=>`${f.value??'--'}${f.unit?(/^[%℃]/.test(f.unit)?'':' ')+f.unit:''}`)].join(' · ')};
}

export const bodySize=(d,unit)=>d.body?.size??library[d.body.model].size.map(v=>v*unit);

// Temporary presentation requested by an application page.
export function sceneSpec(raw){
  if(raw==null)return null;
  const list=(v,max)=>v==null?[]:(Array.isArray(v)?v:[v]).slice(0,max);
  const color=c=>/^#[\da-f]{6}$/i.test(c)?c:'#ffb020';
  const path=p=>{const out=list(p,300).map(point);return out.length>1?out:fail('路线至少需要 2 个点');};
  return {
    name:text(raw.name,40,'场景名称'),camera:raw.camera?{position:point(raw.camera.position),target:point(raw.camera.target)}:null,view:['home','all','top'].includes(raw.view)?raw.view:null,
    frame:list(raw.frame,200).map(v=>typeof v==='number'?v:text(v,64,'定位对象')),
    highlight:list(raw.highlight,500).map(v=>text(v,64,'高亮对象')),dim:raw.dim!==false,ghost:!!raw.ghost,
    tint:list(raw.tint,60).map(t=>({node:Number.isInteger(t.node)?t.node:fail('着色需要节点编号'),color:color(t.color)})),
    routes:list(raw.routes,40).map(r=>({path:path(r.path),color:color(r.color),width:number(r.width,'宽度'),label:text(r.label,60,'路线说明')})),
    notes:list(raw.notes,60).map(t=>({at:Array.isArray(t.at)?point(t.at):text(t.at,64,'标注对象',true),title:text(t.title,40,'标注标题',true),text:text(t.text,60,'标注内容'),color:color(t.color)}))
  };
}
