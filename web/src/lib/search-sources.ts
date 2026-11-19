import { useEffect, useState } from 'react';
import { getJson, putJson } from '../api';
import { ISearchSource } from '../types';

/**
 * Search words for a title, the way release names spell it: accents and apostrophes dropped,
 * "&" as "and", other punctuation as spaces, lower case ("Schindler's List" → schindlers list).
 */
export const searchWords = (title: string) => title
  .normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/['’`]/g, '')
  .replace(/&/g, ' and ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()
  .toLowerCase();

/** The site's search address with {title} / {year} filled in (spaces as +). */
export const searchSourceUrl = (template: string, title: string, year?: number | null) => {
  const words = searchWords(title).split(' ').filter(Boolean).map(encodeURIComponent).join('+');
  return template
    .replace(/\{title\}/g, words)
    .replace(/\{year\}/g, year ? String(year) : '')
    // An empty {year} leaves a stray "+" (e.g. "{title}+{year}").
    .replace(/\+{2,}/g, '+')
    .replace(/\+(?=[&#]|$)/g, '');
};

/** A valid template: http(s) with {title} in it (what the server keeps). */
export const searchTemplateError = (template: string): string => {
  const value = template.trim();
  if (!value) return 'Add the site’s search address.';
  if (!value.includes('{title}')) return 'Put {title} where the search words go.';
  try {
    const url = new URL(value.replace(/\{(title|year)\}/g, 'x'));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Use an http:// or https:// address.';
  } catch {
    return 'That isn’t a web address.';
  }
  return '';
};

/**
 * In the browser: a new tab. In the desktop app: the system's default browser (its main process
 * sends every outside window.open there).
 */
export const searchOpen = (url: string) => {
  window.open(url, '_blank', 'noopener,noreferrer');
};

// One request for every detail page this session; Settings replaces it when the list is saved.
let cached: Promise<ISearchSource[]> | null = null;
const listeners = new Set<(rows: ISearchSource[]) => void>();

const sourcesLoad = () => {
  if (!cached) {
    cached = getJson<ISearchSource[]>('/api/downloads/search-sources').catch(() => {
      cached = null;
      return [];
    });
  }
  return cached;
};

export const searchSourcesSave = async (rows: ISearchSource[]) => {
  const next = await putJson<ISearchSource[]>('/api/downloads/search-sources', { sources: rows });
  cached = Promise.resolve(next);
  for (const cb of listeners) cb(next);
  return next;
};

/** The saved search sites (null while loading). Admins only: the endpoint is admin-guarded. */
export const useSearchSources = (enabled = true): ISearchSource[] | null => {
  const [rows, setRows] = useState<ISearchSource[] | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    void sourcesLoad().then((next) => { if (live) setRows(next); });
    const cb = (next: ISearchSource[]) => setRows(next);
    listeners.add(cb);
    return () => { live = false; listeners.delete(cb); };
  }, [enabled]);
  return rows;
};
