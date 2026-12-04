import { useEffect, useState } from 'react';
import { hueOf } from '../lib/art';
import { timeOfDay } from '../lib/format';
import { F } from '../ui/Focusable';
import { GearIcon, SearchIcon } from '../ui/icons';
import { go, TABS, useRouter } from './router';
import { useSession } from './session';

export const useClock = () => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
};

export const profileColor = (name: string) => `oklch(0.72 0.12 ${hueOf(name)})`;

/** Logo, tabs, clock, search, settings and the profile. Moving up into it lands on the active tab. */
export const TopBar = () => {
  const tab = useRouter((s) => s.tab);
  const user = useSession((s) => s.user);
  const now = useClock();
  const on = (k: string) => (tab === k ? 'y' : 'n');
  return (
    <div className="topbar">
      <img src={`${import.meta.env.BASE_URL}kage-logo.png`} alt="Kage" style={{ height: 44, width: 'auto' }} />
      <div data-nav="1" style={{ flex: 1, display: 'flex', gap: 6, alignItems: 'center' }}>
        {TABS.map(([k, label]) => (
          <div key={k} data-tab={on(k)} style={{ display: 'contents' }}>
            <F k={`tab-${k}`} onOk={() => go(k)} className={`tab${tab === k ? ' on' : ''}`}>{label}</F>
          </div>
        ))}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="mono t3" style={{ fontSize: 24, marginRight: 16 }}>{timeOfDay(now)}</span>
          <div data-tab={on('search')} style={{ display: 'contents' }}>
            <F k="tab-search" onOk={() => go('search')} label="Search" className={`icon-btn${tab === 'search' ? ' on' : ''}`}><SearchIcon size={28} /></F>
          </div>
          <div data-tab={on('settings')} style={{ display: 'contents' }}>
            <F k="tab-settings" onOk={() => go('settings')} label="Settings" className={`icon-btn${tab === 'settings' ? ' on' : ''}`}><GearIcon size={28} /></F>
          </div>
          {user ? (
            <F k="nav-profile" onOk={() => go('profiles')} label="Switch profile" style={{ width: 64, height: 64, borderRadius: '50%', padding: 5, display: 'flex', marginLeft: 8 }}>
              <div className="display" style={{ flex: 1, borderRadius: '50%', background: profileColor(user.username), display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 26, color: '#0B0B0D' }}>
                {user.username[0]?.toUpperCase()}
              </div>
            </F>
          ) : null}
        </div>
      </div>
    </div>
  );
};
