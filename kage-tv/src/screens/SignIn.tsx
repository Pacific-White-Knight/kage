import { useState } from 'react';
import { rememberedUsername, useSession } from '../app/session';
import { focus } from '../nav/focus';
import { useTextInput } from '../nav/input';
import { Keyboard } from '../ui/Keyboard';
import { useHints } from '../ui/overlays';
import { Btn, Chip } from '../ui/parts';
import { TextField, typeInto } from './TextField';
import { ScreenProps } from './types';

/** Signed out: username and password with the on-screen keyboard (or a real one). */
export const SignInScreen = (_props: ScreenProps<'profiles'>) => {
  const users = useSession((s) => s.users);
  const [username, setUsername] = useState(rememberedUsername);
  const [password, setPassword] = useState('');
  const [field, setField] = useState<'user' | 'pass'>(rememberedUsername() ? 'pass' : 'user');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const type = (key: string) => {
    setError('');
    if (field === 'user') setUsername((v) => typeInto(v, key, 64));
    else setPassword((v) => typeInto(v, key));
  };
  useTextInput((key) => {
    type(key);
    return true;
  });
  useHints([['OK', 'Select'], ['Keyboard', 'Type']]);

  const submit = async () => {
    if (busy) return;
    if (!username.trim() || !password) {
      setError(!username.trim() ? 'Enter your username.' : 'Enter your password.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await useSession.getState().signIn(username, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
      setPassword('');
      setField('pass');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="layer" style={{ display: 'flex', alignItems: 'center', gap: 120, padding: '0 160px' }}>
      <div style={{ width: 760, display: 'flex', flexDirection: 'column', gap: 28 }}>
        <img src={`${import.meta.env.BASE_URL}kage-logo.png`} alt="Kage" style={{ height: 52, width: 'auto', alignSelf: 'flex-start' }} />
        <h1 className="page-title" style={{ fontSize: 72 }}>Sign in</h1>
        {users.length ? (
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {users.map((u) => (
              <Chip key={u.id} k={`su-${u.id}`} on={u.username === username} onOk={() => { setUsername(u.username); setField('pass'); setError(''); focus.focusKey('field-pass'); }}>{u.username}</Chip>
            ))}
          </div>
        ) : null}
        <TextField k="field-user" label="Username" value={username} active={field === 'user'} auto={!username} placeholder="Your Kage username" onOk={() => { if (field === 'user' && username) { setField('pass'); focus.focusKey('field-pass'); } else setField('user'); }} />
        <TextField k="field-pass" label="Password" value={password} active={field === 'pass'} secret auto={Boolean(username)} placeholder="Password" onOk={() => { if (field === 'pass' && password) void submit(); else setField('pass'); }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 24, marginTop: 8 }}>
          <Btn k="signin-go" primary onOk={() => void submit()}>{busy ? 'Signing in…' : 'Sign in'}</Btn>
          {error ? <span style={{ fontSize: 22, color: '#FFB3B5' }}>{error}</span> : null}
        </div>
      </div>
      <div style={{ width: 720 }}>
        <div className="t3" style={{ fontSize: 20, marginBottom: 14 }}>Typing into: {field === 'user' ? 'Username' : 'Password'}</div>
        <Keyboard full prefix="sk" onKey={type} />
      </div>
    </div>
  );
};
