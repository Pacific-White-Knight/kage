import { ReactNode, useEffect, useState } from 'react';
import { IDesktopGraphics, IDesktopPlaybackSettings } from '../types';
import { Toggle } from './Toggle';

/** Settings > Playback: the desktop app's player settings (stored on this computer). */

const SUBTITLE_SIZES = [
  { value: 0.75, label: 'Small' },
  { value: 1, label: 'Normal' },
  { value: 1.25, label: 'Large' },
  { value: 1.5, label: 'Extra large' },
];

const SUBTITLE_POSITIONS: Array<{ value: 'picture' | 'bars'; label: string }> = [
  { value: 'picture', label: 'In the picture' },
  { value: 'bars', label: 'In the black bars' },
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

const GRAPHICS_MODES = [
  { value: 'standard', title: 'Standard', detail: 'Direct3D 11. The default.' },
  { value: 'opengl', title: 'OpenGL', detail: 'Try this if you see black squares or flicker (it fixed them on some NVIDIA cards).' },
  { value: 'vulkan', title: 'Vulkan', detail: 'Another way to draw the window. Try it if OpenGL still flickers now and then.' },
];

export const desktopPlaybackAvailable = () => Boolean(window.mediaNinja?.display?.settings);

export const PlaybackSettings = () => {
  const [settings, setSettings] = useState<IDesktopPlaybackSettings | null>(null);
  const [display, setDisplay] = useState<IDisplayInfo | null>(null);
  const [graphics, setGraphics] = useState<IDesktopGraphics | null>(null);

  useEffect(() => {
    const api = window.mediaNinja?.display;
    if (!api?.settings) return;
    void api.settings.get().then(setSettings);
    void api.info().then((info) => setDisplay(info as IDisplayInfo));
    void window.mediaNinja?.graphics?.get().then(setGraphics);
  }, []);

  const graphicsChoose = (mode: string) => {
    const api = window.mediaNinja?.graphics;
    if (!api || !graphics) return;
    setGraphics({ ...graphics, mode });
    void api.setMode(mode).then(setGraphics);
  };

  const unlimitedFpsToggle = () => {
    const api = window.mediaNinja?.graphics;
    if (!api?.setUnlimitedFps || !graphics) return;
    const on = !graphics.unlimitedFps;
    setGraphics({ ...graphics, unlimitedFps: on });
    void api.setUnlimitedFps(on).then(setGraphics);
  };

  const graphicsPending = graphics
    ? graphics.mode !== graphics.active || (graphics.unlimitedFps ?? false) !== (graphics.unlimitedFpsActive ?? false)
    : false;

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
          {settings.autoHdr === undefined ? null : (
            <>
              <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Display</div>
              <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
                <Row
                  first
                  title="Switch to HDR automatically"
                  detail="Turns Windows HDR on for HDR10, Dolby Vision and HLG videos, and back off when you stop watching."
                >
                  <Toggle on={Boolean(settings.autoHdr)} onToggle={() => change({ autoHdr: !settings.autoHdr })} />
                </Row>
                <Row
                  title="Send HDR brightness info to the display"
                  detail="The display tone-maps HDR using the video's own metadata. Turn off to let the player tone-map instead, if HDR looks too dark or washed out."
                >
                  <Toggle on={Boolean(settings.hdrMetadata)} onToggle={() => change({ hdrMetadata: !settings.hdrMetadata })} />
                </Row>
                <Row
                  title="Match refresh rate to the video"
                  detail="Switches the display to a rate that fits the video's frame rate (for example 119.88 Hz for 23.976 fps films) for smoother motion, and back when you stop. The screen may go black for a moment."
                >
                  <Toggle on={Boolean(settings.matchRefresh)} onToggle={() => change({ matchRefresh: !settings.matchRefresh })} />
                </Row>
              </div>
            </>
          )}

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
            {settings.subtitlePosition === undefined ? null : (
              <Row
                title="Subtitle position"
                detail="Where subtitles sit in widescreen films. In the black bars puts them below the picture when there are bars above and below it."
              >
                <div className="flex gap-0.5 rounded-lg border border-line bg-bg p-[3px]">
                  {SUBTITLE_POSITIONS.map((position) => {
                    const on = settings.subtitlePosition === position.value;
                    return (
                      <button
                        key={position.value}
                        type="button"
                        className="h-8 whitespace-nowrap rounded-md px-3 text-[13px]"
                        style={{ background: on ? '#1C1C21' : 'transparent', color: on ? '#F2F0EB' : '#A8A6A0', fontWeight: on ? 500 : 400 }}
                        onClick={() => change({ subtitlePosition: position.value })}
                      >
                        {position.label}
                      </button>
                    );
                  })}
                </div>
              </Row>
            )}
          </div>
        </>
      )}

      {!graphics ? null : (
        <>
          <div className="mb-2.5 mt-7 font-mono text-[11px] uppercase tracking-[0.08em] text-text-3">Graphics</div>
          <p className="-mt-1 mb-3 text-[13px] leading-relaxed text-text-3">
            How the app draws its window. If you see black squares, flicker or jumpy scrolling, try another mode. Changes apply after a restart.
            {graphics.reverted ? ' The last mode you picked didn’t start, so the app went back to Standard.' : ''}
          </p>
          {graphics.unlimitedFps === undefined ? null : (
            <div className="mb-3 overflow-hidden rounded-xl border border-line bg-surface-1">
              <Row
                first
                title="Match the display's refresh rate"
                detail="Pages scroll and animate at your display's rate (120 Hz, 165 Hz and so on). Turn off to cap them at 60 fps: less smooth, but uses less CPU and GPU, and may stop flicker on some NVIDIA cards."
              >
                <Toggle on={graphics.unlimitedFps} onToggle={unlimitedFpsToggle} />
              </Row>
            </div>
          )}
          <div className="overflow-hidden rounded-xl border border-line bg-surface-1">
            {GRAPHICS_MODES.map((option, index) => {
              const on = graphics.mode === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`flex w-full items-center gap-6 p-5 text-left ${index ? 'border-t border-line' : ''}`}
                  onClick={() => graphicsChoose(option.value)}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-medium">
                      {option.title}
                      {graphics.active === option.value ? <span className="ml-2 font-mono text-[11px] font-normal uppercase tracking-[0.08em] text-text-3">In use</span> : null}
                    </div>
                    <div className="mt-1 text-[13px] leading-relaxed text-text-3">{option.detail}</div>
                  </div>
                  <span
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2"
                    style={{ borderColor: on ? '#E8BC5A' : '#4A4943' }}
                  >
                    {on ? <span className="h-2.5 w-2.5 rounded-full bg-accent" /> : null}
                  </span>
                </button>
              );
            })}
          </div>
          {graphicsPending ? (
            <div className="mt-4 flex items-center gap-4">
              <button
                type="button"
                className="flex h-10 items-center whitespace-nowrap rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on hover:bg-accent-hover"
                onClick={() => { void window.mediaNinja?.graphics?.restart(); }}
              >
                Restart now
              </button>
              <span className="text-[13px] text-text-3">If the window comes back broken, right-click the tray icon and pick “Reset graphics and restart”.</span>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
};
