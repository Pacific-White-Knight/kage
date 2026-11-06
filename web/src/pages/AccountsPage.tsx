import { FormEvent, useEffect, useState } from 'react';
import { deleteJson, getJson, postJson } from '../api';
import { PageShell } from '../components/PageShell';
import { IUser } from '../types';

export const AccountsPage = () => {
  const [users, setUsers] = useState<IUser[]>([]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const load = () => { void getJson<IUser[]>('/api/auth/users').then(setUsers); };
  useEffect(() => { load(); }, []);
  const create = async (event: FormEvent) => {
    event.preventDefault();
    await postJson('/api/auth/users', { username, password, role: 'member' });
    setUsername('');
    setPassword('');
    load();
  };
  return (
    <PageShell>
      <h1 className="mb-8 font-display text-[44px] font-bold leading-none tracking-[-0.025em]">Accounts</h1>
      <ul className="space-y-2">
        {users.map((user) => (
          <li key={user.id} className="flex items-center justify-between rounded-[10px] border border-line bg-surface-1 px-4 py-3">
            <span>{user.username} · <span className="font-mono text-xs text-text-3">{user.role}</span></span>
            {user.role !== 'admin' ? (
              <button type="button" className="text-sm text-danger" onClick={() => { void deleteJson(`/api/auth/users/${user.id}`).then(load); }}>
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <form className="mt-8 max-w-sm space-y-3" onSubmit={(event) => { void create(event); }}>
        <h2 className="font-display text-[22px] font-medium">Add a member</h2>
        <input className="w-full rounded-lg border border-line bg-surface-1 px-3 py-2" placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} />
        <input type="password" className="w-full rounded-lg border border-line bg-surface-1 px-3 py-2" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button type="submit" className="h-10 rounded-lg bg-accent px-4 font-semibold text-accent-on">Create</button>
      </form>
    </PageShell>
  );
};
