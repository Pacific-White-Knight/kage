import { ApiError, MusicRadioType } from '@media-ninja/shared';
import { useCallback } from 'react';

import { useLibrary } from '@/lib/data';
import { trackItem, usePlayer } from '@/lib/player';
import { useApi } from '@/lib/session';
import { useUi } from '@/lib/ui';

/** Mood chips on Home → server mood keys. */
export const MOODS: { key: string; label: string }[] = [
  { key: 'chill', label: 'Chill' },
  { key: 'focus', label: 'Focus' },
  { key: 'energetic', label: 'Energetic' },
  { key: 'late-night', label: 'Late night' },
  { key: 'melancholy', label: 'Melancholy' },
  { key: 'feel-good', label: 'Feel-good' },
];

/** Starts a server-built radio (track, album, artist, playlist, mix or mood). Needs the server. */
export const useRadio = () => {
  const api = useApi();
  const player = usePlayer();
  const { flash } = useUi();
  const { offline } = useLibrary();
  const { playTracks } = player;
  return useCallback(async (type: MusicRadioType, id: string) => {
    if (offline) {
      flash('Needs a connection to your server');
      return;
    }
    try {
      const radio = await api.radio(type, id);
      if (!radio.tracks.length) {
        flash('Nothing to play yet');
        return;
      }
      await playTracks(radio.tracks.map(trackItem), 0, { kind: radio.kind, name: radio.name, nav: null });
      flash(`Starting ${radio.name}`);
    } catch (err) {
      flash(err instanceof ApiError && err.status === 400 ? err.message : 'Couldn’t start the radio');
    }
  }, [api, playTracks, flash, offline]);
};
