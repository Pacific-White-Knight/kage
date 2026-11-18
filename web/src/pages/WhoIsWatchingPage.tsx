import { FormEvent, useEffect, useState } from 'react';
import { AuthScreen } from '../components/AuthScreen';
import { avatarColor, avatarOn } from '../lib/format';
import { useAuth } from '../store/auth';
import { IUser } from '../types';

export const WhoIsWatchingPage = () => {
  const { users, user, pickProfile, switchProfile, logout } = useAuth();
  const [error, setError] = useState('');
  /** Admin profile waiting for its password (switching into an admin always asks for it). */
  const [locked, setLocked] = useState<IUser | null>(null);
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (!users.length) pickProfile();
  }, [users.length, pickProfile]);

  const choose = async (row: IUser) => {
    setError('');
    if (row.id !== user?.id && row.role === 'admin') {
      setLocked(row);
      setPassword('');
      return;
    }
    setLocked(null);
    try {
      if (row.id !== user?.id) await switchProfile(row.id);
      pickProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not switch profile');
    }
  };

  const unlock = async (event: FormEvent) => {
    event.preventDefault();
    if (!locked) return;
    setError('');
    if (!password) {
      setError(`Enter ${locked.username}'s password`);
      return;
    }
    try {
      await switchProfile(locked.id, password);
      pickProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not switch profile');
    }
  };

  return (
    <AuthScreen>
      <img src="/assets/logo-horizontal-d.png" alt="MediaNinja" className="mb-6 block h-9 w-auto" />
      <h1 className="font-display text-[32px] font-bold leading-none tracking-[-0.025em]">Who is watching?</h1>
      <p className="mt-3 text-sm text-text-2">Watch history and ratings stay with this profile.</p>
      <div className="mt-6 flex flex-wrap gap-3">
        {users.map((row) => {
          const color = avatarColor(row.username);
          const active = locked?.id === row.id;
          return (
            <button
              key={row.id}
              type="button"
              onClick={() => { void choose(row); }}
              className={`flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-sm hover:bg-surface-3 ${active ? 'bg-surface-3' : 'bg-surface-2'}`}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold" style={{ background: color, color: avatarOn(color) }}>
                {row.username.slice(0, 1).toUpperCase()}
              </span>
              {row.username}
            </button>
          );
        })}
      </div>
      {locked ? (
        <form className="mt-6 space-y-4" onSubmit={(event) => { void unlock(event); }}>
          <label className="block text-sm text-text-2">
            Password for {locked.username}
            <input
              type="password"
              autoComplete="current-password"
              className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-text-1"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
            />
          </label>
          <div className="flex gap-3">
            <button type="submit" className="h-11 flex-1 rounded-lg bg-accent text-[15px] font-semibold text-accent-on hover:bg-accent-hover">Continue</button>
            <button type="button" className="h-11 rounded-lg bg-surface-2 px-4 text-sm hover:bg-surface-3" onClick={() => { setLocked(null); setError(''); }}>Cancel</button>
          </div>
        </form>
      ) : null}
      {error ? <p className="mt-4 text-sm text-danger">{error}</p> : null}
      <button type="button" className="mt-6 text-sm text-text-3 hover:text-text-1" onClick={() => { void logout(); }}>
        Sign in with a different account
      </button>
    </AuthScreen>
  );
};
