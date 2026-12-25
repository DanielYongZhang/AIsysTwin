export function unpack(buffer) {
  if (buffer.byteLength<72 || buffer.byteLength%4) throw Error('预览包长度不正确');
  const u=new Uint32Array(buffer),f=new Float32Array(buffer);
  const [magic,records,fragments,eligible,count,triangles,vertices,skipped,mismatch,distant,low,high]=u;
  if(magic!==0x31545341 || !count || count>120000 || triangles>2e6 || vertices>2e6 ||
     u.length!==18+6*count+3*(triangles+vertices)) throw Error('无法识别的轻量模型');
  const origin=Array.from(new Float64Array(buffer,48,3));
  const positions=new Float32Array(vertices*3), indices=new Uint32Array(triangles*3);
  const parts=[],byId=new Map();
  let p=18,v=0,t=0;
  for(let i=0;i<count;i++){
    const [id,node,record,color,n,k]=u.subarray(p,p+6);p+=6;
    if(!k||!n||k%3||k+t>indices.length||v+n>vertices||byId.has(id)||id>=fragments) throw Error('片段索引异常');
    const part={id,node,record,color,v,n,start:t,length:k};
    parts.push(part);byId.set(id,part);
    positions.set(f.subarray(p,p+3*n),3*v);p+=3*n;
    for(let j=0;j<k;j++){
      const x=u[p++];
      if(x>=n)throw Error('三角面索引越界');
      indices[t++]=v+x;
    }
    v+=n;
  }
  if(p!==u.length||v!==vertices||t!==triangles*3||!positions.every(Number.isFinite)) throw Error('几何数据不完整');
  return {parts,byId,positions,indices,origin,stats:{records,fragments,eligible,count,triangles,vertices,
    skipped,mismatch,distant,sourceTriangles:high*4294967296+low}};
}

export function command(text,current={}) {
  const next={...current};
  const instruction=text.replace(/^(?:请)?(?:把|将)?(?:选中的?片段|当前片段|它)?\s*/,'');
  const move=instruction.match(/^(?:沿\s*)?([XYZ])\s*(?:轴)?\s*(?:移动|平移)\s*([+-]?\d+(?:\.\d+)?)\s*(?:模型单位)?$/i);
  const tint=instruction.match(/^(?:改成|改为|设为)(红|蓝|绿|橙|黄)色$/);
  if(move){
    const axis=move[1].toLowerCase();
    next[axis]=(next[axis]??0)+Number(move[2]);
    if(Math.abs(next[axis])>1e7)throw Error('位移过大');
  } else if(tint) next.color=({红:0xe45548,蓝:0x2d85f4,绿:0x15c18c,橙:0xff923b,黄:0xffce48})[tint[1]];
  else if(text==='隐藏')next.hidden=true;
  else if(text==='显示')next.hidden=false;
  else if(text==='还原')return current.rows?{asset:current.asset,rows:current.rows}:{};
  else throw Error('支持：改为蓝色、沿 X 移动 500、隐藏、显示、还原。单位沿用源模型，未校准。');
  return next;
}

// CSV: equal-duration intervals, one row per asset and timestamp.
// Compare observed, operator-approved modes. Never synthesize operating settings.
export function readSeries(text,asset) {
  if(!asset || !text.trim()) throw Error('需要选择片段并填写设备编号');
  const [header,...lines]=text.trim().split(/\r?\n/);
  if(header!=='timestamp,asset,mode,tonnes,kWh,compliant') throw Error('表头应为 timestamp,asset,mode,tonnes,kWh,compliant');
  const rows=[];
  for(const line of lines){
    const fields=line.split(',').map(x=>x.trim());
    const [time,id,mode,load,energy,valid]=fields;
    if(id!==asset)continue;
    const stamp=Date.parse(time);
    if(fields.length!==6 || !Number.isFinite(stamp) || !/(Z|[+-]\d{2}:\d{2})$/.test(time) ||
      !mode || !load || !energy || !(+load>0) || !(+energy>=0) || !Number.isFinite(+load + +energy) ||
      !Number.isFinite(+energy/+load) || !['0','1'].includes(valid))throw Error('数据无效，请检查时区、处理量、耗电及合规标记');
    rows.push({time,stamp,mode,load:+load,energy:+energy,ok:valid==='1'});
  }
  if(!rows.length)throw Error('没有匹配该编号的数据');
  rows.sort((a,b)=>a.stamp-b.stamp);
  const step=rows.length>1?rows[1].stamp-rows[0].stamp:0;
  if(rows.some((r,i)=>i && (step<=0||r.stamp-rows[i-1].stamp!==step)))throw Error('时间重复或间隔不一致');
  return rows;
}

export function evaluate(rows) {
  if(!rows?.length)throw Error('未绑定有效运行数据');
  const modes=[...new Set(rows.map(r=>r.mode))];
  if(modes.length>100)throw Error('模式过多，请先按设备及工况分类');
  const mid=Math.floor(rows.length*0.6);
  const target=rows.slice(0,mid).reduce((sum,r)=>sum+r.load,0)/mid;
  function score(mode,set){
    const all=set.filter(r=>r.mode===mode);
    if(all.some(r=>!r.ok))return null;
    const group=all.filter(r=>Math.abs(r.load-target)<=0.05*target);
    if(group.length<3)return null;
    return group.reduce((s,r)=>s+r.energy,0)/group.reduce((s,r)=>s+r.load,0);
  }
  const candidates=modes.map(mode=>({mode,train:score(mode,rows.slice(0,mid))}))
    .filter(r=>r.train!==null).sort((a,b)=>a.train-b.train);
  if(candidates.length<2)throw Error('训练期缺少两种合规、负荷相近且各至少 3 条的运行方式');
  const [a,b]=candidates;
  const test=rows.slice(mid),first=score(a.mode,test),other=score(b.mode,test);
  if(first===null||other===null)throw Error('留出期数据不足或存在不合规记录，无法比较');
  return {mode:a.mode,reference:b.mode,first,other,confirmed:first<other};
}
