import test from 'node:test';
import assert from 'node:assert/strict';
import {unpack,command,readSeries,evaluate} from './model.mjs';
import {formula} from './formula.mjs';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

test('custom indicator: precedence, time series inputs, invalid syntax and zero divisors',()=>{
  const vars={kwh:55,tonnes:10,x:3};
  assert.equal(formula('(kwh / tonnes - 1.5) * x',vars),12);
  assert.equal(formula('-x + 4 * 5',vars),17);
  for(const expr of ['','x +','x.y','1/0','a()','(x','x=5','x x','1/0+3'])assert.throws(()=>formula(expr,vars));
});

test('synthetic surface: stable fragment ID, bounds and triangle checks',()=>{
  const u=new Uint32Array([0x31545341,1,3,1,1,1,3,2,0,0,1,0,0,0,0,0,0,0, 2,12,1,0xffffff,3,3, 0,0,0, 0,0,0, 0,0,0, 0,1,2]);
  assert.equal(unpack(u.buffer).byId.get(2).node,12);
  assert.throws(()=>unpack(u.buffer.slice(0,-4)));
  u[u.length-1]=3;assert.throws(()=>unpack(u.buffer));
});
test('edits do not mutate old state; unsupported units and excessive values fail',()=>{
  const initial={x:23};
  assert.deepEqual(command('沿 X 移动 500',initial),{x:523});
  assert.equal(initial.x,23);
  assert.throws(()=>command('沿 X 移动 500毫米'));
  assert.throws(()=>command('沿 X 移动 500000000'));
  assert.equal(command('改为红色').color,0xe45548);
});
const csv=(bad=false,reverse=false)=>['timestamp,asset,mode,tonnes,kWh,compliant',
  ...Array.from({length:20},(_,i)=>`${new Date(i*3600000).toISOString()},DEMO,${i%2?'B':'A'},10,${i%2?80:reverse&&i>=12?90:70},${bad && i===14?0:1}`)].join('\n');
test('synthetic only: holdout can reject training result',()=>{
  const result=evaluate(readSeries(csv(),'DEMO'));
  assert.equal(result.mode,'A');assert.equal(result.first,7);assert.equal(result.other,8);
  assert.equal(evaluate(readSeries(csv(false,true),'DEMO')).confirmed,false);
});
test('operation analysis refuses absent, noncompliant, duplicate or sparse history',()=>{
  assert.throws(()=>evaluate([]));
  assert.throws(()=>readSeries(csv(),'MISSING'));
  assert.throws(()=>readSeries(csv().replace('01:00','00:00'),'DEMO'));
  assert.throws(()=>evaluate(readSeries(csv(true),'DEMO')));
  assert.throws(()=>evaluate(readSeries(csv(),'DEMO').slice(0,5)));
});
const converter=fileURLToPath(new URL('./build/stage/AIsysTwin.app/Contents/MacOS/convert',import.meta.url));
test('native reader rejects a non-NWD instead of substituting a model',{skip:!existsSync(converter)},()=>{
  const result=spawnSync(converter,[fileURLToPath(import.meta.url),'invalid-test.atmesh'],{encoding:'utf8'});
  assert.equal(result.status,1);assert.match(result.stderr,/unsupported NWD/);
  assert.equal(existsSync('invalid-test.atmesh'),false);
});
