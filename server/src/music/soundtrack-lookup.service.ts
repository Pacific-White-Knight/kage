import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TtlCache } from '../common/ttl-cache';
import { SoundtrackChoice } from '../entities';
import { IYouTubePlaylist, IYouTubePlaylistHit, youtubePlaylist, youtubePlaylistSearch } from '../music-download/youtube-downloader.client';
import { youtubeTrackTitle } from '../music-download/youtube-match';
import { soundtrackCoreTitle, soundtrackFit, soundtrackTitleKey } from './soundtrack-link';
import { artistKey } from './similar.service';

const DEEZER = 'https://api.deezer.com';
const WIKIDATA_SPARQL = 'https://query.wikidata.org/sparql';
/** Wikidata asks automated clients for a descriptive User-Agent. */
const USER_AGENT = 'MediaNinja/1.0 (self-hosted media server)';
const TIMEOUT_MS = 8000;
const CACHE_MS = 24 * 3600_000;
/** Albums fetched in full (year, tracks) per movie, and offered in "Choose a different album". */
const MAX_FETCH = 10;
const MAX_CANDIDATES = 8;
/** Composer albums for other films, offered at the end of the list. */
const MAX_OTHER = 3;

/** Not the film's own album: game / series soundtracks, tributes and piano covers. */
const NOT_THE_FILM = /\b(video game|game soundtrack|original game|series soundtrack|season \d|inspired|tribute|piano (?:version|cover)|lullaby|bedtime|remix(?:es)?|karaoke)\b/i;
/** Titles that say they're a soundtrack (besides the film's name). */
const SOUNDTRACK_WORD = /\b(soundtrack|score|motion picture|music from|songs from|ost)\b/i;
/** Album artists that mean "a compilation", not one artist. */
const COMPILATION_ARTISTS = new Set(['variousartists', 'various', 'va', 'soundtrack', 'originalsoundtrack', 'originalmotionpicturesoundtrack', 'originalcast']);

/**
 * match: the film's album (by its music crew, or a compilation named for it and out that year).
 * other: by the film's composer, but for another film. weak: names the film, but nothing else fits.
 */
export type SoundtrackGrade = 'match' | 'other' | 'weak';

/** Same shape as shared IOnlineSoundtrack. */
export interface IOnlineSoundtrack {
  /** "dz:<deezer id>", "yt:<playlist id>", or "wd:<n>" for an album only Wikidata names. */
  id: string;
  source: 'deezer' | 'youtube' | 'wikidata';
  deezerId: number | null;
  /** YouTube source: the playlist. */
  youtubePlaylistId: string | null;
  /** YouTube source: who uploaded the playlist. */
  uploader: string | null;
  /** A fan's upload, not the label's / artist's own release. */
  unofficial: boolean;
  title: string;
  artist: string;
  year: number | null;
  coverUrl: string | null;
  trackCount: number;
  /** Seconds. */
  duration: number;
  /** id: Deezer track id (30 s preview: /api/soundtracks/preview/:id); youtubeId: its YouTube video. */
  tracks: Array<{ id: number | null; youtubeId: string | null; title: string; artist: string; duration: number }>;
  /** The album on Deezer / the playlist on YouTube Music. */
  url: string | null;
  grade: SoundtrackGrade;
  /** By the film's composer / music crew. */
  byComposer: boolean;
  /** Why it may be the wrong album ("Artist is Koti, the composer is Graeme Revell"). */
  reasons: string[];
}

/** Same shape as shared IOnlineSoundtrackResult. */
export interface IOnlineSoundtrackResult {
  /** The album shown; null when nothing fits well enough to show. */
  chosen: IOnlineSoundtrack | null;
  /** Everything found, best first ("Choose a different album"). */
  candidates: IOnlineSoundtrack[];
  /** The film it's for (searches when nothing was found). */
  film: { title: string; year: number | null };
  /** The film's (first) composer, for "Matches composer · …". */
  composer: string | null;
  /** Picked by a person rather than automatically. */
  picked: boolean;
  /** A person said the shown album is right: no mismatch warning. */
  confirmed: boolean;
  /** Hidden for this title. */
  hidden: boolean;
}

interface IDeezerSearchAlbum {
  id: number;
  title: string;
  nb_tracks?: number;
  record_type?: string;
  artist?: { name?: string };
}

interface IDeezerAlbum extends IDeezerSearchAlbum {
  release_date?: string;
  duration?: number;
  cover_xl?: string;
  cover_big?: string;
  link?: string;
  tracks?: { data?: Array<{ id?: number; title?: string; duration?: number; artist?: { name?: string } }> };
}

interface IWikidataAlbum {
  /** Wikidata item number (Q123 → 123): a stable id for an album only Wikidata names. */
  qid: number;
  label: string;
  deezerId: number | null;
  /** artistKey of its performers ("variousartists" for a compilation). */
  performers: Set<string>;
}

export interface ISoundtrackQuery {
  tmdbId: number;
  title: string;
  year: number | null;
  /** Searched for by name ("<title> <composer>"). */
  composers: string[];
  /** Everyone in the film's music crew (composers, songs, music supervisor…): who may own an album. */
  musicians: string[];
}

interface ILookup {
  candidates: IOnlineSoundtrack[];
  wikidata: IWikidataAlbum[];
}

const yearOf = (date: string | undefined) => Number(String(date || '').slice(0, 4)) || null;
/** "Streetfighter (Original Motion Picture Score)" for "Street Fighter": only for the film's composer. */
const compact = (title: string) => soundtrackTitleKey(title).replace(/ /g, '');
const GRADE_ORDER: Record<SoundtrackGrade, number> = { match: 0, other: 1, weak: 2 };
/** Within a grade: Deezer (previews, full metadata), then YouTube, then a name only. */
const SOURCE_ORDER: Record<IOnlineSoundtrack['source'], number> = { deezer: 0, youtube: 1, wikidata: 2 };
/** YouTube playlists looked at in full per movie (fallback when Deezer has nothing). */
const MAX_PLAYLISTS = 4;
const yearInTitle = (title: string) => Number(title.match(/\b((?:19|20)\d\d)\b/)?.[1]) || null;
/** "I Know What You Did Last Summer (1997): Complete Motion Picture Soundtrack" → the film's name. */
const playlistFilmTitle = (title: string) => soundtrackCoreTitle(title
  .replace(/[([]\s*(?:19|20)\d\d\s*[)\]]/g, ' ')
  .replace(/\b(?:complete|full|expanded|deluxe)\s+(?=(?:original\s+)?(?:motion picture|soundtrack|score|ost))/gi, '')
  .replace(/\s+/g, ' ').trim());
/** Official uploads: label VEVO channels, YouTube Music album playlists, "Artist - Topic" tracks. */
const officialChannel = (channel: string | null | undefined) => /vevo$|\s-\stopic$/i.test(String(channel || '').trim());
const topicArtist = (channel: string | null | undefined) => String(channel || '').match(/^(.+?)\s-\sTopic$/i)?.[1] || null;

/**
 * Soundtrack albums of a movie that may not be in the library. TMDB has no soundtrack data, so:
 * Wikidata says which albums are the film's ("soundtrack release", sometimes with a Deezer id),
 * and Deezer's album search fills in cover, year and tracks. Each album is graded (match / other
 * film by the composer / weak) with the reasons it may be wrong; the movie page shows the best one
 * unless someone picked another, confirmed a doubtful one or hid it (SoundtrackChoice).
 */
@Injectable()
export class SoundtrackLookupService {
  private readonly logger = new Logger(SoundtrackLookupService.name);
  private readonly cache = new TtlCache<number, ILookup>(CACHE_MS, 300);
  private readonly pending = new Map<number, Promise<ILookup>>();

  constructor(@InjectRepository(SoundtrackChoice) private readonly choices: Repository<SoundtrackChoice>) {}

  /** The movie's soundtrack suggestion: the album to show, the others found and what was decided. */
  async result(query: ISoundtrackQuery): Promise<IOnlineSoundtrackResult> {
    const [found, choice] = await Promise.all([
      this.lookup(query),
      this.choices.findOne({ where: { tmdbId: query.tmdbId } }),
    ]);
    const candidates = [...found.candidates];
    let chosen: IOnlineSoundtrack | null = null;
    if (choice?.choiceId) {
      chosen = candidates.find((row) => row.id === choice.choiceId) || null;
      // Picked from an earlier search that no longer returns it (or pasted as a link): fetch it by id.
      const deezerId = Number(choice.choiceId.replace(/^dz:/, ''));
      if (!chosen && choice.choiceId.startsWith('dz:') && deezerId) {
        const album = await this.deezerAlbum(deezerId).catch(() => null);
        chosen = album ? this.grade(album, query, found.wikidata) : null;
        if (chosen) candidates.push(chosen);
      }
      if (!chosen && choice.choiceId.startsWith('yt:')) {
        const playlistId = choice.choiceId.slice(3);
        const playlist = await youtubePlaylist(playlistId).catch(() => null);
        chosen = playlist ? this.gradePlaylist({ playlistId, title: playlist.title || '', url: '', channel: playlist.channel }, playlist, query) : null;
        if (chosen) candidates.push(chosen);
      }
    }
    const picked = Boolean(chosen);
    // Automatic: the best match; else a film-named album out the film's year, shown with a warning.
    chosen ||= candidates.find((row) => row.grade === 'match')
      || candidates.find((row) => row.grade === 'weak' && !row.reasons.some((reason) => reason.startsWith('Released')))
      || null;
    return {
      chosen,
      candidates,
      film: { title: query.title, year: query.year },
      composer: query.composers[0] || null,
      picked,
      confirmed: Boolean(choice?.confirmed && chosen),
      hidden: Boolean(choice?.hidden),
    };
  }

  /** Save a decision (admins): pick an album (null = automatic), confirm the shown one, hide or unhide. */
  async decide(tmdbId: number, change: { choiceId?: string | null; albumLink?: string; confirmed?: boolean; hidden?: boolean }) {
    const row = (await this.choices.findOne({ where: { tmdbId } }))
      || this.choices.create({ tmdbId, choiceId: null, confirmed: false, hidden: false });
    if (change.albumLink !== undefined) {
      // A pasted album link is a person saying "this one": picked and confirmed.
      const youtubeList = change.albumLink.match(/[?&]list=([A-Za-z0-9_-]{10,64})/)?.[1];
      change.choiceId = youtubeList ? `yt:${youtubeList}` : `dz:${await this.deezerAlbumIdFromLink(change.albumLink)}`;
      change.confirmed = true;
    }
    if (change.choiceId !== undefined) {
      if (change.choiceId !== null && !/^((dz|wd):\d+|yt:[A-Za-z0-9_-]{10,64})$/.test(change.choiceId)) throw new NotFoundException('Unknown album');
      if (change.choiceId?.startsWith('yt:') && !(await youtubePlaylist(change.choiceId.slice(3)).catch(() => null))?.entries.length) {
        throw new NotFoundException('That playlist isn’t on YouTube (or is empty / private)');
      }
      if (change.choiceId?.startsWith('dz:') && !(await this.deezerAlbum(Number(change.choiceId.slice(3))).catch(() => null))) {
        throw new NotFoundException('That album isn’t on Deezer');
      }
      row.choiceId = change.choiceId;
      // A new pick starts unconfirmed unless the same request confirms it.
      row.confirmed = false;
    }
    if (change.confirmed !== undefined) row.confirmed = change.confirmed;
    if (change.hidden !== undefined) row.hidden = change.hidden;
    row.updatedAt = new Date();
    await this.choices.save(row);
  }

  /**
   * The album id in a Deezer link: "https://www.deezer.com/en/album/123", a share link
   * ("https://link.deezer.com/s/…", "https://deezer.page.link/…", followed to where it points) or
   * just the number.
   */
  private async deezerAlbumIdFromLink(link: string): Promise<number> {
    const text = String(link || '').trim();
    const direct = text.match(/^(\d+)$/) || text.match(/deezer\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?album\/(\d+)/i);
    if (direct) return Number(direct[1]);
    if (/^https:\/\/(link\.deezer\.com|deezer\.page\.link|dzr\.page\.link)\//i.test(text)) {
      const res = await fetch(text, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
      const target = res?.url || '';
      const found = target.match(/deezer\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?album\/(\d+)/i);
      if (found) return Number(found[1]);
      if (/\/(track|playlist|artist)\//.test(target)) throw new NotFoundException('That link is to a track, playlist or artist: paste an album link');
    }
    if (/deezer\.com\/.*\/(track|playlist|artist)\//i.test(text)) throw new NotFoundException('That link is to a track, playlist or artist: paste an album link');
    throw new NotFoundException('Paste a Deezer album link (deezer.com/album/…) or a YouTube / YouTube Music playlist link (…?list=…)');
  }

  /** A fresh 30 s preview URL for a Deezer track (they're signed and expire, so never cached). */
  async previewUrl(trackId: number): Promise<string> {
    const track = await this.deezerGet<{ preview?: string; error?: unknown }>(`/track/${trackId}`);
    if (track.error || !track.preview) throw new NotFoundException('No preview');
    return track.preview;
  }

  private async lookup(query: ISoundtrackQuery): Promise<ILookup> {
    const hit = this.cache.get(query.tmdbId);
    if (hit) return hit;
    let job = this.pending.get(query.tmdbId);
    if (!job) {
      job = this.find(query).finally(() => this.pending.delete(query.tmdbId));
      this.pending.set(query.tmdbId, job);
    }
    const found = await job;
    this.cache.set(query.tmdbId, found);
    return found;
  }

  private async find(query: ISoundtrackQuery): Promise<ILookup> {
    const wikidata = await this.wikidataAlbums(query.tmdbId).catch((err) => {
      this.logger.warn(`Wikidata soundtracks for ${query.tmdbId}: ${err instanceof Error ? err.message : err}`);
      return [] as IWikidataAlbum[];
    });
    const wikiKeys = new Set(wikidata.map((row) => soundtrackTitleKey(row.label)));
    const composerKeys = this.composerKeys(query);
    const filmCompact = compact(query.title);

    // Search: by composer (most precise), the album names Wikidata gave, then "<title> soundtrack".
    const searches = [
      ...query.composers.slice(0, 2).map((name) => `${query.title} ${name}`),
      ...wikidata.filter((row) => !row.deezerId).map((row) => row.label),
      `${query.title} soundtrack`,
    ];
    const found = new Map<number, IDeezerSearchAlbum>();
    for (const q of [...new Set(searches)].slice(0, 5)) {
      const rows = await this.deezerSearch(q).catch(() => [] as IDeezerSearchAlbum[]);
      for (const row of rows) if (row?.id && !found.has(row.id)) found.set(row.id, row);
    }

    // Cheap checks on the search rows; the album request (year, tracks) only for the best few.
    const fits = (row: IDeezerSearchAlbum) => soundtrackFit({ id: String(row.id), title: row.title, year: query.year }, query.title, query.year) > 0
      || compact(row.title) === filmCompact;
    const pool = [...found.values()].filter((row) => (
      row.record_type !== 'single'
      && (row.nb_tracks || 0) >= 3
      && !NOT_THE_FILM.test(row.title)
      && (fits(row) || composerKeys.has(artistKey(row.artist?.name || '')))
    ));
    const rank = (row: IDeezerSearchAlbum) => (
      (fits(row) ? 8 : 0)
      + (composerKeys.has(artistKey(row.artist?.name || '')) ? 4 : 0)
      + (wikiKeys.has(soundtrackTitleKey(row.title)) ? 2 : 0)
      + (SOUNDTRACK_WORD.test(row.title) ? 1 : 0)
    );
    pool.sort((a, b) => rank(b) - rank(a) || (b.nb_tracks || 0) - (a.nb_tracks || 0));
    const ids = [...new Set([
      ...wikidata.map((row) => row.deezerId).filter((id): id is number => Boolean(id)),
      ...pool.map((row) => row.id),
    ])].slice(0, MAX_FETCH);

    const albums = await Promise.all(ids.map((id) => this.deezerAlbum(id).catch(() => null)));
    const graded: IOnlineSoundtrack[] = [];
    const keys = new Set<string>();
    for (const album of albums) {
      if (!album?.title) continue;
      const row = this.grade(album, query, wikidata);
      if (!row) continue;
      // One card per album: "Dune (Original Motion Picture Soundtrack)" and its "Expanded Edition".
      const key = `${soundtrackTitleKey(row.title)}|${artistKey(row.artist)}`;
      if (keys.has(key)) continue;
      keys.add(key);
      graded.push(row);
    }

    // Albums Wikidata knows that Deezer doesn't have: the name only, to look for elsewhere.
    wikidata.forEach((row) => {
      const key = soundtrackTitleKey(row.label);
      if (!row.qid || graded.some((album) => soundtrackTitleKey(album.title) === key)) return;
      graded.push({
        id: `wd:${row.qid}`, source: 'wikidata', deezerId: null, youtubePlaylistId: null, uploader: null, unofficial: false,
        title: row.label, artist: '', year: null, coverUrl: null,
        trackCount: 0, duration: 0, tracks: [], url: null, grade: 'match', byComposer: false, reasons: [],
      });
    });

    // Deezer has nothing that fits: look for the album as a playlist on YouTube.
    if (!graded.some((row) => row.grade === 'match' && row.deezerId)) {
      graded.push(...await this.youtubeAlbums(query).catch((err) => {
        this.logger.warn(`YouTube soundtracks for ${query.title}: ${err instanceof Error ? err.message : err}`);
        return [] as IOnlineSoundtrack[];
      }));
    }

    // Best first: matches (Deezer ones before name-only), then the composer's other films, then weak.
    const order = graded
      .map((row, index) => ({ row, index }))
      .sort((a, b) => GRADE_ORDER[a.row.grade] - GRADE_ORDER[b.row.grade]
        || SOURCE_ORDER[a.row.source] - SOURCE_ORDER[b.row.source]
        || Number(a.row.unofficial) - Number(b.row.unofficial)
        || a.index - b.index)
      .map(({ row }) => row);
    let others = 0;
    const candidates = order.filter((row) => row.grade !== 'other' || (others += 1) <= MAX_OTHER).slice(0, MAX_CANDIDATES);
    return { candidates, wikidata };
  }

  private composerKeys(query: ISoundtrackQuery) {
    return new Set([...query.composers, ...query.musicians].map(artistKey).filter(Boolean));
  }

  /** How well one Deezer album fits the film, and why it may not; null when it has nothing to do with it. */
  private grade(album: IDeezerAlbum, query: ISoundtrackQuery, wikidata: IWikidataAlbum[]): IOnlineSoundtrack | null {
    const composerKeys = this.composerKeys(query);
    const year = yearOf(album.release_date);
    const artistName = album.artist?.name || '';
    const artist = artistKey(artistName);
    const tracks = album.tracks?.data || [];
    const trackArtists = new Set<string>(tracks.map((track) => artistKey(track.artist?.name || '')).filter(Boolean));
    // Songs albums: "Various Artists", or a lead artist with several others on it (Top Gun: Maverick).
    const compilation = COMPILATION_ARTISTS.has(artist) || trackArtists.size >= 3;
    // A same-named film from elsewhere has its own one-artist album ("Street Fighter" by Koti):
    // a one-artist album counts only when that artist worked on this film's music.
    const byComposer = composerKeys.has(artist) || (compilation && [...trackArtists].some((key) => composerKeys.has(key)));
    // Wikidata's Deezer id is proof; its album name only together with the performer.
    const fromWikidata = wikidata.some((row) => row.deezerId === album.id);
    const named = wikidata.some((row) => soundtrackTitleKey(row.label) === soundtrackTitleKey(album.title)
      && (row.performers.has(artist) || (compilation && row.performers.has('variousartists'))));
    const fit = soundtrackFit({ id: String(album.id), title: album.title, year }, query.title, query.year)
      || (byComposer && compact(album.title) === compact(query.title) ? 1 : 0);
    // Composer albums may be later releases (expanded editions); anything else must come out with the film.
    const yearOk = !query.year || !year
      || (byComposer ? year >= query.year - 1 : Math.abs(year - query.year) <= 1);
    const match = fromWikidata
      || (fit > 0 && yearOk && (byComposer || named || (compilation && SOUNDTRACK_WORD.test(album.title))));
    let grade: SoundtrackGrade;
    if (match) grade = 'match';
    else if (byComposer) grade = 'other';
    else if (fit > 0) grade = 'weak';
    else return null;

    const reasons: string[] = [];
    if (!match) {
      if (!byComposer) {
        reasons.push(query.composers[0]
          ? `Artist is ${artistName || 'unknown'}, the composer is ${query.composers[0]}`
          : `${artistName || 'The artist'} isn't credited for the film's music`);
      }
      if (!yearOk && year && query.year) reasons.push(`Released ${year}, the film is ${query.year}`);
      if (!fit) reasons.push('Album title doesn’t match the film');
    }
    return {
      id: `dz:${album.id}`,
      source: 'deezer',
      deezerId: album.id,
      youtubePlaylistId: null,
      uploader: null,
      unofficial: false,
      title: album.title,
      artist: artistName,
      year,
      coverUrl: album.cover_xl || album.cover_big || null,
      trackCount: album.nb_tracks || tracks.length,
      duration: album.duration || 0,
      tracks: tracks.map((track) => ({
        id: Number(track.id) || null,
        youtubeId: null,
        title: track.title || '',
        artist: track.artist?.name || '',
        duration: track.duration || 0,
      })),
      url: album.link || `https://www.deezer.com/album/${album.id}`,
      grade,
      byComposer,
      reasons,
    };
  }

  /**
   * The film's album as a YouTube playlist (official album playlists, label VEVO channels, or a
   * fan's upload of the CD), for films Deezer doesn't have.
   */
  private async youtubeAlbums(query: ISoundtrackQuery): Promise<IOnlineSoundtrack[]> {
    const searches = [
      `${query.title} ${query.composers[0] || ''} soundtrack`.replace(/\s+/g, ' ').trim(),
      `${query.title}${query.year ? ` ${query.year}` : ''} original motion picture soundtrack`,
    ];
    const hits = new Map<string, IYouTubePlaylistHit>();
    for (const q of searches) {
      for (const hit of await youtubePlaylistSearch(q, 8)) if (!hits.has(hit.playlistId)) hits.set(hit.playlistId, hit);
      if ([...hits.values()].filter((hit) => this.playlistFits(hit.title, query)).length >= MAX_PLAYLISTS) break;
    }
    const fitting = [...hits.values()].filter((hit) => this.playlistFits(hit.title, query)).slice(0, MAX_PLAYLISTS);
    const lists = await Promise.all(fitting.map((hit) => youtubePlaylist(hit.playlistId).catch(() => null)));
    return fitting
      .map((hit, index) => (lists[index] ? this.gradePlaylist(hit, lists[index] as IYouTubePlaylist, query) : null))
      .filter((row): row is IOnlineSoundtrack => Boolean(row));
  }

  private playlistFits(title: string, query: ISoundtrackQuery) {
    const core = playlistFilmTitle(title);
    return soundtrackFit({ id: '', title: core, year: yearInTitle(title) ?? query.year }, query.title, query.year) > 0
      || compact(core) === compact(query.title);
  }

  /**
   * How well a YouTube playlist fits the film. Fan uploads rarely name the composer, so the year
   * in its title also counts as "this film"; a different named artist (a remake's composer on
   * "Artist - Topic" tracks) or a different year counts against it.
   */
  private gradePlaylist(hit: IYouTubePlaylistHit, playlist: IYouTubePlaylist, query: ISoundtrackQuery): IOnlineSoundtrack | null {
    const entries = playlist.entries.filter((entry) => entry.videoId && entry.title);
    if (entries.length < 3) return null;
    const title = playlist.title || hit.title;
    const channel = playlist.channel || hit.channel || null;
    const composerKeys = this.composerKeys(query);
    const named = [...new Set(entries.map((entry) => topicArtist(entry.channel)).filter((name): name is string => Boolean(name)))];
    const text = `${title} ${channel || ''} ${entries.map((entry) => entry.title).join(' ')}`.toLowerCase();
    const byComposer = named.some((name) => composerKeys.has(artistKey(name)))
      || query.composers.some((name) => name && text.includes(name.toLowerCase()))
      || composerKeys.has(artistKey(channel || ''));
    const otherArtist = !byComposer && named.length ? named[0] : null;
    const year = yearInTitle(title);
    const yearOk = year && query.year ? Math.abs(year - query.year) <= 1 : null;
    const fit = this.playlistFits(title, query);
    const official = officialChannel(channel) || hit.playlistId.startsWith('OLAK5uy_')
      || entries.filter((entry) => officialChannel(entry.channel)).length * 2 >= entries.length;
    const forFilm = byComposer || yearOk === true;
    const against = Boolean(otherArtist) || yearOk === false;

    let grade: SoundtrackGrade;
    if (fit && forFilm && !against) grade = 'match';
    else if (byComposer && !fit) grade = 'other';
    else if (fit) grade = 'weak';
    else return null;

    const reasons: string[] = [];
    if (grade !== 'match') {
      if (otherArtist) {
        reasons.push(query.composers[0] ? `Artist is ${otherArtist}, the composer is ${query.composers[0]}` : `By ${otherArtist}, not credited for the film's music`);
      }
      if (yearOk === false && year && query.year) reasons.push(`Released ${year}, the film is ${query.year}`);
      if (!fit) reasons.push('Album title doesn’t match the film');
      if (!reasons.length) reasons.push('Nothing on it says which film it’s from (no composer or year)');
    }
    // The film's composer when it's this film's score (fan uploads don't name anyone), else who's on it.
    const artist = byComposer || (grade === 'match' && !named.length)
      ? (query.composers[0] || named[0] || channel || '')
      : (named[0] || channel || '');
    const tracks = entries.map((entry) => ({
      id: null,
      youtubeId: entry.videoId,
      title: youtubeTrackTitle(entry.title, query.title, [...named, ...query.composers]),
      artist: topicArtist(entry.channel) || artist,
      duration: entry.duration || 0,
    }));
    return {
      id: `yt:${hit.playlistId}`,
      source: 'youtube',
      deezerId: null,
      youtubePlaylistId: hit.playlistId,
      uploader: channel,
      unofficial: !official,
      title,
      artist,
      year: year || null,
      coverUrl: hit.thumbnail || playlist.thumbnail || null,
      trackCount: tracks.length,
      duration: tracks.reduce((sum, track) => sum + track.duration, 0),
      tracks,
      url: `https://music.youtube.com/playlist?list=${hit.playlistId}`,
      grade,
      byComposer,
      reasons,
    };
  }

  /** The film's "soundtrack release" albums on Wikidata, found by its TMDB movie id (P4947). */
  private async wikidataAlbums(tmdbId: number): Promise<IWikidataAlbum[]> {
    const sparql = `SELECT ?album ?albumLabel ?deezer ?performerLabel WHERE {
      ?film wdt:P4947 "${tmdbId}".
      ?film wdt:P406 ?album.
      OPTIONAL { ?album wdt:P2723 ?deezer. }
      OPTIONAL { ?album wdt:P175 ?performer. }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }`;
    const url = `${WIKIDATA_SPARQL}?query=${encodeURIComponent(sparql)}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/sparql-results+json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json() as { results?: { bindings?: Array<Record<string, { value: string }>> } };
    const byAlbum = new Map<string, IWikidataAlbum>();
    for (const row of data.results?.bindings || []) {
      const label = row.albumLabel?.value || '';
      // An unlabelled item comes back as its id ("Q123"): nothing to show or search for.
      if (!label || /^Q\d+$/.test(label)) continue;
      const deezerId = Number(row.deezer?.value) || null;
      let album = byAlbum.get(row.album.value);
      if (!album) {
        album = { qid: Number(row.album.value.replace(/^.*\/Q/, '')) || 0, label, deezerId, performers: new Set() };
        byAlbum.set(row.album.value, album);
      }
      album.deezerId ||= deezerId;
      const performer = row.performerLabel?.value || '';
      if (performer && !/^Q\d+$/.test(performer)) album.performers.add(artistKey(performer));
    }
    return [...byAlbum.values()];
  }

  private async deezerSearch(q: string): Promise<IDeezerSearchAlbum[]> {
    const data = await this.deezerGet<{ data?: IDeezerSearchAlbum[] }>(`/search/album?q=${encodeURIComponent(q)}&limit=12`);
    return data.data || [];
  }

  private deezerAlbum(id: number) {
    return this.deezerGet<IDeezerAlbum & { error?: unknown }>(`/album/${id}`).then((row) => (row.error ? null : row));
  }

  private async deezerGet<T>(pathname: string): Promise<T> {
    const res = await fetch(`${DEEZER}${pathname}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Deezer HTTP ${res.status}`);
    return res.json() as Promise<T>;
  }
}
