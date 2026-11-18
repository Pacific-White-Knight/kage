import { FormEvent, useState } from 'react';
import { AuthScreen } from '../components/AuthScreen';
import { useAuth } from '../store/auth';

export const SetupPage = () => {
  const setup = useAuth((s) => s.setup);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      await setup(username, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the admin account');
    }
  };

  return (
    <AuthScreen>
      <img src="/assets/logo-horizontal-d.png" alt="MediaNinja" className="mb-6 block h-9 w-auto" />
      <h1 className="font-display text-[32px] font-bold leading-none tracking-[-0.025em]">Create the first account</h1>
      <p className="mt-3 text-sm text-text-2">This person is the admin for this house server.</p>
      <form className="mt-6 space-y-4" onSubmit={(event) => { void onSubmit(event); }}>
        <label className="block text-sm text-text-2">
          Username
          <input className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-text-1" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="block text-sm text-text-2">
          Password
          <input type="password" className="mt-1 w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-text-1" value={password} onChange={(e) => setPassword(e.target.value)} />
          <span className="mt-1 block text-xs text-text-3">At least 12 characters.</span>
        </label>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <button type="submit" className="h-12 w-full rounded-lg bg-accent text-[15px] font-semibold text-accent-on hover:bg-accent-hover">Create admin</button>
      </form>
    </AuthScreen>
  );
};
