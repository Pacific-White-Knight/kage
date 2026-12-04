import type { ILiveTvChannel } from '@media-ninja/shared';
import { useState } from 'react';
import { api } from '../app/session';

/** "Pluto TV Action Movies" → "PTAM" (short), for channels without a logo. */
const abbr = (name: string) => {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(' ').filter(Boolean);
  return (words.length > 1 ? words.map((w) => w[0]).join('') : name).slice(0, 4).toUpperCase();
};

/** A channel's logo on its tile (light tile for dark logos, as the server marks them), or its initials. */
export const ChannelTile = ({ channel, width, height, radius = 10, fontSize = 22 }: { channel: Pick<ILiveTvChannel, 'name' | 'logo' | 'logoDark'>; width: number; height: number; radius?: number; fontSize?: number }) => {
  const [failed, setFailed] = useState(false);
  const logo = channel.logo && !failed ? api.absolute(channel.logo) : null;
  return (
    <div style={{ width, height, borderRadius: radius, background: logo && channel.logoDark ? '#D6D3CC' : '#1C1C21', outline: '1px solid #ffffff0f', outlineOffset: -1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: `${Math.round(height * 0.13)}px ${Math.round(width * 0.08)}px`, overflow: 'hidden', flexShrink: 0 }}>
      {logo ? (
        <img src={logo} alt={channel.name} onError={() => setFailed(true)} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
      ) : (
        <span className="display" style={{ fontSize, color: 'var(--tx3)', letterSpacing: '0.02em' }}>{abbr(channel.name)}</span>
      )}
    </div>
  );
};
