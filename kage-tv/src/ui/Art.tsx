import { CSSProperties, ReactNode, useState } from 'react';
import { img, tint } from '../lib/art';
import { initials } from '../lib/format';

interface IArtProps {
  /** Server-relative image path (posterUrl, coverUrl…). */
  src?: string | null;
  /** Width the image is shown at (stage px): picks the server's resized copy. */
  width: number;
  /** Placeholder colour seed (usually the title). */
  seed: string;
  /** "2/3", "16/9", "1/1"… */
  ratio?: string;
  /** Text on the placeholder when there's no image (title), or initials for round art. */
  label?: string;
  round?: boolean;
  /** A person's photo: 2:3 portrait (TMDB headshots), initials while it loads. */
  person?: boolean;
  /** Initials size (round and person art). */
  initialsSize?: number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

/**
 * Artwork with the design's tinted placeholder underneath: the placeholder shows the title until
 * the image arrives (and stays when there is none).
 */
export const Art = ({ src, width, seed, ratio, label, round, person, initialsSize = 48, className, style, children }: IArtProps) => {
  const url = img(src, width * 1.25);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const showImg = Boolean(url) && failed !== url;
  const ready = showImg && loaded === url;
  return (
    <div
      className={`art${round ? ' round' : ''}${person ? ' person' : ''}${className ? ` ${className}` : ''}`}
      style={{ aspectRatio: ratio, background: tint(seed, round ? 0.42 : 0.45, 0.22), ...style }}
    >
      {!ready && label ? (round || person ? <span style={{ fontSize: initialsSize }}>{initials(label)}</span> : <span className="label">{label}</span>) : null}
      {showImg ? (
        <img
          src={url!}
          alt=""
          loading="lazy"
          decoding="async"
          style={{ opacity: ready ? 1 : 0, transition: 'opacity .2s ease' }}
          onLoad={() => setLoaded(url)}
          onError={() => setFailed(url)}
        />
      ) : null}
      {children}
    </div>
  );
};
