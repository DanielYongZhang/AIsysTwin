const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { tmpdir } = require('node:os');
const path = require('node:path');

const magic = Buffer.from('AISTWIN1');
const headerLimit = 32 << 20;
const projectLimit = 96 << 20;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function validate({ source, selected, changes, studio }) {
  if (typeof source !== 'string' || !Number.isSafeInteger(selected) || typeof changes !== 'string') {
    throw Error('项目头无效');
  }
  const edits = JSON.parse(changes);
  if (!edits || typeof edits !== 'object' || Array.isArray(edits)) throw Error('项目记录无效');
  // Sensors, apps and chat written by the macOS edition; preserved, not displayed.
  return typeof studio === 'string' ? { source, selected, changes, studio } : { source, selected, changes };
}

function decode(bytes) {
  if (bytes.length > projectLimit || bytes.length <= 12 || !bytes.subarray(0, 8).equals(magic)) {
    throw Error('项目格式或长度无效');
  }
  const size = bytes.readUInt32LE(8);
  if (size > headerLimit || 12 + size >= bytes.length) throw Error('项目头长度无效');
  const meta = validate(JSON.parse(utf8.decode(bytes.subarray(12, 12 + size))));
  return { meta, mesh: bytes.subarray(12 + size) };
}

function encode({ mesh, meta }, request) {
  if (request.source !== meta.source) throw Error('预览与项目来源不一致，请重新打开');
  const header = Buffer.from(JSON.stringify(validate({ ...request, studio: meta.studio })));
  if (header.length > headerLimit || !mesh.length || 12 + header.length + mesh.length > projectLimit) {
    throw Error('修改记录超过 32 MB 或项目长度无效');
  }
  const prefix = Buffer.alloc(12);
  magic.copy(prefix);
  prefix.writeUInt32LE(header.length, 8);
  return Buffer.concat([prefix, header, mesh]);
}

async function save(file, doc, request) {
  if (path.extname(file).toLowerCase() !== '.aistwin') throw Error('只能保存 .aistwin 文件');
  const bytes = encode(doc, request);
  const temp = path.join(path.dirname(file), `${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function checkFile(file, limit = Infinity) {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > limit) throw Error('请选择大小符合限制的本地文件');
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function convert(file, exe, focus, expected) {
  if (!Number.isInteger(focus) || focus < -1 || focus > 2147483647) throw Error('片段编号无效');
  await checkFile(file);
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'aisystwin-'));
  try {
    // Narrow std::ifstream paths in MinGW: use ASCII names and a Unicode cwd.
    const input = path.join(dir, 'input.nwd');
    await fs.copyFile(file, input);
    const source = await digest(input);
    if (expected !== undefined && expected !== source) throw Error('所选 NWD 与项目原件指纹不一致');
    const args = ['input.nwd', 'preview.atmesh'];
    if (focus >= 0) args.push(String(focus));
    await promisify(execFile)(exe, args, { cwd: dir, windowsHide: true, timeout: 300000 });
    if (await digest(file) !== source) throw Error('读取过程中源文件发生变化');
    const output = path.join(dir, 'preview.atmesh');
    await checkFile(output, projectLimit);
    return { mesh: await fs.readFile(output), meta: { source, changes: '{}', selected: focus } };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function open(file, exe, focus = -1, expected) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.nwd') return convert(file, exe, focus, expected);
  if (ext !== '.aistwin' || expected !== undefined) throw Error('文件类型不匹配');
  await checkFile(file, projectLimit);
  return decode(await fs.readFile(file));
}

async function csv(file) {
  if (path.extname(file).toLowerCase() !== '.csv') throw Error('请选择 CSV');
  await checkFile(file, 2 << 20);
  return utf8.decode(await fs.readFile(file));
}

module.exports = { open, save, csv, encode, decode };
