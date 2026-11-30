import { IUser } from '../types';

export type LibraryAccess = 'all' | 'restricted';

/** "Only Sam", "Only Sam and Alex", "Only admins" for a library row. */
export const libraryAccessLabel = (access: LibraryAccess | undefined, userIds: string[] | undefined, users: IUser[]) => {
  if (access !== 'restricted') return '';
  const names = users.filter((user) => user.role !== 'admin' && userIds?.includes(user.id)).map((user) => user.username);
  if (!names.length) return 'Only admins';
  if (names.length === 1) return `Only ${names[0]}`;
  return `Only ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

/**
 * Who sees a library: everyone, or only the picked members (admins always see every library).
 * Members are listed by name; with none picked a restricted library is for admins only.
 */
export const LibraryAccessPicker = ({ access, userIds, users, onChange }: {
  access: LibraryAccess;
  userIds: string[];
  users: IUser[];
  onChange: (access: LibraryAccess, userIds: string[]) => void;
}) => {
  const members = users.filter((user) => user.role !== 'admin');
  const toggle = (id: string) => onChange('restricted', userIds.includes(id) ? userIds.filter((row) => row !== id) : [...userIds, id]);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[14px] font-medium">Who can see it</span>
        <div className="flex gap-0.5 rounded-lg border border-line bg-bg p-[3px]">
          {([['all', 'Everyone'], ['restricted', 'Only selected people']] as Array<[LibraryAccess, string]>).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="flex h-8 items-center whitespace-nowrap rounded-md px-3 text-[13px] font-medium"
              style={{ background: access === value ? '#26262D' : 'transparent', color: access === value ? '#F2F0EB' : '#A8A6A0' }}
              onClick={() => onChange(value, userIds)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {access === 'restricted' ? (
        <div className="flex flex-col gap-2">
          {members.length ? (
            <div className="flex flex-wrap gap-2">
              {members.map((user) => {
                const on = userIds.includes(user.id);
                return (
                  <button
                    key={user.id}
                    type="button"
                    aria-pressed={on}
                    className="flex h-8 items-center gap-2 rounded-full border px-3 text-[13px] font-medium"
                    style={{ borderColor: on ? '#E8BC5A' : '#2E2E36', background: on ? '#E8BC5A1f' : 'transparent', color: on ? '#F2F0EB' : '#A8A6A0' }}
                    onClick={() => toggle(user.id)}
                  >
                    <span
                      className="flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border-[1.5px] text-[10px] leading-none text-accent-on"
                      style={{ borderColor: on ? '#E8BC5A' : '#4A4943', background: on ? '#E8BC5A' : 'transparent' }}
                    >
                      {on ? '✓' : ''}
                    </span>
                    {user.username}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="text-[12px] text-text-3">No other profiles yet: add them in Accounts.</div>
          )}
          <div className="text-[12px] text-text-3">
            Admins see every library. Everyone else doesn&apos;t see anything from this folder: not in lists, search, Home or the apps.
          </div>
        </div>
      ) : null}
    </div>
  );
};
