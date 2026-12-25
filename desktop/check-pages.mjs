import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {unpack} from './model.mjs';
const temp=await mkdtemp(join(tmpdir(),'aisystwin-coverage-'));
const dest=join(temp,'preview.atmesh');
const reader=spawn(process.argv[2],[process.argv[3],dest,'--serve'],{stdio:['pipe','pipe','inherit']});
const lines=createInterface({input:reader.stdout})[Symbol.asyncIterator]();
async function next(){const row=await lines.next();assert(!row.done,'converter ended early');return JSON.parse(row.value);}
try{
  const info=await next(),index=await readFile(dest+'.index');
  assert.equal(index.length,info.fragments*8);
  const found=new Uint8Array(info.fragments);
  let triangles=0,parts=0;
  for(let i=1;i<=info.pages;i++){
    reader.stdin.write(`${i} -1\n`);
    const result=await next();
    assert.equal(result.page,i);
    const bytes=await readFile(dest);
    const model=unpack(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
    for(const p of model.parts){
      assert.equal(found[p.id],0);found[p.id]=1;
      assert.equal(index.readUInt32LE(p.id*8),p.node);
      assert.equal(index.readUInt32LE(p.id*8+4),i);
      parts++;triangles+=p.length/3;
    }
    if(i%25===0)console.log(i,parts,triangles);
  }
  assert.equal(parts,info.eligible);assert.equal(triangles,info.sourceTriangles);
  console.log(JSON.stringify({pages:info.pages,parts,triangles,skipped:info.skipped,mismatch:info.mismatch}));
}finally{reader.stdin.end();reader.kill();await rm(temp,{recursive:true,force:true});}
