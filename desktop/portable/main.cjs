const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const project = require('./project.cjs');

const page = pathToFileURL(path.join(__dirname, 'out', 'window.html')).href;
const converter = app.isPackaged
  ? path.join(process.resourcesPath, 'convert.exe')
  : path.join(__dirname, process.platform === 'win32' ? 'native/convert.exe' : '../convert');

function start() {
  const win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 960, minHeight: 650,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true
    }
  });
  win.removeMenu();
  const web = win.webContents;
  web.setWindowOpenHandler(() => ({ action: 'deny' }));
  web.on('will-navigate', event => event.preventDefault());
  web.session.setPermissionCheckHandler(() => false);
  web.session.setPermissionRequestHandler((_web, _permission, respond) => respond(false));

  let model, original, busy = false, dirty = false, revision = 0;
  const emit = (action, payload) => web.send('twin:event', action, payload);
  function canDiscard() {
    return !dirty || dialog.showMessageBoxSync(win, {
      type: 'warning', message: '当前修改尚未另存，要放弃这些修改吗？',
      buttons: ['取消', '放弃修改'], defaultId: 0, cancelId: 0
    }) === 1;
  }
  win.on('close', event => {
    if (busy || !canDiscard()) event.preventDefault();
  });

  async function choose(name, extensions) {
    const result = await dialog.showOpenDialog(win, {
      title: name, properties: ['openFile'], filters: [{ name, extensions }]
    });
    return result.filePaths[0];
  }

  async function load(file, focus = -1, expected) {
    if (!file) return;
    const before = revision;
    emit('busy', '正在读取本机模型、校验曲面并生成轻量层…');
    const doc = await project.open(file, converter, focus, expected);
    if (before !== revision) throw Error('读取期间发生了修改，请先另存项目');
    const reopen = path.extname(file).toLowerCase() === '.aistwin';
    const name = (focus >= 0 ? `局部 #${focus} · ` : '') + path.basename(file);
    emit('begin', { length: doc.mesh.length, check: false });
    const step = 2 << 20;
    for (let offset = 0; offset < doc.mesh.length; offset += step) {
      emit('chunk', { offset, text: doc.mesh.toString('base64', offset, offset + step) });
    }
    emit('done', { ...doc.meta, name, focus, reopen });
    model = doc;
    original = reopen ? undefined : file;
    dirty = false;
  }

  async function handle(msg) {
    switch (msg.action) {
      case 'open':
        if (canDiscard()) await load(await choose('打开工程模型', ['nwd', 'aistwin']));
        return;
      case 'layer': {
        if (!model || dirty || !Number.isInteger(msg.focus)) throw Error('请先打开模型并另存修改');
        const file = original ?? await choose('请选择对应的原始 NWD，将校验指纹', ['nwd']);
        return load(file, msg.focus, model.meta.source);
      }
      case 'csv': {
        const file = await choose('导入 UTF-8 CSV（最多 2 MB）', ['csv']);
        if (file) emit('csv', await project.csv(file));
        return;
      }
      case 'save': {
        if (!model) throw Error('请先打开模型');
        const before = revision;
        const { filePath } = await dialog.showSaveDialog(win, {
          defaultPath: '空间模型.aistwin', filters: [{ name: 'AIsysTwin', extensions: ['aistwin'] }]
        });
        if (!filePath) return;
        await project.save(filePath, model, msg);
        if (before !== revision) throw Error('已保存先前版本，请再次另存新修改');
        dirty = false;
        emit('saved', path.basename(filePath));
        return;
      }
      default: throw Error('此版本暂不支持该操作');
    }
  }

  ipcMain.on('twin:request', async (event, msg) => {
    if (event.sender !== web || event.senderFrame !== web.mainFrame || web.getURL() !== page) return;
    if (!msg || msg.action === 'ready') return;
    if (msg.action === 'dirty') { dirty = true; revision++; return; }
    if (busy) return;
    busy = true;
    try {
      await handle(msg);
    } catch (err) {
      emit('error', err.message);
    } finally {
      busy = false;
    }
  });
  win.loadURL(page);
}

app.whenReady().then(start);
app.on('window-all-closed', () => app.quit());
