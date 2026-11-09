import { ReactNode, useEffect, useState } from 'react';
import { IDesktopPlaybackSettings } from '../types';
import { Toggle } from './Toggle';

/** Settings > Playback: the Qt desktop app's player settings (stored on this computer). */

const SUBTITLE_SIZES = [
  { value: 0.75, label: 'Small' },
  { value: 1, label: 'Normal' },
  { value: 1.25, label: 'Large' },
  { value: 1.5, label: 'Extra large' },
];

interface IDisplayInfo {
  found?: boolean;
  monitorName?: string;
  hdrSupported?: boolean;
  hdrOn?: boolean;
  refreshHz?: number;
}

const Row = ({ title, detail, children, first = false }: { title: string; detail: string; children: ReactNode; first?: boolean }) => (
  <div className={`flex items-center gap-6 p-5 ${first ? '' : 'border-t border-line'}`}>
    <div className="min-w-0 flex-1">
      <div className="text-[15px] font-medium">{title}</div>
      <div className="mt-1 text-[13px] leading-relaxed text-text-3">{detail}</div>
    </div>
    {children}
  </div>
);

export const desktopPlaybackAvailable = () => Boolean(window.mediaNinja?.display?.settings);

export const PlaybackSettings = () => {
  const [settings, setSettings] = useState<IDesktopPlaybackSettings | null>(null);
  const [display, setDisplay] = useState<IDisplayInfo | null>(null);

  useEffect(() => {
    const api = window.mediaNinja?.display;
    if (!api?.settings) return;
    void api.settings.get().then(setSettings);
    void api.info().then((info) => setDisplay(info as IDisplayInfo));
  }, []);

  const change = (changes: Partial<IDesktopPlaybackSettings>) => {
    const api = window.mediaNinja?.display?.settings;
    if (!api || !settings) return;
    setSettings({ ...settings, ...changes });
    void api.set(changes).then(setSettings);
  };

  const displayLine = display?.found
    ? [
      display.monitorName || 'This display',
      display.hdrSupported ? (display.hdrOn ? 'HDR on' : 'HDR capable') : 'No HDR',
      display.refreshHz ? `${display.refreshHz.toFixed(display.refreshHz % 1 ? 2 : 0)} Hz` : '',
    ].filter(Boolean).join(' · ')
    : '';

  return (
    <section>
      <div className="mb-1">
        <h2 className="mb-1.5 font-display text-[28px] font-bold leading-none tracking-[-0.015em]">Playback</h2>
        <p className="m-0 text-sm text-text-2">How this computer&apos;s desktop app plays video. Saved on this computer only.</p>
      </div>
      {displayLine ? <div className="mt-2 font-mono text-xs text-text-3">{displayLine}</div> : null}

      {!settings ? null : (
        <>
          <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Display</div>
          <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
            <Row
              first
              title="Switch to HDR automatically"
              detail="Turns Windows HDR on for HDR10, Dolby Vision and HLG videos, and back off when you stop watching."
            >
              <Toggle on={settings.autoHdr} onToggle={() => change({ autoHdr: !settings.autoHdr })} />
            </Row>
            <Row
              title="Send HDR brightness info to the display"
              detail="The display tone-maps HDR using the video's own metadata. Turn off to let the player tone-map instead, if HDR looks too dark or washed out."
            >
              <Toggle on={settings.hdrMetadata} onToggle={() => change({ hdrMetadata: !settings.hdrMetadata })} />
            </Row>
            <Row
              title="Match refresh rate to the video"
              detail="Switches the display to a rate that fits the video's frame rate (for example 119.88 Hz for 23.976 fps films) for smoother motion, and back when you stop. The screen may go black for a moment."
            >
              <Toggle on={settings.matchRefresh} onToggle={() => change({ matchRefresh: !settings.matchRefresh })} />
            </Row>
          </div>

          <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Audio</div>
          <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
            <Row
              first
              title="Passthrough to soundbar or receiver"
              detail="Sends Dolby Digital, Dolby Digital Plus and DTS soundtracks untouched for your soundbar or receiver to decode. Turn off if a movie plays with no sound."
            >
              <Toggle on={settings.passthrough} onToggle={() => change({ passthrough: !settings.passthrough })} />
            </Row>
          </div>

          <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Subtitles</div>
          <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
            <Row first title="Subtitle size" detail="Text subtitles (SRT, ASS). Picture-based ones (Blu-ray PGS) keep their own size.">
              <div className="flex gap-0.5 rounded-lg border border-line bg-bg p-[3px]">
                {SUBTITLE_SIZES.map((size) => {
                  const on = settings.subtitleScale === size.value;
                  return (
                    <button
                      key={size.value}
                      type="button"
                      className="h-8 whitespace-nowrap rounded-md px-3 text-[13px]"
                      style={{ background: on ? '#1C1C21' : 'transparent', color: on ? '#F2F0EB' : '#A8A6A0', fontWeight: on ? 500 : 400 }}
                      onClick={() => change({ subtitleScale: size.value })}
                    >
                      {size.label}
                    </button>
                  );
                })}
              </div>
            </Row>
          </div>
        </>
      )}
    </section>
  );
};
