import { contextBridge, ipcRenderer } from 'electron';

type MpvState = {
  time: number;
  duration: number;
  paused: boolean;
  eof: boolean;
  volume: number;
  muted: boolean;
  buffering: boolean;
  ready: boolean;
};

type LoadOpts = {
  path: string;
  startSeconds?: number;
  audioIndex?: number;
};

contextBridge.exposeInMainWorld('mediaNinja', {
  isDesktop: true,
  pickFolder: () => ipcRenderer.invoke('pick-folder') as Promise<string | null>,
  player: {
    available: () => ipcRenderer.invoke('player-available') as Promise<boolean>,
    load: (opts: LoadOpts) => ipcRenderer.invoke('player-load', opts) as Promise<void>,
    pause: () => ipcRenderer.invoke('player-pause') as Promise<void>,
    resume: () => ipcRenderer.invoke('player-resume') as Promise<void>,
    toggle: () => ipcRenderer.invoke('player-toggle') as Promise<void>,
    seek: (seconds: number) => ipcRenderer.invoke('player-seek', seconds) as Promise<void>,
    setVolume: (volume: number) => ipcRenderer.invoke('player-volume', volume) as Promise<void>,
    setMuted: (muted: boolean) => ipcRenderer.invoke('player-muted', muted) as Promise<void>,
    setSpeed: (speed: number) => ipcRenderer.invoke('player-speed', speed) as Promise<void>,
    setAudio: (index: number) => ipcRenderer.invoke('player-audio', index) as Promise<void>,
    stop: () => ipcRenderer.invoke('player-stop') as Promise<void>,
    setFullscreen: (on?: boolean) => ipcRenderer.invoke('player-fullscreen', on) as Promise<boolean>,
    onState: (cb: (state: MpvState) => void) => {
      const listen = (_event: unknown, state: MpvState) => cb(state);
      ipcRenderer.on('player-state', listen);
      return () => { ipcRenderer.removeListener('player-state', listen); };
    },
    onFullscreen: (cb: (on: boolean) => void) => {
      const listen = (_event: unknown, on: boolean) => cb(on);
      ipcRenderer.on('player-fullscreen', listen);
      return () => { ipcRenderer.removeListener('player-fullscreen', listen); };
    },
  },
});
