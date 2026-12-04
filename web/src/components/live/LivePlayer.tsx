import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ILiveTvChannel } from '../../types';
import {
  BackIcon, CaptionsIcon, ChevronIcon, FullscreenIcon, GuideIcon, LiveBadge, PauseIcon, PlayerSizeIcon, PlayIcon, SkipIcon, SpeakerIcon, VolumeIcon,
} from './live-bits';
import { RecBadge } from './LiveRecord';
import { minutesLeft, Span, spanProgress, timeLabel } from './live-format';
import { useLiveStream } from './useLiveStream';

export interface ILiveNow extends Span {
  title: string;
  episode: string | null;
}

interface ILivePlayerProps {
  setVideo: (el: HTMLVideoElement | null) => void;
  stream: ReturnType<typeof useLiveStream>;
  /** A stream was asked for (Play or a channel picked); before that the box offers Play. */
  started: boolean;
  fullscreen: boolean;
  /** The hero's larger size (T). */
  big: boolean;
  channel: ILiveTvChannel;
  program: ILiveNow | null;
  now: number;
  onStart: () => void;
  onFullscreen: (on: boolean) => void;
  onBig: () => void;
  onStep: (by: number) => void;
  /** The program on now is being recorded (REC). */
  recording: boolean;
}

/** The program's bar: played up to the picture (gold), and on to live (dimmer) when behind. */
const ProgramBar = ({ program, now, behind, thick }: { program: Span; now: number; behind: number; thick?: boolean }) => {
  const live = spanProgress(program, now);
  const at = spanProgress(program, now - behind * 1000);
  return (
    <div className={`relative rounded-sm bg-white/[0.18] ${thick ? 'h-[5px]' : 'h-1'}`}>
      {behind ? <div className="absolute inset-y-0 left-0 rounded-sm bg-white/[0.32]" style={{ width: `${live * 100}%` }} /> : null}
      <div className="absolute inset-y-0 left-0 rounded-sm bg-accent" style={{ width: `${at * 100}%` }} />
      {behind ? <div className="absolute -top-1 h-[calc(100%+8px)] w-0.5 -translate-x-1/2 rounded-sm bg-text-1" style={{ left: `${live * 100}%` }} title="Live" /> : null}
    </div>
  );
};

const RoundButton = ({ title, onClick, size, active, children }: {
  title: string; onClick: () => void; size: number; active?: boolean; children: React.ReactNode;
}) => (
  <button
    type="button"
    title={title}
    className="flex shrink-0 items-center justify-center rounded-full hover:bg-white/[0.12]"
    style={{ width: size, height: size, color: active ? '#E8BC5A' : '#F2F0EB' }}
    onClick={onClick}
  >
    {children}
  </button>
);

/** The hero's mute button, with a volume slider above it while the pointer is over either. */
const VolumeControl = ({ stream }: { stream: ILivePlayerProps['stream'] }) => {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef(0);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const shown = stream.muted ? 0 : stream.volume;
  const pick = (event: React.PointerEvent) => {
    const track = trackRef.current;
    if (!track) return;
    const box = track.getBoundingClientRect();
    stream.setVolume((box.bottom - event.clientY) / box.height);
  };
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  return (
    <div
      className="relative"
      onMouseEnter={() => {
        window.clearTimeout(closeTimer.current);
        setOpen(true);
      }}
      onMouseLeave={() => {
        window.clearTimeout(closeTimer.current);
        closeTimer.current = window.setTimeout(() => setOpen(false), 250);
      }}
    >
      {open ? (
        <div className="absolute bottom-9 left-1/2 z-[2] -translate-x-1/2 pb-2">
          <div className="flex w-10 flex-col items-center gap-2 rounded-[20px] border border-line bg-[#141417f2] pb-2.5 pt-3 shadow-[0_16px_40px_#000000b3] backdrop-blur-[16px]">
            <div
              ref={trackRef}
              role="slider"
              aria-label="Volume"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(shown * 100)}
              className="flex h-[100px] w-6 cursor-pointer touch-none justify-center"
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.setPointerCapture(event.pointerId);
                pick(event);
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(event);
              }}
            >
              <div className="relative h-full w-1 rounded-sm bg-white/[0.18]">
                <div className="absolute inset-x-0 bottom-0 rounded-sm bg-text-1" style={{ height: `${shown * 100}%` }} />
                <div className="absolute left-1/2 -mb-1.5 -ml-1.5 h-3 w-3 rounded-full bg-text-1 shadow-[0_2px_6px_#00000080]" style={{ bottom: `${shown * 100}%` }} />
              </div>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-text-2">{Math.round(shown * 100)}</span>
          </div>
        </div>
      ) : null}
      <button
        type="button"
        title="Mute (M)"
        className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/[0.12]"
        style={{ background: open ? '#ffffff1f' : undefined }}
        onClick={stream.toggleMute}
      >
        <VolumeIcon muted={stream.muted} volume={stream.volume} />
      </button>
    </div>
  );
};

/**
 * The live video: a 16:9 box in the hero, or the whole window (full screen) with the guide's
 * controls laid over it. One <video> either way, so switching doesn't retune the channel.
 */
export const LivePlayer = ({ setVideo, stream, started, fullscreen, big, channel, program, now, onStart, onFullscreen, onBig, onStep, recording }: ILivePlayerProps) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [idle, setIdle] = useState(false);
  const idleTimer = useRef(0);

  // Larger / smaller (T): the layout changes once and the player zooms from its old size with a
  // transform. Animating `width` re-laid out the panel and the whole guide every frame (choppy).
  // The width is tracked with a ResizeObserver: its size ignores transforms, and it reports after
  // the layout effect below, so `shownWidth` still holds the size before the change there.
  const shownWidth = useRef(0);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    shownWidth.current = box.offsetWidth;
    const observer = new ResizeObserver(() => { shownWidth.current = box.offsetWidth; });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const lastBig = useRef(big);
  useLayoutEffect(() => {
    const box = boxRef.current;
    const from = shownWidth.current;
    if (!box || lastBig.current === big) return;
    lastBig.current = big;
    if (fullscreen || !from || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const to = box.offsetWidth;
    if (Math.abs(to - from) < 2) return;
    box.getAnimations().forEach((animation) => animation.cancel());
    box.animate(
      [{ transform: `scale(${from / to})` }, { transform: 'none' }],
      { duration: 300, easing: 'cubic-bezier(.4,0,.2,1)' },
    );
  }, [big, fullscreen]);

  // The browser's full screen follows ours (Esc there brings back the guide).
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    if (fullscreen && !document.fullscreenElement) void box.requestFullscreen?.().catch(() => undefined);
    if (!fullscreen && document.fullscreenElement === box) void document.exitFullscreen().catch(() => undefined);
    const onChange = () => {
      if (fullscreen && !document.fullscreenElement) onFullscreen(false);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [fullscreen, onFullscreen]);

  // Full screen: the controls fade after a few still seconds.
  const wake = () => {
    setIdle(false);
    window.clearTimeout(idleTimer.current);
    if (fullscreen) idleTimer.current = window.setTimeout(() => setIdle(true), 3000);
  };
  useEffect(() => {
    wake();
    return () => window.clearTimeout(idleTimer.current);
  }, [fullscreen]); // eslint-disable-line react-hooks/exhaustive-deps

  const paused = started && stream.paused;
  const behind = started ? stream.behind : 0;
  const skip = (seconds: number, size: number) => (
    <RoundButton
      title={seconds < 0 ? 'Back 10 seconds (←)' : behind ? 'Forward 30 seconds (→)' : 'Already live'}
      size={size}
      onClick={() => stream.seekBy(seconds)}
    >
      <span className={(seconds < 0 ? stream.canBack : behind > 0) ? '' : 'opacity-35'}><SkipIcon back={seconds < 0} seconds={Math.abs(seconds)} size={size > 40 ? 24 : 20} /></span>
    </RoundButton>
  );
  const togglePlay = started ? stream.togglePause : onStart;
  const ccTitle = stream.captionsFound ? (stream.captionsOn ? 'Subtitles off' : 'Subtitles on') : 'This channel has no subtitles';

  const status = !started ? (
    <button type="button" className="absolute inset-0 flex items-center justify-center" onClick={onStart} aria-label={`Watch ${channel.name}`}>
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-text-1 text-bg hover:bg-white"><PlayIcon size={26} /></span>
    </button>
  ) : stream.state === 'tuning' ? (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span className="rounded-full bg-black/70 px-4 py-2 text-sm text-text-2">Tuning…</span>
    </div>
  ) : stream.state === 'error' ? (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center">
      <p className="m-0 text-sm text-text-1">{stream.error}</p>
      <button type="button" className="rounded-lg bg-surface-3 px-4 py-2 text-sm font-medium hover:bg-line" onClick={stream.retry}>Try again</button>
    </div>
  ) : null;

  return (
    <div
      ref={boxRef}
      className={fullscreen
        ? `fixed inset-0 z-50 overflow-hidden bg-black ${idle ? 'cursor-none' : ''}`
        : 'relative z-10 aspect-video shrink-0 origin-top-left overflow-hidden rounded-[10px] bg-black outline outline-1 -outline-offset-1 outline-white/[0.08]'}
      style={fullscreen ? undefined : {
        // Larger (T): up to 1120px or 60% of the window's height, leaving 420px for what's on.
        width: big
          ? 'max(min(620px, calc(38vh * 16 / 9), 50%), min(1120px, calc(60vh * 16 / 9), calc(100% - 420px)))'
          : 'min(620px, calc(38vh * 16 / 9), 50%)',
        minWidth: 324,
      }}
      onMouseMove={wake}
    >
      <video ref={setVideo} className="absolute inset-0 h-full w-full object-contain" playsInline onClick={started ? stream.togglePause : undefined} />
      {/* Under the controls, so their buttons (size, full screen, volume) work before playback starts. */}
      {status}

      {fullscreen ? (
        <div className={`transition-opacity duration-300 ${idle ? 'pointer-events-none opacity-0' : 'opacity-100'}`}>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[180px] bg-gradient-to-b from-black/80 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[240px] bg-gradient-to-t from-black/90 to-transparent" />
          <div className="absolute inset-x-0 top-0 flex items-start gap-4 px-8 py-6">
            <RoundButton title="Back to guide (Esc)" size={44} onClick={() => onFullscreen(false)}><BackIcon /></RoundButton>
            <div className="flex min-w-0 flex-col gap-1 pt-0.5">
              <div className="font-display text-[22px] font-bold leading-tight tracking-[-0.01em]">{program?.title ?? channel.name}</div>
              <div className="flex flex-wrap items-center gap-2 text-sm text-[#D6D3CC]">
                <span>{channel.name}</span>
                {program?.episode ? <><span className="text-text-3">·</span><span>{program.episode}</span></> : null}
              </div>
            </div>
          </div>
          <div className="absolute inset-x-0 bottom-0 px-8 pb-6">
            {program ? (
              <>
                <div className="mb-2.5 flex justify-between font-mono text-xs text-text-2"><span>{timeLabel(program.start)}</span><span>{timeLabel(program.stop)}</span></div>
                <ProgramBar program={program} now={now} behind={behind} thick />
              </>
            ) : null}
            <div className="mt-3.5 flex items-center gap-1.5">
              <button type="button" title={paused || !started ? 'Play (Space)' : 'Pause (Space)'} className="flex h-10 w-10 items-center justify-center rounded-full bg-text-1 text-bg" onClick={togglePlay}>
                {paused || !started ? <PlayIcon size={18} /> : <PauseIcon size={18} />}
              </button>
              {started ? <span className="ml-1.5 flex items-center">{skip(-10, 44)}{skip(30, 44)}</span> : null}
              {started ? <span className="ml-3"><LiveBadge big paused={paused} behind={behind} onClick={stream.goLive} /></span> : null}
              {recording ? <span className="ml-2"><RecBadge /></span> : null}
              {program ? <span className="ml-2.5 font-mono text-sm">{minutesLeft(program, now)}</span> : null}
              <div className="ml-auto flex items-center gap-1">
                <RoundButton title="Previous channel (↑)" size={44} onClick={() => onStep(-1)}><ChevronIcon up size={22} /></RoundButton>
                <RoundButton title="Next channel (↓)" size={44} onClick={() => onStep(1)}><ChevronIcon up={false} size={22} /></RoundButton>
                <RoundButton title={ccTitle} size={44} active={stream.captionsOn} onClick={stream.toggleCaptions}><CaptionsIcon size={22} /></RoundButton>
                <RoundButton title="Mute (M)" size={44} onClick={stream.toggleMute}><SpeakerIcon muted={stream.muted} size={22} /></RoundButton>
                <button type="button" className="ml-2 flex h-10 items-center gap-2 rounded-[20px] bg-white/[0.12] px-4 text-sm font-medium hover:bg-white/20" onClick={() => onFullscreen(false)}>
                  <GuideIcon />Guide
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2.5 bg-gradient-to-b from-black/65 to-transparent px-4 py-3.5">
            {started ? <LiveBadge paused={paused} behind={behind} /> : null}
            {recording ? <RecBadge /> : null}
          </div>
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2 bg-gradient-to-t from-black/90 to-transparent px-3 pb-2.5 pt-10">
            {program ? (
              <div className="mx-1"><ProgramBar program={program} now={now} behind={behind} /></div>
            ) : null}
            <div className="flex items-center gap-1">
              <button type="button" title={paused || !started ? 'Play (Space)' : 'Pause (Space)'} className="flex h-9 w-9 items-center justify-center rounded-full bg-text-1 text-bg hover:bg-white" onClick={togglePlay}>
                {paused || !started ? <PlayIcon /> : <PauseIcon />}
              </button>
              {started ? <>{skip(-10, 36)}{skip(30, 36)}</> : null}
              {program ? <span className="ml-2 min-w-0 truncate whitespace-nowrap font-mono text-xs text-[#D6D3CC]">{timeLabel(program.start)} – {timeLabel(program.stop)}</span> : null}
              {paused || behind ? (
                <button type="button" className="ml-2 flex h-7 items-center whitespace-nowrap rounded-[14px] bg-white/[0.12] px-2.5 text-xs font-medium hover:bg-white/20" onClick={stream.goLive}>Go live</button>
              ) : null}
              <div className="ml-auto flex items-center gap-0.5">
                <RoundButton title={ccTitle} size={36} active={stream.captionsOn} onClick={stream.toggleCaptions}><CaptionsIcon /></RoundButton>
                <VolumeControl stream={stream} />
                <RoundButton title={big ? 'Smaller player (T)' : 'Larger player (T)'} size={36} onClick={onBig}><PlayerSizeIcon big={big} /></RoundButton>
                <RoundButton title="Full screen (F)" size={36} onClick={() => onFullscreen(true)}><FullscreenIcon /></RoundButton>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
