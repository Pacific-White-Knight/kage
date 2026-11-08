import { useCallback } from 'react';

import { downloadKey, useDownload, useLibrary } from '@/lib/data';
import { useNav } from '@/lib/nav';
import { useUi } from '@/lib/ui';
import { AudioEngine, IDownload } from '@modules/audio-engine';

export type DownloadButtonStatus = 'none' | 'busy' | 'failed' | 'done';

export interface IDownloadButton {
  status: DownloadButtonStatus;
  /** "41%" while downloading, "II" while paused. */
  label: string;
  /** This one is downloading right now (gold percentage). */
  active: boolean;
  onPress: () => void;
  /** For action sheets: "Download" / "View download" / "Remove download". */
  actionLabel: string;
}

export const downloadPercent = (d: IDownload) => {
  if (d.bytesTotal > 0) return Math.min(100, Math.round((d.bytesDone / d.bytesTotal) * 100));
  return d.trackCount ? Math.round((d.doneCount / d.trackCount) * 100) : 0;
};

/** The design's download button on album and playlist pages (and the matching sheet action). */
export const useDownloadButton = (kind: 'album' | 'playlist', id: string | undefined, title: string, coverUrl: string | null): IDownloadButton => {
  const download = useDownload(kind, id);
  const { flash } = useUi();
  const nav = useNav();
  const { wifiOnly, offline } = useLibrary();

  const status: DownloadButtonStatus = !download ? 'none'
    : download.state === 'done' ? 'done'
      : download.state === 'failed' ? 'failed'
        : 'busy';

  const onPress = useCallback(() => {
    if (!id) return;
    if (status === 'done') {
      void AudioEngine.dlRemove(downloadKey(kind, id)).then(() => flash('Removed download')).catch(() => {});
    } else if (status === 'busy' || status === 'failed') {
      nav.goTab('downloads');
    } else {
      void AudioEngine.dlEnqueue(kind, id, title, coverUrl)
        .then(() => flash(offline ? 'Will download when you’re back online' : wifiOnly ? 'Added to downloads (Wi-Fi only)' : 'Added to downloads'))
        .catch(() => flash('Couldn’t start the download'));
    }
  }, [id, status, kind, title, coverUrl, flash, nav, wifiOnly, offline]);

  return {
    status,
    label: download?.state === 'paused' ? 'II' : download ? `${downloadPercent(download)}%` : '',
    active: download?.state === 'downloading',
    onPress,
    actionLabel: status === 'done' ? 'Remove download' : status === 'none' ? 'Download' : 'View download',
  };
};
