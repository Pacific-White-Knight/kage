import { CSSProperties, ReactNode } from 'react';
import { Art } from './Art';
import { F } from './Focusable';
import { PAD } from './layout';
import { EqLoader } from './EqLoader';
import { PlayIcon } from './icons';

/** A titled horizontal row (scrolls sideways as focus moves along it). */
export const Row = ({ title, extra, children, first, style }: { title: ReactNode; extra?: ReactNode; children: ReactNode; first?: boolean; style?: CSSProperties }) => (
  <section className="row-section" style={{ paddingTop: first ? 8 : undefined, ...style }}>
    <div style={{ margin: '0 var(--pad) 20px', display: 'flex', alignItems: 'baseline', gap: 20 }}>
      <h2 className="sec-title" style={{ margin: 0 }}>{title}</h2>
      {extra ? <span className="mono t4" style={{ fontSize: 20 }}>{extra}</span> : null}
    </div>
    <div className="row-scroll" data-scroll="x" data-pad={PAD}>
      <div className="row-track">{children}</div>
    </div>
  </section>
);

interface ICardBase {
  k: string;
  title: string;
  sub?: ReactNode;
  onOk: () => void;
  auto?: boolean;
}

/** 2:3 poster with the title and a line under it (movies, shows). */
/** `width: 'fill'` takes its grid cell (images load at about 240 px). */
export const PosterCard = ({ k, title, sub, onOk, auto, src, width = 244, badge, dimmed }: ICardBase & { src?: string | null; width?: number | 'fill'; badge?: ReactNode; dimmed?: boolean }) => (
  <F k={k} onOk={onOk} auto={auto} className="card poster" style={{ width: width === 'fill' ? undefined : width }}>
    <Art src={src} width={(width === 'fill' ? 244 : width) - 20} seed={title} ratio="2/3" label={title} style={{ borderRadius: 8, opacity: dimmed ? 0.4 : 1 }}>
      {badge ? <div style={{ position: 'absolute', right: 12, top: 12 }}>{badge}</div> : null}
    </Art>
    {sub ? <div className="ellip" style={{ padding: '0 4px 2px', fontSize: 20, opacity: 0.72 }}>{sub}</div> : null}
  </F>
);

/** 16:9 card: art with an optional progress bar, title and a line under it. */
export const WideCard = ({ k, title, sub, onOk, auto, src, seed, width = 448, progress, overlay, titleSize = 24 }: ICardBase & {
  src?: string | null; seed?: string; width?: number; progress?: number | null; overlay?: ReactNode; titleSize?: number;
}) => (
  <F k={k} onOk={onOk} auto={auto} className="card" style={{ width }}>
    <Art src={src} width={width - 20} seed={seed || title} ratio="16/9">
      {overlay}
      {progress != null && progress > 0 ? (
        <div className="pbar" style={{ position: 'absolute', left: 16, right: 16, bottom: 16 }}><div style={{ width: `${Math.min(100, progress * 100)}%` }} /></div>
      ) : null}
    </Art>
    <div className="card-text">
      <div className="card-title ellip" style={{ fontSize: titleSize }}>{title}</div>
      {sub ? <div className="card-sub ellip">{sub}</div> : null}
    </div>
  </F>
);

/** 1:1 card (albums, playlists, podcasts, books); `round` for artists. */
export const SquareCard = ({ k, title, sub, onOk, auto, src, width = 260, round }: ICardBase & { src?: string | null; width?: number; round?: boolean }) => (
  <F k={k} onOk={onOk} auto={auto} className="card" style={{ width }}>
    <Art src={src} width={width - 20} seed={title} ratio="1/1" label={title} round={round} initialsSize={Math.round(width / 5)} />
    <div className="card-text" style={{ padding: '0 4px 2px', textAlign: round ? 'center' : undefined }}>
      <div className="ellip" style={{ fontSize: 22, fontWeight: 600 }}>{title}</div>
      {sub ? <div className="ellip" style={{ fontSize: 19, opacity: 0.72 }}>{sub}</div> : null}
    </div>
  </F>
);

/** A person (cast, search): 2:3 portrait photo as TMDB gives it, name, and role or "known for". */
export const PersonCard = ({ k, name, role, photo, onOk, width = 200 }: { k: string; name: string; role?: string; photo?: string | null; onOk: () => void; width?: number }) => (
  <F k={k} onOk={onOk} className="card" style={{ width }}>
    <Art src={photo} width={width - 20} seed={name} person label={name} initialsSize={Math.round(width / 4)} />
    <div className="card-text" style={{ padding: '0 4px 2px', gap: 4 }}>
      <div className="clamp2" style={{ fontSize: 22, fontWeight: 600, lineHeight: 1.2 }}>{name}</div>
      {role ? <div className="clamp2" style={{ fontSize: 19, opacity: 0.72, lineHeight: 1.25 }}>{role}</div> : null}
    </div>
  </F>
);

export const Btn = ({ k, onOk, auto, primary, small, icon, children, style }: {
  k: string; onOk: () => void; auto?: boolean; primary?: boolean; small?: boolean; icon?: ReactNode; children: ReactNode; style?: CSSProperties;
}) => (
  <F k={k} onOk={onOk} auto={auto} className={`btn${primary ? ' primary' : ''}${small ? ' sm' : ''}`} style={style}>
    {icon}
    {children}
  </F>
);

export const PlayBtn = ({ k = 'play', onOk, label = 'Play', auto = true }: { k?: string; onOk: () => void; label?: string; auto?: boolean }) => (
  <Btn k={k} onOk={onOk} auto={auto} primary icon={<PlayIcon size={24} />}>{label}</Btn>
);

/** A pill filter / tab. */
export const Chip = ({ k, on, onOk, children, n }: { k: string; on: boolean; onOk: () => void; children: ReactNode; n?: number | string }) => (
  <F k={k} onOk={onOk} className={`chip${on ? ' on' : ''}`}>
    {children}
    {n != null ? <span className="n">{n}</span> : null}
  </F>
);

/**
 * Kage's loader, centred. Over video, `cover` hides what's under it: 'black' while a channel or
 * file starts (mpv and <video> keep showing the previous one's last frame), 'dim' while it buffers.
 */
export const Loading = ({ cover, label, size = 88 }: { cover?: 'black' | 'dim'; label?: string; size?: number }) => (
  <div className="loading" style={{ flexDirection: 'column', gap: 24, background: cover === 'black' ? '#000' : cover === 'dim' ? '#00000059' : undefined }}>
    <EqLoader size={size} />
    {label ? <span className="loading-label">{label}</span> : null}
  </div>
);

/** A load that failed, with Try again. */
export const Failed = ({ message, retry }: { message?: string; retry: () => void }) => (
  <div className="loading" style={{ flexDirection: 'column', gap: 28 }}>
    <div style={{ fontSize: 28, color: 'var(--tx2)', maxWidth: 900, textAlign: 'center' }}>{message || "Couldn't load this."}</div>
    <Btn k="retry" auto onOk={retry}>Try again</Btn>
  </div>
);

/** Header for under-nav pages: chips (filters), something on the right, and a big title only where the top bar doesn't already name the page. */
export const PageHead = ({ title, children, right }: { title?: ReactNode; children?: ReactNode; right?: ReactNode }) => (
  <div className="page-head">
    {title ? <h1 className="page-title">{title}</h1> : null}
    {children ? <div style={{ display: 'flex', gap: 12, marginLeft: title ? 16 : 0 }}>{children}</div> : null}
    {right ? <div style={{ marginLeft: 'auto' }}>{right}</div> : null}
  </div>
);
