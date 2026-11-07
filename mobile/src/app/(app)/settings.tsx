import Constants from 'expo-constants';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useSession } from '@/lib/session';
import { colors, space } from '@/theme';

export default function SettingsScreen() {
  const { state, signOut } = useSession();
  if (state.status !== 'signedIn') return null;
  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: space.page, gap: 16 }}>
      <View style={styles.card}>
        <Row label="Server" value={state.serverUrl} />
        <Row label="Signed in as" value={state.user.username} />
        <Row label="App version" value={Constants.expoConfig?.version ?? '–'} last />
      </View>
      <Pressable style={({ pressed }) => [styles.signOut, pressed && { opacity: 0.8 }]} onPress={() => void signOut()}>
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

const Row = ({ label, value, last }: { label: string; value: string; last?: boolean }) => (
  <View style={[styles.row, !last && styles.rowBorder]}>
    <Text style={styles.label}>{label}</Text>
    <Text style={styles.value} numberOfLines={1}>{value}</Text>
  </View>
);

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  card: { borderRadius: 12, backgroundColor: colors.surface1, paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 50, gap: 12 },
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  label: { color: colors.text2, fontSize: 14 },
  value: { color: colors.text1, fontSize: 14, flexShrink: 1 },
  signOut: { height: 48, borderRadius: 10, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  signOutText: { color: colors.danger, fontSize: 16, fontWeight: '600' },
});
