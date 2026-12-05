/** Text formatting shared by the screens. */

/** 95 → "1 hr 35 min", 40 → "40 min" (minutes in). */
export const minutes = (m: number | null | undefined) => {
  if (!m || m <= 0) return '';
  const h = Math.floor(m / 60);
  const rest = Math.round(m % 60);
  return h ? `${h} hr${rest ? ` ${rest} min` : ''}` : `${rest} min`;
};

/** Seconds → "1:02:03" / "4:05". */
export const clock = (seconds: number | null | undefined) => {
  const t = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};

/** Seconds left → "1 hr 12 min left". */
export const leftText = (positionSeconds: number, durationSeconds: number) => {
  const left = Math.max(0, durationSeconds - positionSeconds);
  return left >= 60 ? `${minutes(Math.round(left / 60))} left` : '';
};

/** Epoch ms → "9:30 PM" (ampm false: "9:30"). */
export const timeOfDay = (ms: number, ampm = true) => {
  const d = new Date(ms);
  const h = d.getHours();
  const text = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
  return ampm ? `${text} ${h < 12 ? 'AM' : 'PM'}` : text;
};

/** "Tonight", "Tomorrow", "Yesterday", or a weekday / date. */
export const dayLabel = (ms: number) => {
  const d = new Date(ms);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(d) - start(today)) / 86_400_000);
  if (days === 0) return d.getHours() >= 17 ? 'Tonight' : 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (Math.abs(days) < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/** Bytes → "1.2 TB" / "640 GB". */
export const bytes = (n: number | null | undefined) => {
  if (!n || n <= 0) return '0 GB';
  const tb = n / 1e12;
  return tb >= 1 ? `${tb.toFixed(2)} TB` : `${Math.round(n / 1e9)} GB`;
};

/** Initials for a round avatar ("Michael Jackson" → "MJ"). */
export const initials = (name: string) => name
  .replace(/[^\p{L}\p{N} ]/gu, '')
  .split(' ')
  .filter(Boolean)
  .slice(0, 2)
  .map((w) => w[0])
  .join('')
  .toUpperCase() || '♪';

/** "S1 E2". */
export const epCode = (season: number | null | undefined, episode: number | null | undefined) => (
  season != null && episode != null ? `S${season} E${episode}` : ''
);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Line under a "More like this" poster: the year, then why it was picked when that says more than "Recommended". */
export const similarSub = (x: { year?: number | null; reason?: string | null }) =>
  [x.year ? String(x.year) : '', x.reason && x.reason !== 'Recommended' ? x.reason : ''].filter(Boolean).join(' · ');
