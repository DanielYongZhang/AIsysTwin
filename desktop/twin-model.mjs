// C dT/dt = η P − UA (T − Ta). All powers are in kW and C is in kJ/K.
export const heatFields = {
  capacity:['总热容 kJ/K',0.001,1e9],
  loss:['散热 kW/K',0,1e6],
  efficiency:['效率 %',0.01,100],
  ambient:['环境 ℃',-273.15,3000],
  initial:['初温 ℃',-273.15,3000],
  minutes:['时长 min',0.01,10080],
  power:['电功率 kW',0,1e6],
  maxPower:['功率上限 kW',0,1e6],
  target:['终温下限 ℃',-273.15,3000],
  ceiling:['全程上限 ℃',-273.15,3000]
};

function object(value){
  return value!==null && typeof value==='object' && !Array.isArray(value);
}
function checkFields(data,fields){
  if(!object(data) || Object.keys(data).some(k=>!Object.hasOwn(fields,k)))throw Error('配置字段无效');
}

export function solveHeat(h){
  checkFields(h,heatFields);
  for(const [k,[name,min,max]] of Object.entries(heatFields)){
    if(!Number.isFinite(h[k]) || h[k]<min || h[k]>max)throw Error(`${name} 范围 ${min} 至 ${max}`);
  }
  const {capacity,loss,efficiency,ambient,initial,minutes,power,maxPower,target,ceiling}=h;
  if(power>maxPower)throw Error('试算功率超过功率上限');
  if(target>ceiling)throw Error('终温下限不能超过全程上限');
  const seconds=minutes*60;
  const x=loss*seconds/capacity;
  const decay=-Math.expm1(-x);
  const passive=initial+(ambient-initial)*decay;
  const gain=efficiency/100*(seconds/capacity)*(x===0 ? 1 : decay/x);
  const end=passive+power*gain;
  // For constant inputs T(t) is monotone. Its maximum is at an endpoint.
  const reason=initial>ceiling ? '初温已超过上限' :
    passive>ceiling ? '无加热也会超温' :
    passive+maxPower*gain<target ? '最大功率仍无法达标' : '';
  const minimum=reason ? null : Math.min(maxPower,Math.max(0,(target-passive)/gain));
  return {
    end,energy:power*minutes/60,passes:initial<=ceiling && end<=ceiling && end>=target,
    reason,minimum,minEnergy:reason ? null : minimum*minutes/60
  };
}

export const deviceFields={
  asset:['设备编号',64],name:['设备名称',64],group:['系统 / 区域',64],
  metric:['测点',48],unit:['单位',16],note:['越限处置提示',120]
};
const fields={...deviceFields,low:true,high:true,action:true,color:true,heat:true};
export function validateTwin(t){
  checkFields(t,fields);
  // Heat calculations may be saved on an unmapped fragment.
  if(Object.hasOwn(t,'heat'))solveHeat(t.heat);
  if(t.heat && Object.keys(t).length===1)return t;
  for(const [key,[label,max]] of Object.entries(deviceFields)){
    const s=t[key];
    if(typeof s!=='string' || s.length>max || s!==s.trim() || /[\u0000-\u001f]/.test(s) ||
        (!s && ['asset','metric','unit'].includes(key)))throw Error(`请检查${label}（最多 ${max} 字）`);
  }
  if(!Number.isFinite(t.low) || !Number.isFinite(t.high) || t.low>=t.high)throw Error('需填写上下限，且下限小于上限');
  if(!['both','color','event'].includes(t.action) || typeof t.color!=='string' ||
     !/^#[\da-f]{6}$/i.test(t.color))throw Error('越限动作或颜色无效');
  return t;
}

export const lifetime=30000;
export function readPoint(text,t,now=Date.now()){
  validateTwin(t);
  if(!t.asset)throw Error('请先配置设备');
  let point;
  try{point=JSON.parse(text);}catch{throw Error('JSON 格式无效');}
  if(!object(point) || point.asset!==t.asset || point.metric!==t.metric || point.unit!==t.unit)
    throw Error('设备、测点或单位不匹配');
  const {value,timestamp}=point;
  if(!Number.isFinite(value))throw Error('value 必须是有限数字');
  if(typeof timestamp!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(timestamp))
    throw Error('timestamp 必须是 UTC 时间');
  const stamp=Date.parse(timestamp);
  const iso=timestamp.includes('.')?timestamp:timestamp.slice(0,-1)+'.000Z';
  if(!Number.isFinite(stamp) || new Date(stamp).toISOString()!==iso)
    throw Error('时间无效');
  if(stamp>now || now-stamp>=lifetime)throw Error('时间超前或数据已过期');
  return {value,stamp,level:value<t.low?'低限':value>t.high?'高限':'正常'};
}
