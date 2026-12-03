import { useEffect, useRef, useState } from 'react';
import { ILiveTvChannel } from '../../types';
import { BackIcon, CaptionsIcon, ChevronIcon, FullscreenIcon, GuideIcon, LiveBadge, PauseIcon, PlayIcon, SpeakerIcon } from './live-bits';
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
  channel: ILiveTvChannel;
  program: ILiveNow | null;
  now: number;
  onStart: () => void;
  onFullscreen: (on: boolean) => void;
  onStep: (by: number) => void;
}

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

/**
 * The live video: a 16:9 box in the hero, or the whole window (full screen) with the guide's
 * controls laid over it. One <video> either way, so switching doesn't retune the channel.
 */
export const LivePlayer = ({ setVideo, stream, started, fullscreen, channel, program, now, onStart, onFullscreen, onStep }: ILivePlayerProps) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [idle, setIdle] = useState(false);
  const idleTimer = useRef(0);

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
  const progress = program ? spanProgress(program, now) : 0;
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
        : 'relative aspect-video shrink-0 overflow-hidden rounded-[10px] bg-black outline outline-1 -outline-offset-1 outline-white/[0.08]'}
      style={fullscreen ? undefined : { width: 'min(620px, calc(38vh * 16 / 9), 50%)', minWidth: 324 }}
      onMouseMove={wake}
    >
      <video ref={setVideo} className="absolute inset-0 h-full w-full object-contain" playsInline onClick={started ? stream.togglePause : undefined} />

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
                <div className="h-[5px] rounded-[3px] bg-white/[0.18]"><div className="h-full rounded-[3px] bg-accent" style={{ width: `${progress * 100}%` }} /></div>
              </>
            ) : null}
            <div className="mt-3.5 flex items-center gap-1.5">
              <button type="button" title={paused || !started ? 'Play (Space)' : 'Pause (Space)'} className="flex h-10 w-10 items-center justify-center rounded-full bg-text-1 text-bg" onClick={togglePlay}>
                {paused || !started ? <PlayIcon size={18} /> : <PauseIcon size={18} />}
              </button>
              {started ? <span className="ml-3"><LiveBadge big paused={paused} onClick={stream.goLive} /></span> : null}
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
            {started ? <LiveBadge paused={paused} /> : null}
          </div>
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2 bg-gradient-to-t from-black/90 to-transparent px-3 pb-2.5 pt-10">
            {program ? (
              <div className="mx-1 h-1 rounded-sm bg-white/[0.18]"><div className="h-full rounded-sm bg-accent" style={{ width: `${progress * 100}%` }} /></div>
            ) : null}
            <div className="flex items-center gap-1">
              <button type="button" title={paused || !started ? 'Play (Space)' : 'Pause (Space)'} className="flex h-9 w-9 items-center justify-center rounded-full bg-text-1 text-bg hover:bg-white" onClick={togglePlay}>
                {paused || !started ? <PlayIcon /> : <PauseIcon />}
              </button>
              {program ? <span className="ml-2.5 whitespace-nowrap font-mono text-xs text-[#D6D3CC]">{timeLabel(program.start)} – {timeLabel(program.stop)}</span> : null}
              {paused ? (
                <button type="button" className="ml-2 flex h-7 items-center whitespace-nowrap rounded-[14px] bg-white/[0.12] px-2.5 text-xs font-medium hover:bg-white/20" onClick={stream.goLive}>Go live</button>
              ) : null}
              <div className="ml-auto flex items-center gap-0.5">
                <RoundButton title={ccTitle} size={36} active={stream.captionsOn} onClick={stream.toggleCaptions}><CaptionsIcon /></RoundButton>
                <RoundButton title="Mute (M)" size={36} onClick={stream.toggleMute}><SpeakerIcon muted={stream.muted} /></RoundButton>
                <RoundButton title="Full screen (F)" size={36} onClick={() => onFullscreen(true)}><FullscreenIcon /></RoundButton>
              </div>
            </div>
          </div>
        </>
      )}
      {status}
    </div>
  );
};
