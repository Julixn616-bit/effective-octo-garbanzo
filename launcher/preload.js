const { contextBridge, ipcRenderer } = require('electron');
// Solo la pantalla local de conexion recibe esta API; la pagina del juego (remota) no.
if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('launcher', {
    last: () => ipcRenderer.invoke('launcher:last'),
    connect: addr => ipcRenderer.invoke('launcher:connect', addr)
  });
}
