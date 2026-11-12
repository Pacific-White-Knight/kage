import { IUser } from '@media-ninja/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleProp, StyleSheet, Text, ViewStyle } from 'react-native';

import { useConnectivity } from '@/lib/connectivity';
import { useApi, useSession } from '@/lib/session';
import { colors, fonts } from '@/theme';

import { ListSheet, SheetRow } from './ListSheet';
import { useToast } from './Toast';

/** "Switch profile · Who's watching?": the server's profiles; picking one moves this session to it. */
export const ProfileSheet = ({ visible, onClose }: { visible: boolean; onClose: () => void }) => {
  const { state, profileSwitch } = useSession();
  const api = useApi();
  const queryClient = useQueryClient();
  const toast = useToast();
  const user = state.status === 'signedIn' ? state.user : null;
  const profiles = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.authStatus().then((status) => status.users),
    enabled: visible,
  });

  const pickProfile = async (target: IUser) => {
    if (target.id === user?.id) {
      onClose();
      return;
    }
    try {
      await profileSwitch(target.id);
      onClose();
      // Watched state, Continue watching and resume points belong to the profile.
      await queryClient.resetQueries();
      toast(`Switched to ${target.username}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t switch profile');
    }
  };

  const rows: SheetRow[] = profiles.data
    ? profiles.data.map((profile) => ({
      key: profile.id,
      label: profile.username,
      sub: profile.role === 'admin' ? 'Admin' : 'Member',
      radio: true,
      on: profile.id === user?.id,
      onPress: () => void pickProfile(profile),
    }))
    : [{
      label: profiles.error ? 'Couldn’t load profiles · tap to retry' : 'Loading profiles…',
      dim: true,
      onPress: () => void profiles.refetch(),
    }];

  return <ListSheet visible={visible} title="Switch profile" sub="Who’s watching?" rows={rows} onClose={onClose} />;
};

/** Signs out; downloads stay on the device and wait until you sign in again. */
export const useSignOut = () => {
  const { signOut } = useSession();
  const queryClient = useQueryClient();
  return () => {
    queryClient.clear();
    void signOut();
  };
};

type Sheet = null | 'menu' | 'profiles';

/** The gold 44 px avatar (the user's initial); opens the account sheet. */
export const AvatarMenu = ({ style }: { style?: StyleProp<ViewStyle> }) => {
  const { state } = useSession();
  const { offline, unreachable, forced, setForced } = useConnectivity();
  const toast = useToast();
  const signOut = useSignOut();
  const [sheet, setSheet] = useState<Sheet>(null);
  const user = state.status === 'signedIn' ? state.user : null;
  const name = user?.username || 'Profile';

  const close = () => setSheet(null);

  const menuRows: SheetRow[] = [
    { label: 'Settings', onPress: () => { close(); router.push('/settings'); } },
    // Can't go online while the server doesn't answer, so the row only shows when it does.
    ...(unreachable ? [] : [{
      label: forced ? 'Go online' : 'Go offline',
      sub: forced ? undefined : 'Show only what’s on this tablet',
      onPress: () => { close(); setForced(!forced); },
    }]),
    {
      label: 'Switch profile',
      onPress: () => {
        if (offline) {
          close();
          toast('Switching profiles needs a connection to your server');
          return;
        }
        setSheet('profiles');
      },
    },
    { label: 'Sign out', danger: true, onPress: () => { close(); signOut(); } },
  ];

  return (
    <>
      <Pressable
        onPress={() => setSheet('menu')}
        style={({ pressed }) => [styles.avatar, pressed && { backgroundColor: colors.accentHover }, style]}
        accessibilityRole="button"
        accessibilityLabel={`${name}, account menu`}
      >
        <Text style={styles.initial}>{name.slice(0, 1).toUpperCase()}</Text>
      </Pressable>
      <ListSheet
        visible={sheet === 'menu'}
        title={name}
        sub={user?.role === 'admin' ? 'Admin' : 'Member'}
        rows={menuRows}
        onClose={close}
      />
      <ProfileSheet visible={sheet === 'profiles'} onClose={close} />
    </>
  );
};

const styles = StyleSheet.create({
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  initial: { fontFamily: fonts.uiSemi, fontSize: 16, color: colors.onAccent },
});
