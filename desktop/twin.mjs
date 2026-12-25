import {deviceFields,heatFields,lifetime,readPoint,solveHeat,validateTwin} from './twin-model.mjs';
export {validateTwin};

const style=`<style>
.at-twin{display:grid;gap:7px;font:12px/1.5 -apple-system,sans-serif;color:#dbe7f2;overflow-wrap:anywhere}
.at-twin .pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.at-twin label,.at-twin small{font-size:11px;color:#a4b7c9;display:block;min-width:0}
.at-twin :is(input,select,button){font:inherit;border:1px solid #35495b;border-radius:5px;background:#142331;color:#e3edf7;min-width:0;width:100%;height:28px;padding:3px 6px}
.at-twin button{background:#213649}.at-twin button.go{color:#081d20;background:#64d9ca;font-weight:600}
.at-twin button:hover:enabled{border-color:#63e4d3;filter:brightness(1.09)}
.at-twin output{display:block;padding:7px 8px;background:#0d1c27;border-radius:5px;font-variant-numeric:tabular-nums;white-space:pre-line;color:#75dfcf}
.at-twin output.warn{color:#ffb294}.at-twin summary{cursor:pointer;color:#a4b7c9}
.at-twin b{font-weight:550;font-size:13px}.at-twin .events{white-space:pre-line}
</style>`;
const input=(key,label,attrs='type="number" step="any"')=>
  `<label>${label}<input name="${key}" ${attrs}></label>`;
const text=k=>input(k,deviceFields[k][0],`maxlength="${deviceFields[k][1]}"`);
const metricKeys=[...Object.keys(deviceFields),'low','high','action','color'];
const format=n=>String(Number(n.toPrecision(6)));

export function mountTwin({device,lab,send,selected,change,status,highlight}){
  // Only constant labels and field names are templated. Project / feed content is text.
  device.innerHTML=`${style}<div class="at-twin">
    <b data-ref="heading"></b>
    <div class="pair">${text('group')}${text('name')}</div>
    ${text('asset')}
    <div class="pair">${text('metric')}${text('unit')}${input('low','下限')}${input('high','上限')}
      <label>越限动作<select name="action"><option value="both">变色 + 事件</option><option value="color">仅变色</option><option value="event">仅事件</option></select></label>
      ${input('color','越限颜色','type="color"')}</div>
    ${text('note')}
    <div class="pair"><button class="go" data-ref="save">应用配置</button><button data-ref="clear">解除绑定</button></div>
    <small>范围含端点 · 仅选中片段 · 事件仅本次连接</small>
    <div class="pair"><button data-ref="watch">连接 JSON</button><button data-ref="stop">断开</button></div>
    <output data-ref="live"></output><small data-ref="events" class="events"></small>
    <details><summary>只读快照格式与时效</summary>
      <small>单个 JSON 对象：asset、metric、unit 须与配置完全一致；value 为数字，timestamp 为 UTC（YYYY-MM-DDTHH:mm:ss.sssZ）。本地 UTF-8 ≤ 64 KiB，每秒读取，30 秒失效。建议原子替换；可能遗漏短时越限。不写入现场。</small>
    </details>
  </div>`;
  lab.innerHTML=`<div class="at-twin">
    <b>集总热平衡 · 恒功率加热</b>
    <small data-ref="forPart"></small>
    <div class="pair">${Object.entries(heatFields).map(([k,[name,min,max]])=>
      input(k,name,`type="number" step="any" min="${min}" max="${max}" title="${min} 至 ${max}"`)).join('')}</div>
    <button data-ref="seed">取当前 ℃ 读数为初温</button>
    <div class="pair"><button class="go" data-ref="run">试算并寻优</button><button data-ref="keep">保存参数</button></div>
    <output data-ref="result"></output>
    <small>C·dT/dt = ηP − UA(T − 环境温度)<br>固定时长内求满足温度约束的最低恒功率；结果为近似显示。假设充分混合、参数恒定，无流入流出及相变。需实测标定，仅作决策参考，不下发指令。</small>
  </div>`;
  const controls={};
  for(const root of [device,lab]){
    for(const el of root.querySelectorAll('[name],[data-ref]'))controls[el.dataset.ref||el.name]=el;
  }
  const c=controls;
  let key,heatKey,token=0,active=false,config,point,lastStamp,expiry,events=[],lastLevel;
  const report=(el,text,warn=false)=>{
    el.classList.toggle('warn',warn);
    el.textContent=text;
  };
  function clearPoint(message,warn=false){
    clearTimeout(expiry);
    point=null;
    lastLevel=null;
    c.seed.disabled=true;
    highlight(null);
    report(c.live,message,warn);
  }
  function disconnect(){
    if(active)send('twin:stop',{});
    active=false;
    c.stop.disabled=true;
    c.watch.disabled=!config?.asset;
    lastStamp=-Infinity;
    events=[];
    c.events.textContent='';
    clearPoint(config?.asset?'未连接 · 仅读取本地文件':'请先应用设备配置');
  }
  function refresh(){
    const p=selected();
    let invalid=false;
    try{config=p?.state?.twin===undefined ? undefined : validateTwin(p.state.twin);}
    catch{config=undefined;invalid=true;}
    const next=JSON.stringify([p?.id,p?.node,p?.record,p?.state?.asset,invalid,...metricKeys.map(k=>config?.[k])]);
    const nextHeat=JSON.stringify(config?.heat);
    if(key!==next || heatKey!==nextHeat){
      heatKey=nextHeat;
      for(const k of Object.keys(heatFields))c[k].value=config?.heat?.[k]??'';
      report(c.result,'填写标定参数后试算');
      if(config?.heat)calculate();
    }
    if(key===next){
      if(point)paint();
      return;
    }
    key=next;
    disconnect();
    c.heading.textContent=p?`片段 #${p.id} · 设备与交互`:'请先选择片段';
    c.forPart.textContent=p?`片段 #${p.id} · ${config?.asset||'未绑定设备'}`:'请先选择片段';
    for(const k of metricKeys)c[k].value=config?.[k]??({asset:p?.state?.asset,action:'both',color:'#ff694d'}[k]??'');
    for(const el of [c.save,c.run,c.keep])el.disabled=!p;
    c.clear.disabled=!config?.asset && !invalid;
    if(invalid)report(c.live,'配置无效，请重新绑定或解除绑定',true);
  }
  function paint(){
    if(Date.now()-point.stamp>=lifetime || point.stamp>Date.now())return clearPoint('读数已失效，等待更新',true);
    const alarm=point.level!=='正常';
    highlight(alarm && config.action!=='event' ? parseInt(config.color.slice(1),16) : null);
    c.seed.disabled=config.unit!=='℃' && config.unit!=='°C';
  }
  function receive(action,msg){
    if(action==='twin:reset'){
      key=undefined;
      disconnect();
      return;
    }
    refresh();
    if(!active || msg?.token!==token)return;
    if(action==='twin:cancel')return disconnect();
    if(action!=='twin:sample')return;
    try{
      if(msg.error)throw Error(msg.error);
      const next=readPoint(msg.text,config);
      if(next.stamp<lastStamp)throw Error('时间戳倒退，已忽略');
      lastStamp=next.stamp;
      point=next;
      const {level,value,stamp}=point;
      const alarm=level!=='正常';
      const time=new Date(stamp).toLocaleTimeString('zh-CN',{hour12:false});
      const summary=`${time} · ${level} · ${value} ${config.unit}`;
      if(config.action!=='color' && lastLevel!==level && (alarm || lastLevel)){
        events.unshift(summary);
        events.length=Math.min(events.length,4);
        c.events.textContent='最近事件\n'+events.join('\n');
        status(`${config.asset} · ${config.metric} · ${summary}`,alarm);
      }
      lastLevel=level;
      report(c.live,`${msg.file} · ${config.asset} / ${config.metric}\n${summary}${alarm && config.note?'\n'+config.note:''}`,alarm);
      clearTimeout(expiry);
      expiry=setTimeout(()=>clearPoint('读数已过期，等待更新',true),Math.max(0,stamp+lifetime-Date.now()));
      paint();
    }catch(e){clearPoint(e.message,true);}
  }
  function save(twin){
    const p=selected();
    if(!p)throw Error('请先选择片段');
    const state={...p.state};
    if(twin)state.twin=validateTwin(twin);
    else delete state.twin;
    change(state);
    refresh();
  }
  function calculate(){
    const heat=Object.fromEntries(Object.keys(heatFields).map(k=>[k,c[k].valueAsNumber]));
    const {end,passes,energy,minimum,minEnergy,reason}=solveHeat(heat);
    report(c.result,`终温 ${format(end)} ℃ · ${passes?'满足约束':'不满足约束'}\n耗电 ${format(energy)} kWh\n`+
      (reason?`无可行解：${reason}`:`最低恒功率 ≈ ${format(minimum)} kW\n对应耗电 ≈ ${format(minEnergy)} kWh`),!passes);
    return heat;
  }
  function bind(button,fn,out=c.live){
    button.onclick=()=>{
      try{fn();}catch(e){report(out,e.message,true);status(e.message,true);}
    };
  }
  bind(c.save,()=>{
    const t=Object.fromEntries(metricKeys.map(k=>[k,['low','high'].includes(k)?c[k].valueAsNumber:c[k].value.trim()]));
    if(config?.heat)t.heat=config.heat;
    save(t);
    if(!active)disconnect();
  });
  bind(c.clear,()=>save(config?.heat?{heat:config.heat}:undefined));
  bind(c.watch,()=>{
    if(!config?.asset)return;
    active=true;
    c.watch.disabled=true;
    c.stop.disabled=false;
    report(c.live,'等待快照…');
    send('twin:watch',{token:++token});
  });
  bind(c.stop,disconnect);
  device.oninput=()=>{
    disconnect();
    c.watch.disabled=true;
    report(c.live,'配置已编辑 · 应用后可连接');
  };
  lab.oninput=()=>report(c.result,'参数已修改，请重新试算');
  bind(c.run,calculate,c.result);
  bind(c.keep,()=>save({...config,heat:calculate()}),c.result);
  bind(c.seed,()=>{
    if(point)paint();
    if(!point || c.seed.disabled)throw Error('请先连接有效的摄氏温度测点');
    c.initial.value=point.value;
    report(c.result,'已复制瞬时值 · 请确认初温并重新试算');
  },c.result);
  refresh();
  return {refresh,receive};
}
