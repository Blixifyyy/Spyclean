const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tonearm', {
  status: () => ipcRenderer.invoke('auth:status'),
  setClientId: (id) => ipcRenderer.invoke('auth:setClientId', id),
  login: () => ipcRenderer.invoke('auth:login'),
  logout: () => ipcRenderer.invoke('auth:logout'),
  getToken: () => ipcRenderer.invoke('auth:token'),
  redirectUri: () => ipcRenderer.invoke('auth:redirectUri'),
  onMedia: (cb) => ipcRenderer.on('media', (_e, action) => cb(action)),
});
