/**
 * Stores a person can buy or rent movies and shows from. Movies Anywhere links the same set
 * (Amazon, Apple, Fandango at Home, Google, Microsoft, plus Xfinity and DirecTV) through private
 * retailer deals. Those deals are not a public API: Kage never asks for the store password and
 * never requests the store's video. Signing in here records the account on this server and imports
 * the titles the person lists; Watch opens the store, which plays its own copy.
 */

export interface ILibraryStore {
  id: string;
  name: string;
  short: string;
  watchUrl: string;
}

export interface IProviderDef {
  id: string;
  name: string;
  short: string;
  blurb: string;
  tint: string;
  ink: string;
  watchUrl: (title: string, year: number | null) => string;
}

const query = (title: string, year: number | null) => encodeURIComponent([title, year].filter(Boolean).join(' '));

export const PROVIDERS: IProviderDef[] = [
  {
    id: 'amazon',
    name: 'Amazon',
    short: 'AMZ',
    blurb: 'Purchases and rentals on Prime Video',
    tint: '#FF990026',
    ink: '#FF9900',
    watchUrl: (title, year) => `https://www.amazon.com/s?i=instant-video&k=${query(title, year)}`,
  },
  {
    id: 'xfinity',
    name: 'Xfinity',
    short: 'XFI',
    blurb: 'Movies and shows on Xfinity Stream',
    tint: '#F2632226',
    ink: '#F26322',
    watchUrl: (title, year) => `https://www.xfinity.com/stream/search?q=${query(title, year)}`,
  },
  {
    id: 'directv',
    name: 'DirecTV',
    short: 'DTV',
    blurb: 'Movies and shows on DirecTV',
    tint: '#00A3E026',
    ink: '#7EC8E3',
    watchUrl: (title, year) => `https://www.directv.com/search?q=${query(title, year)}`,
  },
  {
    id: 'apple',
    name: 'Apple TV',
    short: 'APL',
    blurb: 'Purchases in the Apple TV app',
    tint: '#F2F0EB22',
    ink: '#F2F0EB',
    watchUrl: (title, year) => `https://tv.apple.com/us/search?term=${query(title, year)}`,
  },
  {
    id: 'fandango',
    name: 'Fandango at Home',
    short: 'FND',
    blurb: 'Purchases on Fandango at Home',
    tint: '#FF730026',
    ink: '#FF8A33',
    watchUrl: (title, year) => `https://athome.fandango.com/content/search?searchString=${query(title, year)}`,
  },
  {
    id: 'google',
    name: 'Google TV',
    short: 'GGL',
    blurb: 'Purchases on Google TV and YouTube',
    tint: '#4285F426',
    ink: '#8AB4F8',
    watchUrl: (title, year) => `https://tv.google.com/search?q=${query(title, year)}`,
  },
  {
    id: 'microsoft',
    name: 'Microsoft',
    short: 'MS',
    blurb: 'Purchases in the Microsoft Store',
    tint: '#00A4EF26',
    ink: '#4CC2FF',
    watchUrl: (title, year) => `https://www.microsoft.com/en-us/search/shop/movies?q=${query(title, year)}`,
  },
];

export const providerById = (id: string) => PROVIDERS.find((row) => row.id === id.toLowerCase()) || null;

/** A store link we generated. Anything else (a tampered row) is dropped before it reaches the page. */
export const httpsUrl = (value: unknown) => (
  typeof value === 'string' && /^https:\/\//i.test(value) ? value : ''
);

export const libraryStoreFrom = (providerId: unknown, watchUrl: unknown): ILibraryStore | null => {
  if (typeof providerId !== 'string') return null;
  const def = providerById(providerId);
  const url = httpsUrl(watchUrl);
  if (!def || !url) return null;
  return { id: def.id, name: def.name, short: def.short, watchUrl: url };
};
