import { useEffect } from 'react';
import { create } from 'zustand';
import { getJson } from '../api';
import { IDownloadIntake, IDownloadPackage, IDownloadProgress, IDownloadSnapshot } from '../types';

interface IDownloadsState {
  packages: IDownloadPackage[];
  progress: IDownloadProgress | null;
  intake: IDownloadIntake[];
  drop: (packageId: string) => void;
}

/** The download queue, live (admin only). Filled while something uses useDownloadsFeed. */
export const useDownloads = create<IDownloadsState>()((set) => ({
  packages: [],
  progress: null,
  intake: [],
  drop: (packageId) => set((state) => ({
    packages: state.packages.filter((row) => row.id !== packageId),
    intake: state.intake.filter((row) => row.packageId !== packageId),
  })),
}));

const apply = (data: IDownloadSnapshot | IDownloadProgress) => {
  const progress = 'progress' in data ? data.progress : data;
  const intake = 'progress' in data ? data.intake : progress.intake;
  useDownloads.setState({
    progress,
    ...(Array.isArray(progress.packages) ? { packages: progress.packages } : null),
    ...(intake ? { intake } : null),
  });
};

let users = 0;
let source: EventSource | null = null;
let retry = 0;

const pull = () => {
  void getJson<IDownloadSnapshot>('/api/downloads')
    .then((data) => { if (users) apply(data); })
    .catch(() => undefined);
};

const connect = () => {
  source?.close();
  source = new EventSource('/api/downloads/progress');
  source.onmessage = (event) => {
    try { apply(JSON.parse(event.data) as IDownloadProgress); } catch { /* ignore */ }
  };
  source.onerror = () => {
    source?.close();
    source = null;
    if (!users) return;
    pull();
    window.clearTimeout(retry);
    retry = window.setTimeout(connect, 2000);
  };
};

/** Keeps useDownloads live. All users share one connection: browsers allow only six per server. */
export const useDownloadsFeed = (enabled: boolean) => {
  useEffect(() => {
    if (!enabled) return;
    users += 1;
    if (users === 1) {
      pull();
      connect();
    }
    return () => {
      users -= 1;
      if (users) return;
      window.clearTimeout(retry);
      source?.close();
      source = null;
      useDownloads.setState({ packages: [], progress: null, intake: [] });
    };
  }, [enabled]);
};
