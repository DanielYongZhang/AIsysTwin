import {strFromU8,unzipSync} from 'fflate';

// Point lists: CSV / TSV or the first worksheet of an XLSX, with empty cells preserved.
export function csv(text){
  const rows=[];let row=[],cell='',quoted=false;
  const first=text.split('\n',1)[0],mark=first.includes('\t')?'\t':first.includes(';')&&!first.includes(',')?';':',';
  for(let i=text.charCodeAt(0)===0xfeff?1:0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=c;}
    else if(c==='"'&&!cell)quoted=true;
    else if(c===mark){row.push(cell.trim());cell='';}
    else if(c==='\n'){row.push(cell.trim());rows.push(row);row=[];cell='';}
    else if(c!=='\r')cell+=c;
  }
  if(cell||row.length){row.push(cell.trim());rows.push(row);}
  return rows.filter(r=>r.some(Boolean));
}
// Excel on Chinese Windows often saves CSV as GBK.
export function decode(bytes){
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return new TextDecoder('gb18030').decode(bytes);}
}
const xml=s=>new DOMParser().parseFromString(s,'application/xml');
// Worksheets in the order shown in Excel: [{name,file}].
function book(bytes,parseXML){
  const f=unzipSync(bytes,{filter:f=>/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels)$/.test(f.name)&&f.originalSize<4<<20}),main=f['xl/workbook.xml'],rels=f['xl/_rels/workbook.xml.rels'];
  if(!main||!rels)return [];
  const list=(b,tag)=>Array.from(parseXML(strFromU8(b)).getElementsByTagName(tag)),at=new Map(list(rels,'Relationship').map(r=>[r.getAttribute('Id'),r.getAttribute('Target')]));
  return list(main,'sheet').map(s=>({name:s.getAttribute('name'),file:'xl/'+String(at.get(s.getAttribute('r:id'))??'').replace(/^\/?(xl\/)?/,'')})).filter(s=>/worksheets\/sheet\d+\.xml$/.test(s.file));
}
export async function sheets(file){
  if(!/\.xlsx$/i.test(file.name))return ['数据'];
  const names=book(new Uint8Array(await file.arrayBuffer()),xml).map(s=>s.name);return names.length?names:['工作表'];
}
export function xlsx(bytes,parseXML,sheet){
  const listed=book(bytes,parseXML),wanted=(listed.find(s=>s.name===sheet)??listed[0])?.file;
  let total=0;
  const files=unzipSync(bytes,{filter:f=>{
    if(!/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(f.name))return false;
    total+=f.originalSize;
    if(total>32<<20)throw Error('表格解压后过大');
    return true;
  }});
  const doc=name=>{
    const source=strFromU8(files[name]);
    if(/<!DOCTYPE/i.test(source))throw Error('不支持的表格内容');
    return parseXML(source);
  };
  const tags=(root,name)=>Array.from(root.getElementsByTagName(name));
  const strings=files['xl/sharedStrings.xml']?tags(doc('xl/sharedStrings.xml'),'si').map(si=>tags(si,'t').map(t=>t.textContent).join('')):[];
  const first=files[wanted]?wanted:Object.keys(files).filter(n=>n.includes('worksheets')).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))[0];
  if(!first)throw Error('没有找到工作表');
  return tags(doc(first),'row').map(row=>{
    const cells=[];
    for(const c of tags(row,'c')){
      const letters=/^[A-Z]+/.exec(c.getAttribute('r')||'')?.[0];
      const at=letters?[...letters].reduce((n,x)=>n*26+x.charCodeAt(0)-64,0)-1:cells.length;
      if(at>200)continue;
      const kind=c.getAttribute('t'),v=tags(c,'v')[0]?.textContent??'';
      cells[at]=(kind==='s'?strings[Number(v)]??'':kind==='inlineStr'?tags(c,'t').map(t=>t.textContent).join(''):v).trim();
    }
    return Array.from(cells,v=>v??'');
  }).filter(r=>r.some(Boolean));
}
export async function readTable(file,sheet){
  if(file.size>16<<20)throw Error('表格超过 16 MB');
  const rows=/\.xlsx$/i.test(file.name)?xlsx(new Uint8Array(await file.arrayBuffer()),xml,sheet):
    csv(decode(await file.arrayBuffer()));
  if(rows.length<2)throw Error('表格至少需要表头和一行数据');
  return {name:file.name,header:rows[0],rows:rows.slice(1,limit+1),total:rows.length-1};
}
const limit=2000;

const clean=s=>s.toLowerCase().replace(/[\s_\-·.()（）]/g,'');
// Never guess identity: only a unique best name match is placed automatically.
export function classify(query,items){
  if(!items.length)return {state:'none',candidates:[]};
  const q=clean(query),exact=items.filter(i=>clean(i.name)===q);
  const pool=exact.length?exact:items.filter(i=>clean(i.name).includes(q));
  const unique=pool.length===1&&pool[0].same===1;
  return {state:unique?'matched':'ambiguous',item:unique?pool[0]:null,candidates:(pool.length?pool:items).slice(0,5)};
}
