import { MouseEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { getJson, postJson } from '../api';
import { AlbumCard } from '../components/AlbumCard';
import { ArtImage } from '../components/ArtImage';
import { EqBars } from '../components/EqBars';
import { FilterMenu, LibrarySegment, LibrarySort, LibraryToolbar } from '../components/LibraryToolbar';
import { Menu } from '../components/Menu';
import { NewPlaylistDialog, PlaylistPicker } from '../components/PlaylistPicker';
import { PageShell } from '../components/PageShell';
import { LibrarySkeleton } from '../components/Skeleton';
import { StarRating } from '../components/StarRating';
import { TickBox } from '../components/TickBox';
import { VirtualGrid } from '../components/VirtualGrid';
import { posterTone, timeLabel, titleSortKey } from '../lib/format';
import { trackAsQueue } from '../lib/music-queue';
import { useMusic } from '../store/music';
import { isBoolean, numberList, oneOf, stringList, useViewState } from '../store/views';
import { AlbumKind, IAlbumCard, IMusicPlaylist, IMusicTrack } from '../types';

type Tab = 'albums' | 'artists' | 'tracks' | 'playlists';
type SortKey = 'title' | 'artist' | 'year' | 'added' | 'folder' | 'rating' | 'genre';
type PlFilter = 'any' | 'none' | string;
const NO_GENRE = 'none';
const ALL_GENRE = '__all__';
const NONE_GENRE = '__none__';
const STAR_LEVELS = [5, 4, 3, 2, 1, 0] as const;
const TRACK_COLS = 'grid-cols-[36px_40px_minmax(0,2fr)_minmax(0,1.1fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,1.5fr)_56px_88px_minmax(0,1fr)_56px]';

const TABS: Array<[Tab, string]> = [
  ['albums', 'Albums'],
  ['artists', 'Artists'],
  ['tracks', 'Tracks'],
  ['playlists', 'Playlists'],
];
const SORTS: Array<[SortKey, string]> = [
  ['title', 'Title'],
  ['artist', 'Artist'],
  ['year', 'Release year'],
  ['added', 'Recently added'],
];
const TRACK_SORTS: Array<[SortKey, string]> = [
  ...SORTS,
  ['folder', 'Folder'],
  ['genre', 'Genre'],
  ['rating', 'Rating'],
];
const TYPES: Array<[AlbumKind, string]> = [
  ['album', 'Albums'],
  ['single', 'Singles & EPs'],
  ['compilation', 'Compilations'],
  ['soundtrack', 'Soundtracks'],
];
const TRACK_TYPES: Array<[AlbumKind, string]> = [
  ['album', 'From albums'],
  ['single', 'From singles'],
  ['compilation', 'From compilations'],
  ['soundtrack', 'From soundtracks'],
];

// Albums, artists and tracks sort by sort title ("The Beatles" under B), like movies and TV.
const sortTitle = (title: string) => titleSortKey(title || '').toLowerCase();
const artistKey = sortTitle;
const initials = (name: string) => {
  const parts = name.replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2);
  return (parts.map((part) => part[0]).join('') || '♪').toUpperCase();
};
const asTab = (raw: string | null): Tab => (
  raw === 'artists' || raw === 'tracks' || raw === 'playlists' ? raw : 'albums'
);

export const MusicPage = () => {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = asTab(params.get('tab'));
  const artistFilter = params.get('artist');
  const addTo = params.get('addTo');
  const [albums, setAlbums] = useState<IAlbumCard[] | null>(null);
  const [tracks, setTracks] = useState<IMusicTrack[] | null>(null);
  const [playlists, setPlaylists] = useState<IMusicPlaylist[]>([]);
  const [q, setQ] = useState('');
  // Sort and filters are remembered per user (store/views): kept across refreshes and visits.
  const [sort, setSort] = useViewState<SortKey>('music.sort', 'title', oneOf(TRACK_SORTS.map(([key]) => key)));
  const [sortOpen, setSortOpen] = useState(false);
  const [types, setTypes] = useViewState<AlbumKind[]>('music.albumTypes', [], stringList);
  const [ttypes, setTtypes] = useViewState<AlbumKind[]>('music.trackTypes', [], stringList);
  const [typeOpen, setTypeOpen] = useState(false);
  const [plFilter, setPlFilter] = useViewState<PlFilter>('music.playlistFilter', 'any', (value) => typeof value === 'string');
  const [plFilterOpen, setPlFilterOpen] = useState(false);
  const [likedOnly, setLikedOnly] = useViewState<boolean>('music.likedOnly', false, isBoolean);
  const [starFilter, setStarFilter] = useViewState<number[]>('music.stars', [], numberList);
  const [ratingOpen, setRatingOpen] = useState(false);
  const [genres, setGenres] = useViewState<string[]>('music.genres', [], stringList);
  const [genreOpen, setGenreOpen] = useState(false);
  const [artistPicks, setArtistPicks] = useViewState<string[]>('music.trackArtists', [], stringList);
  const [artistOpen, setArtistOpen] = useState(false);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [anchor, setAnchor] = useState<number | null>(null);
  const [picker, setPicker] = useState<{ ids: string[]; label: string } | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const playAlbum = useMusic((s) => s.playAlbum);
  const playItems = useMusic((s) => s.playItems);
  const queueAppend = useMusic((s) => s.queueAppend);
  const flash = useMusic((s) => s.flash);
  const setLikedIds = useMusic((s) => s.setLikedIds);
  const liked = useMusic((s) => s.liked);
  const rated = useMusic((s) => s.rated);
  const setStars = useMusic((s) => s.setStars);
  const barOn = useMusic((s) => Boolean(s.queue[s.index]) && !s.ended && !s.barClosed);
  const current = useMusic((s) => (s.ended ? null : s.queue[s.index] || null));
  const playing = useMusic((s) => s.playing);
  useEffect(() => {
    if (!playlists.length || plFilter === 'any' || plFilter === 'none') return;
    if (!playlists.some((row) => row.id === plFilter)) setPlFilter('any');
  }, [playlists, plFilter, setPlFilter]);
  useEffect(() => {
    if (!artistPicks.some((artist) => artist === '__all__' || artist === '__none__')) return;
    setArtistPicks((prev) => prev.filter((artist) => artist !== '__all__' && artist !== '__none__'));
  }, [artistPicks, setArtistPicks]);
  const closeSort = useCallback(() => setSortOpen(false), []);
  const closePlFilter = useCallback(() => setPlFilterOpen(false), []);
  const closeType = useCallback(() => setTypeOpen(false), []);
  const closeGenre = useCallback(() => setGenreOpen(false), []);
  const closeArtist = useCallback(() => setArtistOpen(false), []);
  const closeRating = useCallback(() => setRatingOpen(false), []);

  const goTab = (next: Tab) => {
    const nextParams = new URLSearchParams(params);
    if (next === 'albums') nextParams.delete('tab');
    else nextParams.set('tab', next);
    if (next !== 'tracks') nextParams.delete('addTo');
    if (next !== 'albums') nextParams.delete('artist');
    setParams(nextParams);
    setQ('');
    setSel({});
    setTypeOpen(false);
    setGenreOpen(false);
    setArtistOpen(false);
    setRatingOpen(false);
  };

  useEffect(() => {
    void getJson<IAlbumCard[]>('/api/albums').then(setAlbums);
    void getJson<IMusicTrack[]>('/api/music/library-tracks').then(setTracks);
    void getJson<IMusicPlaylist[]>('/api/music/playlists').then((rows) => {
      setPlaylists(rows);
      const hearted = rows.find((row) => row.id === 'liked');
      if (hearted?.trackIds) setLikedIds(hearted.trackIds);
    });
  }, [setLikedIds]);

  useEffect(() => {
    if (artistFilter) {
      const nextParams = new URLSearchParams(params);
      nextParams.delete('tab');
      if (params.get('tab')) setParams(nextParams, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artistFilter]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === 'Escape') {
        if (picker || newOpen) return;
        setSel({});
        setSortOpen(false);
        setPlFilterOpen(false);
        setTypeOpen(false);
        setGenreOpen(false);
        setArtistOpen(false);
        setRatingOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picker, newOpen]);

  const list = useMemo(() => albums || [], [albums]);
  const albumMap = useMemo(() => new Map(list.map((album) => [album.id, album])), [list]);
  const match = (album: IAlbumCard, skipType = false) => {
    if (!skipType && types.length && !(album.albumKind && types.includes(album.albumKind))) return false;
    if (artistFilter && album.artistName !== artistFilter) return false;
    if (q && !(album.title + ' ' + album.artistName).toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  };

  const shown = useMemo(() => {
    const rows = list.filter((album) => match(album));
    return [...rows].sort((a, b) => {
      if (sort === 'artist') return artistKey(a.artistName).localeCompare(artistKey(b.artistName)) || (a.year || 0) - (b.year || 0);
      if (sort === 'year') return (b.year || 0) - (a.year || 0);
      if (sort === 'added') return (b.createdAt || '').localeCompare(a.createdAt || '');
      return sortTitle(a.title).localeCompare(sortTitle(b.title));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, types, artistFilter, q, sort]);

  const artists = useMemo(() => {
    const grouped = new Map<string, IAlbumCard[]>();
    list.forEach((album) => {
      const name = album.artistName || 'Unknown';
      const rows = grouped.get(name) || [];
      rows.push(album);
      grouped.set(name, rows);
    });
    return [...grouped.entries()]
      .filter(([name]) => !q || name.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => artistKey(a[0]).localeCompare(artistKey(b[0])))
      .map(([name, rows]) => ({
        name,
        count: rows.length,
        coverUrl: rows.find((row) => row.coverUrl)?.coverUrl || null,
      }));
  }, [list, q]);

  const typeCounts = Object.fromEntries(TYPES.map(([key]) => [
    key,
    list.filter((album) => match(album, true) && album.albumKind === key).length,
  ])) as Record<AlbumKind, number>;

  const userLists = playlists.filter((row) => row.kind !== 'liked');
  const plOf = useMemo(() => {
    const map = new Map<string, IMusicPlaylist[]>();
    playlists.forEach((list) => {
      if (list.kind === 'liked') return;
      (list.trackIds || []).forEach((id) => {
        const rows = map.get(id) || [];
        rows.push(list);
        map.set(id, rows);
      });
    });
    return map;
  }, [playlists]);

  const allTracks = tracks || [];
  const trackGenre = (track: IMusicTrack) => (track.genre || '').trim();
  const trackArtist = (track: IMusicTrack) => (track.artistName || '').trim() || 'Unknown Artist';
  const trackMatch = (track: IMusicTrack, skip: { type?: boolean; genre?: boolean; artist?: boolean; rating?: boolean } = {}) => {
    const album = albumMap.get(track.albumId);
    const kind = album?.albumKind || 'album';
    if (!skip.type && ttypes.length && !ttypes.includes(kind)) return false;
    if (likedOnly && !liked[track.id]) return false;
    if (!skip.rating && starFilter.length) {
      const stars = rated[track.id] || 0;
      if (!starFilter.includes(stars)) return false;
    }
    if (!skip.genre && genres.length) {
      if (genres.includes(NONE_GENRE)) return false;
      const value = trackGenre(track);
      const none = genres.includes(NO_GENRE) && !value;
      const named = genres.some((genre) => genre !== NO_GENRE && genre !== NONE_GENRE && genre.toLowerCase() === value.toLowerCase());
      if (!none && !named) return false;
    }
    if (!skip.artist && artistPicks.length) {
      const name = trackArtist(track);
      if (!artistPicks.some((artist) => artist.toLowerCase() === name.toLowerCase())) return false;
    }
    const lists = plOf.get(track.id) || [];
    if (plFilter === 'none' && lists.length) return false;
    if (plFilter !== 'any' && plFilter !== 'none' && !lists.some((row) => row.id === plFilter)) return false;
    if (q) {
      const hay = `${track.title} ${track.artistName} ${track.albumTitle} ${track.genre || ''} ${track.folder || ''}`.toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  };

  const shownTracks = useMemo(() => {
    const rows = allTracks.filter((track) => trackMatch(track));
    return [...rows].sort((a, b) => {
      if (sort === 'artist') return artistKey(a.artistName).localeCompare(artistKey(b.artistName)) || sortTitle(a.albumTitle).localeCompare(sortTitle(b.albumTitle)) || (a.trackNumber || 0) - (b.trackNumber || 0);
      if (sort === 'year') return (b.albumYear || 0) - (a.albumYear || 0) || (a.trackNumber || 0) - (b.trackNumber || 0);
      if (sort === 'added') return (b.createdAt || '').localeCompare(a.createdAt || '') || (a.trackNumber || 0) - (b.trackNumber || 0);
      if (sort === 'folder') {
        return (a.folder || '').localeCompare(b.folder || '', undefined, { numeric: true, sensitivity: 'base' })
          || (a.trackNumber || 0) - (b.trackNumber || 0)
          || sortTitle(a.title).localeCompare(sortTitle(b.title));
      }
      if (sort === 'rating') return (rated[b.id] || 0) - (rated[a.id] || 0) || sortTitle(a.title).localeCompare(sortTitle(b.title));
      if (sort === 'genre') return (trackGenre(a) || 'zzz').localeCompare(trackGenre(b) || 'zzz') || sortTitle(a.title).localeCompare(sortTitle(b.title));
      return sortTitle(a.title).localeCompare(sortTitle(b.title));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTracks, albumMap, ttypes, likedOnly, liked, starFilter, rated, genres, artistPicks, plFilter, plOf, q, sort]);

  const ttypeCounts = Object.fromEntries(TRACK_TYPES.map(([key]) => [
    key,
    allTracks.filter((track) => trackMatch(track, { type: true }) && (albumMap.get(track.albumId)?.albumKind || 'album') === key).length,
  ])) as Record<AlbumKind, number>;

  const genreNames = useMemo(() => {
    const seen = new Map<string, string>();
    allTracks.forEach((track) => {
      const name = trackGenre(track);
      if (name) {
        const key = name.toLowerCase();
        if (!seen.has(key)) seen.set(key, name);
      }
    });
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [allTracks]);
  const allGenreKeys = useMemo(() => [...genreNames, NO_GENRE], [genreNames]);
  const genreNone = genres.length === 1 && genres[0] === NONE_GENRE;
  const genreIsOn = (key: string) => {
    if (genreNone) return false;
    if (!genres.length) return true;
    if (key === NO_GENRE) return genres.includes(NO_GENRE);
    return genres.some((genre) => genre !== NO_GENRE && genre !== NONE_GENRE && genre.toLowerCase() === key.toLowerCase());
  };
  const genreAllOn = !genreNone && allGenreKeys.every((key) => genreIsOn(key));

  const genreCounts = useMemo(() => {
    const counts: Record<string, number> = { [NO_GENRE]: 0 };
    const canon = new Map(genreNames.map((name) => [name.toLowerCase(), name]));
    allTracks.forEach((track) => {
      if (!trackMatch(track, { genre: true })) return;
      const name = trackGenre(track);
      if (!name) counts[NO_GENRE] += 1;
      else {
        const key = canon.get(name.toLowerCase()) || name;
        counts[key] = (counts[key] || 0) + 1;
      }
    });
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTracks, albumMap, ttypes, likedOnly, liked, starFilter, rated, artistPicks, plFilter, plOf, q, genreNames]);

  const starCounts = useMemo(() => {
    const counts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    allTracks.forEach((track) => {
      if (!trackMatch(track, { rating: true })) return;
      const stars = rated[track.id] || 0;
      if (stars >= 0 && stars <= 5) counts[stars] += 1;
    });
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTracks, albumMap, ttypes, likedOnly, liked, rated, genres, artistPicks, plFilter, plOf, q]);

  const artistNames = useMemo(() => {
    const seen = new Map<string, string>();
    allTracks.forEach((track) => {
      const name = trackArtist(track);
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, name);
    });
    return [...seen.values()].sort((a, b) => artistKey(a).localeCompare(artistKey(b)) || a.localeCompare(b));
  }, [allTracks]);
  const artistIsOn = (key: string) => (
    artistPicks.some((artist) => artist.toLowerCase() === key.toLowerCase())
  );

  const artistCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    const canon = new Map(artistNames.map((name) => [name.toLowerCase(), name]));
    allTracks.forEach((track) => {
      if (!trackMatch(track, { artist: true })) return;
      const key = canon.get(trackArtist(track).toLowerCase()) || trackArtist(track);
      counts[key] = (counts[key] || 0) + 1;
    });
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTracks, albumMap, ttypes, likedOnly, liked, starFilter, rated, genres, plFilter, plOf, q, artistNames]);

  const shownIds = shownTracks.map((track) => track.id);
  const selKeys = Object.keys(sel).filter((id) => sel[id]);
  const nShownSel = shownIds.filter((id) => sel[id]).length;
  const allOn = shownIds.length > 0 && nShownSel === shownIds.length;
  const someOn = nShownSel > 0 && !allOn;
  const target = addTo ? playlists.find((row) => row.id === addTo) : null;
  const filterPlaylist = plFilter !== 'any' && plFilter !== 'none' ? playlists.find((row) => row.id === plFilter) : null;
  const shownPlaylists = playlists.filter((row) => !q || tab !== 'playlists' || row.name.toLowerCase().includes(q.toLowerCase()));

  const play = async (album: IAlbumCard) => {
    const full = album.tracks?.length ? album : await getJson<IAlbumCard>(`/api/albums/${album.id}`);
    playAlbum(full, 0);
  };

  const queueFromTracks = (rows: IMusicTrack[]) => rows.map((track) => trackAsQueue(track, albumMap.get(track.albumId)));

  const openArtist = (name: string) => {
    setParams({ artist: name });
    setTypes([]);
    setQ('');
  };

  const clickRow = (index: number, id: string, event: MouseEvent) => {
    if (event.shiftKey && anchor != null) {
      const a = Math.min(anchor, index);
      const b = Math.max(anchor, index);
      const next = { ...sel };
      shownIds.slice(a, b + 1).forEach((key) => { next[key] = true; });
      setSel(next);
      return;
    }
    setSel({ ...sel, [id]: !sel[id] });
    setAnchor(index);
  };

  const toggleAll = () => {
    const next = { ...sel };
    if (allOn) shownIds.forEach((id) => { delete next[id]; });
    else shownIds.forEach((id) => { next[id] = true; });
    setSel(next);
  };

  const refreshPlaylists = async () => {
    const rows = await getJson<IMusicPlaylist[]>('/api/music/playlists');
    setPlaylists(rows);
    const hearted = rows.find((row) => row.id === 'liked');
    if (hearted?.trackIds) setLikedIds(hearted.trackIds);
  };

  const addSelectedToTarget = async () => {
    if (!target) {
      setPicker({ ids: selKeys, label: `${selKeys.length} ${selKeys.length === 1 ? 'track selected' : 'tracks selected'}` });
      return;
    }
    const have = new Set(target.trackIds || []);
    const add = selKeys.filter((id) => !have.has(id));
    await postJson(`/api/music/playlists/${encodeURIComponent(target.id)}/tracks`, { trackIds: add });
    flash(`Added ${add.length} ${add.length === 1 ? 'track' : 'tracks'} to ${target.name}`);
    setSel({});
    await refreshPlaylists();
  };

  const removeSelectedFromFilter = async () => {
    if (!filterPlaylist) return;
    await postJson(`/api/music/playlists/${encodeURIComponent(filterPlaylist.id)}/tracks/remove`, { trackIds: selKeys });
    flash(`Removed ${selKeys.length} from ${filterPlaylist.name}`);
    setSel({});
    await refreshPlaylists();
  };

  const playSelected = () => {
    playItems(queueFromTracks(shownTracks.filter((track) => sel[track.id])));
  };

  const queueSelected = () => {
    queueAppend(queueFromTracks(shownTracks.filter((track) => sel[track.id])));
    flash(`Added ${selKeys.length} to queue`);
  };

  const sortOptions = tab === 'tracks' ? TRACK_SORTS : SORTS;
  const menuSort = tab === 'tracks' || sort !== 'folder' ? sort : 'title';
  const sortLabel = sortOptions.find((row) => row[0] === menuSort)?.[1] || '';
  const facetCheck = (value: string, label: string, n: number, on: boolean) => ({
    value,
    label,
    n,
    on,
    color: on ? '#F2F0EB' : (n ? '#A8A6A0' : '#4A4943'),
    ring: on ? '#E8BC5A' : '#4A4943',
    box: on ? '#E8BC5A' : 'transparent',
  });
  const facetItems = (rows: Array<[AlbumKind, string]>, selected: AlbumKind[], counts: Record<AlbumKind, number>) => (
    rows.map(([value, label]) => {
      const on = selected.includes(value);
      return facetCheck(value, label, counts[value] || 0, on);
    })
  );
  const toggleKind = (value: string, selected: AlbumKind[], set: (next: AlbumKind[]) => void) => {
    const key = value as AlbumKind;
    set(selected.includes(key) ? selected.filter((item) => item !== key) : [...selected, key]);
  };

  if (!albums) {
    return (
      <PageShell flush>
        <LibrarySkeleton />
      </PageShell>
    );
  }

  return (
    <PageShell flush>
      <LibraryToolbar dense>
        <LibrarySegment
          tall
          options={TABS.map(([key, label]) => ({
            key,
            label,
            on: tab === key,
            onPick: () => goTab(key),
          }))}
        />
        {tab === 'albums' ? (
          <FilterMenu
            label="Type"
            count={types.length}
            open={typeOpen}
            active={types.length > 0}
            items={facetItems(TYPES, types, typeCounts)}
            onToggle={() => { setTypeOpen((open) => !open); setSortOpen(false); setPlFilterOpen(false); }}
            onClose={closeType}
            onPick={(value) => toggleKind(value, types, setTypes)}
            onClear={() => { setTypes([]); setTypeOpen(false); }}
          />
        ) : null}
        {tab === 'tracks' ? (
          <>
            <FilterMenu
              label="Type"
              count={ttypes.length}
              open={typeOpen}
              active={ttypes.length > 0}
              items={facetItems(TRACK_TYPES, ttypes, ttypeCounts)}
              onToggle={() => { setTypeOpen((open) => !open); setSortOpen(false); setPlFilterOpen(false); setGenreOpen(false); setArtistOpen(false); setRatingOpen(false); }}
              onClose={closeType}
              onPick={(value) => toggleKind(value, ttypes, setTtypes)}
              onClear={() => { setTtypes([]); setTypeOpen(false); }}
            />
            <FilterMenu
              label="Genre"
              count={genreNone ? 0 : (genreAllOn ? 0 : genres.length)}
              open={genreOpen}
              active={!genreAllOn}
              items={[
                facetCheck(
                  ALL_GENRE,
                  '(all)',
                  allTracks.filter((track) => trackMatch(track, { genre: true })).length,
                  genreAllOn,
                ),
                ...genreNames.map((name) => (
                  facetCheck(
                    name,
                    name,
                    genreCounts[name] || 0,
                    genreIsOn(name),
                  )
                )),
                facetCheck(NO_GENRE, 'No genre', genreCounts[NO_GENRE] || 0, genreIsOn(NO_GENRE)),
              ]}
              onToggle={() => { setGenreOpen((open) => !open); setTypeOpen(false); setSortOpen(false); setPlFilterOpen(false); setArtistOpen(false); setRatingOpen(false); }}
              onClose={closeGenre}
              onPick={(value) => {
                if (value === ALL_GENRE) {
                  setGenres(genreAllOn ? [NONE_GENRE] : []);
                  return;
                }
                setGenres((prev) => {
                  const empty = prev.length === 1 && prev[0] === NONE_GENRE;
                  const current = empty ? [] : (!prev.length ? allGenreKeys : prev.filter((item) => item !== NONE_GENRE));
                  const next = value === NO_GENRE
                    ? (current.includes(NO_GENRE) ? current.filter((item) => item !== NO_GENRE) : [...current, NO_GENRE])
                    : (
                      current.some((genre) => genre !== NO_GENRE && genre.toLowerCase() === value.toLowerCase())
                        ? current.filter((genre) => genre === NO_GENRE || genre.toLowerCase() !== value.toLowerCase())
                        : [...current, value]
                    );
                  if (!next.length) return [NONE_GENRE];
                  const hasAll = allGenreKeys.every((key) => (
                    key === NO_GENRE
                      ? next.includes(NO_GENRE)
                      : next.some((genre) => genre !== NO_GENRE && genre.toLowerCase() === key.toLowerCase())
                  ));
                  return hasAll ? [] : next;
                });
              }}
              onClear={() => { setGenres([]); setGenreOpen(false); }}
            />
            <FilterMenu
              label="Artist"
              count={artistPicks.length}
              open={artistOpen}
              active={artistPicks.length > 0}
              searchable
              items={artistNames.map((name) => (
                facetCheck(name, name, artistCounts[name] || 0, artistIsOn(name))
              ))}
              onToggle={() => { setArtistOpen((open) => !open); setTypeOpen(false); setSortOpen(false); setPlFilterOpen(false); setGenreOpen(false); setRatingOpen(false); }}
              onClose={closeArtist}
              onPick={(value) => {
                setArtistPicks((prev) => {
                  const has = prev.some((artist) => artist.toLowerCase() === value.toLowerCase());
                  return has
                    ? prev.filter((artist) => artist.toLowerCase() !== value.toLowerCase())
                    : [...prev, value];
                });
              }}
              onClear={() => { setArtistPicks([]); setArtistOpen(false); }}
            />
            <div className="mx-1 h-5 w-px bg-line" />
            <Menu open={plFilterOpen} onClose={closePlFilter}>
              <button
                type="button"
                className="flex h-[34px] items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-medium"
                style={{
                  background: plFilter === 'any' ? 'transparent' : '#E8BC5A1f',
                  borderColor: plFilter === 'any' ? '#2E2E36' : '#E8BC5A',
                }}
                onClick={() => { setPlFilterOpen((open) => !open); setTypeOpen(false); setSortOpen(false); setGenreOpen(false); setArtistOpen(false); setRatingOpen(false); }}
              >
                {plFilter === 'any' ? 'Any playlist' : plFilter === 'none' ? 'Not in a playlist' : `In ${filterPlaylist?.name || '…'}`}
                <span className="text-text-3">▾</span>
              </button>
              {plFilterOpen ? (
                <div className="absolute left-0 top-[46px] z-[6] w-[240px] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
                  {([['any', 'Any playlist'], ['none', 'Not in a playlist'], ...userLists.map((row) => [row.id, `In ${row.name}`] as const)] as Array<[string, string]>).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-surface-3"
                      style={{ color: key === plFilter ? '#F2F0EB' : '#A8A6A0' }}
                      onClick={() => { setPlFilter(key); setPlFilterOpen(false); }}
                    >
                      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                      <span className="font-mono text-xs text-accent">{key === plFilter ? '✓' : ''}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </Menu>
            <button
              type="button"
              className="flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-medium"
              style={{
                background: likedOnly ? '#E8BC5A' : 'transparent',
                color: likedOnly ? '#1A1200' : '#F2F0EB',
                borderColor: likedOnly ? '#E8BC5A' : '#2E2E36',
              }}
              onClick={() => setLikedOnly((on) => !on)}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
              </svg>
              Liked
            </button>
            <FilterMenu
              label="Rated"
              count={starFilter.length}
              open={ratingOpen}
              active={starFilter.length > 0}
              items={STAR_LEVELS.map((stars) => (
                facetCheck(
                  String(stars),
                  stars === 0 ? 'No rating' : stars === 1 ? '1 star' : `${stars} stars`,
                  starCounts[stars] || 0,
                  starFilter.includes(stars),
                )
              ))}
              onToggle={() => { setRatingOpen((open) => !open); setTypeOpen(false); setSortOpen(false); setPlFilterOpen(false); setGenreOpen(false); setArtistOpen(false); }}
              onClose={closeRating}
              onPick={(value) => {
                const stars = Number(value);
                setStarFilter((prev) => prev.includes(stars) ? prev.filter((item) => item !== stars) : [...prev, stars]);
              }}
              onClear={() => { setStarFilter([]); setRatingOpen(false); }}
            />
            {target ? (
              <button
                type="button"
                className="flex h-[30px] items-center gap-2 whitespace-nowrap rounded px-2.5 text-[13px]"
                style={{ background: '#E8BC5A1f', color: '#E8BC5A' }}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.delete('addTo');
                  setParams(next);
                }}
              >
                Adding to {target.name}<span>×</span>
              </button>
            ) : null}
          </>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          {tab === 'albums' && artistFilter ? (
            <button
              type="button"
              className="flex h-[30px] items-center gap-2 whitespace-nowrap rounded bg-surface-3 px-2.5 text-[13px] hover:bg-line"
              onClick={() => setParams({})}
            >
              {artistFilter}<span className="text-text-3">×</span>
            </button>
          ) : null}
          {tab === 'albums' ? (
            <span className="mr-1 whitespace-nowrap text-sm text-text-2">
              {shown.length === list.length ? `All ${list.length}` : `${shown.length} of ${list.length}`}
            </span>
          ) : null}
          {tab === 'tracks' ? (
            <span className="mr-1 whitespace-nowrap text-sm text-text-2">
              {shownTracks.length === allTracks.length ? `All ${allTracks.length}` : `${shownTracks.length} of ${allTracks.length}`} tracks
            </span>
          ) : null}
          <LibrarySort
            open={sortOpen}
            label={sortLabel}
            widthClass="w-[200px]"
            onClose={closeSort}
            onToggle={() => { setSortOpen((open) => !open); setTypeOpen(false); setPlFilterOpen(false); setGenreOpen(false); setArtistOpen(false); setRatingOpen(false); }}
            options={sortOptions.map(([key, label]) => ({
              key,
              label,
              color: key === menuSort ? '#F2F0EB' : '#A8A6A0',
              mark: key === menuSort ? '✓' : '',
              onPick: () => { setSort(key); setSortOpen(false); },
            }))}
          />
        </div>
      </LibraryToolbar>

      {tab === 'albums' ? (
        <>

          {shown.length ? (
            <VirtualGrid
              items={shown}
              itemKey={(album) => album.id}
              minColumnWidth={176}
              columnGap={20}
              rowGap={28}
              // Square cover, title and artist lines.
              estimateRowHeight={(width) => Math.round(width) + 52}
              renderItem={(album) => (
                <AlbumCard
                  key={album.id}
                  to={`/music/albums/${album.id}`}
                  title={album.title}
                  artist={album.artistName}
                  year={album.year}
                  imageUrl={album.coverUrl}
                  albumKind={album.albumKind}
                  trackCount={album.trackCount}
                  playing={current?.album.id === album.id}
                  widthClass="w-full"
                  onPlay={() => { void play(album); }}
                />
              )}
            />
          ) : (
            <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-line px-6 py-24 text-center">
              <div className="font-display text-[22px] font-medium">Nothing matches</div>
              <button
                type="button"
                className="flex h-10 items-center rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on"
                onClick={() => { setTypes([]); setQ(''); setParams({}); }}
              >
                Clear filters
              </button>
            </div>
          )}
        </>
      ) : null}

      {tab === 'artists' ? (
        <VirtualGrid
          items={artists}
          itemKey={(artist) => artist.name}
          minColumnWidth={150}
          columnGap={20}
          rowGap={32}
          // Round photo, name and release-count lines.
          estimateRowHeight={(width) => Math.round(width) + 51}
          className="mt-2"
          renderItem={(artist) => (
            <button
              key={artist.name}
              type="button"
              className="flex min-w-0 flex-col items-center gap-3 text-center"
              onClick={() => openArtist(artist.name)}
            >
              <div
                className="relative aspect-square w-full overflow-hidden rounded-full outline outline-1 outline-offset-[-1px] outline-white/10 transition-[box-shadow] hover:shadow-[0_0_0_2px_#E8BC5A]"
                style={{ background: artist.coverUrl ? '#141417' : posterTone(artist.name, 0.07, 0.30) }}
              >
                {artist.coverUrl ? (
                  <ArtImage src={artist.coverUrl} width={220} />
                ) : (
                  <span className="flex h-full items-center justify-center font-display text-4xl font-bold text-white/70">
                    {initials(artist.name)}
                  </span>
                )}
              </div>
              <span className="flex min-w-0 w-full flex-col gap-0.5">
                <span className="truncate text-sm font-medium">{artist.name}</span>
                <span className="font-mono text-[11px] text-text-3">
                  {artist.count} {artist.count === 1 ? 'release' : 'releases'}
                </span>
              </span>
            </button>
          )}
        />
      ) : null}

      {tab === 'tracks' ? (
        <>
          <div className="flex select-none flex-col">
            <div className={`sticky z-[2] grid ${TRACK_COLS} items-center gap-3 border-b border-surface-2 bg-bg px-3 pb-2.5 pt-3 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3 top-[calc(var(--mn-header-h,4rem)+var(--mn-toolbar-h,4.5rem))]`}>
              <TickBox on={allOn} partial={someOn} title="Select all shown" onClick={(event) => { event.stopPropagation(); toggleAll(); }} />
              <span className="text-center">#</span>
              <span>Title</span>
              <span>Artist</span>
              <span>Album</span>
              <span>Genre</span>
              <span>Folder</span>
              <span>Year</span>
              <span>Rating</span>
              <span>Playlists</span>
              <span className="text-right">Time</span>
            </div>
            <VirtualGrid
              items={shownTracks}
              itemKey={(track) => track.id}
              estimateRowHeight={() => 44}
              overscan={12}
              renderItem={(track, index) => {
              const on = Boolean(sel[track.id]);
              const now = current?.track.id === track.id;
              const mine = (plOf.get(track.id) || []).slice(0, 2);
              const extra = (plOf.get(track.id) || []).length - mine.length;
              return (
                <div
                  key={track.id}
                  className={`grid min-h-11 cursor-default ${TRACK_COLS} items-center gap-3 rounded-md px-3 py-1 hover:bg-surface-1`}
                  style={{ background: on ? '#E8BC5A14' : undefined }}
                  onClick={(event) => clickRow(index, track.id, event)}
                  onDoubleClick={() => playItems(queueFromTracks(shownTracks), index)}
                >
                  <TickBox on={on} onClick={(event) => { event.stopPropagation(); clickRow(index, track.id, event); }} />
                  <span
                    className="flex cursor-pointer justify-center font-mono text-xs text-text-3 hover:text-accent"
                    title="Play"
                    onClick={(event) => { event.stopPropagation(); playItems(queueFromTracks(shownTracks), index); }}
                  >
                    {now ? <EqBars size={14} playing={playing} /> : index + 1}
                  </span>
                  <span className="truncate text-sm font-medium" style={{ color: now ? '#E8BC5A' : '#F2F0EB' }}>{track.title}</span>
                  <span className="truncate text-[13px] text-text-2">{track.artistName}</span>
                  <Link
                    to={`/music/albums/${track.albumId}`}
                    className="truncate text-[13px] text-text-2 hover:text-text-1 hover:underline"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {track.albumTitle}
                  </Link>
                  <span className="truncate text-[13px] text-text-2" title={track.genre || undefined}>{track.genre || ''}</span>
                  <span className="truncate font-mono text-xs text-text-3" title={track.folder || undefined}>{track.folder || ''}</span>
                  <span className="font-mono text-xs text-text-3">{track.albumYear || ''}</span>
                  <StarRating size="sm" value={rated[track.id] || 0} onChange={(stars) => setStars(track.id, stars)} />
                  <span className="flex min-w-0 items-center gap-1 overflow-hidden">
                    {mine.map((row) => (
                      <span key={row.id} className="flex h-[22px] max-w-[120px] min-w-0 shrink items-center overflow-hidden text-ellipsis whitespace-nowrap rounded border border-line bg-surface-2 px-2 text-[11px]">
                        {row.name}
                      </span>
                    ))}
                    {extra > 0 ? <span className="shrink-0 font-mono text-[11px] text-text-3">+{extra}</span> : null}
                  </span>
                  <span className="text-right font-mono text-xs text-text-3">{track.duration ? timeLabel(track.duration) : ''}</span>
                </div>
              );
              }}
            />
            {!shownTracks.length ? (
              <div className="px-6 py-[72px] text-center text-sm text-text-3">No tracks match these filters.</div>
            ) : null}
            <div className="px-3 pt-4 text-xs text-text-3">Click a row to select · Shift-click to select a range · Double-click to play</div>
          </div>
        </>
      ) : null}

      {tab === 'playlists' ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-x-5 gap-y-7 pt-2">
          <button type="button" className="min-w-0 text-left" onClick={() => setNewOpen(true)}>
            <div className="flex aspect-square flex-col items-center justify-center gap-2.5 rounded-lg border-[1.5px] border-dashed border-[#4A4A54] text-accent hover:border-accent hover:bg-surface-1">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                <path d="M12 5v14M5 12h14" />
              </svg>
            </div>
            <div className="mt-2.5 text-sm font-medium">New playlist</div>
            <div className="mt-0.5 text-[13px] text-text-3">Or select tracks in Tracks</div>
          </button>
          {shownPlaylists.map((list) => (
            <button
              key={list.id}
              type="button"
              className="min-w-0 text-left"
              onClick={() => navigate(`/music/playlists/${list.id}`)}
            >
              <div
                className="flex aspect-square items-end rounded-lg p-3.5 text-white/80 outline outline-1 outline-offset-[-1px] outline-white/10 transition-[box-shadow] hover:shadow-[0_0_0_2px_#E8BC5A]"
                style={{ background: posterTone(list.name, list.kind === 'liked' ? 0.12 : 0.08, list.kind === 'liked' ? 0.62 : 0.36) }}
              >
                <span className="font-display text-lg font-bold leading-[1.05] [text-wrap:balance]">{list.name}</span>
              </div>
              <div className="mt-2.5 truncate text-sm font-medium">{list.name}</div>
              <div className="mt-0.5 text-[13px] text-text-3">{`${list.trackCount} ${list.trackCount === 1 ? 'track' : 'tracks'}`}</div>
            </button>
          ))}
        </div>
      ) : null}

      {selKeys.length && tab === 'tracks' ? (
        <div
          className="fixed left-1/2 z-[25] flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-xl border border-line bg-surface-2 py-2 pl-[18px] pr-2 shadow-[0_20px_50px_#000000b3]"
          style={{ bottom: barOn ? 104 : 24 }}
        >
          <span className="mr-2 text-sm font-semibold">{selKeys.length} selected</span>
          <button
            type="button"
            className="flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[13px] font-semibold text-accent-on hover:bg-accent-hover"
            onClick={() => { void addSelectedToTarget(); }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M12 5v14M5 12h14" />
            </svg>
            {target ? `Add to ${target.name}` : 'Add to playlist…'}
          </button>
          {filterPlaylist ? (
            <button
              type="button"
              className="flex h-9 items-center rounded-lg bg-surface-3 px-3.5 text-[13px] font-medium hover:bg-line"
              onClick={() => { void removeSelectedFromFilter(); }}
            >
              Remove from {filterPlaylist.name}
            </button>
          ) : null}
          <button type="button" className="flex h-9 items-center rounded-lg bg-surface-3 px-3.5 text-[13px] font-medium hover:bg-line" onClick={playSelected}>Play</button>
          <button type="button" className="flex h-9 items-center rounded-lg bg-surface-3 px-3.5 text-[13px] font-medium hover:bg-line" onClick={queueSelected}>Add to queue</button>
          <button type="button" title="Clear selection (Esc)" className="flex h-9 w-9 items-center justify-center rounded-lg text-text-2 hover:bg-surface-3 hover:text-text-1" onClick={() => setSel({})}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      ) : null}

      {picker ? (
        <PlaylistPicker
          trackIds={picker.ids}
          label={picker.label}
          playlists={playlists}
          onClose={(changed) => { setPicker(null); if (changed) setSel({}); }}
          onChanged={setPlaylists}
        />
      ) : null}
      {newOpen ? (
        <NewPlaylistDialog
          onClose={() => setNewOpen(false)}
          onCreated={(id) => { setNewOpen(false); navigate(`/music/playlists/${id}`); }}
        />
      ) : null}
    </PageShell>
  );
};
