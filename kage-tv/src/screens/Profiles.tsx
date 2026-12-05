import { ApiError, IUser } from '@kage/shared';
import { useState } from 'react';
import { go } from '../app/router';
import { useSession } from '../app/session';
import { profileColor } from '../app/TopBar';
import { invalidate } from '../lib/query';
import { useTextInput } from '../nav/input';
import { F } from '../ui/Focusable';
import { Keyboard } from '../ui/Keyboard';
import { Sheet, toast, useHints } from '../ui/overlays';
import { Btn } from '../ui/parts';
import { TextField, typeInto } from './TextField';
import { ScreenProps } from './types';

/** An admin profile's password (switching to one needs it). */
const PasswordSheet = ({ user, onClose, onDone }: { user: IUser; onClose: () => void; onDone: () => void }) => {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const type = (key: string) => {
    setError('');
    setPassword((v) => typeInto(v, key));
  };
  useTextInput((key) => {
    type(key);
    return true;
  });
  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    try {
      await useSession.getState().switchTo(user.id, password);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work');
      setPassword('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet onClose={onClose} width={1000}>
      <h2 className="display" style={{ margin: 0, fontSize: 44 }}>{`${user.username}’s password`}</h2>
      <div className="t3" style={{ fontSize: 22 }}>{user.username} is an admin profile.</div>
      <TextField k="pw-field" label="Password" value={password} active secret placeholder="Password" onOk={() => void submit()} />
      <Keyboard full prefix="pk" onKey={type} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 20, marginTop: 8 }}>
        <Btn k="pw-go" auto primary onOk={() => void submit()}>{busy ? 'Switching…' : 'Switch'}</Btn>
        <Btn k="pw-cancel" onOk={onClose}>Cancel</Btn>
        {error ? <span style={{ fontSize: 22, color: '#FFB3B5' }}>{error}</span> : null}
      </div>
    </Sheet>
  );
};

/** "Who's watching?": first thing after launch when there are several profiles, and from the avatar. */
export const ProfilesScreen = ({ uid }: ScreenProps<'profiles'>) => {
  const users = useSession((s) => s.users);
  const me = useSession((s) => s.user);
  const [ask, setAsk] = useState<IUser | null>(null);
  const gate = uid === 'pick-profile';
  useHints(ask ? null : [['OK', 'Select'], ...(gate ? [] : [['Back', 'Back'] as [string, string]])]);

  const done = (user: IUser) => {
    const changed = user.id !== me?.id;
    useSession.getState().pick();
    if (gate) return;
    if (changed) {
      invalidate('');
      toast(`Switched to ${user.username}`, profileColor(user.username));
    }
    go('home');
  };

  const choose = async (user: IUser) => {
    if (user.id === me?.id) {
      done(user);
      return;
    }
    try {
      done(await useSession.getState().switchTo(user.id));
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && /password/i.test(err.message) && !/sign out/i.test(err.message)) setAsk(user);
      else toast(err instanceof Error ? err.message : 'Couldn’t switch profile', '#85837D', 6000);
    }
  };

  const list = users.length ? users : me ? [me] : [];
  return (
    <div className="layer" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 72 }}>
      <img src={`${import.meta.env.BASE_URL}kage-logo.png`} alt="Kage" style={{ position: 'absolute', left: 'var(--pad)', top: 40, height: 44, width: 'auto' }} />
      <h1 className="display" style={{ margin: 0, fontSize: 72, letterSpacing: '-0.025em' }}>Who’s watching?</h1>
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', justifyContent: 'center', maxWidth: 1700 }}>
        {list.map((u) => (
          <F key={u.id} k={`prof-${u.id}`} auto={u.id === me?.id} onOk={() => void choose(u)} style={{ width: 260, padding: '20px 20px 24px', borderRadius: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
            <div className="display" style={{ width: 200, height: 200, borderRadius: '50%', background: profileColor(u.username), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 88, color: '#0B0B0D' }}>
              {u.username[0]?.toUpperCase()}
            </div>
            <span className="ellip" style={{ fontSize: 28, fontWeight: 600, maxWidth: '100%' }}>{u.username}</span>
            {u.role === 'admin' ? <span className="mono" style={{ fontSize: 16, opacity: 0.6, marginTop: -12 }}>ADMIN</span> : null}
          </F>
        ))}
      </div>
      <Btn k="prof-signout" small onOk={() => void useSession.getState().signOut()}>Sign out</Btn>
      {ask ? <PasswordSheet user={ask} onClose={() => setAsk(null)} onDone={() => { const u = ask; setAsk(null); done(u); }} /> : null}
    </div>
  );
};
