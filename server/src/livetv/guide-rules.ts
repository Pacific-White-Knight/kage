/**
 * Guide clean-up: free services' guides are inconsistent (Plex never sends episode names, Pluto
 * repeats the channel name as the title, news and music channels repeat the same half hour all
 * day). These rules give every program one line to show (`headline`) and an optional muted one
 * (`secondary`) that only says something the headline doesn't, and merge back-to-back repeats.
 *
 * Applied when a guide is refreshed and stored with the programs; the raw fields are kept, so a
 * change here (with GUIDE_RULES_VERSION bumped) is re-applied to the stored guide at startup.
 */

/** Bump when the rules change: the stored guide is tidied again at the next startup. */
export const GUIDE_RULES_VERSION = 2;

export interface IGuideRaw {
  start: number;
  stop: number;
  title: string;
  subtitle: string | null;
  desc: string | null;
  category: string | null;
  image: string | null;
  episode: string | null;
}

export interface IGuideTidy extends IGuideRaw {
  /** The one line a guide cell shows: the most specific name there is. */
  headline: string;
  /** Episode code and / or name when the headline is the series; null when it would repeat it. */
  secondary: string | null;
  /** Nothing to tell: the channel's name, or a bare "Episode 198". Shown dimmed. */
  muted: boolean;
}

/** Trims, turns runs of dashes ("-----", " -- ") into one "–", and collapses spaces. */
export const textClean = (text: string | null | undefined) => (text ?? '')
  .replace(/\s*-{2,}\s*/g, ' – ')
  .replace(/\s+/g, ' ')
  .trim();

/** For comparing: letters and digits only (any script), no case or accents. */
export const textKey = (text: string | null | undefined) => (text ?? '')
  .normalize('NFKD')
  .replace(/\p{M}/gu, '')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, '');

/** "Pluto TV Westerns" → "westerns", "Teen Wolf by MGM" → "teenwolf", "American Pickers Channel" → "americanpickers". */
const channelCoreKey = (name: string) => textKey(name
  .replace(/\b(pluto tv|pluto|plex|channel|tv)\b/gi, ' ')
  .replace(/\bby \S+$/i, ' '));

/** Contained-in matches only count for names at least this long ("News" isn't "CBC News"). */
const CONTAINS_MIN = 5;

/**
 * The text names the channel itself: the same, part of the channel's name ("Global News" on Global
 * News Toronto), or the whole name and more ("Unsolved Mysteries with Robert Stack" on Unsolved
 * Mysteries). Not a title that merely shares a word with a themed channel ("Country Roads
 * Christmas" on Pluto TV Christmas).
 */
export const sameAsChannel = (text: string, channelName: string) => {
  const key = textKey(text);
  if (!key) return false;
  const channel = textKey(channelName);
  const core = channelCoreKey(channelName);
  if (key === channel || (core && key === core)) return true;
  if (key.length >= CONTAINS_MIN && channel.includes(key)) return true;
  return channel.length >= CONTAINS_MIN && key.includes(channel);
};

/** "Episode 13", "Ep. 5", "Part 2", "#12": a number, not a name. */
const genericEpisode = (text: string) => /^(episode|ep|part|pt)?\d+$/.test(textKey(text));

/** "S09E004" / "S9 E4" → "S9E4"; anything else as it came. */
export const episodeCode = (raw: string | null | undefined) => {
  const text = textClean(raw);
  const match = /^S\s*(\d+)\s*E\s*(\d+)$/i.exec(text);
  if (match) return `S${Number(match[1])}E${Number(match[2])}`;
  const only = /^E\s*(\d+)$/i.exec(text);
  return only ? `E${Number(only[1])}` : text;
};

/** "S1E3 · Name", or whichever of the two there is. */
const joined = (...parts: string[]) => parts.filter(Boolean).join(' · ') || null;

/** Separators left at the edge after a cut ("South Park:" → "South Park"). */
const edgeTrim = (text: string) => text.replace(/^[\s:·|–-]+|[\s:·|–-]+$/g, '').trim();

/**
 * One channel's programs (any order) → tidied, in start order, with back-to-back repeats merged
 * (the first of a run stands for it). `channelName` decides which titles only repeat the channel.
 */
export const guideTidy = (channelName: string, programs: IGuideRaw[]): IGuideTidy[] => {
  const sorted = programs.slice().sort((a, b) => a.start - b.start);

  // "Property Brothers - Javier & Carolyn": a "series - episode" title, when the part before the
  // dash names the channel or starts several of its titles (so a film called "Gone - Baby" stays).
  const prefixes = new Map<string, number>();
  for (const program of sorted) {
    const cut = textClean(program.title).indexOf(' - ');
    if (cut > 0) {
      const key = textKey(textClean(program.title).slice(0, cut));
      prefixes.set(key, (prefixes.get(key) ?? 0) + 1);
    }
  }

  const tidied = sorted.map((program): IGuideTidy => {
    let series = textClean(program.title);
    let name = textClean(program.subtitle);
    const code = episodeCode(program.episode);

    const cut = series.indexOf(' - ');
    if (cut > 0 && !name) {
      const head = series.slice(0, cut);
      if (sameAsChannel(head, channelName) || (prefixes.get(textKey(head)) ?? 0) >= 3) {
        name = series.slice(cut + 3).trim();
        series = head;
      }
    }
    if (name && (textKey(name) === textKey(series) || textKey(name) === textKey(channelName))) name = '';
    // The episode name repeated inside the title ("South Park: Pandémie 2 - La Terreur" +
    // "Pandémie 2 - La Terreur"), or the title inside the episode name ("Survivor: Day 1").
    if (name && series.length > name.length && series.toLowerCase().endsWith(name.toLowerCase())) {
      series = edgeTrim(series.slice(0, series.length - name.length)) || series;
    }
    if (name && series && name.length > series.length && name.toLowerCase().startsWith(series.toLowerCase())) {
      name = edgeTrim(name.slice(series.length)) || name;
      if (!textKey(name)) name = '';
    }

    let shownCode = code;
    if (name && genericEpisode(name)) {
      // "Episode 16": the code says it (or becomes it).
      if (!shownCode) shownCode = `E${textKey(name).replace(/\D/g, '')}`;
      name = '';
    }
    // The raw fields stay as the guide sent them (the rules run again on them when they change).
    const base = { ...program, desc: textKey(program.desc) && textKey(program.desc) !== textKey(series) ? program.desc : null };

    if (!series) return { ...base, headline: name || channelName, secondary: name ? shownCode || null : null, muted: !name };
    if (genericEpisode(series)) return { ...base, headline: series, secondary: name || null, muted: !name };
    if (!sameAsChannel(series, channelName)) return { ...base, headline: series, secondary: joined(shownCode, name), muted: false };
    // The title only names the channel: the episode is the news.
    if (name) return { ...base, headline: name, secondary: shownCode || null, muted: false };
    if (shownCode) return { ...base, headline: series, secondary: shownCode, muted: false };
    return { ...base, headline: series, secondary: null, muted: true };
  });

  // Back-to-back programs with nothing to tell them apart become one block.
  const merged: IGuideTidy[] = [];
  for (const program of tidied) {
    const last = merged[merged.length - 1];
    if (last && program.start - last.stop <= 60_000 && program.start >= last.start
      && textKey(last.headline) === textKey(program.headline) && textKey(last.secondary) === textKey(program.secondary)) {
      last.stop = Math.max(last.stop, program.stop);
      last.desc ??= program.desc;
      last.image ??= program.image;
      last.category ??= program.category;
      continue;
    }
    merged.push({ ...program });
  }
  return merged;
};
