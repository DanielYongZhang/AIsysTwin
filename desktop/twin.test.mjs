import test from 'node:test';
import assert from 'node:assert/strict';
import {mountTwin,validateTwin} from './twin.mjs';
import {solveHeat,readPoint} from './twin-model.mjs';

const heat={capacity:3600,loss:0,efficiency:80,ambient:20,initial:20,
  minutes:60,power:10,maxPower:20,target:24,ceiling:30};
const twin={asset:'T1',name:'',group:'',unit:'℃',metric:'temperature',low:0,high:30,
  action:'both',color:'#ff0000',note:''};
const snapshot=(extra={})=>JSON.stringify({asset:'T1',metric:'temperature',unit:'℃',value:30,
  timestamp:'2026-01-01T00:00:00Z',...extra});

test('adiabatic heating, passive cooling and constrained minimum',()=>{
  assert.deepEqual(solveHeat(heat),{end:28,energy:10,passes:true,minimum:5,minEnergy:5,reason:''});
  const cooling=solveHeat({...heat,loss:1,power:0,initial:30});
  assert.ok(Math.abs(cooling.end-(20+10/Math.E))<1e-12);
  assert.ok(Math.abs(solveHeat({...heat,loss:1}).minimum-5/(1-Math.exp(-1)))<1e-12);
  assert.equal(solveHeat({...heat,initial:31}).minimum,null);
  assert.equal(solveHeat({...heat,power:0,maxPower:4}).minimum,null);
  assert.equal(solveHeat({...heat,ambient:50,loss:1}).minimum,null);
  assert.equal(solveHeat({...heat,initial:25}).minimum,0);
});

test('rejects invalid rules, unsupported actions and physically invalid parameters',()=>{
  for(const bad of [{loss:-1},{capacity:0},{power:21},{efficiency:101},{target:31},{minutes:NaN}])
    assert.throws(()=>solveHeat({...heat,...bad}));
  for(const bad of [{action:'write'},{high:0},{low:null},{name:1},{color:'red'},{script:''},{heat:[]}])
    assert.throws(()=>validateTwin({...twin,...bad}));
  assert.doesNotThrow(()=>validateTwin({heat}));
});

test('strict UTC snapshots, inclusive bounds, no coercion or stale values',()=>{
  const now=Date.UTC(2026,0,1);
  for(const [value,level] of [[0,'正常'],[30,'正常'],[-1,'低限'],[31,'高限']])
    assert.equal(readPoint(snapshot({value}),twin,now).level,level);
  for(const bad of [{value:'42'},{value:null},{asset:'T2'},{unit:'K'},{metric:'pressure'},
    {timestamp:'2025-02-30T00:00:00Z'},{timestamp:'2026-01-01'}])
    assert.throws(()=>readPoint(snapshot(bad),twin,now));
  for(const invalid of ['{','[]','null',snapshot().replace(':30,',':1e999,')])
    assert.throws(()=>readPoint(invalid,twin,now));
  for(const time of [now-1,now+30000])assert.throws(()=>readPoint(snapshot(),twin,time));
});

test('panel integration: session isolation, event transitions and undo-friendly edits',()=>{
  const controls={};
  const root=()=>({querySelectorAll(){
    return [...this.innerHTML.matchAll(/(?:name|data-ref)="(\w+)"/g)].map(([,name])=>
      controls[name]={name,dataset:{},classList:{toggle(){}},get valueAsNumber(){return Number(this.value)}});
  }});
  let part={id:1,state:{twin,asset:'CSV',x:4}},color;
  const sent=[],events=[];
  const ui=mountTwin({device:root(),lab:root(),selected:()=>part,change:state=>part.state=state,
    send:(a,p)=>sent.push([a,p]),highlight:h=>color=h,status:s=>events.push(s)});
  controls.watch.onclick();
  const sample={token:sent[0][1].token,text:snapshot({timestamp:new Date().toISOString(),value:35})};
  ui.receive('twin:sample',sample);
  ui.receive('twin:sample',sample);
  assert.equal(color,0xff0000);
  assert.equal(events.length,1);
  controls.seed.onclick();
  assert.equal(Number(controls.initial.value),35);
  ui.receive('twin:sample',{...sample,text:'{'});
  assert.equal(color,null);
  assert.ok(controls.seed.disabled);
  controls.asset.value='T2';
  controls.save.onclick();
  assert.deepEqual(part.state,{asset:'CSV',x:4,twin:{...twin,asset:'T2'}});
  assert.equal(sent.at(-1)[0],'twin:stop');
  part={id:2,state:{twin}};
  ui.refresh();
  controls.watch.onclick();
  ui.receive('twin:sample',sample);
  assert.equal(color,null);
  assert.equal(controls.events.textContent,'');
  ui.receive('twin:reset');
  assert.equal(sent.at(-1)[0],'twin:stop');
});
