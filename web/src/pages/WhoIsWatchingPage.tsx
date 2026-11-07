import { useEffect, useState } from 'react';
import { AuthScreen } from '../components/AuthScreen';
import { avatarColor, avatarOn } from '../lib/format';
import { useAuth } from '../store/auth';

export const WhoIsWatchingPage = () => {
  const { users, user, pickProfile, switchProfile, logout } = useAuth();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!users.length) pickProfile();
  }, [users.length, pickProfile]);

  const choose = async (id: string) => {
    setError('');
    try {
      if (id !== user?.id) await switchProfile(id);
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
          return (
            <button
              key={row.id}
              type="button"
              onClick={() => { void choose(row.id); }}
              className="flex items-center gap-2 rounded-full bg-surface-2 py-1.5 pl-1.5 pr-3 text-sm hover:bg-surface-3"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold" style={{ background: color, color: avatarOn(color) }}>
                {row.username.slice(0, 1).toUpperCase()}
              </span>
              {row.username}
            </button>
          );
        })}
      </div>
      {error ? <p className="mt-4 text-sm text-danger">{error}</p> : null}
      <button type="button" className="mt-6 text-sm text-text-3 hover:text-text-1" onClick={() => { void logout(); }}>
        Sign in with a different account
      </button>
    </AuthScreen>
  );
};
