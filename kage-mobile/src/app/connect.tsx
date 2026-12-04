import { Image } from 'expo-image';
import { useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useSession } from '@/lib/session';
import { colors, fonts } from '@/theme';

const LOGO = require('../../assets/images/kage-logo.png');
const LOGO_RATIO = 1138 / 256;
const LOGO_HEIGHT = 44;
/** The form sits in a card this wide at most, centered (tablets would otherwise stretch it edge to edge). */
const CARD_MAX = 440;

/** Server address + account. The address is remembered after a sign-out. */
export default function ConnectScreen() {
  const { state, signIn } = useSession();
  const [server, setServer] = useState(state.status === 'signedOut' ? state.lastServerUrl || '' : '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const missing = !server.trim() ? 'Enter the server address.'
    : !username.trim() ? 'Enter your username.'
      : !password ? 'Enter your password.'
        : null;

  const submit = async () => {
    if (busy) return;
    if (missing) {
      setError(missing);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn(server, username, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.column}>
            <Image source={LOGO} style={styles.logo} contentFit="contain" accessibilityLabel="Kage" />
            <Text style={styles.subtitle}>Connect to your server to watch your movies and shows.</Text>

            <View style={styles.card}>
              <Text style={styles.label}>Server address</Text>
              <TextInput
                style={styles.input}
                value={server}
                onChangeText={setServer}
                // A label, not a sample address: a sample looks like a prefilled value.
                placeholder="IP address and port"
                placeholderTextColor={colors.text3}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                inputMode="url"
                returnKeyType="next"
              />
              <Text style={styles.hint}>
                The PC running the Kage server, on the same Wi-Fi (or its Tailscale address). For example
                192.168.1.20:18470.
              </Text>

              <Text style={styles.label}>Username</Text>
              <TextInput
                style={styles.input}
                value={username}
                onChangeText={setUsername}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="username"
                textContentType="username"
                returnKeyType="next"
              />

              <Text style={styles.label}>Password</Text>
              <TextInput
                style={styles.input}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoComplete="password"
                textContentType="password"
                returnKeyType="go"
                onSubmitEditing={submit}
              />

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable
                // Never silently disabled: a press with a field missing explains what is missing.
                style={({ pressed }) => [
                  styles.button,
                  missing ? styles.buttonIncomplete : (pressed || busy) && styles.buttonPressed,
                ]}
                onPress={submit}
                accessibilityRole="button"
                accessibilityState={{ disabled: !!missing, busy }}
              >
                {busy ? <ActivityIndicator color={colors.onAccent} /> : <Text style={styles.buttonText}>Connect</Text>}
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 32, paddingHorizontal: 20 },
  column: { width: '100%', maxWidth: CARD_MAX },
  logo: { height: LOGO_HEIGHT, width: LOGO_HEIGHT * LOGO_RATIO, alignSelf: 'center', marginBottom: 16 },
  subtitle: { color: colors.text2, fontSize: 15, fontFamily: fonts.ui, textAlign: 'center', marginBottom: 24 },
  card: {
    gap: 6,
    padding: 24,
    paddingTop: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.surface2,
    backgroundColor: colors.surface1,
  },
  label: { color: colors.text2, fontSize: 13, fontWeight: '600', marginTop: 10 },
  input: {
    height: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.bg,
    color: colors.text1,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  hint: { color: colors.text3, fontSize: 12 },
  error: { color: colors.danger, fontSize: 14, marginTop: 10 },
  button: {
    height: 50,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
  },
  buttonPressed: { opacity: 0.8 },
  buttonIncomplete: { opacity: 0.45 },
  buttonText: { color: colors.onAccent, fontSize: 16, fontWeight: '700' },
});
