const { contextBridge, ipcRenderer } = require('electron')

if (process.isMainFrame) {
    contextBridge.exposeInMainWorld('samples', {
        load: (source, action) => ipcRenderer.invoke('prototype:sample', source, action)
    })
}
