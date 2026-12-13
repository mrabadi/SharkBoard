const {contextBridge, ipcRenderer} = require('electron');

contextBridge.exposeInMainWorld('sharkboard', {
  save: request => ipcRenderer.invoke('sharkboard:save', request),
  open: () => ipcRenderer.invoke('sharkboard:open'),
  openRecent: path => ipcRenderer.invoke('sharkboard:open-recent', path),
  openRequestedPath: path => ipcRenderer.invoke('sharkboard:open-requested-path', path),
  listRecent: () => ipcRenderer.invoke('sharkboard:list-recent'),
  clearRecent: () => ipcRenderer.invoke('sharkboard:clear-recent'),
  exportPDF: request => ipcRenderer.invoke('sharkboard:export-pdf', request),
  copyCanvas: dataURL => ipcRenderer.invoke('sharkboard:copy-canvas', dataURL),
  toggleFullscreen: () => ipcRenderer.invoke('sharkboard:toggle-fullscreen'),
  about: () => ipcRenderer.invoke('sharkboard:about'),
  confirmDiscard: () => ipcRenderer.invoke('sharkboard:confirm-discard'),
  setEdited: edited => ipcRenderer.send('sharkboard:edited', edited),
  close: () => ipcRenderer.send('sharkboard:close'),
  ready: () => ipcRenderer.send('sharkboard:ready'),
  onFullscreenChanged: callback => {
    ipcRenderer.on('sharkboard:fullscreen-changed', (_event, fullscreen) => callback(fullscreen));
  },
  onCloseRequested: callback => { ipcRenderer.on('sharkboard:close-requested', () => callback()); },
  onOpenRequested: callback => { ipcRenderer.on('sharkboard:open-requested', (_event, path) => callback(path)); },
});
