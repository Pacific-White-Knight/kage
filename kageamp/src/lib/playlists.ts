import { IMusicPlaylist } from '@media-ninja/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { useLibrary } from '@/lib/data';
import { keys } from '@/lib/library';
import { useApi } from '@/lib/session';
import { useUi } from '@/lib/ui';
import { AudioEngine } from '@modules/audio-engine';

const NEEDS_SERVER = 'Needs a connection to your server';

/**
 * The user's playlists with their track ids, for "Add to playlist" ticks. Always from the server:
 * editing needs it anyway, and the copy doesn't keep ids per list in its list query.
 */
export const useEditablePlaylists = () => {
  const api = useApi();
  const { offline } = useLibrary();
  return useQuery({
    queryKey: keys.playlists,
    queryFn: () => api.playlists(),
    enabled: !offline,
    staleTime: 30_000,
  });
};

/**
 * Create / add to / remove from / delete playlists. Every edit goes to the server first; its
 * answer is then written into the phone's library copy (and the caches), so lists, pages and
 * downloads change straight away instead of at the next sync. Each returns null on failure
 * (after a toast saying why).
 */
export const usePlaylistEdit = () => {
  const api = useApi();
  const client = useQueryClient();
  const { offline } = useLibrary();
  const { flash } = useUi();

  /** Put the server's answer everywhere the app reads playlists from. */
  const mirror = useCallback(async (list: IMusicPlaylist) => {
    await AudioEngine.libPlaylistPut(list.id, list.name, list.description, list.trackIds ?? []).catch(() => {});
    // In place (not re-sorted), so rows don't jump under your finger in the Add sheet.
    client.setQueryData<IMusicPlaylist[]>(keys.playlists, (before) => {
      if (!before) return before;
      if (before.some((p) => p.id === list.id)) return before.map((p) => (p.id === list.id ? list : p));
      const [liked, ...rest] = before;
      return liked?.kind === 'liked' ? [liked, list, ...rest] : [list, ...before];
    });
    void client.invalidateQueries({ queryKey: ['lib', 'playlists'] });
    void client.invalidateQueries({ queryKey: ['lib', 'playlist', list.id] });
  }, [client]);

  const guard = useCallback(() => {
    if (!offline) return true;
    flash(NEEDS_SERVER);
    return false;
  }, [offline, flash]);

  const run = useCallback(async <T,>(work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch {
      flash('Couldn’t reach your server');
      return null;
    }
  }, [flash]);

  const create = useCallback(async (name: string, trackIds: string[] = []) => {
    if (!guard()) return null;
    return run(async () => {
      const list = await api.playlistCreate({ name, trackIds });
      await mirror({ ...list, trackIds: list.trackIds ?? list.tracks.map((t) => t.id) });
      return list;
    });
  }, [api, guard, run, mirror]);

  /** Returns the updated list and how many tracks were new to it. */
  const add = useCallback(async (list: IMusicPlaylist, trackIds: string[]) => {
    if (!guard()) return null;
    return run(async () => {
      const next = await api.playlistAddTracks(list.id, trackIds);
      await mirror(next);
      return { list: next, added: Math.max(0, next.trackCount - list.trackCount) };
    });
  }, [api, guard, run, mirror]);

  const remove = useCallback(async (list: IMusicPlaylist, trackIds: string[]) => {
    if (!guard()) return null;
    return run(async () => {
      const next = await api.playlistRemoveTracks(list.id, trackIds);
      await mirror(next);
      return next;
    });
  }, [api, guard, run, mirror]);

  const destroy = useCallback(async (list: IMusicPlaylist) => {
    if (!guard()) return null;
    return run(async () => {
      await api.playlistDelete(list.id);
      await AudioEngine.libPlaylistDelete(list.id).catch(() => {});
      client.setQueryData<IMusicPlaylist[]>(keys.playlists, (before) => before?.filter((p) => p.id !== list.id));
      void client.invalidateQueries({ queryKey: ['lib', 'playlists'] });
      return true;
    });
  }, [api, guard, run, client]);

  return useMemo(() => ({ create, add, remove, destroy, guard }), [create, add, remove, destroy, guard]);
};
