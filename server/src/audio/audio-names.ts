/**
 * Names for spoken-audio collections (audiobooks, old-time radio, comedy albums), taken from
 * folder and file names only: their tags are too unreliable ("Poirot" as the album of Death on
 * the Nile, one title for all 100 parts of a book).
 */

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Natural order ("Part 2" before "Part 10"). */
export const naturalCompare = (a: string, b: string) => collator.compare(a, b);

const spaces = (text: string) => text.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

/** Lowercase letters and digits only, for comparing names that differ in punctuation. */
export const nameKey = (text: string) => text.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

export interface ICollectionName {
  title: string;
  /** "Kevin Hart - I Can't Make This Up" → Kevin Hart. */
  author: string | null;
  /** "1982 - Carlin at Carnegie Hall" → 1982. */
  year: number | null;
}

/** A collection's folder name: "Author - Title" and "1982 - Title" are split. */
export const collectionNameParse = (folderName: string): ICollectionName => {
  const name = spaces(folderName);
  const split = /^(.+?)\s+-\s+(.+)$/.exec(name);
  if (split) {
    const [, left, right] = split;
    if (/^(19|20)\d\d$/.test(left)) return { title: right, author: null, year: Number(left) };
    // A person's name is a few words; longer left parts are part of the title.
    if (left.split(' ').length <= 4 && !/\d/.test(left)) return { title: right, author: left, year: null };
  }
  return { title: name, author: null, year: null };
};

export interface IPartName {
  title: string;
  /** YYYY-MM-DD, from "49.06.10", "44-12-24", "500106" or "1949-06-10" in the name. */
  airDate: string | null;
  /** "(002)" after a date, "500106 001", "Program #50". */
  episodeNumber: number | null;
  /** The number a bare "01" / "Part01" / "1of5" name had (titles are "Part N" then). */
  partNumber: number | null;
}

const dateOf = (year: number, month: number, day: number): string | null => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

/** Two-digit years are old-time radio broadcasts: 19xx. */
const fullYear = (yy: string) => (yy.length === 4 ? Number(yy) : 1900 + Number(yy));

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes `name` from the start of `text`, ignoring case, punctuation and spacing differences. */
const prefixStrip = (text: string, name: string): string => {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (!words.length) return text;
  const re = new RegExp(`^${words.map(escapeRe).join('[^A-Za-z0-9]*')}(?![A-Za-z])`, 'i');
  const m = re.exec(text);
  if (!m) return text;
  return text.slice(m[0].length).replace(/^[\s\-–—:,.]+/, '');
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};

/**
 * One file's part name. `collectionNames`: the folder name and the collection title (a name that
 * repeats them, like "Trejo-Part01" in "Trejo", only keeps what follows).
 */
export const partNameParse = (baseName: string, collectionNames: string[]): IPartName => {
  let text = spaces(baseName);
  let airDate: string | null = null;
  let episodeNumber: number | null = null;
  let partNumber: number | null = null;

  // "00 - 00 - ", "121 - ": numbers left by a tagging tool, not the order.
  while (/^\d{1,3}\s+-\s+/.test(text)) text = text.replace(/^\d{1,3}\s+-\s+/, '');

  // "Program #50 It's Dismal To Die (1)"
  const program = /^(?:program|show|episode|ep)\.?\s*#?\s*(\d+)\s*[-:]?\s*/i.exec(text);
  if (program) {
    episodeNumber = Number(program[1]);
    text = text.slice(program[0].length);
  }

  for (const name of collectionNames) {
    const stripped = prefixStrip(text, name);
    if (stripped !== text) {
      text = stripped;
      break;
    }
  }

  // Air dates: "49.06.10 (002) Title", "44-12-24 Title", "1949-06-10 Title", "500106 001 Title".
  const dotted = /^((?:19|20)?\d\d)[.-](\d\d)[.-](\d\d)\b\s*/.exec(text);
  const packed = /^(\d\d)(\d\d)(\d\d)\s+(\d{1,4})\s+/.exec(text);
  if (dotted) {
    const date = dateOf(fullYear(dotted[1]), Number(dotted[2]), Number(dotted[3]));
    if (date) {
      airDate = date;
      text = text.slice(dotted[0].length);
    }
  } else if (packed) {
    const date = dateOf(fullYear(packed[1]), Number(packed[2]), Number(packed[3]));
    if (date) {
      airDate = date;
      episodeNumber = Number(packed[4]);
      text = text.slice(packed[0].length);
    }
  }
  if (airDate) {
    const ep = /^\((\d{1,4})\)\s*/.exec(text);
    if (ep) {
      episodeNumber = Number(ep[1]);
      text = text.slice(ep[0].length);
    }
    // "44-12-24 Life of Riley": the show's name again after the date.
    for (const name of collectionNames) {
      const stripped = prefixStrip(text, name);
      if (stripped !== text) {
        text = stripped;
        break;
      }
    }
  }

  // "01 Eddie Murphy (delirious)": a track number before a title.
  text = text.replace(/^\d{1,3}(?:\s*[.)]\s*|\s+)(?=[A-Za-z])/, '');

  // What's left is only a part number: "01", "Part01", "1of5", "[5of5]", "(2)", "pt.1".
  const part = /^[[(]?\s*(?:part|pt\.?|chapter|disc|cd)?\s*(\d{1,4})\s*(?:of\s*(\d{1,4}))?\s*[\])]?$/i.exec(text);
  if (part) {
    partNumber = Number(part[1]);
    text = part[2] ? `Part ${partNumber} of ${Number(part[2])}` : `Part ${partNumber}`;
  } else {
    // "Nemesis 4of5", "Hercule Poirot's Christmas 1" after a different prefix: keep, but tidy "4of5".
    text = text.replace(/(\d)of(\d)/gi, '$1 of $2');
  }

  if (!text && airDate) text = dateLabel(airDate);
  return { title: text, airDate, episodeNumber, partNumber };
};

export interface IPartEntry {
  /** The file's name without its extension. */
  baseName: string;
  parsed: IPartName;
}

/** "007 - Opening Credits" → 7: the number partNameParse strips from the title. */
const leadingNumber = (baseName: string): number | null => {
  const m = /^(\d{1,4})\s+-\s+/.exec(spaces(baseName));
  return m ? Number(m[1]) : null;
};

/**
 * Orders a folder's parts (air date, then episode number, then title, then file name, each in
 * natural order) and gives repeated or empty titles a "Part N" name. A folder whose files all start
 * with a different "NNN - " number (chapters split from an M4B: "Opening Credits", "Prologue")
 * keeps that order instead; numbers that repeat ("00 - 00 - ") are a tagging tool's and ignored.
 */
export const partsOrder = <T extends IPartEntry>(entries: T[], collectionTitle: string): Array<T & { title: string }> => {
  const numbers = entries.map((entry) => leadingNumber(entry.baseName));
  const numbered = entries.length > 1 && numbers.every((n) => n != null) && new Set(numbers).size === numbers.length;
  const numberOf = new Map(entries.map((entry, index) => [entry, numbers[index] as number]));
  const sorted = [...entries].sort((a, b) => {
    if (numbered) return numberOf.get(a)! - numberOf.get(b)!;
    const pa = a.parsed;
    const pb = b.parsed;
    if (pa.airDate && pb.airDate && pa.airDate !== pb.airDate) return pa.airDate < pb.airDate ? -1 : 1;
    if (pa.episodeNumber != null && pb.episodeNumber != null && pa.episodeNumber !== pb.episodeNumber) {
      return pa.episodeNumber - pb.episodeNumber;
    }
    return naturalCompare(pa.title, pb.title) || naturalCompare(a.baseName, b.baseName);
  });
  const counts = new Map<string, number>();
  for (const entry of sorted) {
    const key = nameKey(entry.parsed.title);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return sorted.map((entry, index) => {
    const key = nameKey(entry.parsed.title);
    if (key && (counts.get(key) || 0) === 1) return { ...entry, title: entry.parsed.title };
    // Empty or repeated ("So, Anyway... (Unabridged)" 16 times): numbered, or the collection's
    // own name when it's a single file.
    return { ...entry, title: sorted.length === 1 ? collectionTitle : `Part ${index + 1}` };
  });
};
