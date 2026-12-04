/**
 * Free ad-supported services with a ready guide. i.mjh.nz publishes each service's XMLTV guide by
 * region, and jmp2.uk turns a guide channel id into that service's own stream (checked
 * 2026-12-02: Pluto TV and Plex play; Samsung TV Plus and Roku answer 404, so they're left out).
 * The channels a service streams depend on the country of the server's internet address.
 */
export interface ILiveTvPresetDef {
  id: string;
  name: string;
  regions: Array<{ id: string; label: string }>;
  guideUrl: (region: string) => string;
  streamTemplate: string;
}

const REGION_LABEL: Record<string, string> = {
  ar: 'Argentina', au: 'Australia', br: 'Brazil', ca: 'Canada', cl: 'Chile', de: 'Germany', dk: 'Denmark',
  es: 'Spain', fr: 'France', gb: 'United Kingdom', it: 'Italy', mx: 'Mexico', no: 'Norway', nz: 'New Zealand',
  se: 'Sweden', us: 'United States',
};

const regions = (ids: string[]) => ids.map((id) => ({ id, label: REGION_LABEL[id] || id.toUpperCase() }));

export const LIVE_TV_PRESETS: ILiveTvPresetDef[] = [
  {
    id: 'pluto',
    name: 'Pluto TV',
    regions: regions(['ca', 'us', 'gb', 'au', 'de', 'fr', 'es', 'it', 'mx', 'br', 'ar', 'cl', 'dk', 'no', 'se']),
    guideUrl: (region) => `https://i.mjh.nz/PlutoTV/${region}.xml.gz`,
    streamTemplate: 'https://jmp2.uk/plu-{id}.m3u8',
  },
  {
    id: 'plex',
    name: 'Plex',
    regions: regions(['ca', 'us', 'gb', 'au', 'nz', 'fr', 'es', 'mx']),
    guideUrl: (region) => `https://i.mjh.nz/Plex/${region}.xml.gz`,
    streamTemplate: 'https://jmp2.uk/plex-{id}.m3u8',
  },
];
