import { FormEvent, useState } from 'react';
import { AuthScreen } from '../components/AuthScreen';
import { rememberedUsername, useAuth } from '../store/auth';

export const LoginPage = () => {
  const login = useAuth((s) => s.login);
  const [username, setUsername] = useState(rememberedUsername);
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
    <AuthScreen>
      <img src="/assets/logo-horizontal-d.png" alt="MediaNinja" className="mb-6 block h-9 w-auto" />
      <form className="space-y-4" onSubmit={(event) => { void onSubmit(event); }}>
        <label className="block text-sm text-text-2">
          Username
          <input className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-text-1" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
        </label>
        <label className="block text-sm text-text-2">
          Password
          <input type="password" className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-text-1" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <button type="submit" className="h-12 w-full rounded-lg bg-accent text-[15px] font-semibold text-accent-on hover:bg-accent-hover">Sign in</button>
      </form>
    </AuthScreen>
  );
};
