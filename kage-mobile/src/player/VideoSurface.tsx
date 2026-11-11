import { KagePlayerNativeView } from '@modules/kage-player';

import type { IVideoSurfaceProps } from './types';

/** Android: Media3 ExoPlayer (modules/kage-player) with its built-in controls. */
export const VideoSurface = ({ ref, source, paused, style, onStatus, onProgress, onTracks, onError }: IVideoSurfaceProps) => (
  <KagePlayerNativeView
    ref={ref}
    style={style}
    source={source}
    paused={paused}
    onPlaybackState={(e) => onStatus?.(e.nativeEvent.state, e.nativeEvent.isPlaying)}
    onProgress={(e) => onProgress?.(e.nativeEvent)}
    onTracks={(e) => onTracks?.(e.nativeEvent.tracks)}
    onPlaybackError={(e) => onError?.(e.nativeEvent.message, e.nativeEvent.code)}
  />
);
