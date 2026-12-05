import { go } from '../app/router';
import { useSession } from '../app/session';
import { ISettings, useSettings } from '../app/settings';
import { focus } from '../nav/focus';
import { useAction } from '../nav/input';
import { platform } from '../platform';
import { F } from '../ui/Focusable';
import { useHints } from '../ui/overlays';
import { ScreenProps } from './types';

interface IChoiceRow {
  key: string;
  label: string;
  desc?: string;
  values: Array<[value: string, label: string]>;
  current: string;
  set: (value: string) => void;
}

interface IActionRow {
  key: string;
  label: string;
  desc?: string;
  value?: string;
  run: () => void;
}

/** A heading, its rows, and optionally a line of text under the heading (not something to select). */
type Section = [title: string, rows: Array<IChoiceRow | IActionRow>, note?: string];

const isChoice = (row: IChoiceRow | IActionRow): row is IChoiceRow => 'values' in row;

const SUBTITLES: Array<[string, string]> = [['', 'Off'], ['English', 'English'], ['Spanish', 'Spanish'], ['French', 'French'], ['German', 'German']];

export const SettingsScreen = (_props: ScreenProps<'settings'>) => {
  const settings = useSettings();
  const user = useSession((s) => s.user);
  const set = <K extends keyof ISettings>(key: K) => (value: string) => {
    const v = (key === 'hints' || key === 'autoplayNext' ? value === 'on' : value) as ISettings[K];
    settings.set({ [key]: v } as Partial<ISettings>);
  };
  const onOff = (on: boolean) => (on ? 'on' : 'off');

  const sections: Section[] = [
    ['Playback', [
      { key: 'quality', label: 'Video quality', desc: 'In a browser: Original plays the file when the browser can, else converts it. Lower qualities always convert.', values: [['original', 'Original'], ['1080', '1080p'], ['720', '720p']], current: settings.quality, set: set('quality') },
      { key: 'subtitles', label: 'Default subtitles', desc: 'Turned on when a title starts playing.', values: SUBTITLES, current: settings.subtitles, set: set('subtitles') },
      { key: 'autoplayNext', label: 'Autoplay next episode', values: [['on', 'On'], ['off', 'Off']], current: onOff(settings.autoplayNext), set: set('autoplayNext') },
    ]],
    ['Interface', [
      { key: 'hints', label: 'Button hints', desc: 'Show OK and Back hints in the corner.', values: [['on', 'On'], ['off', 'Off']], current: onOff(settings.hints), set: set('hints') },
    ]],
    ['Account', [
      { key: 'profile', label: 'Switch profile', desc: user ? `Watching as ${user.username}` : undefined, value: user?.username ?? '', run: () => go('profiles') },
      { key: 'signout', label: 'Sign out', desc: 'Sign this device out of Kage.', run: () => void useSession.getState().signOut() },
    ]],
    ['This device', [
      ...(platform.toggleFullscreen ? [{ key: 'fullscreen', label: 'Fullscreen', desc: 'Fill the screen with Kage.', run: platform.toggleFullscreen }] : []),
      ...(platform.exit ? [{ key: 'exit', label: platform.exitLabel || 'Exit', desc: 'Back to the normal Kage window.', run: platform.exit }] : []),
    ], `${platform.label}. Arrows move, OK selects, Back goes back. Start, M or the Menu key opens the menu; [ and ] switch tabs.`],
  ];

  const choices = new Map(sections.flatMap(([, rows]) => rows.filter(isChoice).map((r) => [r.key, r] as const)));
  const cycle = (key: string, dir: 1 | -1) => {
    const row = choices.get(key);
    if (!row) return;
    const i = Math.max(0, row.values.findIndex(([v]) => v === row.current));
    row.set(row.values[(i + dir + row.values.length) % row.values.length][0]);
  };

  useHints([['OK', 'Change'], ['◀ ▶', 'Change'], ['Back', 'Back']]);
  useAction((action) => {
    if (action !== 'left' && action !== 'right') return false;
    const key = focus.el()?.dataset.cycle;
    if (!key) return false;
    cycle(key, action === 'right' ? 1 : -1);
    return true;
  });

  return (
    <div className="under-nav">
      <div style={{ padding: '24px var(--pad) 8px', flexShrink: 0 }}><h1 className="page-title">Settings</h1></div>
      <div className="page-body" data-scroll="y" data-pad="40">
        <div style={{ maxWidth: 1340, padding: '0 var(--pad-list) 120px', display: 'flex', flexDirection: 'column' }}>
          {sections.map(([title, rows, note], si) => (
            <div key={title} style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="mono t4" style={{ padding: '32px 24px 10px', fontSize: 20, letterSpacing: '0.08em', textTransform: 'uppercase' }}>{title}</div>
              {note ? <div className="t3" style={{ padding: '6px 24px 14px', fontSize: 20, lineHeight: 1.45 }}>{note}</div> : null}
              {rows.map((row, ri) => (
                <F
                  key={row.key}
                  k={`set-${row.key}`}
                  auto={si === 0 && ri === 0}
                  cycle={isChoice(row) ? row.key : undefined}
                  onOk={isChoice(row) ? () => cycle(row.key, 1) : row.run}
                  className="set-row"
                >
                  <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 26, fontWeight: 600 }}>{row.label}</span>
                    {row.desc ? <span style={{ fontSize: 20, opacity: 0.72 }}>{row.desc}</span> : null}
                  </div>
                  {isChoice(row) ? (
                    <div className="mono" style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 24, fontWeight: 500 }}>
                      <span style={{ opacity: 0.55 }}>‹</span>
                      <span style={{ minWidth: 160, textAlign: 'center' }}>{row.values.find(([v]) => v === row.current)?.[1] ?? row.current}</span>
                      <span style={{ opacity: 0.55 }}>›</span>
                    </div>
                  ) : row.value ? <span className="mono" style={{ fontSize: 24, opacity: 0.8 }}>{row.value}</span> : null}
                </F>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
