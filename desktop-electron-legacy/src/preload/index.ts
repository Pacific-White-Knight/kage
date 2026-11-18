import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('mediaNinja', {
  isDesktop: true,
  pickFolder: () => ipcRenderer.invoke('pick-folder') as Promise<string | null>,
  onClipboardUrls: (cb: (urls: string[]) => void) => {
    const handler = (_event: unknown, urls: string[]) => cb(urls);
    ipcRenderer.on('clipboard-urls', handler);
    return () => { ipcRenderer.removeListener('clipboard-urls', handler); };
  },
  window: {
    minimize: () => ipcRenderer.invoke('window-minimize') as Promise<void>,
    maximize: () => ipcRenderer.invoke('window-maximize') as Promise<void>,
    close: () => ipcRenderer.invoke('window-close') as Promise<void>,
  },
});
