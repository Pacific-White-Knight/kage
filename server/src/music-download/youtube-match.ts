/**
 * Picks the YouTube upload of one track from search results: the same song (title words), not a
 * live / cover / remix version, and the same length as Deezer's (within a few seconds), preferring
 * YouTube Music's "Artist - Topic" art tracks and the artist's or label's own channel.
 */

export interface IYouTubeResult {
  videoId: string;
  title: string;
  url: string;
  channel?: string | null;
  duration?: number | null;
}

export interface ITrackWanted {
  title: string;
  artist: string;
  albumArtist: string;
  /** Seconds; 0 = unknown. */
  duration: number;
}

const norm = (value: string) => value
  .toLowerCase()
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

/** Version notes that aren't part of the song's name: "(Remastered 2011)", "- From \"Dune\"". */
const titleCore = (title: string) => norm(title
  .replace(/\s*[([][^)\]]*\b(remaster(ed)?|version|edit|mono|stereo|from|feat\.?|ft\.?|bonus)\b[^)\]]*[)\]]/gi, '')
  .replace(/\s+-\s+(from|remaster(ed)?|.*version).*$/i, ''));

/** Uploads that are a different recording than the album track. */
const OTHER_VERSION = /\b(live|cover|remix|acoustic|unplugged|demo|a cappella|acapella|reaction|karaoke|instrumental|slowed|sped up|reverb|8d|nightcore|piano|tutorial|1 hour|10 hours|extended|loop|lyrics? video|fan made|ai)\b/;

export interface IYouTubePick {
  result: IYouTubeResult;
  score: number;
}

/** Best match, or null when nothing is clearly the same track. */
export const youtubePick = (results: IYouTubeResult[], want: ITrackWanted): IYouTubePick | null => youtubeRank(results, want)[0] || null;

/** Every upload that is clearly the same track, best first (the next one when the best won't download). */
export const youtubeRank = (results: IYouTubeResult[], want: ITrackWanted): IYouTubePick[] => {
  const words = titleCore(want.title).split(' ').filter((word) => word.length > 1 || /\d/.test(word));
  const wantedNorm = norm(want.title);
  const artists = [want.artist, want.albumArtist].map(norm).filter(Boolean);
  const picks: IYouTubePick[] = [];
  for (const result of results) {
    const title = norm(result.title);
    const channel = norm(result.channel || '');
    // The song's own words must be there (one may be missing from a long title).
    const missing = words.filter((word) => !title.split(' ').includes(word)).length;
    if (!words.length || missing > (words.length >= 5 ? 1 : 0)) continue;
    const otherVersion = title.match(OTHER_VERSION);
    if (otherVersion && !wantedNorm.includes(otherVersion[0])) continue;
    let score = 0;
    if (want.duration > 0 && result.duration) {
      const gap = Math.abs(result.duration - want.duration);
      if (gap > 10) continue;
      score += gap <= 2 ? 6 : gap <= 5 ? 4 : 1;
    }
    if (channel.endsWith(' topic')) score += 3;
    if (artists.some((artist) => artist && (channel.includes(artist) || title.includes(artist)))) score += 2;
    if (/\bofficial audio\b/.test(title)) score += 1;
    if (/\b(official (music )?video|music video)\b/.test(title)) score -= 1;
    if (score >= 4 && !picks.some((pick) => pick.result.videoId === result.videoId)) picks.push({ result, score });
  }
  return picks.sort((a, b) => b.score - a.score);
};

/**
 * A playlist track's own name, without what uploaders wrap around it:
 * "OST I Know What You Did Last Summer: 01. A Young Man On The Edge" → "A Young Man On The Edge",
 * "Chanda Dancy - The Pact | I Know What You Did Last Summer (…)" → "The Pact".
 */
export const youtubeTrackTitle = (raw: string, filmTitle: string, artists: string[] = []): string => {
  let title = raw.split(/\s+\|\s+/)[0].trim();
  title = title.replace(/^(?:ost|o\.s\.t\.?)\s*[:\-–]?\s*/i, '');
  // "<film> (1997) OST: …", "<film> - …"
  const film = norm(filmTitle);
  for (let cut = title.length; cut > 0; cut -= 1) {
    if (!/[:\-–]/.test(title[cut - 1] || '')) continue;
    const head = norm(title.slice(0, cut - 1).replace(/\b(?:ost|o\.s\.t|soundtrack|score|\(?(?:19|20)\d\d\)?)\b/gi, ''));
    if (head === film && title.slice(cut).trim()) { title = title.slice(cut).trim(); break; }
  }
  // "Artist - Title" from the artist's own uploads.
  for (const artist of artists.map(norm).filter(Boolean)) {
    const dash = title.match(/^(.+?)\s+[-–]\s+(.+)$/);
    if (dash && norm(dash[1]) === artist) title = dash[2];
  }
  title = title.replace(/^\d{1,3}\s*[.)\-–:]\s*/, '');
  // Upload labels: "[HD]", "(HQ)", "(Official Audio)".
  title = title.replace(/\s*[([](?:hd|hq|4k|1080p|720p|high quality|full hd|official (?:audio|video|music video)|audio)[)\]]/gi, '');
  return title.trim() || raw.trim();
};
