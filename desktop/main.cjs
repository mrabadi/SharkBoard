const {app, BrowserWindow, ClipboardItem, Menu, clipboard, dialog, ipcMain, nativeImage, protocol} = require('electron');
const {readFile} = require('node:fs/promises');
const {join, resolve} = require('node:path');
const {assetRoute, isEditor} = require('./asset-route.cjs');
const {writeCanvasToClipboard} = require('./canvas-clipboard.cjs');
const {createFileService} = require('./files.cjs');

const root = join(__dirname, '..');
const editor = 'sharkboard://app/index.html';
const pendingFiles = [];
let window;
let rendererReady = false;
let edited = false;
let closing = false;
let offeredPath;

app.setName('SharkBoard');
protocol.registerSchemesAsPrivileged([{
  scheme: 'sharkboard',
  privileges: {standard: true, secure: true, supportFetchAPI: true, corsEnabled: true},
}]);

function sendPendingFile() {
  if (!rendererReady || !pendingFiles.length || !window) return;
  const path = pendingFiles.pop();
  pendingFiles.length = 0;
  offeredPath = path;
  window.webContents.send('sharkboard:open-requested', path);
}

function queueFiles(args) {
  for (const argument of args) {
    if (!argument.startsWith('-') && /\.sharkboard$/i.test(argument)) pendingFiles.push(resolve(argument));
  }
  sendPendingFile();
}

app.on('open-file', (event, path) => {
  event.preventDefault();
  queueFiles([path]);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  queueFiles(process.argv.slice(1));
  app.on('second-instance', (_event, argv, cwd) => {
    queueFiles(argv.filter(argument => !argument.startsWith('-')).map(argument => resolve(cwd, argument)));
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });

  app.whenReady().then(() => {
    protocol.handle('sharkboard', async request => {
      const route = assetRoute(request.url);
      if (!route) return new Response('Not found', {status: 404});
      try {
        const body = await readFile(join(root, route.file));
        const headers = {
          'Content-Type': route.type,
          'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'",
        };
        return new Response(body, {headers});
      } catch {
        return new Response('Not found', {status: 404});
      }
    });

    const files = createFileService({dialog, getWindow: () => window, userData: app.getPath('userData')});
    const trusted = event => event.sender === window?.webContents && isEditor(event.senderFrame?.url);
    const handlers = {
      save: files.save, open: files.open, 'open-recent': files.openRecent, 'list-recent': files.listRecent,
      'clear-recent': files.clearRecent, 'export-pdf': files.exportPDF,
      'copy-canvas': dataURL => writeCanvasToClipboard(dataURL, {nativeImage, clipboard, ClipboardItem}),
      'toggle-fullscreen': () => {
        const fullscreen = !window.isFullScreen();
        window.setFullScreen(fullscreen);
        return fullscreen;
      },
      about: () => ({version: app.getVersion(), platform: process.platform}),
      'open-requested-path': path => {
        if (!offeredPath || path !== offeredPath) throw new Error('This board is no longer queued to open.');
        offeredPath = undefined;
        return files.openPath(path);
      },
      'confirm-discard': async () => {
        const {response} = await dialog.showMessageBox(window, {
          type: 'question', message: 'Save changes to this board?', detail: 'Unsaved changes will be lost if you discard them.',
          buttons: ['Save', 'Discard', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
        });
        return ['save', 'discard', 'cancel'][response] || 'cancel';
      },
    };
    for (const [name, handler] of Object.entries(handlers)) {
      ipcMain.handle(`sharkboard:${name}`, (event, request) => {
        if (!trusted(event)) throw new Error('Unavailable outside SharkBoard.');
        return handler(request);
      });
    }
    ipcMain.on('sharkboard:ready', event => {
      if (!trusted(event)) return;
      rendererReady = true;
      sendPendingFile();
    });
    ipcMain.on('sharkboard:edited', (event, value) => {
      if (!trusted(event)) return;
      edited = value === true;
      if (process.platform === 'darwin') window.setDocumentEdited(edited);
    });
    ipcMain.on('sharkboard:close', event => {
      if (!trusted(event)) return;
      closing = true;
      window.close();
    });

    Menu.setApplicationMenu(process.platform === 'darwin'
      ? Menu.buildFromTemplate([{role: 'appMenu'}, {role: 'editMenu'}, {role: 'windowMenu'}])
      : null);
    createWindow();
    app.on('activate', () => { if (!window) createWindow(); });
  }).catch(error => {
    console.error(error);
    app.exit(1);
  });
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

function createWindow() {
  rendererReady = false;
  edited = false;
  closing = false;
  offeredPath = undefined;
  window = new BrowserWindow({
    width: 1260, height: 860, minWidth: 560, minHeight: 470,
    show: false, backgroundColor: '#f7f5f1', icon: join(root, 'assets', 'sharkboard.png'),
    webPreferences: {preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false},
  });
  window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.once('ready-to-show', () => window?.show());
  const contents = window.webContents;
  window.on('enter-full-screen', () => contents.send('sharkboard:fullscreen-changed', true));
  window.on('leave-full-screen', () => contents.send('sharkboard:fullscreen-changed', false));
  window.on('close', event => {
    if (!edited || closing || !rendererReady || window.webContents.isCrashed()) return;
    event.preventDefault();
    window.webContents.send('sharkboard:close-requested');
  });
  window.once('closed', () => { window = null; });
  void window.loadURL(editor);
}
