import {device,deviceLimit,types} from './devices.mjs';
import {element,elementLimit,validMesh,properties} from './elements.mjs';
import {library} from './library.mjs';

// Sensor definitions, simulated values and live readings. No DOM or Three.js here.
export const staleAfter=30000;
const text=(v,max,label,required=false)=>{
  const s=v==null?'':String(v).trim();
  if(s.length>max||/[\u0000-\u001f]/.test(s)||(required&&!s))throw Error(`${label}无效（最多 ${max} 字）`);
  return s;
};
const number=(v,label)=>{
  if(v===undefined||v===null||v==='')return null;
  const n=Number(v);
  if(!Number.isFinite(n))throw Error(`${label}必须是数字`);
  return n;
};
const point=(p,label='位置')=>{
  if(!Array.isArray(p)||p.length!==3||p.some(n=>!Number.isFinite(n)||Math.abs(n)>1e10))throw Error(`${label}需要 [x,y,z]`);
  return p.map(Number);
};
export const defaults={温度:['℃',20,60],压力:['MPa',.5,1.5],流量:['m³/h',50,150],振动:['mm/s',1,6],液位:['%',20,90],料位:['%',20,95],
  电流:['A',50,200],功率:['kW',100,400],湿度:['%',35,75],气体:['ppm',5,45]};

export function sensor(raw,old){
  const s={...old,...Object.fromEntries(Object.entries(raw).filter(([,v])=>v!==undefined))};
  const kind=text(s.kind,24,'类型')||'测点',preset=defaults[kind];
  const out={id:text(s.id,64,'传感器编号',true),name:text(s.name,64,'名称')||text(s.id,64,'编号'),kind,
    unit:text(s.unit??preset?.[0],16,'单位'),low:number(s.low,'下限'),high:number(s.high,'上限'),at:point(s.at),note:text(s.note,200,'备注')};
  if(out.low!==null&&out.high!==null&&out.low>=out.high)throw Error(`${out.id}：下限必须小于上限`);
  for(const key of ['node','fragment'])if(Number.isInteger(s[key])&&s[key]>=0)out[key]=s[key];
  out.host=text(s.host,120,'所属构件');
  if(s.source?.type==='feed')out.source={type:'feed',key:text(s.source.key||out.id,64,'数据标识',true)};
  else{
    // Without explicit values, cross the limits now and then so alarms can be demonstrated.
    let lo=preset?.[1]??0,hi=preset?.[2]??100;
    if(out.high!==null&&out.low!==null){const d=out.high-out.low;lo=out.low+d*.1;hi=out.high+d*.12;}
    else if(out.high!==null){const d=Math.abs(out.high)||1;lo=out.high-d*.35;hi=out.high+d*.08;}
    else if(out.low!==null){const d=Math.abs(out.low)||1;lo=out.low-d*.08;hi=out.low+d*.35;}
    const given=s.source?.type==='simulate'?s.source:{};
    out.source={type:'simulate',base:number(given.base,'模拟基准')??(lo+hi)/2,
      amplitude:Math.abs(number(given.amplitude,'模拟幅度')??(hi-lo)/2),period:Math.min(86400,Math.max(5,number(given.period,'模拟周期')??60))};
  }
  return out;
}
const seed=id=>[...id].reduce((h,c)=>(h*31+c.charCodeAt(0))%9973,7);
export function simulate(s,time){
  const {base,amplitude,period}=s.source,phase=seed(s.id),t=time/1000;
  const value=base+amplitude*(.88*Math.sin(2*Math.PI*t/period+phase)+.12*Math.sin(2*Math.PI*t/(period*.137)+phase*2));
  const digits=amplitude>=20?1:amplitude>=1?2:3;
  return Number(value.toFixed(digits));
}
export function level(s,value){
  if(!Number.isFinite(value))return '无数据';
  return s.high!==null&&value>s.high?'高限':s.low!==null&&value<s.low?'低限':'正常';
}
export const levelColor={正常:'#2fd39a',高限:'#ff5a4f',低限:'#ffc53d',无数据:'#8b98a5'};

// WebKit rejects more than three fractional digits, which many gateways send.
export const stamp=text=>Date.parse(String(text).trim().replace(' ','T').replace(/(\.\d{3})\d+/,'$1'));
// Accepts one record, an array, {data:[...]} or a flat {"TT-001":85.2} map.
export function parseFeed(body,now=Date.now()){
  const json=typeof body==='string'?JSON.parse(body):body;
  const wrap=Array.isArray(json)?json:json?.data??json?.items??json?.values??json;
  const rows=Array.isArray(wrap)?wrap:wrap&&typeof wrap==='object'&&!('value' in wrap)?Object.entries(wrap).map(([id,value])=>
    value&&typeof value==='object'?{id,...value}:{id,value}):[wrap];
  const list=[];let late=0;
  for(const row of rows.slice(0,20000)){
    const key=row?.id??row?.tag??row?.asset??row?.name;
    if(key==null||typeof row.value!=='number'||!Number.isFinite(row.value))continue;
    const given=row.timestamp??row.time??row.ts;
    let time=given==null?now:typeof given==='number'?(given<1e11?given*1000:given):stamp(given);
    if(!Number.isFinite(time)||time>now+60000){late++;continue;}
    list.push({key:String(key),value:row.value,time:Math.min(time,now)});
  }
  if(!list.length&&late)throw Error('收到数据，但时间戳无法识别或晚于本机时间');
  return list;
}

export class Readings{
  constructor(){this.live=new Map();this.history=new Map();this.stale=staleAfter;}
  ingest(rows){
    for(const {key,value,time} of rows){
      const last=this.live.get(key);
      if(last&&time<last.time)continue;
      this.live.set(key,{value,time});
      const list=this.history.get(key)??[];
      if(!last||time>last.time)list.push([time,value]);
      if(list.length>240)list.shift();
      this.history.set(key,list);
    }
  }
  read(s,now=Date.now()){
    if(s.source.type==='simulate'){
      const value=simulate(s,now);
      return {value,time:now,level:level(s,value),simulated:true};
    }
    const live=this.live.get(s.source.key);
    if(!live||(!s.snapshot&&now-live.time>this.stale))return {value:live?.value??null,time:live?.time??null,level:'无数据',simulated:false};
    return {...live,level:level(s,live.value),simulated:false,...(s.snapshot?{snapshot:true}:{})};
  }
  trend(s,now=Date.now()){
    if(s.source.type==='feed')return this.history.get(s.source.key)??[];
    const span=Math.max(120,s.source.period*2)*1000;
    return Array.from({length:120},(_,i)=>{const t=now-span*(119-i)/119;return [t,simulate(s,t)];});
  }
}

export function mover(raw){
  const path=(raw.path??[]).map(p=>point(p,'路线点'));
  if(path.length<2||path.length>200)throw Error('路线需要 2–200 个点');
  const speed=number(raw.speed,'速度');
  if(!(speed>0))throw Error('速度必须大于 0（模型单位/秒）');
  const color=/^#[\da-f]{6}$/i.test(raw.color)?raw.color:'#ffb020';
  return {id:text(raw.id,64,'编号',true),name:text(raw.name,64,'名称')||String(raw.id),path,speed,color,
    shape:raw.shape==='box'||Object.hasOwn(library,raw.shape)?raw.shape:'truck',size:number(raw.size,'尺寸'),
    count:Array.isArray(raw.devices)&&raw.devices.length?Math.min(40,raw.devices.length):Math.min(40,Math.max(1,Math.round(number(raw.count,'数量')??1))),
    ...(Array.isArray(raw.devices)&&raw.devices.length?{devices:raw.devices.slice(0,40).map(String)}:{}),loop:raw.loop==='back'?'back':'loop'};
}
export function along(m,distance){
  const legs=[];let total=0;
  for(let i=1;i<m.path.length;i++){
    const d=Math.hypot(...m.path[i].map((v,k)=>v-m.path[i-1][k]));
    legs.push(d);total+=d;
  }
  if(!total)return {at:m.path[0],heading:0};
  let d=distance%(m.loop==='back'?total*2:total),reverse=false;
  if(d>total){d=2*total-d;reverse=true;}
  let i=0;
  while(i<legs.length-1&&d>legs[i])d-=legs[i++];
  const a=m.path[i],b=m.path[i+1],f=legs[i]?d/legs[i]:0;
  const heading=Math.atan2(b[1]-a[1],b[0]-a[0])+(reverse?Math.PI:0);
  return {at:a.map((v,k)=>v+(b[k]-v)*f),heading};
}

export const limits={sensors:2000,movers:60};
export function project(raw){
  const list=(value,max)=>Array.isArray(value)?value.slice(0,max):[];
  const feed=raw?.feed,icons={},places={};
  for(const [id,src] of Object.entries(raw?.icons??{}).slice(0,60))if(/^[\w-]{1,40}$/.test(id)&&typeof src==='string'&&src.length<300000&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(src))icons[id]=src;
  // Source positions of nodes that applications use, so they work without the original NWD.
  for(const [id,p] of Object.entries(raw?.places??{}).slice(0,600))if(/^\d+$/.test(id)&&Array.isArray(p?.box)&&p.box.length===6&&p.box.every(Number.isFinite))
    places[id]={box:p.box,ids:Array.isArray(p.ids)?p.ids.filter(Number.isInteger).slice(0,3000):[]};
  const unit=Number(raw?.unit)>0&&Number(raw.unit)<1e7?Number(raw.unit):1,meshes={},images={},info={};
  for(const [id,m] of Object.entries(raw?.meshes??{}).slice(0,400))if(/^[\w-]{1,40}$/.test(id)&&validMesh(m))meshes[id]={size:m.size,v:m.v,c:m.c,i:m.i};
  for(const [id,src] of Object.entries(raw?.images??{}).slice(0,20))if(/^[\w-]{1,40}$/.test(id)&&typeof src==='string'&&src.length<6e6&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(src))images[id]=src;
  // Names and properties the user added to original model parts.
  for(const [id,v] of Object.entries(raw?.info??{}).slice(0,20000))if(/^\d+$/.test(id)&&v&&typeof v==='object')info[id]={...(v.name?{name:String(v.name).slice(0,80)}:{}),...(v.props?{props:properties(v.props)}:{})};
  const m=raw?.map,finite=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
  const map=m&&Number(m.scale)>0&&finite(m.move)?{scale:Number(m.scale),angle:Number(m.angle)||0,move:m.move.map(Number)}:null;
  return {unit,unitKnown:!!raw?.unitKnown,map,meshes,images,info,elements:list(raw?.elements,elementLimit).map(e=>element(e,undefined,unit)).filter(e=>(e.kind!=='mesh'||meshes[e.mesh])&&(e.kind!=='plan'||images[e.image])),icons,places,hidden:list(raw?.hidden,40).filter(t=>Object.hasOwn(types,t)),devices:list(raw?.devices,deviceLimit).map(d=>device(d)),sensors:list(raw?.sensors,limits.sensors).map(s=>({...sensor(s),...(s.snapshot?{snapshot:true}:{})})),
    movers:list(raw?.movers,limits.movers).map(mover),
    feed:feed&&(feed.kind==='server'||(['http','websocket'].includes(feed.kind)&&typeof feed.url==='string'))?
      feed.kind==='server'?{kind:'server'}:{kind:feed.kind,url:feed.url.slice(0,1000),seconds:Math.min(3600,Math.max(1,Number(feed.seconds)||2))}:null};
}
