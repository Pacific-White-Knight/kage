import { useEffect, useState } from 'react';
import { deleteJson, getJson } from '../api';
import { ContinueCard } from '../components/ContinueCard';
import { PageShell } from '../components/PageShell';
import { progressRatio, timeLeftLabel } from '../lib/format';
import { IHistoryItem } from '../types';

const playTo = (item: IHistoryItem) => {
  if (!item.fileId || item.itemKind === 'track') return item.itemKind === 'movie' ? `/movies/${item.itemId}` : item.seriesId ? `/tv/${item.seriesId}` : '/music';
  const start = Math.floor(item.playback.positionSeconds || 0);
  return start > 8 ? `/play/${item.fileId}?start=${start}` : `/play/${item.fileId}`;
};

export const HistoryPage = () => {
  const [items, setItems] = useState<IHistoryItem[]>([]);
  const load = () => { void getJson<IHistoryItem[]>('/api/history').then(setItems); };
  useEffect(() => { load(); }, []);
  return (
    <PageShell>
      <div className="mb-8 flex items-baseline gap-3.5">
        <h1 className="font-display text-[44px] font-bold leading-none tracking-[-0.025em]">History</h1>
        <span className="font-mono text-[13px] text-text-3">{items.length}</span>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
        {items.map((item) => (
          <div key={item.id} className="relative">
            <ContinueCard
              to={playTo(item)}
              title={item.title}
              meta={[item.subtitle, timeLeftLabel(item.playback.positionSeconds, item.playback.durationSeconds)].filter(Boolean).join(' · ')}
              imageUrl={item.stillUrl || item.backdropUrl || item.posterUrl}
              progress={progressRatio(item.playback.positionSeconds, item.playback.durationSeconds, item.playback.watched)}
              widthClass="w-full"
            />
            <button
              type="button"
              className="absolute right-0 top-0 z-10 text-[13px] text-text-3 hover:text-text-1"
              onClick={() => { void deleteJson(`/api/history/${item.id}`).then(load); }}
            >
              Clear
            </button>
          </div>
        ))}
      </div>
      {!items.length ? <p className="text-text-3">Nothing played yet.</p> : null}
    </PageShell>
  );
};
