import type { IMediaFile, IMovieCard } from '@media-ninja/shared';
import { ReactNode, useCallback, useState } from 'react';
import { go } from '../app/router';
import { api } from '../app/session';
import { fade, glow, img } from '../lib/art';
import { minutes } from '../lib/format';
import { bestFile, fileLabel, hdrName, playFile, progressOf, resumeAt } from '../lib/play';
import { invalidate, useQuery } from '../lib/query';
import { F } from '../ui/Focusable';
import { CheckIcon, PlayIcon, PlusIcon, TrailerIcon } from '../ui/icons';
import { SidePicker, toast, TrailerOverlay } from '../ui/overlays';
import { Btn, Failed, Loading, PersonCard, PosterCard, Row, SquareCard } from '../ui/parts';
import { ScreenProps } from './types';

/** IMDb / Rotten Tomatoes / TMDB scores as the design's little badges. */
export const Scores = ({ scores }: { scores: IMovieCard['scores'] }) => (
  <>
    {(scores ?? []).slice(0, 3).map((s) => {
      const rt = /rotten|^rt$/i.test(s.src);
      return (
        <span key={s.src} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ height: 30, padding: '0 8px', borderRadius: 5, background: rt ? 'var(--red)' : 'var(--gold)', color: rt ? '#1A0002' : 'var(--on-gold)', fontFamily: 'var(--sans)', fontWeight: 700, fontSize: 17, display: 'flex', alignItems: 'center' }}>
            {rt ? 'RT' : s.src}
          </span>
          {s.value}
        </span>
      );
    })}
  </>
);

/** How much of the picture shows: dark at the left and the bottom, where the text sits. */
const HERO_FADE = ['linear-gradient(90deg,#0000 0%,#0000001a 34%,#000c 70%)', 'linear-gradient(0deg,#0000 8%,#000 55%)'];

/** Backdrop, kicker, big title, meta, overview, credits and buttons: the top of a title page. */
export const TitleHero = ({ seed, backdrop, kicker, title, meta, overview, credits, buttons }: {
  seed: string; backdrop?: string | null; kicker: ReactNode; title: string; meta: ReactNode; overview?: string | null; credits: Array<[string, string]>; buttons: ReactNode;
}) => {
  const url = img(backdrop, 1920);
  return (
    <>
      {/* Faded into the page by a mask, not a dark layer on top: scaled, the two layers' shared edges let a hairline of picture through. */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 1080, background: glow(seed), ...fade(HERO_FADE) }}>
        {url ? <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : null}
      </div>
      <div style={{ position: 'relative', padding: '104px 96px 0', width: 1180, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}><span className="kicker">{kicker}</span></div>
        <h1 className="display" style={{ margin: 0, fontSize: 76, lineHeight: 1, letterSpacing: '-0.03em', textWrap: 'balance' } as React.CSSProperties}>{title}</h1>
        <div className="mono t2" style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap', fontSize: 20 }}>{meta}</div>
        {overview ? <p className="t2 clamp3" style={{ margin: 0, fontSize: 24, lineHeight: 1.45, maxWidth: 900 }}>{overview}</p> : null}
        {credits.length ? (
          <div className="t3" style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 20, maxWidth: 900 }}>
            {credits.map(([label, names]) => <div key={label} className="ellip"><span className="t4">{label}</span>{'  '}{names}</div>)}
          </div>
        ) : null}
        <div style={{ display: 'flex', gap: 20, marginTop: 8 }}>{buttons}</div>
      </div>
    </>
  );
};

/** The file's facts (what's playing from where). */
export const FileFacts = ({ file }: { file: IMediaFile }) => {
  const rows: Array<[string, string]> = [
    ['Version', fileLabel(file)],
    ['Video', [file.videoCodec?.toUpperCase(), file.width && file.height ? `${file.width}×${file.height}` : '', hdrName(file.hdrKind) || 'SDR'].filter(Boolean).join(' · ')],
    ['Audio', (file.audioTracks?.length ? file.audioTracks.map((t) => [t.language?.toUpperCase(), t.codec.toUpperCase(), t.channelLayout].filter(Boolean).join(' ')).slice(0, 3).join(', ') : file.audioCodecs.join(', ').toUpperCase()) || '—'],
    ['File', file.path || `${file.folder}/${file.basename}`],
  ];
  return (
    <section style={{ position: 'relative', padding: '56px 96px 0' }}>
      <h2 className="display" style={{ margin: '0 0 20px', fontSize: 36 }}>File</h2>
      <div style={{ maxWidth: 1400, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {rows.map(([key, val]) => (
          <div key={key} style={{ display: 'flex', gap: 32, alignItems: 'baseline' }}>
            <span className="t4" style={{ width: 180, flexShrink: 0, fontSize: 22 }}>{key}</span>
            <span className="mono t2" style={{ fontSize: 21, overflowWrap: 'anywhere', minWidth: 0 }}>{val}</span>
          </div>
        ))}
      </div>
    </section>
  );
};

export const MovieScreen = ({ params }: ScreenProps<'movie'>) => {
  const { id } = params;
  const movie = useQuery(`movie:${id}`, () => api.movie(id), { staleMs: 15_000 });
  const similar = useQuery(`movie:${id}:similar`, () => api.movieSimilar(id), { staleMs: 600_000 });
  const collection = useQuery(`movie:${id}:collection`, () => api.movieCollection(id), { staleMs: 600_000 });
  const [fileId, setFileId] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [trailer, setTrailer] = useState(false);

  const closeTrailer = useCallback(() => setTrailer(false), []);

  if (movie.loading) return <Loading />;
  const m = movie.data;
  if (!m) return <Failed message={movie.error} retry={() => void movie.reload()} />;

  const files = m.files ?? [];
  const file = files.find((f) => f.id === fileId) ?? bestFile(files);
  const start = resumeAt(m.playback);
  const watched = Boolean(m.watched ?? m.playback?.watched);
  const play = (from: number) => {
    if (!file) {
      toast('This movie has no file to play', '#85837D');
      return;
    }
    playFile({ fileId: file.id, itemKind: 'movie', itemId: m.id, title: m.title, subtitle: m.year ? String(m.year) : '', start: from });
  };
  const toggleWatched = async () => {
    try {
      await api.watchedSet('movie', m.id, !watched);
      invalidate(`movie:${m.id}`);
      invalidate('home');
    } catch (err) {
      toast(err instanceof Error ? err.message : "Couldn't change that", '#85837D');
    }
  };
  const genres = (m.genres ?? []).slice(0, 2).join(' · ');
  const progress = progressOf(m.playback);
  const cast = m.cast ?? [];
  const soundtrackAlbums = (m.soundtracks ?? []).flatMap((s) => s.albums.slice(0, 1));
  const col = collection.data;

  return (
    <div className="layer" data-scroll="y" data-pad="72" style={{ overflow: 'hidden' }}>
      <div style={{ position: 'relative', minHeight: 1080, paddingBottom: 120 }}>
        <TitleHero
          seed={m.title}
          backdrop={m.backdropUrl}
          kicker={`Movie${genres ? ` · ${genres}` : ''}`}
          title={m.title}
          meta={(
            <>
              <span>{[m.year, minutes(m.runtime), m.rating, file ? fileLabel(file, true) : ''].filter(Boolean).join(' · ')}</span>
              <Scores scores={m.scores} />
            </>
          )}
          overview={m.overview}
          credits={[
            ...(cast.length ? [['Starring', cast.slice(0, 3).map((c) => c.name).join(', ')] as [string, string]] : []),
            ...(m.directors?.length ? [['Directed by', m.directors.join(', ')] as [string, string]] : []),
          ]}
          buttons={(
            <>
              {start > 0 ? (
                <>
                  <Btn k="det-play" auto primary icon={<PlayIcon size={24} />} onOk={() => play(start)}>Resume</Btn>
                  <Btn k="det-restart" onOk={() => play(0)}>From the start</Btn>
                </>
              ) : (
                <Btn k="det-play" auto primary icon={<PlayIcon size={24} />} onOk={() => play(0)}>Play</Btn>
              )}
              {m.trailerKey ? <Btn k="det-trailer" icon={<TrailerIcon size={24} />} onOk={() => setTrailer(true)}>Trailer</Btn> : null}
              <Btn k="det-watched" icon={watched ? <CheckIcon size={24} /> : <PlusIcon size={24} />} onOk={() => void toggleWatched()}>{watched ? 'Watched' : 'Mark watched'}</Btn>
              {files.length > 1 && file ? (
                <Btn k="det-version" style={{ fontSize: 22 }} onOk={() => setPicker(true)}>{fileLabel(file, true)}</Btn>
              ) : null}
            </>
          )}
        />
        {progress ? (
          <div style={{ position: 'relative', margin: '24px 96px 0', width: 560 }}>
            <div className="pbar"><div style={{ width: `${progress * 100}%` }} /></div>
          </div>
        ) : null}

        {cast.length ? (
          <Row title="Cast" style={{ position: 'relative', paddingTop: 48 }}>
            {cast.slice(0, 20).map((c, i) => (
              <PersonCard key={`${c.name}-${i}`} k={`cast-${i}`} name={c.name} role={c.role} photo={c.photoUrl} onOk={() => go('person', { tmdbId: c.id ?? null, name: c.name })} />
            ))}
          </Row>
        ) : null}

        {soundtrackAlbums.length ? (
          <Row title="Soundtrack" style={{ position: 'relative', paddingTop: 56 }}>
            {soundtrackAlbums.map((a) => (
              <SquareCard key={a.id} k={`ost-${a.id}`} title={a.title} sub={a.artistName} src={a.coverUrl} width={300} onOk={() => go('album', { id: a.id })} />
            ))}
          </Row>
        ) : null}

        {col && col.items.length > 1 ? (
          <Row title={col.name} extra={`${col.ownedCount} of ${col.items.length} in library`} style={{ position: 'relative', paddingTop: 56 }}>
            {col.items.map((x, i) => (
              <PosterCard
                key={`${x.tmdbId ?? x.id}-${i}`}
                k={`col-${i}`}
                title={x.title}
                sub={x.owned ? String(x.year ?? '') : `${x.year ?? ''} · Not in library`}
                src={x.posterUrl}
                dimmed={!x.owned}
                onOk={() => (x.id ? (x.current ? undefined : go('movie', { id: x.id })) : toast(`${x.title} isn't in your library`, '#85837D'))}
              />
            ))}
          </Row>
        ) : null}

        {similar.data?.length ? (
          <Row title="More like this" style={{ position: 'relative', paddingTop: 56 }}>
            {similar.data.map((x) => (
              <PosterCard key={x.id} k={`sim-${x.id}`} title={x.title} sub={x.reason || String(x.year ?? '')} src={x.posterUrl} onOk={() => go('movie', { id: x.id })} />
            ))}
          </Row>
        ) : null}

        {file ? <FileFacts file={file} /> : null}
        {files.length > 1 ? (
          <div style={{ position: 'relative', display: 'flex', margin: '28px 96px 0' }}>
            <F k="file-version" onOk={() => setPicker(true)} className="btn sm">Change version</F>
          </div>
        ) : null}
      </div>

      {trailer && m.trailerKey ? <TrailerOverlay trailerKey={m.trailerKey} title={m.title} onClose={closeTrailer} /> : null}
      {picker ? (
        <SidePicker
          title="Version"
          onClose={() => setPicker(false)}
          sections={[{
            title: 'Play this file',
            options: files.map((f) => ({ key: f.id, label: fileLabel(f), sub: f.basename, selected: f.id === file?.id, onPick: () => { setFileId(f.id); setPicker(false); } })),
          }]}
        />
      ) : null}
    </div>
  );
};
