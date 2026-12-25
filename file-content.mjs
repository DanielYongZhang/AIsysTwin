import {unzipSync,strFromU8} from 'fflate';

const mib=1024*1024;
export function fileKind(file){
  const ext=file.name.split('.').pop().toLowerCase();
  if(file.type.startsWith('audio/'))return 'audio';
  if(file.type.startsWith('image/')||/^(png|jpe?g|gif|webp|bmp|heic|avif)$/.test(ext))return 'image';
  if(file.type.startsWith('video/')||/^(mov|mp4|m4v|mkv|webm|avi)$/.test(ext))return 'video';
  if(file.type.startsWith('audio/')||/^(mp3|m4a|ogg|wav|flac|aac)$/.test(ext))return 'audio';
  if(/^(docx|xlsx|pptx|pdf|doc|rtf|dxf)$/.test(ext))return ext;
  if(file.type.startsWith('text/')||/^(txt|md|csv|tsv|json|xml|ifc|obj|mtl|gltf|geojson|log|yaml|yml|js|ts|py|css|html|sql|ini|step|stp|usda|srt|vtt)$/.test(ext))return 'text';
  return 'binary';
}
export function sizeLabel(bytes){
  return bytes<mib?`${Math.ceil(bytes/1024)} KB`:bytes<1024*mib?`${(bytes/mib).toFixed(1)} MB`:`${(bytes/1024/mib).toFixed(2)} GB`;
}

// Read only the required OOXML parts. Never resolve links or embedded objects.
async function office(file,kind){
  if(file.size>16*mib)throw Error('文档超过 16 MB');
  const parts={docx:/^word\/document\.xml$/,pptx:/^ppt\/slides\/slide\d+\.xml$/,xlsx:/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/};
  let total=0;
  const xml=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter(entry){
    if(!parts[kind].test(entry.name))return false;
    total+=entry.originalSize;
    if(total>8*mib)throw Error('解压后的正文过大');
    return true;
  }});
  const parse=name=>{
    const source=strFromU8(xml[name]);
    if(/<!DOCTYPE/i.test(source))throw Error('不支持的 XML');
    const doc=new DOMParser().parseFromString(source,'application/xml');
    if(doc.querySelector('parsererror'))throw Error('文档格式不完整');
    return doc;
  };
  const tags=(root,name)=>Array.from(root.getElementsByTagNameNS('*',name));
  const shared='xl/sharedStrings.xml';
  const strings=xml[shared]?tags(parse(shared),'si').map(t=>t.textContent):[];
  let text='';
  for(const name of Object.keys(xml).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))){
    if(name===shared)continue;
    const doc=parse(name);
    if(kind==='xlsx'){
      for(const row of tags(doc,'row')){
        text+=tags(row,'c').map(c=>c.getAttribute('t')==='s'?strings[Number(c.textContent)]:c.textContent).join('\t')+'\n';
        if(text.length>=12000)break;
      }
    }else{
      for(const p of tags(doc,'p')){
        text+=tags(p,'t').map(n=>n.textContent).join('')+'\n';
        if(text.length>=12000)break;
      }
    }
    if(text.length>=12000)break;
  }
  return text.trim();
}

async function extract(file,kind,online){
  if(['docx','pptx','xlsx'].includes(kind))return office(file,kind);
  if(['doc','pdf','rtf'].includes(kind)){
    if(!online)throw Error('需本机服务提取正文');
    if(file.size>16*mib)throw Error('文档超过 16 MB');
    const response=await fetch('/extract/'+kind,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-AIsysTwin':'local'},body:file});
    const result=await response.json();
    if(!response.ok)throw Error(result.error);
    return result.text;
  }
  const bytes=await file.slice(0,256*1024).arrayBuffer();
  const text=new TextDecoder().decode(bytes);
  if(text.includes('\0'))throw Error('二进制文件');
  if(kind!=='dxf')return text.trim();
  const lines=text.split(/\r?\n/);
  const entities={},layers=new Set();
  for(let i=0;i+1<lines.length;i+=2){
    const code=lines[i].trim(),value=lines[i+1].trim();
    if(code==='0'&&/^(LINE|LWPOLYLINE|POLYLINE|ARC|TEXT|MTEXT|CIRCLE|INSERT|SPLINE|DIMENSION)$/.test(value))entities[value]=(entities[value]||0)+1;
    if(code==='8'&&layers.size<100)layers.add(value);
  }
  return `DXF 抽样统计（最多 256 KB）：${JSON.stringify(entities)}\n图层：${[...layers].join('、')}\n${text}`;
}

function frame(element,w,h){
  const scale=Math.min(1,1280/Math.max(w,h));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(element,0,0,canvas.width,canvas.height);
  const data=canvas.toDataURL('image/jpeg',.78).split(',')[1];
  if(!data||data.length>1500000)throw Error('图片过大');
  return data;
}
function ready(media,event){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(false),7000);
    const finish=ok=>{
      clearTimeout(timer);
      media['on'+event]=media.onerror=null;
      if(ok)resolve();else reject(Error('浏览器无法解码媒体'));
    };
    media['on'+event]=()=>finish(true);
    media.onerror=()=>finish(false);
  });
}
async function visuals(item,capacity){
  if(item.kind==='image'){
    if(item.file.size>32*mib||item.file.type==='image/svg+xml')throw Error('不支持此图片转换');
    const img=new Image(),loaded=ready(img,'load');
    img.src=item.url;await loaded;
    return [frame(img,img.naturalWidth,img.naturalHeight)];
  }
  const video=document.createElement('video');
  video.muted=true;video.playsInline=true;
  try{
    const loaded=ready(video,'loadeddata');
    video.src=item.url;await loaded;
    if(!Number.isFinite(video.duration)||video.duration<.1)return [frame(video,video.videoWidth,video.videoHeight)];
    const frames=[];
    const count=Math.min(capacity,3);
    for(let i=0;i<count;i++){
      const seek=ready(video,'seeked');
      video.currentTime=video.duration*(i+.5)/count;
      await seek;
      frames.push(frame(video,video.videoWidth,video.videoHeight));
    }
    return frames;
  }finally{video.removeAttribute('src');video.load()}
}

export async function prepareFiles(batch,model,online){
  const files=[],images=[];
  let remaining=24000,read=0;
  for(const [index,item] of batch.items.entries()){
    const {kind,file,path,folder}=item;
    const info={name:path.slice(0,320),size:file.size,detail:'仅文件信息'};
    files.push(info);
    if(index>=40){info.detail='超过前 40 个文件，仅列名称';continue}
    if(folder&&!batch.includeFolder){info.detail='目录清单';continue}
    try{
      if(kind==='binary')continue;
      if(kind==='audio'){info.detail='可播放，未转写';continue}
      if(kind==='image'||kind==='video'){
        if(!model){info.detail='本地预览';continue}
        if(!model.vision){info.detail='模型未声明支持视觉，仅文件信息';continue}
        if(images.length>=4){info.detail='已达 4 张画面上限';continue}
        const frames=await visuals(item,4-images.length);
        const start=images.length+1;
        images.push(...frames);
        info.detail=kind==='image'?`图片 ${start}`:`视频抽帧 ${frames.length} 张，从图片 ${start} 开始，无音轨`;
        read++;
      }else if(remaining){
        const text=await extract(file,kind,online);
        if(!text)throw Error('未提取到文字');
        info.text=text.slice(0,Math.min(12000,remaining));
        remaining-=info.text.length;
        info.detail=`正文节选 ${info.text.length} 字`;
        read++;
      }else info.detail='正文已达上限';
    }catch(e){info.detail=(e.message||'解析失败').slice(0,80)+' · 仅文件信息'}
  }
  return {files:files.slice(0,40),images,read,entries:files};
}
