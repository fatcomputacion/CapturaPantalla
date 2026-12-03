'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// API mínima y explícita expuesta a las páginas (sin acceso a Node).
contextBridge.exposeInMainWorld('api', {
  getInit: () => ipcRenderer.invoke('init:get'),

  // Ventana principal
  startCapture: (opts) => ipcRenderer.send('capture:start', opts),
  openImage: () => ipcRenderer.invoke('image:open'),

  // Superposición de selección
  overlayDone: (rect) => ipcRenderer.send('overlay:done', rect),

  // Editor
  saveImage: (dataUrl) => ipcRenderer.invoke('image:save', dataUrl),
  copyImage: (dataUrl) => ipcRenderer.invoke('image:copy', dataUrl),
  revealFile: (filePath) => ipcRenderer.invoke('file:reveal', filePath),

  // Grabador
  saveVideo: (buffer, ext) => ipcRenderer.invoke('video:save', { buffer, ext }),
  closeRecorder: () => ipcRenderer.send('recorder:close'),

  // Extensiones locales opcionales: solo canales con prefijo "local:"
  localInvoke: (channel, ...args) =>
    typeof channel === 'string' && channel.startsWith('local:')
      ? ipcRenderer.invoke(channel, ...args)
      : Promise.reject(new Error('Canal no permitido')),
});
