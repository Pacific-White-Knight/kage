import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getJson, postJson, putJson } from '../api';
import { posterTone, timeLabel } from '../lib/format';
import { soundtrackSuggestionsSet, useSoundtrackSuggestions } from '../lib/soundtrack-prefs';
import { useAuth } from '../store/auth';
import { useMusic } from '../store/music';
import { musicDownloadsRefresh } from '../store/music-downloads';
import { IMusicDownloadGroup, IMusicDownloadPause, IOnlineSoundtrack, IOnlineSoundtrackResult, SoundtrackGrade } from '../types';
import { Menu } from './Menu';
import { SoundtrackSkeleton } from './Skeleton';

/** Tracks listed before "+N more on Deezer". */
const PREVIEW_TRACKS = 6;

const GREEN = '#3DD68C';
const AMBER = '#E8BC5A';
const RED = '#FF6369';

const totalLabel = (seconds: number) => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}H ${m}M` : `${m} MIN`;
};

const metaOf = (album: IOnlineSoundtrack) => [
  album.source === 'youtube' ? 'YOUTUBE' : '',
  album.year,
  album.trackCount ? `${album.trackCount} ${album.trackCount === 1 ? 'TRACK' : 'TRACKS'}` : '',
  album.duration ? totalLabel(album.duration) : '',
].filter(Boolean).join(' · ');

/** Where to get an album the library doesn't have: its own page (Deezer / YouTube Music), and searches elsewhere. */
const linksOf = (album: IOnlineSoundtrack, film: string): Array<[string, string]> => {
  const youtube = album.source === 'youtube';
  const words = encodeURIComponent(youtube ? `${film} ${album.artist}` : [album.artist, album.title].filter(Boolean).join(' '));
  return [
    ['Spotify', `https://open.spotify.com/search/${words}/albums`],
    ['YouTube Music', youtube && album.url ? album.url : `https://music.youtube.com/search?q=${words}`],
    ['Deezer', !youtube && album.url ? album.url : `https://www.deezer.com/search/${words}/album`],
    ['Apple Music', `https://music.apple.com/search?term=${words}`],
  ];
};

/** The ⋯ menu's verdict on the shown album. */
const badgeOf = (album: IOnlineSoundtrack, result: IOnlineSoundtrackResult): [string, string, string] => {
  if (result.confirmed) return ['✓', 'Confirmed by you', GREEN];
  if (album.grade === 'match' && album.unofficial) return ['✓', 'Matches the film · fan upload on YouTube', AMBER];
  if (album.grade === 'match') {
    return album.byComposer && result.composer
      ? ['✓', `Matches composer · ${result.composer}`, GREEN]
      : ['✓', 'Matches the film', GREEN];
  }
  if (album.grade === 'other') return ['!', 'Same composer · different film', AMBER];
  return ['!', 'Possible mismatch', RED];
};

const CANDIDATE_BADGE: Record<SoundtrackGrade, [string, string]> = {
  match: ['Best match', GREEN],
  other: ['Different film', AMBER],
  weak: ['Unlikely', RED],
};

const Cover = ({ album, size }: { album: IOnlineSoundtrack; size: number }) => (
  <div
    className="relative shrink-0 overflow-hidden outline outline-1 -outline-offset-1 outline-white/10"
    style={{ width: size, height: size, borderRadius: size > 60 ? 8 : 4, background: album.coverUrl ? '#0B0B0D' : posterTone(album.title) }}
  >
    {album.coverUrl ? (
      <img src={album.coverUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
    ) : size > 60 ? (
      <span className="absolute inset-0 flex items-center justify-center text-[44px] text-white/35" aria-hidden>♪</span>
    ) : null}
  </div>
);

/**
 * Admins: "Get album" fetches the album from YouTube into the movie soundtracks library
 * (music-download.service). The ⋯ menu starts it; the header follows it ("Getting 3 of 25…").
 */
const useAlbumDownload = (album: IOnlineSoundtrack | null, film: { title: string; year: number | null }) => {
  const deezerAlbumId = album?.deezerId || null;
  const playlistId = album?.youtubePlaylistId || null;
  const groupId = deezerAlbumId ? `dz-album:${deezerAlbumId}` : playlistId ? `yt-playlist:${playlistId}` : null;
  const [group, setGroup] = useState<IMusicDownloadGroup | null | undefined>(undefined);
  const [paused, setPaused] = useState<IMusicDownloadPause | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    if (!groupId) return Promise.resolve();
    return getJson<{ group: IMusicDownloadGroup | null; paused: IMusicDownloadPause | null }>(
      `/api/music-downloads/group?id=${encodeURIComponent(groupId)}`,
    ).then((row) => { setGroup(row.group); setPaused(row.paused); }, () => setGroup(null));
  }, [groupId]);

  useEffect(() => { setGroup(undefined); setError(''); void load(); }, [load]);
  const pending = Boolean(group && group.pending > 0);
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setInterval(() => { void load(); }, 3000);
    return () => clearInterval(timer);
  }, [pending, load]);

  const start = async () => {
    if (!album || !groupId) return;
    setError('');
    try {
      setGroup(await postJson<IMusicDownloadGroup>(
        deezerAlbumId ? '/api/music-downloads/album' : '/api/music-downloads/playlist',
        deezerAlbumId
          ? { deezerAlbumId, target: 'soundtrack' }
          : { playlistId, filmTitle: film.title, year: film.year, artist: album.artist, coverUrl: album.coverUrl, target: 'soundtrack' },
      ));
      void musicDownloadsRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t queue the album');
    }
  };

  /** Short status next to the ⋯ (null: never requested). */
  let status: { text: string; color: string; title: string } | null = null;
  if (error) status = { text: 'Couldn’t queue', color: RED, title: error };
  else if (group && group.pending) {
    status = paused
      ? { text: `Paused · ${PAUSE_SHORT[paused.kind]}`, color: RED, title: paused.message }
      : { text: `Getting ${Math.min(group.done + 1, group.total)} of ${group.total}…`, color: AMBER, title: 'Downloading from YouTube: follow it in Downloads' };
  } else if (group && group.failed) {
    status = { text: `${group.failed} of ${group.total} failed`, color: RED, title: 'Some tracks couldn’t be downloaded: see Downloads' };
  } else if (group) {
    status = { text: '✓ Downloaded', color: GREEN, title: 'In your movie soundtracks library once the scan picks it up' };
  }
  return { group, start, status };
};

const PAUSE_SHORT: Record<IMusicDownloadPause['kind'], string> = {
  unreachable: 'downloader not running',
  outdated: 'downloader needs updating',
  blocked: 'YouTube blocking',
  storage: 'can’t write files',
};

/** Searches for an album nobody found: "<film> <composer>" (or "<film> soundtrack"). */
const searchLinksFor = (film: string, composer: string | null): Array<[string, string]> => {
  const words = encodeURIComponent(`${film} ${composer || 'soundtrack'}`);
  return [
    ['Spotify', `https://open.spotify.com/search/${words}/albums`],
    ['YouTube Music', `https://music.youtube.com/search?q=${words}`],
    ['Apple Music', `https://music.apple.com/search?term=${words}`],
    ['Deezer', `https://www.deezer.com/search/${words}/album`],
  ];
};

const PILL = 'flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-line px-3 text-[13px] text-[#D6D3CC] hover:border-[#4A4943] hover:text-text-1';

/** Where a candidate album comes from, and who made it, in one line. */
const candidateSub = (candidate: IOnlineSoundtrack) => {
  const tracks = candidate.trackCount ? `${candidate.trackCount} tracks` : '';
  if (candidate.source === 'youtube') {
    return [`YouTube · ${candidate.uploader || 'unknown uploader'}${candidate.unofficial ? ' (fan upload)' : ''}`, tracks].filter(Boolean).join(' · ');
  }
  if (candidate.deezerId) return ['Deezer', candidate.artist, candidate.year, tracks].filter(Boolean).join(' · ');
  return 'Listed on Wikidata · not on Deezer';
};

/** "Choose soundtrack album" (admins): every album found for the film, best first; picking one closes it. */
const SoundtrackPicker = ({ candidates, currentId, busy, onPick, onClose }: {
  candidates: IOnlineSoundtrack[];
  currentId: string | null;
  busy: boolean;
  onPick: (candidate: IOnlineSoundtrack) => void;
  onClose: () => void;
}) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-6 py-8">
      <div className="absolute inset-0" onClick={onClose} />
      <div role="dialog" aria-label="Choose soundtrack album" className="relative flex max-h-full w-[min(1040px,100%)] flex-col rounded-[14px] border border-line bg-surface-1 shadow-[0_32px_80px_#000000cc]">
        <div className="flex items-center gap-4 px-7 pb-3 pt-6">
          <h2 className="m-0 min-w-0 flex-1 font-display text-[22px] font-bold">Choose soundtrack album</h2>
          <button type="button" title="Close (Esc)" className="flex h-9 w-9 items-center justify-center rounded-full text-xl text-text-2 hover:bg-surface-2 hover:text-text-1" onClick={onClose}>×</button>
        </div>
        <div className="flex min-h-0 flex-col gap-1 overflow-y-auto px-4 pb-5">
          {candidates.map((candidate) => {
            const on = candidate.id === currentId;
            const [label, color] = CANDIDATE_BADGE[candidate.grade];
            return (
              <button
                key={candidate.id}
                type="button"
                disabled={busy}
                title={candidate.reasons.length ? candidate.reasons.join(' · ') : undefined}
                className="grid grid-cols-[24px_64px_minmax(0,1fr)_auto] items-center gap-4 rounded-[10px] px-3 py-2.5 text-left hover:bg-surface-2"
                style={{ background: on ? '#1C1C21' : undefined }}
                onClick={() => { if (on) onClose(); else onPick(candidate); }}
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full border-[1.5px]" style={{ borderColor: on ? AMBER : '#4A4943' }}>
                  <span className="h-2 w-2 rounded-full" style={{ background: on ? AMBER : 'transparent' }} />
                </span>
                <Cover album={candidate} size={64} />
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold">{candidate.title}</div>
                  <div className="mt-1 truncate font-mono text-xs tracking-[0.02em] text-text-3">{candidateSub(candidate)}</div>
                </div>
                <span className="whitespace-nowrap pl-2 font-mono text-xs tracking-[0.02em]" style={{ color }}>{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

const MENU_ITEM = 'flex h-[38px] w-full items-center rounded-md px-3 text-left text-sm hover:bg-surface-3';

/**
 * "Soundtrack" for a movie whose soundtrack isn't in the music library: the album found online
 * (Deezer / Wikidata), with 30 s previews and where to get it. The ⋯ menu says how sure the match
 * is; admins can pick another album, confirm a doubtful one or hide it for the title. Anyone can
 * hide suggestions on this device. `onShown` tells the page whether to offer the ♪ chip.
 */
export const OnlineSoundtrackSection = forwardRef<HTMLElement, {
  /** GET endpoint returning IOnlineSoundtrackResult | null. */
  src: string;
  tmdbId: number | null | undefined;
  onShown?: (shown: boolean) => void;
}>(({ src, tmdbId, onShown }, ref) => {
  const admin = useAuth((s) => s.user?.role === 'admin');
  const enabled = useSoundtrackSuggestions();
  const [result, setResult] = useState<{ src: string; row: IOnlineSoundtrackResult | null } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hidAll, setHidAll] = useState(false);
  /** "Use a Deezer album link…": the form, what's typed and why it was refused. */
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState('');
  const [playing, setPlaying] = useState<number | null>(null);
  /** A track whose preview wouldn't load (Deezer has none, or offline): says so instead of doing nothing. */
  const [failed, setFailed] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  const load = useCallback(() => {
    const requested = src;
    return getJson<IOnlineSoundtrackResult | null>(requested).then(
      (row) => setResult({ src: requested, row }),
      () => setResult({ src: requested, row: null }),
    );
  }, [src]);

  useEffect(() => {
    if (!enabled) return;
    setResult(null);
    setPickOpen(false);
    setLinkOpen(false);
    setMenuOpen(false);
    void load();
  }, [load, enabled]);

  const stopPreview = useCallback(() => {
    audioRef.current?.pause();
    setPlaying(null);
  }, []);
  useEffect(() => () => { audioRef.current?.pause(); audioRef.current = null; }, []);
  useEffect(() => { stopPreview(); }, [src, stopPreview]);

  const row = result?.src === src ? result.row : null;
  const album = row && !row.hidden ? row.chosen : null;
  const shown = Boolean(enabled && album);
  useEffect(() => { onShown?.(shown); }, [shown, onShown]);
  const download = useAlbumDownload(admin ? album : null, row?.film || { title: '', year: null });

  const decide = async (change: { choiceId?: string | null; albumLink?: string; confirmed?: boolean; hidden?: boolean }) => {
    if (!tmdbId || busy) return false;
    setBusy(true);
    try {
      await putJson(`/api/soundtracks/${tmdbId}`, change);
      await load();
      return true;
    } finally {
      setBusy(false);
    }
  };

  const linkSubmit = async () => {
    if (!link.trim()) {
      setLinkError('Paste the album’s link from Deezer or YouTube first.');
      return;
    }
    setLinkError('');
    stopPreview();
    try {
      if (await decide({ albumLink: link.trim() })) {
        setLinkOpen(false);
        setLink('');
      }
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : 'Couldn’t use that link');
    }
  };

  const preview = (trackId: number | null) => {
    if (!trackId) return;
    if (playing === trackId) { stopPreview(); return; }
    // The film's music player and a preview shouldn't play over each other.
    const music = useMusic.getState();
    if (music.playing) music.setPlaying(false);
    let audio = audioRef.current;
    if (!audio) {
      audio = new Audio();
      audio.addEventListener('ended', () => setPlaying(null));
      audioRef.current = audio;
    }
    const fail = () => {
      setPlaying((now) => (now === trackId ? null : now));
      setFailed(trackId);
    };
    audio.onerror = fail;
    audio.src = `/api/soundtracks/preview/${trackId}`;
    setFailed(null);
    setPlaying(trackId);
    void audio.play().catch((err: unknown) => {
      // A newer click replaced this src: not a failure.
      if (!(err instanceof DOMException && err.name === 'AbortError')) fail();
    });
  };

  if (!enabled) {
    return hidAll ? (
      <div className="flex items-center gap-3 text-[13px] text-text-3">
        Soundtrack suggestions hidden on this device
        <button type="button" className="font-medium text-accent hover:text-accent-hover" onClick={() => { setHidAll(false); soundtrackSuggestionsSet(true); }}>Undo</button>
      </div>
    ) : null;
  }
  if (row?.hidden && admin) {
    return (
      <div className="flex items-center gap-3 text-[13px] text-text-3">
        Soundtrack hidden for this title
        <button type="button" disabled={busy} className="font-medium text-accent hover:text-accent-hover" onClick={() => { void decide({ hidden: false }); }}>Undo</button>
      </div>
    );
  }
  // Still looking it up (Deezer, then YouTube): hold its place instead of popping in later.
  if (!result || result.src !== src) return <SoundtrackSkeleton />;
  if (!row || row.hidden) return null;

  const others = row.candidates.filter((candidate) => candidate.id !== album?.id);
  const [icon, badge, badgeColor] = album ? badgeOf(album, row) : ['–', 'Nothing found on Deezer', '#85837D'];
  const menuDo = (work: () => void) => () => { setMenuOpen(false); work(); };

  const header = (
    <div className="mb-4 flex items-center gap-4">
      <h2 className="m-0 font-display text-[22px] font-medium">Soundtrack</h2>
      <div className="ml-auto flex items-center gap-3">
        {download.status ? (
          <Link to="/downloads" className="whitespace-nowrap font-mono text-xs hover:underline" style={{ color: download.status.color }} title={download.status.title}>
            {download.status.text}
          </Link>
        ) : null}
        <Menu open={menuOpen} onClose={closeMenu}>
          <button
            type="button"
            title="Soundtrack options"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-base text-text-2 hover:bg-surface-2 hover:text-text-1"
            style={{ background: menuOpen ? '#1C1C21' : undefined }}
            onClick={() => setMenuOpen((open) => !open)}
          >
            ⋯
          </button>
          {menuOpen ? (
            <div className="absolute right-0 top-10 z-10 w-[270px] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
              <div className="flex items-center gap-1.5 px-3 pb-2.5 pt-2 font-mono text-[11px] tracking-[0.04em]" style={{ color: badgeColor }}>
                <span>{icon}</span><span>{badge}</span>
              </div>
              {admin ? (
                <>
                  {(album?.deezerId || album?.youtubePlaylistId) && download.group !== undefined ? (
                    download.group && (download.group.pending || !download.group.failed) ? (
                      <Link to="/downloads" className={MENU_ITEM} onClick={() => setMenuOpen(false)}>
                        <span className="flex-1">{download.group.pending ? 'Downloading…' : 'Downloaded'}</span>
                        <span className="font-mono text-[11px] text-text-3">{download.group.done} / {download.group.total}</span>
                      </Link>
                    ) : (
                      <button type="button" className={MENU_ITEM} onClick={menuDo(() => { void download.start(); })}>
                        <span className="flex-1">{download.group ? `Retry ${download.group.failed} failed tracks` : 'Get album'}</span>
                        <span className="font-mono text-[11px] text-text-3">YouTube</span>
                      </button>
                    )
                  ) : null}
                  {others.length ? (
                    <button type="button" className={MENU_ITEM} onClick={menuDo(() => { setLinkOpen(false); setPickOpen(true); })}>
                      {album ? 'Choose a different album…' : 'Choose from albums found…'}
                    </button>
                  ) : null}
                  <button type="button" className={MENU_ITEM} onClick={menuDo(() => { setPickOpen(false); setLinkError(''); setLinkOpen(true); })}>
                    Use an album link…
                  </button>
                  {row.picked ? (
                    <button type="button" className={MENU_ITEM} onClick={menuDo(() => { stopPreview(); void decide({ choiceId: null }); })}>
                      Use the automatic match
                    </button>
                  ) : null}
                  <div className="mx-1 my-1.5 h-px bg-line" />
                  <button type="button" className={MENU_ITEM} onClick={menuDo(() => { stopPreview(); void decide({ hidden: true }); })}>
                    Hide for this title
                  </button>
                </>
              ) : <div className="mx-1 my-1.5 h-px bg-line" />}
              <button type="button" className={MENU_ITEM} onClick={menuDo(() => { stopPreview(); setHidAll(true); soundtrackSuggestionsSet(false); })}>
                Hide soundtrack suggestions
              </button>
            </div>
          ) : null}
        </Menu>
      </div>
    </div>
  );

  const linkPanel = linkOpen && admin ? (
    <form
      className="mt-3 flex flex-col gap-2.5 rounded-xl border border-line bg-surface-1 px-5 py-4"
      onSubmit={(event) => { event.preventDefault(); void linkSubmit(); }}
    >
      <div className="flex items-baseline gap-2.5">
        <span className="text-[15px] font-semibold">Use an album link</span>
        <button type="button" className="ml-auto text-[13px] text-text-2 hover:text-text-1" onClick={() => setLinkOpen(false)}>Cancel</button>
      </div>
      <span className="text-[13px] text-text-3">A Deezer album (deezer.com/album/…, or Share › Copy link in the app), or a YouTube / YouTube Music playlist (a link with ?list=…).</span>
      <div className="flex flex-wrap gap-2">
        <input
          autoFocus
          value={link}
          onChange={(event) => { setLink(event.target.value); setLinkError(''); }}
          placeholder="Album or playlist link"
          aria-label="Album or playlist link"
          className="h-10 min-w-0 flex-[1_1_320px] rounded-lg border border-line bg-bg px-3.5 text-sm outline-none focus:border-accent"
        />
        <button type="submit" disabled={busy} className="flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-accent-on hover:bg-accent-hover">
          {busy ? 'Checking…' : 'Use album'}
        </button>
      </div>
      {linkError ? <span className="text-[13px] text-[#FF6369]">{linkError}</span> : null}
    </form>
  ) : null;

  const pickPanel = pickOpen && admin ? (
    <SoundtrackPicker
      candidates={row.candidates}
      currentId={album?.id || null}
      busy={busy}
      onClose={() => setPickOpen(false)}
      onPick={(candidate) => {
        setPickOpen(false);
        stopPreview();
        void decide({ choiceId: candidate.id });
      }}
    />
  ) : null;

  // Nothing fits the film: one line with searches, and the menu to point it at the right album.
  if (!album) {
    return (
      <section ref={ref} className="scroll-mt-6">
        {header}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-line bg-surface-1 px-5 py-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-lg text-text-3" aria-hidden>♪</span>
          <div className="min-w-0 flex-[1_1_260px]">
            <div className="text-sm text-text-1">No soundtrack album found for {row.film.title}</div>
            <div className="mt-0.5 text-[13px] text-text-3">
              {admin ? 'Not on Deezer or YouTube. Search for it, then use ⋯ › Use an album link to add it here.' : 'Not on Deezer or YouTube: search for it on another service.'}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {searchLinksFor(row.film.title, row.composer).map(([name, href]) => (
              <a key={name} href={href} target="_blank" rel="noreferrer" className={PILL}>{name} <span className="text-xs">↗</span></a>
            ))}
          </div>
        </div>
        {linkPanel}
        {pickPanel}
      </section>
    );
  }

  const warn = !row.confirmed && album.grade !== 'match';
  const tracks = album.tracks.slice(0, PREVIEW_TRACKS);
  const more = album.trackCount - tracks.length;

  return (
    <section ref={ref} className="scroll-mt-6">
      {header}

      <div className="flex flex-wrap items-start gap-7 rounded-xl border border-line bg-surface-1 p-5">
        <Cover album={album} size={180} />
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="min-w-0 flex-[1_1_240px]">
              <div className="text-[17px] font-semibold leading-snug text-text-1">{album.artist || album.title}</div>
              {album.artist ? <div className="mt-1 text-sm text-text-2 [text-wrap:pretty]">{album.title}</div> : null}
              {metaOf(album) ? <div className="mt-2 font-mono text-[11px] tracking-[0.04em] text-text-3">{metaOf(album)}</div> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {linksOf(album, row.film.title).map(([name, href]) => (
                <a
                  key={name}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className={PILL}
                >
                  {name} <span className="text-xs">↗</span>
                </a>
              ))}
            </div>
          </div>

          {album.tracks.length ? (
            <div className="flex flex-col border-t border-line pt-2">
              {tracks.map((track, index) => {
                const on = track.id !== null && playing === track.id;
                const broken = track.id !== null && failed === track.id;
                if (!track.id && track.youtubeId) {
                  // YouTube album: no 30 s previews; the track opens on YouTube Music.
                  return (
                    <a
                      key={`${index}:${track.title}`}
                      href={`https://music.youtube.com/watch?v=${track.youtubeId}`}
                      target="_blank"
                      rel="noreferrer"
                      title="Play on YouTube Music"
                      className="group -mx-2.5 grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3.5 rounded-lg px-2.5 py-[9px] text-text-1 hover:bg-surface-2 hover:text-text-1"
                    >
                      <span className="text-right font-mono text-xs text-text-3"><span className="group-hover:hidden">{index + 1}</span><span className="hidden group-hover:inline">↗</span></span>
                      <span className="truncate text-sm">
                        {track.title}
                        {track.artist && track.artist !== album.artist ? <span className="text-text-3"> · {track.artist}</span> : null}
                      </span>
                      <span className="font-mono text-xs text-text-3">{track.duration ? timeLabel(track.duration) : ''}</span>
                    </a>
                  );
                }
                return (
                  <button
                    key={`${index}:${track.title}`}
                    type="button"
                    disabled={!track.id}
                    title={track.id ? (on ? 'Stop preview' : broken ? 'No preview for this track' : 'Play 30s preview') : undefined}
                    className="-mx-2.5 grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3.5 rounded-lg px-2.5 py-[9px] text-left hover:bg-surface-2 disabled:cursor-default disabled:hover:bg-transparent"
                    onClick={() => preview(track.id)}
                  >
                    <span className="text-right font-mono text-xs" style={{ color: on ? AMBER : '#85837D' }}>{on ? '❚❚' : index + 1}</span>
                    <span className="truncate text-sm" style={{ color: on ? AMBER : '#F2F0EB' }}>
                      {track.title}
                      {track.artist && track.artist !== album.artist ? <span className="text-text-3"> · {track.artist}</span> : null}
                    </span>
                    <span className="font-mono text-xs" style={{ color: broken ? RED : '#85837D' }}>
                      {broken ? 'No preview' : track.duration ? timeLabel(track.duration) : ''}
                    </span>
                  </button>
                );
              })}
              {more > 0 && album.url ? (
                <a href={album.url} target="_blank" rel="noreferrer" className="mt-2 self-start text-[13px] font-medium text-accent hover:text-accent-hover">
                  +{more} more on {album.source === 'youtube' ? 'YouTube Music' : 'Deezer'}
                </a>
              ) : null}
            </div>
          ) : (
            <p className="m-0 border-t border-line pt-3 text-[13px] text-text-3">Not on Deezer: search for it on another service.</p>
          )}
        </div>
      </div>

      {!warn && album.unofficial ? (
        <div className="mt-3 text-[13px] text-text-3 [text-wrap:pretty]">
          Uploaded to YouTube by {album.uploader || 'a fan channel'}, not an official release: quality depends on their source.
        </div>
      ) : null}

      {warn ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-text-2">
          <span style={{ color: RED }}>! Possible mismatch</span>
          <span className="min-w-0 flex-[1_1_280px] [text-wrap:pretty]">{album.reasons.join(' · ')}.</span>
          {admin ? (
            <>
              {row.candidates.length > 1 ? (
                <button type="button" className="font-medium text-accent hover:text-accent-hover" onClick={() => setPickOpen(true)}>Choose another</button>
              ) : null}
              <button type="button" disabled={busy} className="font-medium text-text-2 hover:text-text-1" onClick={() => { void decide({ confirmed: true }); }}>
                It’s correct
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {linkPanel}
      {pickPanel}
    </section>
  );
});
OnlineSoundtrackSection.displayName = 'OnlineSoundtrackSection';
