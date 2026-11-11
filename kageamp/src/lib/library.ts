import { IMusicTrack } from '@media-ninja/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';

import { useLibrary } from '@/lib/data';
import { useApi } from '@/lib/session';
import { useUi } from '@/lib/ui';
import { AudioEngine } from '@modules/audio-engine';

/** Query keys shared by screens, so likes and plays refresh every list that shows them. */
export const keys = {
  home: ['music', 'home'] as const,
  album: (id: string) => ['album', id] as const,
  artist: (id: string) => ['music', 'artist', id] as const,
  playlist: (id: string) => ['music', 'playlist', id] as const,
  playlists: ['music', 'playlists'] as const,
  likes: ['music', 'likes'] as const,
  genres: ['music', 'genres'] as const,
  search: (q: string) => ['music', 'search', q] as const,
};

/** Liked track ids (hearts everywhere) + toggling with an optimistic update. */
export const useLikes = () => {
  const api = useApi();
  const client = useQueryClient();
  const { flash } = useUi();
  const { ready } = useLibrary();
  // The library copy knows likes too (and works offline); the server before the first sync.
  const query = useQuery({
    queryKey: keys.likes,
    queryFn: async () => (ready ? { trackIds: await AudioEngine.libLikes() } : api.likes()),
    staleTime: 5 * 60_000,
  });
  const liked = useMemo(() => new Set(query.data?.trackIds ?? []), [query.data]);

  const mutation = useMutation({
    mutationFn: ({ trackId, on }: { trackId: string; on: boolean }) => api.likeSet(trackId, on),
    onMutate: async ({ trackId, on }) => {
      await client.cancelQueries({ queryKey: keys.likes });
      const before = client.getQueryData<{ trackIds: string[] }>(keys.likes);
      const ids = (before?.trackIds ?? []).filter((id) => id !== trackId);
      client.setQueryData(keys.likes, { trackIds: on ? [trackId, ...ids] : ids });
      return { before };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.before) client.setQueryData(keys.likes, ctx.before);
      flash('Couldn’t update Liked tracks');
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['lib', 'playlists'] });
      void client.invalidateQueries({ queryKey: ['lib', 'playlist', 'liked'] });
    },
  });

  const toggle = useCallback((track: Pick<IMusicTrack, 'id'>) => {
    const on = !liked.has(track.id);
    mutation.mutate({ trackId: track.id, on });
    // Keep the heart on the car screen / notification in step.
    void AudioEngine.setLiked(track.id, on).catch(() => {});
    flash(on ? 'Added to Liked tracks' : 'Removed from Liked tracks');
  }, [liked, mutation, flash]);

  return { liked, toggle };
};

/** Likes made from Android Auto or the notification: update the app's hearts and Liked tracks. */
export const useLikeSync = () => {
  const client = useQueryClient();
  useEffect(() => {
    const sub = AudioEngine.addListener('onLike', ({ trackId, liked }) => {
      client.setQueryData<{ trackIds: string[] }>(keys.likes, (before) => {
        const ids = (before?.trackIds ?? []).filter((id) => id !== trackId);
        return { trackIds: liked ? [trackId, ...ids] : ids };
      });
      void client.invalidateQueries({ queryKey: ['lib', 'playlists'] });
      void client.invalidateQueries({ queryKey: ['lib', 'playlist', 'liked'] });
    });
    return () => sub.remove();
  }, [client]);
};

/** Recently played changes as you listen: refresh Home when the track changes. */
export const useHomeRefresh = () => {
  const client = useQueryClient();
  return useCallback(() => { void client.invalidateQueries({ queryKey: keys.home }); }, [client]);
};
