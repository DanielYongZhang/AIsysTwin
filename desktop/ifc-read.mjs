// IFC -> the same mesh, index and property files the NWD reader produces.
// usage: node ifc-read.mjs LIBRARY MODEL.ifc OUT.atmesh OUT.tsv
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {join} from 'node:path';

const [,,library,source,meshFile,tableFile]=process.argv;
const fail=text=>{process.stdout.write(JSON.stringify({error:text})+'\n');process.exit(1);};
try{
  if(statSync(source).size>800<<20)fail('IFC 文件超过 800 MB');
  const W=createRequire(join(library,'package.json'))(join(library,'web-ifc-api-node.js'));
  const api=new W.IfcAPI();api.SetWasmPath(library+'/',true);await api.Init();api.SetLogLevel(W.LogLevel?.LOG_LEVEL_OFF??6);
  const bytes=new Uint8Array(readFileSync(source));
  if(!new TextDecoder().decode(bytes.subarray(0,200)).includes('ISO-10303-21'))fail('不是有效的 IFC 文件（仅支持文本格式 .ifc）');
  const model=api.OpenModel(bytes,{COORDINATE_TO_ORIGIN:false});
  if(model<0)fail('无法解析这个 IFC 文件');
  const ids=type=>{const v=api.GetLineIDsWithType(model,type,true),out=[];for(let i=0;i<v.size();i++)out.push(v.get(i));return out;};
  const line=id=>{try{return api.GetLine(model,id);}catch{return null;}};
  const text=v=>v==null?'':String(v.value??v).replace(/[\t\r\n;]+/g,' ').trim();
  const refs=v=>(Array.isArray(v)?v:v?[v]:[]).map(r=>r.value).filter(Number.isInteger);

  // Spatial tree
  const children=new Map(),parentOf=new Map(),link=(p,c)=>{if(parentOf.has(c)||p===c)return;parentOf.set(c,p);if(!children.has(p))children.set(p,[]);children.get(p).push(c);};
  for(const id of ids(W.IFCRELAGGREGATES)){const r=line(id);if(r)for(const c of refs(r.RelatedObjects))link(r.RelatingObject.value,c);}
  for(const id of ids(W.IFCRELCONTAINEDINSPATIALSTRUCTURE)){const r=line(id);if(r)for(const c of refs(r.RelatedElements))link(r.RelatingStructure.value,c);}
  // Properties
  const props=new Map(),cache=new Map();
  const set=id=>{
    if(cache.has(id))return cache.get(id);
    const s=line(id),out=[];cache.set(id,out);if(!s)return out;
    const name=text(s.Name);
    for(const p of refs(s.HasProperties)){const v=line(p);if(v?.NominalValue!=null)out.push(`${name}.${text(v.Name)}=${text(v.NominalValue)}`);}
    for(const q of refs(s.Quantities)){const v=line(q);if(!v)continue;const k=Object.keys(v).find(k=>/Value$/.test(k)&&v[k]!=null);if(k)out.push(`${name}.${text(v.Name)}=${text(v[k])}`);}
    return out;
  };
  const attach=(owner,list)=>{if(list.length)props.set(owner,[...(props.get(owner)??[]),...list]);};
  for(const id of ids(W.IFCRELDEFINESBYPROPERTIES)){const r=line(id);if(r)for(const o of refs(r.RelatedObjects))for(const p of refs(r.RelatingPropertyDefinition))attach(o,set(p));}
  for(const id of ids(W.IFCRELDEFINESBYTYPE)){
    const r=line(id),t=r&&line(r.RelatingType.value);if(!t)continue;
    const list=[...(text(t.Name)?[`Type=${text(t.Name)}`]:[]),...refs(t.HasPropertySets).flatMap(set)];
    for(const o of refs(r.RelatedObjects))attach(o,list);
  }

  // Geometry; web-ifc answers in metres with Y up.
  const parts=[],kinds=new Map();
  api.StreamAllMeshes(model,flat=>{
    const owner=flat.expressID,type=api.GetNameFromTypeCode(api.GetLineType(model,owner));kinds.set(owner,type);
    if(/^Ifc(Space|OpeningElement|OpeningStandardCase)$/i.test(type))return;
    for(let i=0;i<flat.geometries.size();i++){
      const g=flat.geometries.get(i),m=g.flatTransformation,geo=api.GetGeometry(model,g.geometryExpressID);
      const v=api.GetVertexArray(geo.GetVertexData(),geo.GetVertexDataSize()),index=api.GetIndexArray(geo.GetIndexData(),geo.GetIndexDataSize()).slice();
      const n=v.length/6,at=new Float64Array(n*3);
      const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
      for(let k=0;k<n;k++){
        const [x,y,z]=[v[6*k],v[6*k+1],v[6*k+2]];
        const w=[m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]],p=[w[0],-w[2],w[1]];
        for(let j=0;j<3;j++){at[3*k+j]=p[j];box[j]=Math.min(box[j],p[j]);box[j+3]=Math.max(box[j+3],p[j]);}
      }
      geo.delete?.();
      if(!index.length||!box.every(Number.isFinite))continue;
      const c=g.color,hex=[c.x,c.y,c.z].reduce((h,f)=>h*256+Math.round(255*Math.min(1,Math.max(0,f))),0);
      parts.push({owner,at,index,box,color:hex});
    }
  });
  if(!parts.length)fail('这个 IFC 没有可显示的三维外形');
  if(parts.length>4e6)fail('IFC 构件过多');

  // Preorder table: seq, parent, name, kind, summary
  const rows=[],seqOf=new Map(),owners=new Set(parts.map(p=>p.owner)),roots=ids(W.IFCPROJECT);
  const visit=start=>{
    const stack=[[start,0]];
    while(stack.length){
      const [id,parent]=stack.pop();if(seqOf.has(id))continue;
      const l=line(id)??{},type=kinds.get(id)??api.GetNameFromTypeCode(api.GetLineType(model,id)),seq=rows.length;seqOf.set(id,seq);
      const facts=[...(text(l.GlobalId)?[`GlobalId=${text(l.GlobalId)}`]:[]),...(text(l.Tag)?[`Tag=${text(l.Tag)}`]:[]),...(text(l.Description)?[`Description=${text(l.Description)}`]:[]),...new Set(props.get(id)??[])];
      rows.push([seq,parent,text(l.Name)||text(l.LongName)||type,type,facts.join('; ').slice(0,4000)]);
      for(const c of [...(children.get(id)??[])].reverse())stack.push([c,seq]);
    }
  };
  rows.push([0,-1,'','','']);
  for(const id of roots)visit(id);
  for(const id of owners)if(!seqOf.has(id)){let top=id;while(parentOf.has(top)&&!seqOf.has(parentOf.get(top)))top=parentOf.get(top);visit(top);}
  writeFileSync(tableFile,rows.map(r=>r.join('\t')).join('\n')+'\n');

  // One layer of at most two million triangles; the largest pieces win.
  const size=p=>{const d=[0,1,2].map(k=>p.box[k+3]-p.box[k]);return (d[0]*d[1]+d[1]*d[2]+d[0]*d[2])/Math.pow(8+p.index.length/3,.52);};
  const order=parts.map((p,i)=>({p,i,s:size(p)})).sort((a,b)=>b.s-a.s||a.i-b.i),keep=[];
  let tri=0,vert=0,total=0;for(const p of parts)total+=p.index.length/3;
  for(const o of order){const t=o.p.index.length/3,n=o.p.at.length/3;if(tri+t>2e6||vert+n>2e6||keep.length>=120000)continue;keep.push(o);tri+=t;vert+=n;}
  if(!keep.length)fail('单个构件过大，无法显示');
  const mid=k=>{const a=parts.map(p=>(p.box[k]+p.box[k+3])/2).sort((x,y)=>x-y);return [a[Math.floor(a.length*.01)],a[Math.ceil(a.length*.99)-1]];};
  const range=[0,1,2].map(mid),origin=range.map(([a,b])=>(a+b)/2);
  const words=18+6*keep.length+3*(tri+vert),buffer=new ArrayBuffer(words*4),u=new Uint32Array(buffer),f=new Float32Array(buffer);
  u.set([0x31545341,parts.length,parts.length,parts.length,keep.length,tri,vert,0,0,0,total,0]);new Float64Array(buffer,48,3).set(origin);
  let q=18;
  for(const {p,i} of keep){
    u.set([i,seqOf.get(p.owner),i,p.color,p.at.length/3,p.index.length],q);q+=6;
    for(let k=0;k<p.at.length;k++)f[q++]=p.at[k]-origin[k%3];
    u.set(p.index,q);q+=p.index.length;
  }
  writeFileSync(meshFile,new Uint8Array(buffer));
  const map=new Uint32Array(parts.length*2),bounds=new Float64Array(parts.length*6);
  parts.forEach((p,i)=>{map[2*i]=seqOf.get(p.owner);map[2*i+1]=1;bounds.set(p.box,6*i);});
  writeFileSync(meshFile+'.index',new Uint8Array(map.buffer));writeFileSync(meshFile+'.bounds',new Uint8Array(bounds.buffer));
  process.stdout.write(JSON.stringify({pages:1,parts:parts.length,shown:keep.length,triangles:tri,total,nodes:rows.length,core:[range[0][0],range[1][0],range[2][0],range[0][1],range[1][1],range[2][1]]})+'\n');
  api.CloseModel(model);process.exit(0);
}catch(e){fail('读取 IFC 失败：'+(e?.message||e));}
