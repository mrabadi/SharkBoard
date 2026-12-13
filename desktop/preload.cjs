const {contextBridge, ipcRenderer} = require('electron');

contextBridge.exposeInMainWorld('sharkboard', {
  save: request => ipcRenderer.invoke('sharkboard:save', request),
  open: () => ipcRenderer.invoke('sharkboard:open'),
  openRecent: path => ipcRenderer.invoke('sharkboard:open-recent', path),
  openRequestedPath: path => ipcRenderer.invoke('sharkboard:open-requested-path', path),
  listRecent: () => ipcRenderer.invoke('sharkboard:list-recent'),
  clearRecent: () => ipcRenderer.invoke('sharkboard:clear-recent'),
  exportPDF: request => ipcRenderer.invoke('sharkboard:export-pdf', request),
  confirmDiscard: () => ipcRenderer.invoke('sharkboard:confirm-discard'),
  setEdited: edited => ipcRenderer.send('sharkboard:edited', edited),
  close: () => ipcRenderer.send('sharkboard:close'),
  ready: () => ipcRenderer.send('sharkboard:ready'),
  onCloseRequested: callback => { ipcRenderer.on('sharkboard:close-requested', () => callback()); },
  onOpenRequested: callback => { ipcRenderer.on('sharkboard:open-requested', (_event, path) => callback(path)); },
});
