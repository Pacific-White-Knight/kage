import type { IEpisode, ISeason, ISeriesCard } from '@kage/shared';
import { useCallback, useState } from 'react';
import { go } from '../app/router';
import { api } from '../app/session';
import { epCode, minutes, plural, similarSub } from '../lib/format';
import { bestFile, playFile, progressOf, resumeAt } from '../lib/play';
import { useQuery } from '../lib/query';
import { PlayIcon, TrailerIcon } from '../ui/icons';
import { toast, TrailerOverlay } from '../ui/overlays';
import { Btn, Chip, Failed, Loading, PersonCard, PosterCard, Row, WideCard } from '../ui/parts';
import { PAD } from '../ui/layout';
import { Scores, TitleHero } from './Movie';
import { ScreenProps } from './types';

/** Seasons in order, specials (season 0) last. */
const ordered = (seasons: ISeason[] | undefined) => [...(seasons ?? [])]
  .sort((a, b) => (a.seasonNumber === 0 ? 1 : 0) - (b.seasonNumber === 0 ? 1 : 0) || a.seasonNumber - b.seasonNumber)
  .map((s) => ({ ...s, episodes: [...s.episodes].sort((a, b) => a.episodeNumber - b.episodeNumber) }));

/** The episode to play next: the first unwatched one with a file (else the first one with a file). */
const nextEpisode = (seasons: ISeason[]) => {
  const playable = seasons.filter((s) => s.seasonNumber > 0).flatMap((s) => s.episodes.map((e) => ({ season: s, episode: e }))).filter((x) => x.episode.files.length);
  return playable.find((x) => !x.episode.playback?.watched) ?? playable[0] ?? null;
};

const runtimeOf = (episode: IEpisode) => {
  const seconds = bestFile(episode.files)?.duration;
  return seconds ? minutes(Math.round(seconds / 60)) : '';
};

const play = (show: ISeriesCard, season: ISeason, episode: IEpisode, start?: number) => {
  const file = bestFile(episode.files);
  if (!file) {
    toast('This episode has no file to play', '#85837D');
    return;
  }
  playFile({
    fileId: file.id,
    itemKind: 'episode',
    itemId: episode.id,
    title: show.title,
    subtitle: [epCode(season.seasonNumber, episode.episodeNumber), episode.title].filter(Boolean).join(' · '),
    start: start ?? resumeAt(episode.playback),
  });
};

export const ShowDetailScreen = ({ params }: ScreenProps<'show'>) => {
  const { id } = params;
  const show = useQuery(`show:${id}`, () => api.show(id), { staleMs: 15_000 });
  const similar = useQuery(`show:${id}:similar`, () => api.seriesSimilar(id), { staleMs: 600_000 });
  const [picked, setPicked] = useState<number | null>(params.season ?? null);
  const [trailer, setTrailer] = useState(false);
  const closeTrailer = useCallback(() => setTrailer(false), []);

  if (show.loading) return <Loading />;
  const s = show.data;
  if (!s) return <Failed message={show.error} retry={() => void show.reload()} />;

  const seasons = ordered(s.seasons);
  const next = nextEpisode(seasons);
  const seasonNumber = picked ?? next?.season.seasonNumber ?? seasons[0]?.seasonNumber ?? 1;
  const season = seasons.find((x) => x.seasonNumber === seasonNumber) ?? seasons[0];
  const start = next ? resumeAt(next.episode.playback) : 0;
  const nextCode = next ? epCode(next.season.seasonNumber, next.episode.episodeNumber) : '';
  const genres = (s.genres ?? []).slice(0, 2).join(' · ');
  const years = s.year ? (s.endYear && s.endYear !== s.year ? `${s.year}–${s.endYear}` : String(s.year)) : '';
  const seasonCount = s.seasonCount ?? seasons.filter((x) => x.seasonNumber > 0).length;
  const cast = s.cast ?? [];
  const creators = s.creators?.length ? s.creators : s.directors ?? [];

  return (
    <div className="layer" data-scroll="y" data-pad="72" style={{ overflow: 'hidden' }}>
      <div style={{ position: 'relative', minHeight: 1080, paddingBottom: 120 }}>
        <TitleHero
          seed={s.title}
          backdrop={s.backdropUrl}
          kicker={`Series${genres ? ` · ${genres}` : ''}`}
          title={s.title}
          meta={(
            <>
              <span>{[years, seasonCount ? plural(seasonCount, 'season') : '', s.rating].filter(Boolean).join(' · ')}</span>
              <Scores scores={s.scores} />
            </>
          )}
          overview={s.overview}
          credits={[
            ...(cast.length ? [['Starring', cast.slice(0, 3).map((c) => c.name).join(', ')] as [string, string]] : []),
            ...(creators.length ? [['Created by', creators.join(', ')] as [string, string]] : []),
          ]}
          buttons={(
            <>
              {next ? (
                <>
                  <Btn k="det-play" auto primary icon={<PlayIcon size={24} />} onOk={() => play(s, next.season, next.episode, start)}>
                    {start > 0 ? `Resume ${nextCode}` : `Play ${nextCode}`}
                  </Btn>
                  {start > 0 ? <Btn k="det-restart" onOk={() => play(s, next.season, next.episode, 0)}>From the start</Btn> : null}
                </>
              ) : null}
              {s.trailerKey ? <Btn k="det-trailer" auto={!next} icon={<TrailerIcon size={24} />} onOk={() => setTrailer(true)}>Trailer</Btn> : null}
              {!next ? <span className="t3" style={{ fontSize: 24, alignSelf: 'center' }}>No episodes to play yet.</span> : null}
            </>
          )}
        />

        {season ? (
          <section style={{ position: 'relative', paddingTop: 48 }}>
            <div style={{ margin: '0 var(--pad) 20px', display: 'flex', alignItems: 'baseline', gap: 20 }}>
              <h2 className="display" style={{ margin: 0, fontSize: 36 }}>{season.title || (season.seasonNumber === 0 ? 'Specials' : `Season ${season.seasonNumber}`)}</h2>
              <span className="mono t4" style={{ fontSize: 20 }}>{plural(season.episodes.length, 'episode')}</span>
            </div>
            {seasons.length > 1 ? (
              <div data-scroll="x" data-pad={PAD} style={{ overflow: 'hidden', marginBottom: 12 }}>
                <div style={{ display: 'flex', gap: 12, padding: '4px var(--pad)', width: 'max-content' }}>
                  {seasons.map((x) => (
                    <Chip key={x.id} k={`sea-${x.seasonNumber}`} on={x.seasonNumber === season.seasonNumber} onOk={() => setPicked(x.seasonNumber)}>
                      {x.seasonNumber === 0 ? 'Specials' : `Season ${x.seasonNumber}`}
                    </Chip>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="row-scroll" data-scroll="x" data-pad={PAD}>
              <div className="row-track">
                {season.episodes.map((e) => {
                  const runtime = runtimeOf(e);
                  return (
                    <WideCard
                      key={e.id}
                      k={`ep-${e.id}`}
                      width={420}
                      title={e.title || `Episode ${e.episodeNumber}`}
                      sub={[epCode(season.seasonNumber, e.episodeNumber), e.playback?.watched ? 'Watched' : ''].filter(Boolean).join(' · ')}
                      src={e.stillUrl}
                      seed={`${s.title} ${e.episodeNumber}`}
                      progress={progressOf(e.playback)}
                      overlay={runtime ? <span className="badge" style={{ position: 'absolute', right: 12, top: 12 }}>{runtime}</span> : null}
                      onOk={() => play(s, season, e)}
                    />
                  );
                })}
              </div>
            </div>
          </section>
        ) : null}

        {cast.length ? (
          <Row title="Cast" style={{ position: 'relative', paddingTop: 56 }}>
            {cast.slice(0, 20).map((c, i) => (
              <PersonCard key={`${c.name}-${i}`} k={`cast-${i}`} name={c.name} role={c.role} photo={c.photoUrl} onOk={() => go('person', { tmdbId: c.id ?? null, name: c.name })} />
            ))}
          </Row>
        ) : null}

        {similar.data?.length ? (
          <Row title="More like this" style={{ position: 'relative', paddingTop: 56 }}>
            {similar.data.map((x) => (
              <PosterCard key={x.id} k={`sim-${x.id}`} title={x.title} sub={similarSub(x)} src={x.posterUrl} onOk={() => go('show', { id: x.id })} />
            ))}
          </Row>
        ) : null}
      </div>
      {trailer && s.trailerKey ? <TrailerOverlay trailerKey={s.trailerKey} title={s.title} onClose={closeTrailer} /> : null}
    </div>
  );
};
