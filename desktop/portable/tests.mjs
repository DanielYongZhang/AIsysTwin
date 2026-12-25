import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import {parseHTML} from 'linkedom';
import project from './project.cjs';
import { unpack } from '../model.mjs';

const meta = { source: 'a'.repeat(64), selected: 0, changes: '{"0":{"asset":"风机"}}' };
const mesh = Buffer.from(new Uint32Array([
  0x31545341,1,1,1,1,1,3,0,0,0,1,0,0,0,0,0,0,0,
  0,12,1,0xffffff,3,3, 0,0,0, 0,0,0, 0,0,0, 0,1,2
]).buffer);

async function sandbox(t) {
  const dir = await mkdtemp(join(process.cwd(), 'test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('Swift AISTWIN1 layout, UTF-8 byte length, replace and reopen', async t => {
  const file = join(await sandbox(t), '机组.AISTWIN');
  await writeFile(file, 'old');
  await project.save(file, { mesh, meta }, { ...meta, action: 'save' });
  const bytes = await readFile(file);
  assert.equal(bytes.toString('ascii', 0, 8), 'AISTWIN1');
  assert.equal(bytes.readUInt32LE(8), Buffer.byteLength(JSON.stringify(meta)));
  assert.deepEqual(await project.open(file), { mesh, meta });
  assert.equal(unpack(Uint8Array.from(mesh).buffer).parts[0].node, 12);
});

test('reject bad headers, empty mesh, mismatched source, writes to NWD', async () => {
  const bytes = project.encode({ mesh, meta }, meta);
  assert.throws(() => project.decode(bytes.subarray(1)));
  assert.throws(() => project.decode(bytes.subarray(0, bytes.length - mesh.length)));
  bytes.writeUInt32LE(0xffffffff, 8);
  assert.throws(() => project.decode(bytes));
  assert.throws(() => project.encode({ mesh, meta }, { ...meta, source: 'other' }));
  assert.throws(() => project.encode({ mesh, meta }, { ...meta, changes: 'null' }));
  await assert.rejects(project.save('test.nwd', { mesh, meta }, meta), /aistwin/);
});

test('CSV must be UTF-8 and at most 2 MiB', async t => {
  const file = join(await sandbox(t), '设备.csv');
  await writeFile(file, '风机');
  assert.equal(await project.csv(file), '风机');
  for (const bytes of [Buffer.from([255]), Buffer.alloc((2 << 20) + 1)]) {
    await writeFile(file, bytes);
    await assert.rejects(project.csv(file));
  }
});

test('bundled viewer uses the isolated bridge and reports unsupported actions', async () => {
  const html = await readFile('out/window.html', 'utf8');
  const [, script] = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(html.includes(`script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`));
  const window = {}, requests = [];
  const {document}=parseHTML(html.replace('<title>','<head><title>').replace('<header>','</head><body><header>'));
  const nodes=Object.fromEntries([...document.querySelectorAll('[id]')].map(el=>[el.id,el]));
  // linkedom does not implement the browser's writable select.value.
  Object.defineProperty(document.createElement('select').constructor.prototype,'value',{
    get(){return [...this.options].find(o=>o.selected)?.value||'';},
    set(value){for(const o of this.options)o.selected=o.value===value;}
  });
  let deliver;
  const electron = {
    contextBridge: { exposeInMainWorld: (key, value) => { window[key] = value; } },
    ipcRenderer: {
      send: (channel, msg) => { assert.equal(channel, 'twin:request'); requests.push(msg); },
      on: (channel, handler) => { assert.equal(channel, 'twin:event'); deliver = handler; }
    }
  };
  runInNewContext(await readFile('preload.cjs', 'utf8'), { require: () => electron });
  runInNewContext(script, { window, document, AbortController, TextDecoder, TextEncoder, URL, atob, clearTimeout, setTimeout, performance, setInterval: () => 0 });
  assert.equal(requests[0].action, 'ready');
  nodes.rightToggle.onclick();
  assert.equal(nodes.aux.hidden,true);
  nodes.rightToggle.onclick();
  assert.equal(nodes.aux.hidden,false);
  nodes.open.onclick();
  assert.equal(requests[1].action, 'open');
  const host = window.webkit.messageHandlers.host;
  host.postMessage({ action: 'layer', focus: 3, path: 'ignored' });
  assert.deepEqual(Object.keys(requests[2]), ['action', 'focus']);
  deliver({}, 'busy', '读取中');
  assert.equal(nodes.notice.textContent, '读取中');
  host.postMessage({ action: 'unknown' });
  assert.equal(requests.length, 3);
  assert.match(nodes.notice.textContent, /不支持/);
});

const exe = fileURLToPath(new URL(process.platform === 'win32' ? './native/convert.exe' : '../convert', import.meta.url));
test('native converter rejects invalid NWD; fingerprint checked before conversion', {
  skip: process.platform !== 'win32' && !existsSync(exe)
}, async t => {
  const file = join(await sandbox(t), '无效.nwd');
  await writeFile(file, Buffer.alloc(256));
  await assert.rejects(project.open(file, exe, 0, 'wrong'), /指纹/);
  await assert.rejects(project.open(file, exe), /unsupported NWD/);
});
