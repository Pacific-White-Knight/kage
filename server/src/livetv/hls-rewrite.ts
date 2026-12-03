/**
 * Points every address in an HLS playlist (segments, variant playlists, and the URI="…" of keys,
 * maps and alternate audio / subtitles) at the server's relay, resolved against the playlist's
 * own address first.
 */
export const hlsRewrite = (text: string, baseUrl: string, relay: (absolute: string) => string) => {
  const resolve = (ref: string) => {
    try {
      return relay(new URL(ref, baseUrl).toString());
    } catch {
      return ref;
    }
  };
  return text.split(/\r?\n/).map((raw) => {
    const line = raw.trim();
    if (!line) return raw;
    if (line.startsWith('#')) {
      return line.includes('URI="') ? line.replace(/URI="([^"]+)"/g, (_, ref: string) => `URI="${resolve(ref)}"`) : raw;
    }
    return resolve(line);
  }).join('\n');
};

/** By what the server answered: an HLS playlist (rewrite it) or media bytes (pass them through). */
export const hlsLooksLikePlaylist = (contentType: string, url: string) => {
  if (/mpegurl/i.test(contentType)) return true;
  if (/^(video|audio|image)\//i.test(contentType)) return false;
  try {
    return /\.m3u8?$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
};
