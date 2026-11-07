import { EqBars } from './EqBars';
import { useMusic } from '../store/music';

export const AudioSessionButton = () => {
  const queue = useMusic((s) => s.queue);
  const index = useMusic((s) => s.index);
  const playing = useMusic((s) => s.playing);
  const ended = useMusic((s) => s.ended);
  const barClosed = useMusic((s) => s.barClosed);
  const toggleBar = useMusic((s) => s.toggleBar);
  const current = queue[index];
  if (!current || ended) return null;
  const queued = Math.min(99, Math.max(0, queue.length - index - 1));
  return (
    <button
      type="button"
      title={`${barClosed ? 'Show player' : 'Hide player'} · ${current.track.title} · ${queued} queued`}
      className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-surface-2 hover:text-text-1"
      style={{ color: barClosed ? '#E8BC5A' : '#A8A6A0', background: barClosed ? undefined : '#1C1C21' }}
      onClick={toggleBar}
    >
      {playing ? (
        <EqBars size={14} playing />
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M9 18V5l11-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="17" cy="16" r="3" />
        </svg>
      )}
      {queued > 0 ? (
        <span className="absolute -right-1 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-[9px] border-2 border-bg bg-accent px-[5px] font-mono text-[10px] font-medium text-accent-on">
          {queued}
        </span>
      ) : null}
    </button>
  );
};
