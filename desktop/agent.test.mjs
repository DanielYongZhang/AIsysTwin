import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog,runAgent} from './copilot-plan.mjs';
import {tools,labels} from './tools.mjs';
import {sends} from './agent.mjs';
import {applyEdits,documentHTML,readArchive,scripts} from './studio.mjs';
import {createRunner} from './runner.mjs';
import {createHistory} from './history.mjs';
import {element,elementBox,elementGeometry,mapElement,packMesh,unpackMesh} from './elements.mjs';
import {library} from './library.mjs';
import {addBlocks,addText,validRules} from './page-edit.mjs';
import {ifcClass,writeIFC} from './ifc-write.mjs';
import {Readings,along,level,mover,parseFeed,project,sensor,simulate} from './sensors.mjs';
import {classify,csv,decode,xlsx} from './points.mjs';
import {kindOf} from './files.mjs';
import {convertScript,guide,safeName} from './handoff.mjs';
import {strToU8,zipSync} from 'fflate';
import {device,keywords,readDevice,sceneSpec,types} from './devices.mjs';

test('only enabled Copilot models survive, preserving the official model IDs',()=>{
  const base = {provider:{kind:'copilot'}};
  const rows = [{...base,id:'auto'},{...base,id:'test',name:'示例'},{...base,id:'off',policy:{state:'disabled'}},
    {...base,id:'utility',utility:true},{id:'foreign',provider:{kind:'other'}}];
  assert.deepEqual(catalog([...rows,...rows]),[{id:'auto',name:'自动选择'},{id:'test',name:'示例'}]);
});

function fakeClient(script){
  const seen = {};
  return {seen,async createSession(options){
    seen.options = options;
    return {on:()=>()=>{},abort:async()=>{seen.aborted=true;},disconnect:async()=>{seen.closed=true;},
      rpc:{model:{getCurrent:async()=>({modelId:options.model})}},
      sendAndWait:async message=>{seen.message=message;return {data:{content:await script(options.tools.definitions)}};}};
  }};
}
const jpeg = '/9j/AAAA';
test('agent exposes viewer tools only, forwards results and closes the session',async()=>{
  const calls = [];
  const client = fakeClient(async defs=>{
    const out = await defs.find(d=>d.name==='screenshot').handler({target:'scene'});
    assert.equal(out.binaryResultsForLlm[0].mimeType,'image/jpeg');
    const failed = await defs.find(d=>d.name==='add_sensors').handler({});
    assert.equal(failed.resultType,'failure');
    return '完成';
  });
  const io = {emit(){},call:async(name)=>{calls.push(name);return name==='screenshot'?{result:{ok:true},image:jpeg}:{error:'没有选中对象'};}};
  assert.deepEqual(await runAgent(client,[{id:'m',vision:true}],{model:'m',text:'x'},io),{text:'完成',stopped:false});
  assert.deepEqual(client.seen.options.tools.availableTools,['custom:*']);
  assert.equal(client.seen.options.tools.definitions.length,tools.length);
  assert.ok(client.seen.closed);assert.deepEqual(calls,['screenshot','add_sensors']);
});
test('read-only mode has no editing tools; models without vision get no screenshots',async()=>{
  const client = fakeClient(async()=>'ok'),io = {emit(){},call:async()=>({})};
  await runAgent(client,[{id:'m'}],{model:'m',text:'x',mode:'ask'},io);
  const names = client.seen.options.tools.definitions.map(d=>d.name);
  assert.ok(names.includes('search_model'));
  for (const name of ['add_devices','update_devices','remove_devices','add_sensors','set_appearance','connect_data','write_app','publish','screenshot']) assert.ok(!names.includes(name),name);
  await assert.rejects(runAgent(client,[{id:'m'}],{model:'m',text:'x',images:[jpeg]},io),/视觉/);
  await assert.rejects(runAgent(client,[],{model:'m',text:'x'},io),/不可用/);
  for (const t of tools) assert.ok(labels[t.name],t.name);
});

test('Enter sends; Shift+Enter and IME confirmation do not',()=>{
  assert.equal(sends({key:'Enter',keyCode:13},0,1000),true);
  assert.equal(sends({key:'Enter',shiftKey:true,keyCode:13},0,1000),false);
  assert.equal(sends({key:'Enter',isComposing:true,keyCode:13},0,1000),false);
  assert.equal(sends({key:'Enter',keyCode:229},0,1000),false);
  assert.equal(sends({key:'Enter',keyCode:13},990,1000),false);
});

test('gateway payloads: arrays, maps, wrappers, microseconds; unusable data is rejected',()=>{
  const now = Date.parse('2026-01-01T00:00:10Z');
  assert.deepEqual(parseFeed('[{"id":"A","value":1,"timestamp":"2026-01-01T00:00:01.123456Z"}]',now),[{key:'A',value:1,time:Date.parse('2026-01-01T00:00:01.123Z')}]);
  assert.deepEqual(parseFeed({A:1,B:{value:2}},now).map(r=>[r.key,r.value]),[['A',1],['B',2]]);
  assert.equal(parseFeed({data:[{tag:'A',value:3}]},now)[0].value,3);
  assert.equal(parseFeed({id:'A',value:4},now)[0].key,'A');
  assert.deepEqual(parseFeed([{id:'A',value:'5'},{value:1}],now),[]);
  assert.throws(()=>parseFeed([{id:'A',value:1,timestamp:'2027-01-01T00:00:00Z'}],now),/时间戳/);
});
test('live readings expire instead of staying green; simulation is labelled and crosses its limit',()=>{
  const r = new Readings(),live = sensor({id:'A',high:10,at:[0,0,0],source:{type:'feed',key:'k'}});
  r.ingest([{key:'k',value:11,time:1000}]);
  assert.equal(r.read(live,2000).level,'高限');
  assert.equal(r.read(live,40000).level,'无数据');
  r.ingest([{key:'k',value:1,time:500}]);assert.equal(r.read(live,2000).value,11);
  const s = sensor({id:'TT-001',kind:'温度',high:80,at:[1,2,3]});
  assert.equal(r.read(s).simulated,true);
  const levels = new Set(Array.from({length:60},(_,i)=>level(s,simulate(s,i*1000))));
  assert.deepEqual([...levels].sort(),['正常','高限']);
  assert.throws(()=>sensor({id:'B',at:[0,0]}));assert.throws(()=>sensor({id:'B',at:[0,0,0],low:5,high:1}));
  assert.equal(sensor({high:90},s).name,s.name);
});
test('movers follow the path and turn back; saved projects reject unknown connections',()=>{
  const m = mover({id:'v',path:[[0,0,0],[10,0,0],[10,10,0]],speed:1,loop:'back'});
  assert.deepEqual(along(m,15).at,[10,5,0]);assert.deepEqual(along(m,25).at,[10,5,0]);
  assert.throws(()=>mover({id:'v',path:[[0,0,0]],speed:1}));
  assert.equal(project({feed:{kind:'file',url:'x'}}).feed,null);
});
test('point lists keep quoted commas; equipment is matched only when unique',()=>{
  assert.deepEqual(csv('\ufeffid,name\r\nA,"x, ""y"""\n\nB,\n'),[['id','name'],['A','x, "y"'],['B','']]);
  const a = {name:'Pump-01',same:1},b = {name:'Pump-01A',same:1};
  assert.equal(classify('pump 01',[a,b]).item,a);
  assert.equal(classify('pump',[a,b]).state,'ambiguous');
  assert.equal(classify('Pump-01',[{...a,same:3}]).state,'ambiguous');
  assert.equal(classify('x',[]).state,'none');
});

test('app edits need one exact match; generated markup cannot break out of injected data',()=>{
  assert.equal(applyEdits('a b c',[{find:'b',replace:'$&'}]),'a $& c');
  assert.throws(()=>applyEdits('a a',[{find:'a',replace:'b'}]),/2 次/);
  const page = documentHTML('<script>new THREE.Scene()</script>',{sensors:[{name:'</script><b>'}],devices:[]},'LIB');
  assert.ok(page.includes('<script>LIB</script>'));assert.ok(!page.includes('</script><b>'));
  assert.ok(!documentHTML('<p>x',undefined,'LIB').includes('LIB'));
  assert.deepEqual(scripts('<script>a</script><script type="x">b</script>'),['a']);
  assert.throws(()=>readArchive(JSON.stringify({format:'AIsysTwin-Studio-1',sources:['a'],index:1})));
});

function bench(){
  let state = {sensors:[],movers:[],elements:[],unit:1,feed:null},changes = {},asked = [];
  const overlay = {get state(){return state;},export:()=>structuredClone(state),restore:s=>{state=structuredClone(s);},
    put:rows=>{const add=rows.map(r=>sensor(r));state.sensors.push(...add);return add;},setFeed:f=>{state.feed=f;},snapshot:()=>[],live:()=>[]};
  const view = {ready:()=>true,selected:()=>null,hit:()=>null,changes:()=>changes,restore:c=>{changes=c;},settle:async()=>{},capture:()=>'data:image/jpeg;base64,/9j/',focusSensors(){},feed(){}};
  const history = createHistory({capture:()=>structuredClone(state),apply:s=>{state=s;}});
  const runner = createRunner({history,native:async(m,p)=>({name:'N'+p.node,place:{count:1,first:5,bounds:[0,0,0,10,20,30]},fragments:[5]}),view,overlay,studio:{tab:'scene'},tables:()=>[],ask:async t=>{asked.push(t);return false;}});
  return {runner,overlay,asked};
}
test('sensors sit on top of the node; undo is ordered; data needs consent',async()=>{
  const {runner,overlay,asked} = bench();
  const one = await runner.run('add_sensors',{sensors:[{id:'A',node:7}]}),two = await runner.run('add_sensors',{sensors:[{id:'B',node:8}]});
  assert.deepEqual(overlay.state.sensors[0].at,[5,10,30]);
  await assert.rejects(runner.run('add_sensors',{sensors:[{id:'A',node:7}]}),/已存在/);
  await assert.rejects(runner.run('add_sensors',{sensors:[{id:'C'}]}),/没有选中/);
  assert.throws(()=>runner.undo(one.card.undo),/先撤销/);
  runner.undo(two.card.undo);runner.undo(one.card.undo);assert.equal(overlay.state.sensors.length,0);
  await assert.rejects(runner.run('connect_data',{kind:'http',url:'http://10.0.0.1/x'}),/没有同意/);
  assert.equal(asked.length,1);assert.equal(overlay.state.feed,null);
  await assert.rejects(runner.run('connect_data',{kind:'http',url:'file:///etc/passwd'}),/协议/);
  await assert.rejects(runner.run('constructor',{}),/未知/);
});

test('devices: one record drives status, data and alarms; app and gateway values take over',()=>{
  const d = device({id:'CH-1',type:'充电桩',at:[1,2,3],suggested:true});
  assert.equal(d.type,'charger');
  const at = s=>readDevice(d,{override:{status:s}});
  assert.deepEqual(Object.keys(at('空闲').values),[]);assert.deepEqual(Object.keys(at('充电中').values),['soc','power']);
  assert.equal(at('故障').level,'bad');assert.equal(at('停用').level,'off');assert.equal(at('空闲').simulated,true);
  assert.equal(readDevice(device({id:'L',type:'light',at:[0,0,0]}),{override:{status:'红灯'}}).level,'good','a red signal is not an alarm');
  const pit = device({id:'P',type:'pit',at:[0,0,0]});
  assert.equal(readDevice(pit,{override:{fields:{level:91}}}).level,'bad');
  const live = device({id:'W',type:'scale',at:[0,0,0],statusKey:'w.s',fields:[{key:'weight',unit:'t',source:{type:'feed',key:'w.v'}}]}),map = new Map([['w.s',{value:'称重中',time:1000}],['w.v',{value:30.2,time:1000}]]);
  assert.deepEqual([readDevice(live,{live:map,now:2000}).values.weight,readDevice(live,{live:map,now:2000}).simulated],[30.2,false]);
  assert.equal(readDevice(live,{live:map,now:90000}).status,'无数据');
  assert.throws(()=>device({id:'x',type:'飞船',at:[0,0,0]}),/没有设备类型/);assert.throws(()=>device({id:'x',type:'gate',at:[0,NaN,0]}));
  assert.equal(device({color:'#ff0000'},d).name,d.name);assert.equal(device({type:'gate'},d).fields[0].key,'queue');
  for (const t of Object.keys(types)) if (t!=='device') assert.ok(keywords[t].length,t);
});
test('scenes and saved projects keep only valid content',()=>{
  const s = sceneSpec({frame:'CH-1',highlight:['charger',7],routes:[{path:[[0,0,0],[1,1,1]],color:'red'}],notes:[{at:'CH-1',title:'建议'}]});
  assert.deepEqual([s.frame,s.highlight,s.routes[0].color,s.dim],[['CH-1'],['charger','7'],'#ffb020',true]);
  assert.equal(sceneSpec(null),null);assert.throws(()=>sceneSpec({routes:[{path:[[0,0,0]]}]}));
  const p = project({devices:[{id:'A',type:'gate',at:[0,0,0]}],icons:{ok:'data:image/png;base64,AAAA',bad:'data:image/svg+xml;base64,AAAA'},places:{12:{box:[0,0,0,1,1,1],ids:[1,'x']},x:{}},hidden:['gate','nope'],movers:[{id:'m',path:[[0,0,0],[1,0,0]],speed:1,count:9,devices:['A']}]});
  assert.deepEqual([Object.keys(p.icons),p.places[12].ids,p.hidden,p.movers[0].count],[['ok'],[1],['gate'],1]);
});

test('one history covers undo, redo and failed operations',()=>{
  let v=0;const h=createHistory({capture:()=>v,apply:s=>{v=s;}});
  const a=h.record('a');v=1;const b=h.record('b');v=2;
  assert.throws(()=>h.undo(a),/先撤销/);h.undo();assert.equal(v,1);h.undo();assert.equal(v,0);h.redo();h.redo();assert.equal(v,2);
  h.undo(b);const c=h.record('c');assert.equal(h.canRedo,false);h.discard(c);assert.equal(h.next,'a');
});
test('elements: metres, outlines, exact equipment size, transforms',()=>{
  const r = element({id:'r',kind:'road',points:[[0,0],[100,0],[100,50]],width:8});
  assert.deepEqual([r.at.slice(0,2),r.size.slice(0,2)],[[50,25],[100,50]]);
  assert.deepEqual(element({size:[200,50,.1]},r).outline[1],[100,-25]);
  assert.deepEqual(element({at:[0,0,0]},r).outline,r.outline,'moving keeps the shape');
  const m = mapElement({scale:2,angle:90,move:[10,0,0]},element({id:'b',kind:'building',at:[5,0,0],size:[10,4,6]}));
  assert.deepEqual([m.at.map(Math.round),m.size,m.angle],[[10,10,0],[20,8,12],90]);
  assert.deepEqual(elementBox(m).map(Math.round),[6,0,0,14,20,12]);
  for (const [k,x] of Object.entries(library)) {
    const g=elementGeometry(element({id:k,kind:'equipment',model:k,at:[0,0,0],size:[3,2,1]}));let lo=[9,9,9],hi=[-9,-9,-9];g.v.forEach((v,i)=>{lo[i%3]=Math.min(lo[i%3],v);hi[i%3]=Math.max(hi[i%3],v);});
    [3,2,1].forEach((s,i)=>assert.ok(Math.abs(hi[i]-lo[i]-s)<.01,k+i));assert.ok(x.name);
  }
  const p = packMesh([0,0,5,2,0,5,0,2,7],[1,0,0,1,0,0,1,0,0],[0,1,2]);assert.deepEqual([p.at,[...unpackMesh(p.data).v]],[[1,1,5],[-1,-1,0,1,-1,0,-1,1,2]]);
  for (const bad of [{id:'x',kind:'ufo',at:[0,0,0]},{id:'x',kind:'road',at:[0,0,0]},{id:'x',kind:'text',at:[0,0,0]},{id:'x',kind:'box',at:[0,NaN,0]},{id:'x',kind:'box',at:[0,0,0],color:'red'}]) assert.throws(()=>element(bad));
});
test('page edits are data, never markup or arbitrary CSS',()=>{
  const r = addBlocks(addText(validRules(),'旧','新'),[{path:'body>div',head:'x',css:{order:'2',position:'fixed',width:'10px;}body{display:none'}}]);
  assert.deepEqual([r.texts,r.blocks[0].css],[[{from:'旧',to:'新'}],{order:'2'}]);
  assert.deepEqual(addText(r,'旧','旧').texts,[]);
});
test('IFC text: known classes, escaped names, metres',()=>{
  assert.deepEqual([ifcClass('IfcWallStandardCase'),ifcClass('LcDgnMesh')],['IFCWALL','IFCBUILDINGELEMENTPROXY']);
  const e = element({id:'b',kind:'box',at:[1000,0,0],size:[2000,1000,1000]});
  const text = [...writeIFC({name:"厂'区",unit:1000,items:[{name:'门 1',type:'IfcDoor',props:{a:1},parts:[{...elementGeometry(e),at:e.at}]}]})].join('');
  assert.match(text,/IFCCARTESIANPOINT\(\(1\.,0\.,0\.\)\)/);assert.match(text,/\\X2\\5382\\X0\\''\\X2\\533A\\X0\\/);assert.match(text,/=IFCDOOR\(/);
  assert.throws(()=>[...writeIFC({name:'x',unit:1,items:[]})]);
});

test('project files: kinds, GBK text, worksheets by name, Navisworks package',()=>{
  assert.deepEqual(['a.PNG','b.pdf','c.docx','d.csv','e.IFC','f.dwg','g','x.html'].map(kindOf),['image','pdf','office','table','model','cad','other','web']);
  assert.equal(decode(new Uint8Array([0xce,0xc2,0xb6,0xc8])),'温度');assert.equal(decode(strToU8('温度')),'温度');
  const xml=(...rows)=>`<worksheet><sheetData>${rows.map(r=>`<row>${r.map(c=>`<c t="inlineStr"><is><t>${c}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const book=zipSync({'xl/workbook.xml':strToU8('<workbook><sheets><sheet name="清单" r:id="r2"/><sheet name="说明" r:id="r1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels':strToU8('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="/xl/worksheets/sheet2.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml':strToU8(xml(['说明'])),'xl/worksheets/sheet2.xml':strToU8(xml(['编号','名称'],['1','泵']))});
  assert.deepEqual(xlsx(book,tinyXML),[['编号','名称'],['1','泵']]);assert.deepEqual(xlsx(book,tinyXML,'说明'),[['说明']]);
  assert.equal(safeName('a/b:c. '),'a-b-c');
  const script=convertScript("厂区's");assert.ok(script.startsWith('\ufeff')&&script.includes("'厂区''s.nwd'")&&!/[^\r]\n/.test(script));
  assert.match(guide('rvt','厂',2),/链接 IFC/);
});
// Just enough of an XML document for the worksheet reader.
function tinyXML(text){
  const node=(attrs,body)=>({textContent:body.replace(/<[^>]*>/g,''),getAttribute:k=>new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(attrs)?.[1]??null,
    getElementsByTagName:n=>[...body.matchAll(new RegExp(`<${n}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${n}>)`,'g'))].map(m=>node(m[1]??'',m[2]??''))});
  return node('',text);
}
