import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** What the server's trailer page (`/api/trailer-embed`) reports. */
interface ITrailerEvent {
  source: 'kage-trailer';
  event: 'error' | 'ended' | 'close';
  code?: number;
}

const trailerEvent = (data: unknown): ITrailerEvent | null => {
  try {
    const row = typeof data === 'string' ? JSON.parse(data) : data;
    return row && row.source === 'kage-trailer' ? (row as ITrailerEvent) : null;
  } catch {
    return null;
  }
};

const errorText = (code?: number) => (
  code === 101 || code === 150
    ? "The studio doesn't allow this trailer to play outside YouTube."
    : 'This trailer is no longer available here.'
);

/**
 * A YouTube trailer over the page, played by the server's trailer page (which gives YouTube the
 * http address it requires). Closes with Escape, a click outside, ✕, or when the trailer ends; when
 * YouTube won't play it here, offers it on youtube.com (the desktop app opens that in the browser).
 */
export const TrailerOverlay = ({ trailerKey, title, onClose }: { trailerKey: string; title: string; onClose: () => void }) => {
  const frame = useRef<HTMLIFrameElement>(null);
  const [failed, setFailed] = useState<{ code?: number } | null>(null);
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(trailerKey)}`;

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const row = trailerEvent(e.data);
      if (!row) return;
      if (row.event === 'error') setFailed({ code: row.code });
      else onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${title} trailer`}
      className="mn-no-drag fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
      onClick={onClose}
    >
      <button
        type="button"
        aria-label="Close trailer"
        title="Close (Esc)"
        className="absolute right-5 top-5 flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.12] text-xl text-text-1 hover:bg-white/[0.22]"
        onClick={onClose}
      >
        ✕
      </button>
      <div
        className="relative overflow-hidden rounded-xl bg-black shadow-[0_24px_80px_#000000cc]"
        style={{ width: 'min(1280px, 100%, calc((100vh - 96px) * 16 / 9))', aspectRatio: '16 / 9' }}
        onClick={(e) => e.stopPropagation()}
      >
        {failed ? (
          <div className="flex h-full flex-col items-center justify-center gap-5 p-8 text-center">
            <p className="m-0 max-w-[440px] text-pretty text-base text-text-2">{errorText(failed.code)}</p>
            <a
              href={watchUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-12 items-center rounded-lg bg-accent px-5 text-[15px] font-semibold text-accent-on hover:bg-accent-hover hover:text-accent-on"
              onClick={onClose}
            >
              Open on YouTube
            </a>
          </div>
        ) : (
          <iframe
            ref={frame}
            title={`${title} trailer`}
            src={`/api/trailer-embed?v=${encodeURIComponent(trailerKey)}`}
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
            className="absolute inset-0 h-full w-full border-0"
          />
        )}
      </div>
    </div>,
    document.body,
  );
};
