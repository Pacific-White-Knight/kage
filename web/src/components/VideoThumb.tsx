import { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { artSized } from '../lib/art';
import { posterTone } from '../lib/format';

/**
 * 16:9 video thumbnail (Continue watching, episode strip) with the "polish" layers: a slightly
 * richer / darker image, edge vignette, bottom fade and a thin inner border. The ▶ plays straight
 * away when `playTo` is given (the card around it opens the details page).
 */
export const VideoThumb = ({
  title,
  imageUrl,
  imageWidth = 360,
  playTo,
  progress,
  className = '',
  children,
  showPlay = true,
}: {
  /** For the ▶ label and the colour placeholder when there's no image. */
  title: string;
  imageUrl?: string | null;
  /** Shown width in CSS px (picks the served image size). */
  imageWidth?: number;
  playTo?: string | null;
  /** 0-1; the bar shows when above 0. */
  progress?: number;
  /** Extra classes on the frame (e.g. an outline for the current item). */
  className?: string;
  /** Badges laid over the image (Viewing, watched…). */
  children?: ReactNode;
  /** False when the card opens a page and there is no file to play. */
  showPlay?: boolean;
}) => {
  const navigate = useNavigate();
  return (
    <div
      className={`group/thumb relative aspect-video overflow-hidden rounded-lg transition-[box-shadow] duration-150 hover:shadow-[0_0_0_2px_#E8BC5A] ${className}`}
      style={{ background: imageUrl ? '#141417' : posterTone(title) }}
    >
      {imageUrl ? (
        <img
          src={artSized(imageUrl, imageWidth)}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
          // A touch richer and darker; the slight blur hides blockiness in low-res frames.
          style={{ filter: 'saturate(1.08) contrast(1.06) brightness(0.9) blur(0.3px)' }}
        />
      ) : null}
      {/* Edge vignette: corners to ~55% black, drawing the eye to the play button. */}
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at center, #00000000 45%, #0000008c 100%)' }} />
      {/* Bottom fade (gone by 42% up): keeps the progress bar readable over bright frames. */}
      <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(0deg, #0B0B0Db3 0%, #0B0B0D00 42%)' }} />
      {/* Inner border: a clean frame for very bright or very dark thumbs. */}
      <div className="pointer-events-none absolute inset-0 rounded-lg shadow-[inset_0_0_0_1px_#ffffff14]" />
      {showPlay ? (
        <div className="absolute inset-0 flex items-center justify-center transition-opacity duration-150 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-within:opacity-100 [@media(hover:hover)]:group-hover/thumb:opacity-100">
          {playTo ? (
            <button
              type="button"
              title="Play"
              aria-label={`Play ${title}`}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[#0B0B0Daa] text-sm text-text-1 transition-colors duration-150 hover:bg-accent hover:text-accent-on"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                navigate(playTo);
              }}
            >
              ▶
            </button>
          ) : (
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#0B0B0Daa] text-sm text-text-1">▶</div>
          )}
        </div>
      ) : null}
      {children}
      {progress && progress > 0 ? (
        <div className="absolute inset-x-0 bottom-0 h-1 bg-black/40">
          <div className="h-full bg-accent" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      ) : null}
    </div>
  );
};
