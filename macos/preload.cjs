const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('chitieuDesktopRequest', (request) =>
  ipcRenderer.invoke('chitieu:api', request));
