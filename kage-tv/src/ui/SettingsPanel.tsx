import { create } from 'zustand';
import { useSession } from '../app/session';
import { ISettings, useSettings } from '../app/settings';
import { focus } from '../nav/focus';
import { useAction } from '../nav/input';
import { F } from './Focusable';
import { useHints, useModal } from './overlays';
import { quickMenuClose } from './QuickMenu';

/**
 * Settings: a panel from the right, opened by the gear in the top bar or from the quick menu (over
 * it). Back closes it, back to whichever opened it. Switch profile and Exit Big Picture live in
 * the quick menu.
 */
const useSettingsPanel = create<{ open: boolean }>(() => ({ open: false }));

export const settingsOpen = () => useSettingsPanel.setState({ open: true });
const close = () => useSettingsPanel.setState({ open: false });

export const SettingsPanel = () => {
  const open = useSettingsPanel((s) => s.open);
  return open ? <Panel /> : null;
};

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
  run: () => void;
}

type Section = [title: string, rows: Array<IChoiceRow | IActionRow>];

const isChoice = (row: IChoiceRow | IActionRow): row is IChoiceRow => 'values' in row;

const SUBTITLES: Array<[string, string]> = [['', 'Off'], ['English', 'English'], ['Spanish', 'Spanish'], ['French', 'French'], ['German', 'German']];

const Panel = () => {
  const settings = useSettings();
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
      {
        key: 'signout',
        label: 'Sign out',
        desc: 'Sign this device out of Kage.',
        run: () => {
          close();
          quickMenuClose();
          void useSession.getState().signOut();
        },
      },
    ]],
  ];

  const choices = new Map(sections.flatMap(([, rows]) => rows.filter(isChoice).map((r) => [r.key, r] as const)));
  const cycle = (key: string, dir: 1 | -1) => {
    const row = choices.get(key);
    if (!row) return;
    const i = Math.max(0, row.values.findIndex(([v]) => v === row.current));
    row.set(row.values[(i + dir + row.values.length) % row.values.length][0]);
  };

  useModal(close);
  useHints([['OK', 'Change'], ['◀ ▶', 'Change'], ['Back', 'Close']]);
  // Every button is the panel's while it's open (as with the quick menu under it): Left / Right
  // change a setting, the menu button closes both.
  useAction((action) => {
    switch (action) {
      case 'left': case 'right': {
        const key = focus.el()?.dataset.cycle;
        if (key) cycle(key, action === 'right' ? 1 : -1);
        return true;
      }
      case 'up': case 'down': focus.move(action); return true;
      case 'ok': focus.activate(); return true;
      case 'back': close(); return true;
      case 'menu': close(); quickMenuClose(); return true;
      default: return true;
    }
  });

  return (
    <>
      <div className="scrim" onClick={close} />
      <div className="side-panel" data-modal="1" data-scroll="y" data-pad="40" style={{ width: 840 }}>
        <h2 className="display" style={{ margin: '0 0 8px', fontSize: 44 }}>Settings</h2>
        {sections.map(([title, rows], si) => (
          <div key={title} style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="mono t4" style={{ padding: '28px 24px 10px', fontSize: 19, letterSpacing: '0.08em', textTransform: 'uppercase' }}>{title}</div>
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
                  <div className="mono" style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 24, fontWeight: 500, flexShrink: 0 }}>
                    <span style={{ opacity: 0.55 }}>‹</span>
                    <span style={{ minWidth: 130, textAlign: 'center' }}>{row.values.find(([v]) => v === row.current)?.[1] ?? row.current}</span>
                    <span style={{ opacity: 0.55 }}>›</span>
                  </div>
                ) : null}
              </F>
            ))}
          </div>
        ))}
      </div>
    </>
  );
};
