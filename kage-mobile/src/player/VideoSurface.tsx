import { KagePlayerNativeView } from '@modules/kage-player';

import type { IVideoSurfaceProps } from './types';

/** Android: Media3 ExoPlayer (modules/kage-player). Picture and subtitles only; no controls. */
export const VideoSurface = ({
  ref, source, paused, speed = 1, subtitleLift = 0, style, onStatus, onProgress, onTracks, onError, onFirstFrame,
}: IVideoSurfaceProps) => (
  <KagePlayerNativeView
    ref={ref}
    style={style}
    source={source}
    paused={paused}
    speed={speed}
    subtitleLift={subtitleLift}
    onPlaybackState={(e) => onStatus?.(e.nativeEvent.state, e.nativeEvent.isPlaying, Boolean(e.nativeEvent.systemPaused))}
    onProgress={(e) => onProgress?.(e.nativeEvent)}
    onTracks={(e) => onTracks?.(e.nativeEvent.tracks)}
    onPlaybackError={(e) => onError?.(e.nativeEvent.message, e.nativeEvent.code, e.nativeEvent.httpStatus || undefined)}
    onFirstFrame={() => onFirstFrame?.()}
  />
);
