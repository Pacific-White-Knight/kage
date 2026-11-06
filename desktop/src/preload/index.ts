import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('mediaNinja', {
  isDesktop: true,
  pickFolder: () => ipcRenderer.invoke('pick-folder') as Promise<string | null>,
  playMpv: (filePath: string) => ipcRenderer.invoke('play-mpv', filePath) as Promise<void>,
});
