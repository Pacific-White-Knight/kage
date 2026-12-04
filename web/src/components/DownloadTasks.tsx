import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { etaLabel, speedLabel } from '../lib/format';
import { useDownloads } from '../store/downloads';
import { useMusicDownloads } from '../store/music-downloads';
import { IDownloadIntake, IDownloadPackage, IMusicDownloadGroup } from '../types';

const ROWS_MAX = 4;
const EXTRACT_COLOR = '#8FB3E3';
const DOWNLOAD_COLOR = '#E8BC5A';
const MOVE_COLOR = '#3DD68C';
const MUSIC_COLOR = '#C9A0F2';

/** Tracks done out of the albums still being fetched. */
const musicRatio = (groups: IMusicDownloadGroup[]) => {
  const total = groups.reduce((sum, group) => sum + group.total, 0);
  return total ? groups.reduce((sum, group) => sum + group.done + group.failed, 0) / total : 0;
};

/** One kind of work for the navbar status: `ratio` is 0-1. */
export interface INavTask {
  key: string;
  label: string;
  color: string;
  ratio: number;
  /** Shown beside the label instead of the percentage. */
  sub?: string;
}

const bytesOf = (rows: IDownloadPackage[]) => {
  let done = 0;
  let total = 0;
  for (const pkg of rows) {
    for (const part of pkg.parts) {
      done += part.bytesDone;
      total += part.bytesTotal || part.size || 0;
    }
  }
  return total > 0 ? Math.min(1, done / total) : 0;
};

const moveName = (row: IDownloadIntake) => {
  const title = row.title || row.sourcePath.split(/[\\/]/).pop() || '';
  if (row.kind !== 'episode' || row.seasonNumber == null || row.episodeNumber == null) return title;
  return `${title} S${String(row.seasonNumber).padStart(2, '0')}E${String(row.episodeNumber).padStart(2, '0')}`;
};

/** What the download queues are doing now: extractions, downloads, files moving into the library, music from YouTube. */
export const useDownloadTasks = () => {
  const packages = useDownloads((s) => s.packages);
  const intake = useDownloads((s) => s.intake);
  const music = useMusicDownloads((s) => s.data);
  return useMemo(() => {
    const extracting = packages.filter((pkg) => pkg.status === 'extracting');
    const waiting = packages
      .filter((pkg) => pkg.status === 'extract_waiting')
      .sort((a, b) => (a.extractPosition || 0) - (b.extractPosition || 0));
    const downloading = packages.filter((pkg) => pkg.status === 'downloading');
    const queued = packages.filter((pkg) => pkg.status === 'queued');
    const moving = intake.filter((row) => row.status === 'moving');
    const tasks: INavTask[] = [];
    if (extracting.length || waiting.length) {
      tasks.push({ key: 'extract', label: 'Extracting', color: EXTRACT_COLOR, ratio: (extracting[0]?.extractPercent || 0) / 100 });
    }
    if (downloading.length || queued.length) {
      tasks.push({ key: 'download', label: 'Downloading', color: DOWNLOAD_COLOR, ratio: bytesOf([...downloading, ...queued]) });
    }
    if (moving.length) {
      const sum = moving.reduce((acc, row) => acc + (row.filePercent || 0), 0);
      tasks.push({ key: 'move', label: 'Moving', color: MOVE_COLOR, ratio: sum / moving.length / 100 });
    }
    const musicGroups = (music?.groups || []).filter((group) => group.pending > 0);
    const musicPaused = musicGroups.length ? music?.paused || null : null;
    if (musicGroups.length) {
      tasks.push({ key: 'music', label: musicPaused ? 'Music paused' : 'Getting music', color: musicPaused ? '#FF6369' : MUSIC_COLOR, ratio: musicRatio(musicGroups) });
    }
    return { tasks, extracting, waiting, downloading, queued, moving, musicGroups, musicPaused };
  }, [packages, intake, music]);
};

const TaskRow = ({ name, ratio, color }: { name: string; ratio: number; color: string }) => (
  <div className="flex flex-col gap-1.5">
    <div className="flex items-baseline gap-3">
      <span className="min-w-0 flex-1 truncate text-[13px] text-text-1" title={name}>{name}</span>
      <span className="shrink-0 font-mono text-xs" style={{ color }}>{Math.floor(ratio * 100)}%</span>
    </div>
    <div className="h-1 overflow-hidden rounded-sm bg-white/10">
      <div className="h-full" style={{ width: `${(ratio * 100).toFixed(1)}%`, background: color, transition: 'width .4s linear' }} />
    </div>
  </div>
);

const Heading = ({ label, note }: { label: string; note?: string }) => (
  <div className="flex items-baseline gap-3 font-mono text-[10px] tracking-[0.08em] text-text-3">
    <span>{label}</span>
    {note ? <span className="ml-auto text-[11px] tracking-normal">{note}</span> : null}
  </div>
);

const More = ({ count }: { count: number }) => (count > 0 ? <span className="text-xs text-text-3">and {count} more</span> : null);

/** The download part of the navbar status popover. */
export const DownloadTasks = ({ onNavigate }: { onNavigate: () => void }) => {
  const overall = useDownloads((s) => s.progress?.overall);
  const { extracting, waiting, downloading, queued, moving, musicGroups, musicPaused } = useDownloadTasks();
  const speed = overall?.bytesPerSecond || 0;
  const downloadNote = [
    speed > 0 ? speedLabel(speed) : '',
    etaLabel(overall?.etaSeconds).replace(/^About/, 'about'),
  ].filter(Boolean).join(' · ');

  return (
    <>
      <div className="flex flex-col gap-4 px-4 pb-3.5 pt-4">
        {extracting.length || waiting.length ? (
          <div className="flex flex-col gap-2.5">
            <Heading label="EXTRACTING" note={waiting.length ? `${waiting.length} waiting` : ''} />
            {extracting.map((pkg) => (
              <TaskRow key={pkg.id} name={pkg.name} ratio={pkg.extractPercent / 100} color={EXTRACT_COLOR} />
            ))}
            {waiting.slice(0, ROWS_MAX).map((pkg) => (
              <div key={pkg.id} className="flex items-baseline gap-3">
                <span className="min-w-0 flex-1 truncate text-[13px] text-text-2" title={pkg.name}>{pkg.name}</span>
                <span className="shrink-0 font-mono text-xs text-text-3">{pkg.extractPosition === 1 ? 'next' : 'waiting'}</span>
              </div>
            ))}
            <More count={waiting.length - ROWS_MAX} />
          </div>
        ) : null}
        {downloading.length || queued.length ? (
          <div className="flex flex-col gap-2.5">
            <Heading label="DOWNLOADING" note={downloadNote} />
            {downloading.slice(0, ROWS_MAX).map((pkg) => (
              <TaskRow key={pkg.id} name={pkg.name} ratio={bytesOf([pkg])} color={DOWNLOAD_COLOR} />
            ))}
            <More count={downloading.length - ROWS_MAX} />
            {queued.length ? <span className="text-xs text-text-3">{queued.length} queued</span> : null}
          </div>
        ) : null}
        {musicGroups.length ? (
          <div className="flex flex-col gap-2.5">
            <Heading label="MUSIC FROM YOUTUBE" note={musicPaused ? 'paused' : `${musicGroups.reduce((sum, group) => sum + group.pending, 0)} tracks to go`} />
            {musicPaused ? <span className="text-xs text-[#FF6369]" title={musicPaused.message}>{musicPaused.message}</span> : null}
            {musicGroups.slice(0, ROWS_MAX).map((group) => (
              <TaskRow
                key={group.groupId}
                name={`${group.title} · ${group.done} of ${group.total}`}
                ratio={musicRatio([group])}
                color={musicPaused ? '#FF6369' : MUSIC_COLOR}
              />
            ))}
            <More count={musicGroups.length - ROWS_MAX} />
          </div>
        ) : null}
        {moving.length ? (
          <div className="flex flex-col gap-2.5">
            <Heading label="MOVING INTO THE LIBRARY" />
            {moving.slice(0, ROWS_MAX).map((row) => (
              <TaskRow key={row.id} name={moveName(row)} ratio={(row.filePercent || 0) / 100} color={MOVE_COLOR} />
            ))}
            <More count={moving.length - ROWS_MAX} />
          </div>
        ) : null}
      </div>
      <div className="flex items-center border-t border-line px-3 py-2.5">
        <Link
          to="/downloads"
          className="flex h-[34px] items-center whitespace-nowrap rounded-md px-2.5 text-[13px] text-text-2 hover:bg-surface-3 hover:text-text-1"
          onClick={onNavigate}
        >
          Open Downloads
        </Link>
      </div>
    </>
  );
};
