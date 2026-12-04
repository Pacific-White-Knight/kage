import { useCallback, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { avatarColor, avatarOn } from '../lib/format';
import { useAuth } from '../store/auth';
import { Menu } from './Menu';
import { ReleaseNotesHistory } from './ReleaseNotes';

const GearIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </svg>
);

const DownloadIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
  </svg>
);

/** Two people: switch to another profile on this server. */
const SwitchProfileIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
    <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.3A6.5 6.5 0 0 1 21.5 20" />
  </svg>
);

/** A TV: Big Picture (the 10-foot UI). */
const TvIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="5" width="18" height="12" rx="2" />
    <path d="M8 21h8M12 17v4" />
  </svg>
);

/** A sparkle: what's new. */
const NewsIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
    <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />
  </svg>
);

const SignOutIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
  </svg>
);

export const UserMenu = () => {
  const { user, logout, clearProfile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const admin = user?.role === 'admin';
  const name = user?.username || 'User';
  const letter = name.slice(0, 1).toUpperCase();
  const color = avatarColor(name);
  const onSettings = location.pathname.startsWith('/settings');
  const onDownloads = location.pathname.startsWith('/downloads');
  const role = `${admin ? 'Admin' : 'Member'} · this server`;

  return (
    <>
      <Menu open={open} onClose={close} className="mn-no-drag relative shrink-0">
        <button
          type="button"
          title={name}
          aria-label="Account menu"
          aria-expanded={open}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold ${open ? '' : 'hover:shadow-[0_0_0_2px_#0B0B0D,0_0_0_4px_#F2F0EB66]'}`}
          style={{
            background: color,
            color: avatarOn(color),
            boxShadow: open ? '0 0 0 2px #0B0B0D,0 0 0 4px #F2F0EB' : undefined,
          }}
          onClick={() => setOpen((value) => !value)}
        >
          {letter}
        </button>
        {open ? (
          <div className="absolute right-0 top-[46px] z-[41] flex w-[240px] flex-col rounded-xl border border-line bg-surface-2 p-1.5 shadow-[0_20px_50px_#000000b3]">
            <div className="flex flex-col gap-0.5 px-2.5 pb-3 pt-2.5">
              <span className="text-sm font-semibold text-text-1">{name}</span>
              <span className="font-mono text-[11px] text-text-3">{role}</span>
            </div>
            <div className="mx-1 mb-1.5 h-px bg-line" />
            {admin ? (
              <button
                type="button"
                className={`flex h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-surface-3 hover:text-text-1 ${onSettings ? 'bg-surface-3 text-text-1' : 'text-text-2'}`}
                onClick={() => { setOpen(false); navigate('/settings'); }}
              >
                <GearIcon />
                Settings
              </button>
            ) : null}
            {admin ? (
              <button
                type="button"
                className={`flex h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-surface-3 hover:text-text-1 ${onDownloads ? 'bg-surface-3 text-text-1' : 'text-text-2'}`}
                onClick={() => { setOpen(false); navigate('/downloads'); }}
              >
                <DownloadIcon />
                Downloads
              </button>
            ) : null}
            {admin ? <div className="mx-1 my-1.5 h-px bg-line" /> : null}
            {window.mediaNinja?.bigPicture ? (
              <button
                type="button"
                className="flex h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-text-2 hover:bg-surface-3 hover:text-text-1"
                onClick={() => { setOpen(false); void window.mediaNinja?.bigPicture?.enter(); }}
              >
                <TvIcon />
                Big Picture
              </button>
            ) : null}
            <button
              type="button"
              className="flex h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-text-2 hover:bg-surface-3 hover:text-text-1"
              onClick={() => { setOpen(false); setNotes(true); }}
            >
              <NewsIcon />
              What’s new
            </button>
            <button
              type="button"
              className="flex h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-text-2 hover:bg-surface-3 hover:text-text-1"
              onClick={() => { setOpen(false); clearProfile(); }}
            >
              <SwitchProfileIcon />
              Switch profile
            </button>
            <button
              type="button"
              className="flex h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-text-2 hover:bg-surface-3 hover:text-text-1"
              onClick={() => { setOpen(false); void logout(); }}
            >
              <SignOutIcon />
              Sign out
            </button>
          </div>
        ) : null}
      </Menu>
      {notes ? <ReleaseNotesHistory onClose={() => setNotes(false)} /> : null}
    </>
  );
};
