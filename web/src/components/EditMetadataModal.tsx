import { useEffect, useMemo, useRef, useState } from 'react';
import { getJson, postForm, postJson, putJson } from '../api';
import { BusyLabel } from './BusyLabel';
import { ALBUM_KIND_LABELS } from '../lib/album-kind';
import { AlbumKind } from '../types';

type ItemKind = 'movie' | 'series' | 'album';
type ArtSlot = 'poster' | 'backdrop' | 'cover';
type Tab = 'details' | 'poster' | 'background';
type LangFilter = 'all' | 'en' | 'none';

interface IArtHit {
  path: string;
  url: string;
  width: number;
  height: number;
  language: string | null;
}

interface IArtworkList {
  provider: 'tmdb' | 'musicbrainz' | null;
  posters: IArtHit[];
  backdrops: IArtHit[];
}

const LANG_OPTS: Array<[LangFilter, string]> = [
  ['all', 'All'],
  ['en', 'English'],
  ['none', 'No text'],
];

const fieldClass = 'h-11 rounded-lg border border-line bg-bg px-3.5 text-[15px] text-text-1 outline-none placeholder:text-text-3';
const labelClass = 'flex flex-col gap-2 text-[13px] font-medium text-text-2';

const langMeta = (hit: IArtHit) => {
  const lang = hit.language || 'no text';
  if (hit.width && hit.height) return `${lang} · ${hit.width}×${hit.height}`;
  return lang;
};

const filterHits = (hits: IArtHit[], lang: LangFilter) => {
  if (lang === 'all') return hits;
  if (lang === 'none') return hits.filter((hit) => !hit.language);
  return hits.filter((hit) => hit.language === lang);
};

export const EditMetadataModal = ({
  kind,
  id,
  title: initialTitle,
  year: initialYear,
  overview: initialOverview,
  artistName: initialArtist,
  albumKindDetected,
  albumKindOverride,
  rating: initialRating,
  posterUrl,
  backdropUrl,
  onClose,
  onDone,
}: {
  kind: ItemKind;
  id: string;
  title: string;
  year: number | null;
  overview?: string;
  artistName?: string;
  /** Albums: the detected type and the one set by hand (null = detected). */
  albumKindDetected?: AlbumKind;
  albumKindOverride?: AlbumKind | null;
  rating?: string | null;
  posterUrl: string | null;
  backdropUrl?: string | null;
  onClose: () => void;
  onDone: () => void;
}) => {
  const [tab, setTab] = useState<Tab>('details');
  const [lang, setLang] = useState<LangFilter>('all');
  const [title, setTitle] = useState(initialTitle);
  const [sortTitle, setSortTitle] = useState('');
  const [year, setYear] = useState(initialYear ? String(initialYear) : '');
  const [overview, setOverview] = useState(initialOverview || '');
  const [artistName, setArtistName] = useState(initialArtist || '');
  const [albumType, setAlbumType] = useState<AlbumKind | 'auto'>(albumKindOverride || 'auto');
  const [artwork, setArtwork] = useState<IArtworkList | null>(null);
  const [pickedPoster, setPickedPoster] = useState<IArtHit | null>(null);
  const [pickedBackdrop, setPickedBackdrop] = useState<IArtHit | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [posterBust, setPosterBust] = useState(0);
  const posterInput = useRef<HTMLInputElement>(null);
  const backdropInput = useRef<HTMLInputElement>(null);
  const isAlbum = kind === 'album';
  const base = kind === 'movie' ? `/api/movies/${id}` : kind === 'series' ? `/api/series/${id}` : `/api/albums/${id}`;
  const providerLabel = artwork?.provider === 'musicbrainz' ? 'MusicBrainz' : 'TMDB';
  const artTab = tab === 'background' ? 'background' : 'poster';
  const artHits = useMemo(
    () => (artTab === 'background' ? (artwork?.backdrops || []) : (artwork?.posters || [])),
    [artTab, artwork],
  );
  const visibleHits = useMemo(() => filterHits(artHits, lang), [artHits, lang]);
  const picked = artTab === 'background' ? pickedBackdrop : pickedPoster;
  const artDirty = Boolean(pickedPoster || pickedBackdrop);

  useEffect(() => {
    void getJson<IArtworkList>(`${base}/artwork`).then(setArtwork).catch((err) => {
      setError(err instanceof Error ? err.message : 'Could not load artwork');
    });
  }, [base]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try {
      await work();
      setPosterBust(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusy('');
    }
  };

  const save = () => {
    void run('save', async () => {
      await putJson(base, {
        title,
        year: year ? Number(year) : null,
        overview: isAlbum ? undefined : overview,
        artistName: isAlbum ? artistName : undefined,
        albumKind: isAlbum ? (albumType === 'auto' ? null : albumType) : undefined,
      });
      if (pickedPoster) {
        await postJson(`${base}/artwork/pick`, isAlbum
          ? { slot: 'cover', url: pickedPoster.path || pickedPoster.url }
          : { slot: 'poster', tmdbPath: pickedPoster.path });
      }
      if (pickedBackdrop && !isAlbum) {
        await postJson(`${base}/artwork/pick`, { slot: 'backdrop', tmdbPath: pickedBackdrop.path });
      }
      onDone();
      onClose();
    });
  };

  const refresh = () => {
    void run('refresh', async () => {
      const updated = await postJson<{ title?: string; year?: number | null; overview?: string }>(`${base}/refresh`);
      if (updated.title) setTitle(updated.title);
      setYear(updated.year != null ? String(updated.year) : '');
      if (updated.overview != null) setOverview(updated.overview);
      const next = await getJson<IArtworkList>(`${base}/artwork`);
      setArtwork(next);
      onDone();
    });
  };

  const upload = (slot: ArtSlot, file?: File) => {
    if (!file) return;
    void run(slot, async () => {
      const form = new FormData();
      form.append('file', file);
      if (!isAlbum) form.append('slot', slot);
      await postForm(`${base}/artwork/upload`, form);
      if (slot === 'backdrop') setPickedBackdrop(null);
      else setPickedPoster(null);
      onDone();
    });
  };

  const src = (url: string | null | undefined) => {
    if (!url) return '';
    if (!posterBust) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}cb=${posterBust}`;
  };

  const switchTab = (next: Tab) => {
    setTab(next);
    setLang('all');
  };

  const tabs: Array<{ id: Tab; label: string; count: string }> = isAlbum
    ? [
      { id: 'details', label: 'Details', count: '' },
      { id: 'poster', label: 'Cover', count: artwork ? String(artwork.posters.length) : '' },
    ]
    : [
      { id: 'details', label: 'Details', count: '' },
      { id: 'poster', label: 'Poster', count: artwork ? String(artwork.posters.length) : '' },
      { id: 'background', label: 'Background', count: artwork ? String(artwork.backdrops.length) : '' },
    ];

  const currentUrl = artTab === 'background' ? src(backdropUrl) : src(posterUrl);
  const artRatio = artTab === 'background' ? 'aspect-video' : 'aspect-[2/3]';
  const artMin = artTab === 'background' ? 'minmax(240px,1fr)' : 'minmax(128px,1fr)';
  const uploadRef = artTab === 'background' ? backdropInput : posterInput;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000b8] px-6 py-8">
      <button type="button" className="absolute inset-0 cursor-default" aria-label="Close" onClick={onClose} />
      <div
        role="dialog"
        aria-label="Edit metadata"
        className="relative flex max-h-full w-full max-w-[980px] flex-col overflow-hidden rounded-[14px] border border-line bg-surface-1 shadow-[0_32px_80px_#000000cc]"
      >
        <div className="flex items-start gap-4 px-7 pt-6">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 font-display text-[26px] font-bold tracking-[-0.01em]">Edit metadata</h2>
            <div className="mt-1 truncate font-mono text-xs text-text-3">
              {initialTitle}{initialYear ? ` · ${initialYear}` : ''}
            </div>
          </div>
          <button
            type="button"
            title="Close (Esc)"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg text-text-2 hover:bg-surface-3 hover:text-text-1"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div role="tablist" className="mt-4 flex gap-1 border-b border-line px-5">
          {tabs.map((row) => {
            const on = tab === row.id;
            return (
              <button
                key={row.id}
                type="button"
                role="tab"
                aria-selected={on}
                className="flex items-center gap-2 whitespace-nowrap px-3 py-3 text-[15px] font-medium hover:text-text-1"
                style={{ color: on ? '#F2F0EB' : '#A8A6A0', boxShadow: `inset 0 -2px 0 ${on ? '#E8BC5A' : 'transparent'}` }}
                onClick={() => switchTab(row.id)}
              >
                {row.label}
                {row.count ? <span className="font-mono text-[11px] text-text-3">{row.count}</span> : null}
              </button>
            );
          })}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-7 py-6">
          {tab === 'details' ? (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <label className={labelClass}>
                Title
                <input className={fieldClass} value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              {isAlbum ? (
                <label className={labelClass}>
                  Artist
                  <input className={fieldClass} value={artistName} onChange={(e) => setArtistName(e.target.value)} />
                </label>
              ) : (
                <label className={labelClass}>
                  Sort title
                  <input className={fieldClass} value={sortTitle} placeholder="Same as title" onChange={(e) => setSortTitle(e.target.value)} />
                </label>
              )}
              <label className={labelClass}>
                Year
                <input className={fieldClass} inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} />
              </label>
              {isAlbum ? (
                <label className={labelClass}>
                  Type
                  <select
                    className={`${fieldClass} cursor-pointer`}
                    value={albumType}
                    onChange={(e) => setAlbumType(e.target.value as AlbumKind | 'auto')}
                  >
                    <option value="auto">Automatic ({ALBUM_KIND_LABELS[albumKindDetected || 'album']})</option>
                    {(Object.keys(ALBUM_KIND_LABELS) as AlbumKind[]).map((key) => (
                      <option key={key} value={key}>{ALBUM_KIND_LABELS[key]}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              {!isAlbum ? (
                <label className={labelClass}>
                  Content rating
                  <div className="flex h-11 items-center justify-between rounded-lg border border-line bg-bg px-3.5 text-[15px] text-text-1">
                    <span>{initialRating || '—'}</span>
                    <span className="text-[10px] text-text-3">▾</span>
                  </div>
                </label>
              ) : null}
              {!isAlbum ? (
                <label className={`${labelClass} col-span-full`}>
                  Overview
                  <textarea className="resize-y rounded-lg border border-line bg-bg px-3.5 py-3 text-[15px] leading-relaxed text-text-1 outline-none" rows={6} value={overview} onChange={(e) => setOverview(e.target.value)} />
                </label>
              ) : null}
            </div>
          ) : (
            <>
              <div className="mb-5 flex flex-wrap items-center gap-3">
                <div className="flex gap-0.5 rounded-lg border border-line bg-bg p-[3px]">
                  {LANG_OPTS.map(([key, label]) => {
                    const on = lang === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        className="flex h-7 items-center whitespace-nowrap rounded-md px-3 text-[13px] font-medium"
                        style={{ background: on ? '#26262D' : 'transparent', color: on ? '#F2F0EB' : '#A8A6A0' }}
                        onClick={() => setLang(key)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <span className="font-mono text-xs text-text-3">
                  {artwork?.provider ? `${visibleHits.length} of ${artHits.length} from ${providerLabel}` : 'No provider id on this item'}
                </span>
              </div>
              <div className="grid gap-x-3 gap-y-4" style={{ gridTemplateColumns: `repeat(auto-fill, ${artMin})` }}>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    className={`${artRatio} flex flex-col items-center justify-center gap-1.5 rounded-lg border-[1.5px] border-dashed border-[#4A4943] text-text-2 hover:border-accent hover:text-text-1`}
                    onClick={() => uploadRef.current?.click()}
                  >
                    <span className="text-2xl leading-none">+</span>
                    <span className="text-[13px] font-medium">Upload</span>
                    <span className="font-mono text-[10px] text-text-3">JPG · PNG</span>
                  </button>
                  <input ref={posterInput} type="file" accept="image/*" className="hidden" onChange={(e) => upload(isAlbum ? 'cover' : 'poster', e.target.files?.[0])} />
                  <input ref={backdropInput} type="file" accept="image/*" className="hidden" onChange={(e) => upload('backdrop', e.target.files?.[0])} />
                </div>
                {currentUrl ? (
                  <div className="flex flex-col gap-2">
                    <div className={`art-edge relative overflow-hidden rounded-lg ${artRatio}`} style={{ background: '#0B0B0D' }}>
                      <img src={currentUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
                      <span className="absolute bottom-2 left-2 rounded-[3px] bg-[#0B0B0Dcc] px-1.5 py-0.5 font-mono text-[10px] text-text-1">Current</span>
                    </div>
                    <span className="font-mono text-[11px] text-text-3">Current</span>
                  </div>
                ) : null}
                {visibleHits.map((hit) => {
                  const selected = picked?.path === hit.path;
                  return (
                    <button
                      key={hit.path}
                      type="button"
                      disabled={Boolean(busy)}
                      className="flex flex-col gap-2 text-left"
                      onClick={() => (artTab === 'background' ? setPickedBackdrop(hit) : setPickedPoster(hit))}
                    >
                      <div
                        className={`art-edge relative w-full overflow-hidden rounded-lg ${artRatio} hover:brightness-110`}
                        style={{ boxShadow: selected ? '0 0 0 2px #E8BC5A' : undefined, background: '#0B0B0D' }}
                      >
                        <img src={hit.url} alt="" className="absolute inset-0 h-full w-full object-cover" />
                        {selected ? (
                          <div className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-on">✓</div>
                        ) : null}
                      </div>
                      <span className="font-mono text-[11px] text-text-3">{langMeta(hit)}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {error ? <p className="mt-5 text-sm text-danger">{error}</p> : null}
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-line px-7 py-4">
          <button
            type="button"
            disabled={Boolean(busy)}
            className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-line px-4 text-sm font-medium hover:bg-surface-2 disabled:opacity-50"
            onClick={refresh}
          >
            <BusyLabel busy={busy === 'refresh'} label={isAlbum ? '↻ Refresh from MusicBrainz' : '↻ Refresh from TMDB'} busyLabel="Refreshing…" />
          </button>
          {artDirty ? <span className="text-[13px] text-text-3">Artwork changed</span> : null}
          {busy && busy !== 'save' && busy !== 'refresh' ? <span className="text-[13px] text-text-3">Updating {busy}…</span> : null}
          <div className="ml-auto flex gap-2.5">
            <button type="button" className="flex h-10 items-center rounded-lg px-[18px] text-sm font-medium hover:bg-surface-2" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              className="flex h-10 items-center whitespace-nowrap rounded-lg bg-accent px-5 text-sm font-semibold text-accent-on hover:bg-accent-hover disabled:opacity-50"
              onClick={save}
            >
              <BusyLabel busy={busy === 'save'} label="Save changes" busyLabel="Saving…" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
