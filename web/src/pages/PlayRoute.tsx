import { useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useVideoDock } from '../store/video-dock';

/**
 * /play/:fileId: opens the player full screen (it's drawn by the app shell: VideoPlayerHost).
 * Leaving the route any other way than minimising (Back, a link) stops playback, as the player
 * page always did.
 */
export const PlayRoute = () => {
  const { fileId } = useParams();
  const [params] = useSearchParams();
  const start = Math.max(0, Number(params.get('start')) || 0);

  useEffect(() => {
    if (fileId) useVideoDock.getState().open(fileId, start);
  }, [fileId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => {
    // After the route change settles (React's dev double mount also lands here): still full
    // screen and no longer on /play means the user left the player, not minimised it.
    window.setTimeout(() => {
      const dock = useVideoDock.getState();
      if (dock.fileId && dock.mode === 'full' && !window.location.pathname.startsWith('/play/')) dock.close();
    }, 0);
  }, []);

  return null;
};
