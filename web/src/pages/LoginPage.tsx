import { FormEvent, useState } from 'react';
import { avatarColor, avatarOn } from '../lib/format';
import { useAuth } from '../store/auth';

export const LoginPage = () => {
  const { users, login } = useAuth();
  const [username, setUsername] = useState(users[0]?.username || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      await login(username, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in');
    }
  };

  return (
    <div className="min-h-screen bg-bg">
    <div className="mx-auto mt-24 max-w-md rounded-[10px] border border-line bg-surface-1 p-8">
      <img src="/assets/logo-horizontal-d.png" alt="MediaNinja" className="mb-6 block h-9 w-auto" />
      <h1 className="font-display text-[32px] font-bold leading-none tracking-[-0.025em]">Who is watching?</h1>
      <div className="mt-6 flex flex-wrap gap-3">
        {users.map((user) => {
          const color = avatarColor(user.username);
          const on = username === user.username;
          return (
            <button
              key={user.id}
              type="button"
              onClick={() => setUsername(user.username)}
              className={`flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-sm ${on ? 'bg-surface-3' : 'bg-surface-2 text-text-2'}`}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold" style={{ background: color, color: avatarOn(color) }}>
                {user.username.slice(0, 1).toUpperCase()}
              </span>
              {user.username}
            </button>
          );
        })}
      </div>
      <form className="mt-6 space-y-4" onSubmit={(event) => { void onSubmit(event); }}>
        <label className="block text-sm text-text-2">
          Username
          <input className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-text-1" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="block text-sm text-text-2">
          Password
          <input type="password" className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-text-1" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <button type="submit" className="h-12 w-full rounded-lg bg-accent text-[15px] font-semibold text-accent-on hover:bg-accent-hover">Sign in</button>
      </form>
    </div>
    </div>
  );
};
