import type { IDeviceVideoCaps } from '@media-ninja/shared';
import { KageNative } from '@modules/kage-player';
import * as SecureStore from 'expo-secure-store';

/**
 * What this device decodes, sent with every playback request: the server plays the original when
 * the device decodes its video, and converts it (HLS) when it doesn't.
 *
 * Decoders can claim more than they do: a Fire tablet's MediaTek MPEG-4 decoder lists MPEG-4 but
 * refuses DivX / XviD at the first frame. A codec that fails in playback is remembered here and
 * left out from then on, so those files go straight to the server's conversion next time.
 */
const FAILED_KEY = 'mn-failed-video-codecs';

let native: Promise<IDeviceVideoCaps | null> | null = null;
let failed: Promise<Set<string>> | null = null;

const failedLoad = () => {
  failed ??= SecureStore.getItemAsync(FAILED_KEY)
    .then((raw) => new Set<string>(raw ? (JSON.parse(raw) as string[]) : []))
    .catch(() => new Set<string>());
  return failed;
};

/** null without the native module (then the server always sends the original). */
export const deviceVideoCaps = async (): Promise<IDeviceVideoCaps | null> => {
  native ??= KageNative.videoCapabilities();
  const [caps, broken] = await Promise.all([native, failedLoad()]);
  if (!caps) return null;
  return { decoders: caps.decoders.filter((decoder) => !broken.has(decoder.codec)), hdr: caps.hdr };
};

/** `codec`: the file's videoCodec (ffprobe name). Playing that codec failed on this device. */
export const deviceCodecFailed = async (codec: string) => {
  const broken = await failedLoad();
  const name = codec.toLowerCase();
  if (broken.has(name)) return;
  broken.add(name);
  await SecureStore.setItemAsync(FAILED_KEY, JSON.stringify([...broken])).catch(() => {});
};
