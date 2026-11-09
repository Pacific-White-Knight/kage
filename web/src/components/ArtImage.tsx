import { useCallback, useEffect, useState } from 'react';
import { artSized } from '../lib/art';
import { Bone } from './Skeleton';

/**
 * Poster / cover image that shows a shimmering skeleton until it has loaded, then fades in.
 * Loads lazily (only near the viewport) and decodes off the main thread, so scrolling a big grid
 * fast shows skeletons instead of half-drawn images. Fills its (relative, overflow-hidden) parent.
 */
export const ArtImage = ({ src, width = 240, className = '' }: {
  src: string;
  /** Shown width in CSS px: the server sends a WebP about this size (see lib/art.ts). */
  width?: number;
  className?: string;
}) => {
  const sized = artSized(src, width);
  // Keyed by src: a new image starts from the skeleton again.
  return <ArtImageInner key={sized} src={sized} className={className} />;
};

type Phase = 'loading' | 'fading' | 'done';
const FADE_MS = 350;

const ArtImageInner = ({ src, className }: { src: string; className: string }) => {
  const [phase, setPhase] = useState<Phase>('loading');
  // Shown only once fully decoded (no partial paint), and always after a frame at opacity 0 —
  // so images from the browser cache fade in too instead of popping in row by row. Two frames:
  // a cached image decodes at once, and one frame isn't enough for the browser to have drawn it
  // at 0 first, so there'd be no fade at all.
  const reveal = useCallback((img: HTMLImageElement) => {
    const show = () => requestAnimationFrame(() => requestAnimationFrame(
      () => setPhase((p) => (p === 'loading' ? 'fading' : p)),
    ));
    if (typeof img.decode === 'function') img.decode().then(show, show);
    else show();
  }, []);
  // Drop the skeleton when the fade is over. A timer, not only transitionend: that event never
  // comes when no transition ran, which left a hidden shimmer animating under the image forever.
  useEffect(() => {
    if (phase !== 'fading') return undefined;
    const timer = window.setTimeout(() => setPhase('done'), FADE_MS + 50);
    return () => window.clearTimeout(timer);
  }, [phase]);
  const imgRef = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth) reveal(img);
  }, [reveal]);
  return (
    <>
      {/* The skeleton stays under the image until the fade has finished. */}
      {phase !== 'done' ? <Bone className="absolute inset-0 rounded-none" /> : null}
      <img
        ref={imgRef}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        onLoad={(event) => reveal(event.currentTarget)}
        onError={() => setPhase('done')}
        onTransitionEnd={() => setPhase((p) => (p === 'fading' ? 'done' : p))}
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-[350ms] ease-out ${phase === 'loading' ? 'opacity-0' : 'opacity-100'} ${className}`}
      />
    </>
  );
};
