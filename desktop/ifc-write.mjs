// IFC4 text writer: one tessellated product per object, with names, colours and properties.
// items: [{name,type,tag,guid,props,parts:[{v,c?,i,color?,at}]}] with v in model units relative to `at`.
const letters='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
export function guid(){
  const b=crypto.getRandomValues(new Uint8Array(16));let s=letters[b[0]>>6]+letters[b[0]&63];
  for(let k=1;k<16;k+=3){const n=b[k]<<16|b[k+1]<<8|b[k+2];s+=letters[n>>18&63]+letters[n>>12&63]+letters[n>>6&63]+letters[n&63];}
  return s;
}
const plain=/^[ !#-&(-[\]-~]*$/;
export function str(v){
  const s=String(v??'');if(plain.test(s))return `'${s}'`;
  let out='';for(const ch of s){const c=ch.codePointAt(0);out+=ch==="'"?"''":ch==='\\'?'\\\\':c>=32&&c<127?ch:c<0x10000?`\\X2\\${c.toString(16).toUpperCase().padStart(4,'0')}\\X0\\`:`\\X4\\${c.toString(16).toUpperCase().padStart(8,'0')}\\X0\\`;}
  return `'${out.replace(/\\X0\\\\X2\\/g,'')}'`;
}
const real=(n,d=4)=>{const s=Number(n.toFixed(d)).toString();return /e/.test(s)?'0.':s.includes('.')?s:s+'.';};
// Attributes after Tag, for the classes we write. Anything else becomes a proxy.
const extra={IFCWALL:'$',IFCSLAB:'$',IFCBEAM:'$',IFCCOLUMN:'$',IFCMEMBER:'$',IFCPLATE:'$',IFCROOF:'$',IFCSTAIR:'$',IFCRAMP:'$',IFCRAILING:'$',IFCCOVERING:'$',IFCFOOTING:'$',IFCPILE:'$,$',IFCCURTAINWALL:'$',IFCSTAIRFLIGHT:'$,$,$,$,$',
  IFCDOOR:'$,$,$,$,$',IFCWINDOW:'$,$,$,$,$',IFCBUILDINGELEMENTPROXY:'$',IFCGEOGRAPHICELEMENT:'$',IFCCIVILELEMENT:'',IFCFURNISHINGELEMENT:'',IFCFLOWTERMINAL:'',IFCFLOWSEGMENT:'',IFCFLOWFITTING:'',IFCFLOWCONTROLLER:'',IFCFLOWMOVINGDEVICE:'',IFCENERGYCONVERSIONDEVICE:'',IFCFLOWSTORAGEDEVICE:'',IFCFLOWTREATMENTDEVICE:'',IFCDISTRIBUTIONELEMENT:'',IFCTRANSPORTELEMENT:'$'};
const alias={IFCWALLSTANDARDCASE:'IFCWALL',IFCSLABSTANDARDCASE:'IFCSLAB',IFCBEAMSTANDARDCASE:'IFCBEAM',IFCCOLUMNSTANDARDCASE:'IFCCOLUMN',IFCMEMBERSTANDARDCASE:'IFCMEMBER',IFCPLATESTANDARDCASE:'IFCPLATE',IFCDOORSTANDARDCASE:'IFCDOOR',IFCWINDOWSTANDARDCASE:'IFCWINDOW',IFCFURNITURE:'IFCFURNISHINGELEMENT'};
export const ifcClass=type=>{const t=String(type??'').toUpperCase(),n=alias[t]??t;return Object.hasOwn(extra,n)?n:'IFCBUILDINGELEMENTPROXY';};

export function* writeIFC({name,unit,items,note=''}){
  let n=0,buffer='';const id=()=>'#'+(++n),row=(k,body)=>{buffer+=`${k}=${body};\n`;return k;},line=body=>row(id(),body),k=1/unit;
  const now=new Date();
  buffer+=`ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');\nFILE_NAME(${str(name+'.ifc')},'${now.toISOString().slice(0,19)}',(''),(''),'AIsysTwin 1.4','AIsysTwin 1.4','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n`;
  const zero=line('IFCCARTESIANPOINT((0.,0.,0.))'),axis=line(`IFCAXIS2PLACEMENT3D(${zero},$,$)`),
    context=line(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${axis},$)`),body=line(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${context},$,.MODEL_VIEW.,$)`),
    units=line(`IFCUNITASSIGNMENT((${line('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)')},${line('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)')},${line('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)')},${line('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')}))`),
    project=line(`IFCPROJECT('${guid()}',$,${str(name)},${note?str(note):'$'},$,$,$,(${context}),${units})`),
    place=parent=>line(`IFCLOCALPLACEMENT(${parent??'$'},${axis})`),site0=place(),site=line(`IFCSITE('${guid()}',$,'Site',$,$,${site0},$,$,.ELEMENT.,$,$,$,$,$)`),
    b0=place(site0),building=line(`IFCBUILDING('${guid()}',$,${str(name)},$,$,${b0},$,$,.ELEMENT.,$,$,$)`),s0=place(b0),storey=line(`IFCBUILDINGSTOREY('${guid()}',$,'Level 0',$,$,${s0},$,$,.ELEMENT.,0.)`);
  line(`IFCRELAGGREGATES('${guid()}',$,$,$,${project},(${site}))`);line(`IFCRELAGGREGATES('${guid()}',$,$,$,${site},(${building}))`);line(`IFCRELAGGREGATES('${guid()}',$,$,$,${building},(${storey}))`);
  const styles=new Map(),seen=new Set(),members=[];
  const style=hex=>{
    if(!styles.has(hex)){const c=parseInt(hex.slice(1),16),rgb=line(`IFCCOLOURRGB($,${[c>>16,c>>8&255,c&255].map(v=>real(v/255,4)).join(',')})`);styles.set(hex,line(`IFCSURFACESTYLE($,.BOTH.,(${line(`IFCSURFACESTYLESHADING(${rgb},0.)`)}))`));}
    return styles.get(hex);
  };
  const byte=x=>Math.round(255*Math.min(1,Math.max(0,x))).toString(16).padStart(2,'0');
  for(const item of items){
    const sets=[],origin=item.parts[0]?.at??[0,0,0];
    for(const p of item.parts){
      // Split by colour: every face set carries one style.
      const groups=new Map();
      for(let t=0;t<p.i.length;t+=3){const a=p.i[t],key=p.color??`#${byte(p.c[3*a])}${byte(p.c[3*a+1])}${byte(p.c[3*a+2])}`;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p.i[t],p.i[t+1],p.i[t+2]);}
      const off=[0,1,2].map(j=>p.at[j]-origin[j]);
      for(const [color,index] of groups){
        const used=new Map(),points=[],faces=[];
        for(let t=0;t<index.length;t+=3){
          const f=[];
          for(let j=0;j<3;j++){
            const v=index[t+j],q=[0,1,2].map(m=>real((p.v[3*v+m]+off[m])*k)),key=q.join();
            let at=used.get(key);if(at===undefined){at=points.length+1;used.set(key,at);points.push(`(${key})`);}f.push(at);
          }
          if(f[0]!==f[1]&&f[1]!==f[2]&&f[0]!==f[2])faces.push(`(${f.join()})`);
        }
        if(!faces.length)continue;
        const list=line(`IFCCARTESIANPOINTLIST3D((${points.join()}))`),set=line(`IFCTRIANGULATEDFACESET(${list},$,$,(${faces.join()}),$)`);
        line(`IFCSTYLEDITEM(${set},(${style(color)}),$)`);sets.push(set);
        if(buffer.length>1<<20){yield buffer;buffer='';}
      }
    }
    if(!sets.length)continue;
    const point=line(`IFCCARTESIANPOINT((${origin.map(v=>real(v*k)).join()}))`),turn=line(`IFCAXIS2PLACEMENT3D(${point},$,$)`),at=line(`IFCLOCALPLACEMENT(${s0},${turn})`),
      shape=line(`IFCPRODUCTDEFINITIONSHAPE($,$,(${line(`IFCSHAPEREPRESENTATION(${body},'Body','Tessellation',(${sets.join()}))`)}))`),type=ifcClass(item.type);
    let g=/^[0-3][0-9A-Za-z_$]{21}$/.test(item.guid??'')?item.guid:guid();if(seen.has(g))g=guid();seen.add(g);
    const label=item.kind?str(item.kind):'$',product=line(`${type}('${g}',$,${str(item.name)},$,${label},${at},${shape},${item.tag?str(item.tag):'$'}${extra[type]?','+extra[type]:''})`);
    members.push(product);
    const props=Object.entries(item.props??{}).slice(0,80);
    if(props.length){
      const values=props.map(([key,v])=>line(`IFCPROPERTYSINGLEVALUE(${str(key.slice(0,250))},$,${typeof v==='number'?`IFCREAL(${real(v,6)})`:`IFCTEXT(${str(v)})`},$)`));
      line(`IFCRELDEFINESBYPROPERTIES('${guid()}',$,$,$,(${product}),${line(`IFCPROPERTYSET('${guid()}',$,'AIsysTwin',$,(${values.join()}))`)})`);
    }
    if(buffer.length>1<<20){yield buffer;buffer='';}
  }
  if(!members.length)throw Error('没有可导出的三维内容');
  line(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid()}',$,$,$,(${members.join()}),${storey})`);
  yield buffer+'ENDSEC;\nEND-ISO-10303-21;\n';
}
