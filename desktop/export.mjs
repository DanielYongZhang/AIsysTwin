import * as T from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {bodyGeometry,elementGeometry} from './elements.mjs';
import {bodySize,types} from './devices.mjs';
import {library} from './library.mjs';
import {writeIFC} from './ifc-write.mjs';

const turned=(g,angle)=>{
  if(!angle)return g;
  const a=angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a),v=g.v.slice();
  for(let i=0;i<v.length;i+=3){const x=v[i],y=v[i+1];v[i]=x*c-y*s;v[i+1]=x*s+y*c;}
  return {...g,v};
};
const facts=text=>{
  const out={};for(const f of String(text??'').split('; ')){const i=f.indexOf('=');if(i>0)out[f.slice(0,i).trim()]=f.slice(i+1).trim();}
  return out;
};
const elementClass={building:'IfcBuildingElementProxy',road:'IfcCivilElement',area:'IfcGeographicElement',wall:'IfcWall'};
// Everything exportable as named items with geometry in model units. `only` limits original parts to a set of fragments.
export async function collect({data,positions,colors,changes,overlay,native,blank,indexed,only=null,created=true}){
  const items=[],skipped={texts:0,icons:0},{state}=overlay;let triangles=0;
  if(!blank&&only!==false){
    const byNode=new Map();
    for(const p of data.parts){if(changes[p.id]?.hidden||(only&&!only.has(p.id)))continue;if(!byNode.has(p.node))byNode.set(p.node,[]);byNode.get(p.node).push(p);}
    const nodes=[...byNode.keys()],names=new Map();
    if(indexed)for(let i=0;i<nodes.length;i+=3000)for(const n of await native('names',{nodes:nodes.slice(i,i+3000)}))if(n.node!==undefined)names.set(n.node,n);
    for(const [node,parts] of byNode){
      const n=names.get(node)??{},info=state.info[node]??{},f=facts(n.facts),{GlobalId,Tag,...rest}=f;
      const list=parts.map(p=>{
        const v=new Float32Array(p.n*3),o=[positions[p.v*3],positions[p.v*3+1],positions[p.v*3+2]];
        for(let k=0;k<v.length;k++)v[k]=positions[p.v*3+k]-o[k%3];
        triangles+=p.length/3;
        return {v,i:data.indices.slice(p.start,p.start+p.length).map(x=>x-p.v),color:'#'+(changes[p.id]?.color??p.color).toString(16).padStart(6,'0'),at:o.map((x,k)=>x+data.origin[k])};
      });
      const plain=/^(LcDgn|Smart |lcodp|合成部分)/i.test(n.name??'');
      items.push({name:info.name||(plain&&n.parent?`${n.parent} · ${n.name}`:n.name)||`构件 ${node}`,type:n.kind,kind:/^Ifc/i.test(n.kind??'')?undefined:n.kind,guid:GlobalId,tag:Tag??String(node),props:{...rest,...info.props},parts:list});
    }
  }
  if(created){
    for(const e of state.elements){
      if(e.hidden)continue;if(e.kind==='text'){skipped.texts++;continue;}if(e.kind==='plan')continue;
      const g=turned(elementGeometry(e,state),e.angle);triangles+=g.i.length/3;
      items.push({name:e.name,type:elementClass[e.kind]??'IfcBuildingElementProxy',kind:e.kind==='equipment'?library[e.model].name:undefined,tag:e.id,props:{...e.props,...(e.assumed?{说明:'推测内容，未经实测'}:{}),...(e.note?{备注:e.note}:{})},parts:[{...g,at:e.at}]});
    }
    for(const d of state.devices){
      if(!d.body){skipped.icons++;continue;}
      const g=turned(bodyGeometry(d.body.model,bodySize(d,state.unit),d.body.color??library[d.body.model].color),d.angle);triangles+=g.i.length/3;
      items.push({name:d.name,type:'IfcBuildingElementProxy',kind:types[d.type].name,tag:d.id,props:{设备编号:d.id,类型:types[d.type].name,...(d.suggested?{说明:'建议位置，待确认'}:{}),...(d.note?{备注:d.note}:{})},parts:[{...g,at:d.at}]});
    }
  }
  return {items,skipped,triangles};
}
const base64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);};
async function glb(name,items,unit){
  const scene=new T.Scene(),root=new T.Group(),materials=new Map(),k=1/unit;scene.name=name;root.name=name;root.rotation.x=-Math.PI/2;scene.add(root);
  // Keep coordinates small: the file is centred and the offset recorded.
  const mid=[0,1,2].map(j=>{const a=items.map(x=>x.parts[0].at[j]).sort((x,y)=>x-y);return j===2?a[Math.floor(a.length*.02)]:(a[Math.floor(a.length*.02)]+a[Math.ceil(a.length*.98)-1])/2;});
  root.userData={originMetres:mid.map(v=>v*k)};
  for(const item of items){
    const holder=item.parts.length>1?new T.Group():root;if(holder!==root){holder.name=item.name;holder.userData=item.props;root.add(holder);}
    for(const p of item.parts){
      const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(p.v.map(v=>v*k),3));g.setIndex(new T.BufferAttribute(new Uint32Array(p.i),1));
      const key=p.color??'vertex';if(!materials.has(key))materials.set(key,new T.MeshStandardMaterial({color:p.color??'#ffffff',vertexColors:!p.color,roughness:.8,metalness:0,side:T.DoubleSide}));
      if(!p.color)g.setAttribute('color',new T.BufferAttribute(p.c.slice(),3));
      const m=new T.Mesh(g,materials.get(key));m.position.set(...p.at.map((v,j)=>(v-mid[j])*k));if(holder===root){m.name=item.name;m.userData=item.props;}holder.add(m);
    }
  }
  scene.updateMatrixWorld(true);
  return new Uint8Array(await new GLTFExporter().parseAsync(scene,{binary:true}));
}
export async function exportModel({format,name,items,unit,native,folder=false,title=name}){
  if(!items.length)throw Error('没有可导出的三维内容');
  const file=await native('exportBegin',{name,ext:format,folder});
  try{
    if(format==='ifc'){for(const text of writeIFC({name:title,unit,items,note:'由 AIsysTwin 导出的网格模型，不含参数化信息'}))await native('exportChunk',{text});}
    else{const bytes=await glb(name,items,unit);for(let i=0;i<bytes.length;i+=3<<20)await native('exportChunk',{data:base64(bytes.subarray(i,i+(3<<20)))});}
    return {name:file,bytes:await native('exportEnd')};
  }catch(e){await native('exportEnd',{cancel:true}).catch(()=>{});throw e;}
}
export async function exportText({name,ext,text,native}){
  await native('exportBegin',{name,ext,folder:true});await native('exportChunk',{text});await native('exportEnd');
}
