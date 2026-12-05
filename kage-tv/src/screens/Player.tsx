import type { ILiveTvChannel, ILiveTvProgram } from '@kage/shared';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { go, IPlayerParams, useRouter } from '../app/router';
import { api } from '../app/session';
import { useSettings } from '../app/settings';
import { useClock } from '../app/TopBar';
import { focus } from '../nav/focus';
import { useAction } from '../nav/input';
import { platform } from '../platform';
import { useAudio } from '../player/audio';
import { setGuideFocus } from '../player/live';
import { liveTune, useLiveSession } from '../player/LiveSession';
import { ITrackOption, useFilePlayer } from '../player/video';
import { clock, timeOfDay } from '../lib/format';
import { useQuery } from '../lib/query';
import { ChannelTile } from '../ui/ChannelTile';
import { F } from '../ui/Focusable';
import { Back10Icon, CcIcon, Fwd30Icon, GuideIcon, LiveEdgeIcon, PauseIcon, PlayIcon } from '../ui/icons';
import { IPickerSection, SidePicker, useHints } from '../ui/overlays';
import { Btn, Loading } from '../ui/parts';
import { useRecordings } from './live-recordings';
import { ScreenProps } from './types';

const HIDE_MS = 6000;

/** The controls show on any input and hide after a quiet while (not while paused). */
const useOverlay = (keepOpen: boolean) => {
  const [ov, setOv] = useState(true);
  const timer = useRef(0);
  const keepRef = useRef(keepOpen);
  keepRef.current = keepOpen;
  const poke = useCallback(() => {
    setOv(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { if (!keepRef.current) setOv(false); }, HIDE_MS);
  }, []);
  useEffect(() => {
    poke();
    return () => window.clearTimeout(timer.current);
  }, [poke]);
  useEffect(() => { if (!keepOpen) poke(); }, [keepOpen, poke]);
  return { ov, poke, hide: () => setOv(false) };
};

/** A big control (icon over a label). */
const Ctl = ({ k, icon, label, onOk, auto, dim, wide }: { k: string; icon: ReactNode; label: string; onOk: () => void; auto?: boolean; dim?: boolean; wide?: boolean }) => (
  <F k={k} auto={auto} onOk={onOk} style={{ width: wide ? 148 : 128, height: 120, borderRadius: 20, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, fontSize: 19, fontWeight: 500, opacity: dim ? 0.4 : 1, flexShrink: 0 }}>
    {icon}
    <span className="ellip" style={{ maxWidth: '100%', padding: '0 6px' }}>{label}</span>
  </F>
);

interface IChromeProps {
  ov: boolean;
  tile?: ILiveTvChannel;
  title: string;
  sub: string;
  badge?: ReactNode;
  left: string;
  right: string;
  /** 0–1 */
  pos: number;
  buf: number;
  controls: ReactNode;
  extra?: ReactNode;
}

/** The design's player overlay: top title bar, bottom scrub bar and controls. Faded out (not unmounted) when hidden. */
const Chrome = ({ ov, tile, title, sub, badge, left, right, pos, buf, controls, extra }: IChromeProps) => {
  const now = useClock();
  const pct = (x: number) => `${Math.max(0, Math.min(1, x)) * 100}%`;
  return (
    <>
      <div style={{ position: 'absolute', inset: 0, opacity: ov ? 1 : 0, transition: 'opacity .25s ease', pointerEvents: ov ? 'auto' : 'none' }}>
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg,#000000b3 0%,#00000000 26%,#00000000 52%,#000000e6 100%)' }} />
        <div style={{ position: 'absolute', left: 'var(--pad)', right: 'var(--pad)', top: 64, display: 'flex', alignItems: 'center', gap: 24 }}>
          {tile ? <ChannelTile channel={tile} width={144} height={80} fontSize={24} /> : null}
          <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="display ellip" style={{ fontSize: 52, lineHeight: 1.05 }}>{title}</div>
            {sub ? <div className="ellip t2" style={{ fontSize: 26 }}>{sub}</div> : null}
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
            {badge}
            <span className="mono t2" style={{ fontSize: 24, marginLeft: 12 }}>{timeOfDay(now)}</span>
          </div>
        </div>
        <div style={{ position: 'absolute', left: 'var(--pad)', right: 'var(--pad)', bottom: 72, display: 'flex', flexDirection: 'column', gap: 28 }}>
          <div className="mono t2" style={{ display: 'flex', alignItems: 'center', gap: 24, fontSize: 22 }}>
            <span style={{ flexShrink: 0 }}>{left}</span>
            <div style={{ flex: 1, position: 'relative', height: 8, borderRadius: 4, background: '#ffffff2e' }}>
              <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: pct(buf), borderRadius: 4, background: '#ffffff59' }} />
              <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: pct(pos), borderRadius: 4, background: 'var(--gold)' }} />
              <div style={{ position: 'absolute', top: '50%', left: pct(pos), width: 22, height: 22, margin: '-11px 0 0 -11px', borderRadius: '50%', background: 'var(--tx)' }} />
            </div>
            <span style={{ flexShrink: 0 }}>{right}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'center', gap: 12 }}>{controls}</div>
        </div>
      </div>
      {extra}
    </>
  );
};

const LiveBadge = ({ behind, rec }: { behind: number; rec: boolean }) => (
  <>
    <span className={`badge${behind > 0 ? '' : ' live'}`} style={{ height: 40, padding: '0 14px', borderRadius: 8, fontSize: 20, background: behind > 0 ? '#ffffff26' : undefined, gap: 10 }}>
      <span className="dot" style={{ width: 10, height: 10 }} />
      {behind > 0 ? `−${clock(behind)}` : 'LIVE'}
    </span>
    {rec ? <span className="badge rec" style={{ height: 40, padding: '0 14px', borderRadius: 8, fontSize: 20, gap: 10 }}><span className="dot" style={{ width: 10, height: 10 }} />REC</span> : null}
  </>
);

const ErrorView = ({ message, retry }: { message: string; retry: () => void }) => (
  <div className="loading" style={{ flexDirection: 'column', gap: 28, background: '#000' }}>
    <div style={{ fontSize: 30, color: 'var(--tx2)', maxWidth: 1000, textAlign: 'center' }}>{message}</div>
    <div style={{ display: 'flex', gap: 20 }}>
      <Btn k="err-retry" auto onOk={retry}>Try again</Btn>
      <Btn k="err-back" onOk={() => useRouter.getState().pop()}>Back</Btn>
    </div>
  </div>
);

const tracksPicker = (audio: ITrackOption[], subs: ITrackOption[], setAudio: (id: number) => void, setSub: (id: number | null) => void, subsNote: string): IPickerSection[] => {
  const sections: IPickerSection[] = [];
  if (audio.length) sections.push({ title: 'Audio', options: audio.map((a) => ({ key: `a${a.id}`, label: a.label, sub: a.sub, selected: a.selected, onPick: () => setAudio(a.id) })) });
  const anySub = subs.some((s) => s.selected);
  sections.push({
    title: 'Subtitles',
    options: [
      { key: 'soff', label: 'Off', sub: subs.length ? undefined : subsNote || 'This file has no subtitles', selected: !anySub, onPick: () => setSub(null) },
      ...subs.map((s) => ({ key: `s${s.id}`, label: s.label, sub: s.sub, selected: s.selected, onPick: () => setSub(s.id) })),
    ],
  });
  return sections;
};

// ---------------------------------------------------------------------------------------------

type FileParams = Extract<IPlayerParams, { kind: 'file' }>;

const FilePlayer = ({ params, video }: { params: FileParams; video: HTMLVideoElement | null }) => {
  const np = platform.nativePlayer;
  const autoplayNext = useSettings((s) => s.autoplayNext);
  const [picker, setPicker] = useState(false);
  const exitRef = useRef(false);

  const onEnded = () => {
    const s = ctl.session;
    if (exitRef.current) return;
    exitRef.current = true;
    if (autoplayNext && s?.nextFileId) {
      useRouter.getState().replace('player', {
        kind: 'file', fileId: s.nextFileId, itemKind: 'episode', itemId: '', title: params.title, subtitle: s.nextTitle ?? '', start: 0,
      });
    } else useRouter.getState().pop();
  };
  const ctl = useFilePlayer(np, video, params.fileId, params.start ?? 0, onEnded);
  const { ov, poke } = useOverlay(ctl.paused || picker);

  // Resume point, every 10 s and on leaving.
  const itemKind = params.itemKind;
  const itemId = itemKind === 'recording'
    ? params.fileId
    : (itemKind === 'episode' ? ctl.session?.file.episodeId : ctl.session?.file.movieId) || params.itemId;
  const saveRef = useRef(() => undefined as void);
  saveRef.current = () => {
    if (!ctl.ready || !itemId || !ctl.duration || ctl.position < 5) return;
    void api.progressSave({ itemKind, itemId, positionSeconds: Math.floor(ctl.position), durationSeconds: Math.floor(ctl.duration) }).catch(() => undefined);
  };
  useEffect(() => {
    const timer = window.setInterval(() => { if (!ctl.paused) saveRef.current(); }, 10_000);
    return () => window.clearInterval(timer);
  }, [ctl.paused]);
  useEffect(() => () => saveRef.current(), []);
  useEffect(() => { if (ctl.paused) saveRef.current(); }, [ctl.paused]);

  // Skip intro / recap / preview; at the credits, the next episode.
  const seg = (ctl.session?.segments ?? []).find((s) => ctl.position >= s.startSeconds && ctl.position < s.endSeconds - 2);
  const skip = seg
    ? seg.kind === 'credits'
      ? ctl.session?.nextFileId ? { label: 'Next episode', run: () => onEnded() } : null
      : { label: seg.kind === 'intro' ? 'Skip intro' : seg.kind === 'recap' ? 'Skip recap' : 'Skip preview', run: () => ctl.seekTo(seg.endSeconds) }
    : null;

  useAction((action) => {
    if (picker) return false;
    if (!ov) {
      switch (action) {
        case 'back': return false;
        case 'left': case 'rewind': ctl.seekBy(-10); poke(); return true;
        case 'right': case 'forward': ctl.seekBy(30); poke(); return true;
        case 'playPause': case 'play': case 'pause': ctl.togglePause(); poke(); return true;
        case 'ok':
          if (skip) {
            skip.run();
            return true;
          }
          poke();
          return true;
        case 'menu': return false;
        default: poke(); return true;
      }
    }
    poke();
    switch (action) {
      case 'playPause': ctl.togglePause(); return true;
      case 'play': ctl.play(); return true;
      case 'pause': ctl.pause(); return true;
      case 'rewind': ctl.seekBy(-10); return true;
      case 'forward': ctl.seekBy(30); return true;
      default: return false;
    }
  });
  useHints(picker ? null : ov ? [['OK', 'Select'], ['Back', 'Exit']] : skip ? [['OK', skip.label]] : []);

  useEffect(() => { void np?.setSubtitleLift?.(ov ? 0.3 : 0); }, [np, ov]);

  if (ctl.error) return <ErrorView message={ctl.error} retry={ctl.retry} />;
  const dur = ctl.duration || 1;
  return (
    <>
      {!ctl.ready ? <Loading cover="black" /> : ctl.buffering ? <Loading cover="dim" label="Buffering" /> : null}
      <Chrome
        ov={ov && ctl.ready}
        title={params.title || ctl.session?.title || ''}
        sub={params.subtitle ?? ctl.session?.subtitle ?? ''}
        left={clock(ctl.position)}
        right={`−${clock(Math.max(0, ctl.duration - ctl.position))}`}
        pos={ctl.position / dur}
        buf={ctl.buffered / dur}
        controls={(
          <>
            <Ctl k="ctl-back" icon={<Back10Icon size={40} />} label="Back 10s" onOk={() => ctl.seekBy(-10)} />
            <Ctl k="ctl-play" auto icon={ctl.paused ? <PlayIcon size={40} /> : <PauseIcon size={40} />} label={ctl.paused ? 'Play' : 'Pause'} onOk={ctl.togglePause} />
            <Ctl k="ctl-fwd" icon={<Fwd30Icon size={40} />} label="Fwd 30s" onOk={() => ctl.seekBy(30)} />
            <Ctl k="ctl-cc" icon={<CcIcon size={40} />} label="Audio & subs" onOk={() => setPicker(true)} />
          </>
        )}
        extra={skip && ctl.ready ? (
          <div style={{ position: 'absolute', right: 'var(--pad)', bottom: ov ? 300 : 96, transition: 'bottom .25s ease' }}>
            <Btn k="ctl-skip" onOk={skip.run}>{skip.label}</Btn>
          </div>
        ) : null}
      />
      {picker ? (
        <SidePicker title="Audio & subtitles" onClose={() => setPicker(false)} sections={tracksPicker(ctl.audio, ctl.subs, ctl.setAudio, ctl.setSub, ctl.subsNote)} />
      ) : null}
    </>
  );
};

// ---------------------------------------------------------------------------------------------

/** The controls over a live channel. The stream itself is the live session's (player/LiveSession), so it carries on in the guide's preview tile. */
const LivePlayer = ({ startChannel }: { startChannel: string }) => {
  const np = platform.nativePlayer;
  const session = useLiveSession();
  const channelId = session.channelId ?? startChannel;
  const [picker, setPicker] = useState(false);
  const channels = useQuery('live:channels', () => api.liveChannels(), { staleMs: 60_000 });
  const list = (channels.data?.channels ?? []).filter((c) => !c.hidden);
  const channel = session.channel;
  const { ctl } = session;
  const { ov, poke } = useOverlay(ctl.paused || picker);
  const recordings = useRecordings();

  // This player's channel plays (a new one replaces whatever the session had).
  useEffect(() => { liveTune(startChannel); }, [startChannel]);

  // What's on: the guide around now for this channel (refreshed each half hour).
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const bucket = Math.floor(now / 1_800_000);
  const progs = useQuery(`live:on:${channelId}:${bucket}`, () => api.livePrograms([channelId], bucket * 1_800_000 - 3_600_000, bucket * 1_800_000 + 3 * 3_600_000), { staleMs: 600_000 });
  const fromGuide = (progs.data?.[channelId] ?? []).find((p) => p.start <= now && p.stop > now);
  const program: Pick<ILiveTvProgram, 'start' | 'stop' | 'title' | 'headline' | 'secondary'> | null = fromGuide
    ?? (channel?.now && channel.now.stop > now ? { ...channel.now, secondary: null } : null);
  const mark = program ? recordings.markOf(channelId, program) : null;

  const step = (d: number) => {
    if (!list.length) return;
    const i = Math.max(0, list.findIndex((c) => c.id === channelId));
    liveTune(list[(i + d + list.length) % list.length].id);
    poke();
  };
  const toggleRec = () => {
    if (program) void recordings.toggle(channelId, program, program.headline || program.title);
    poke();
  };
  const toGuide = () => {
    const key = program ? `${channelId}|${program.start}` : null;
    if (key) setGuideFocus(key);
    focus.forget('live');
    const { stack, pop } = useRouter.getState();
    if (stack[stack.length - 2]?.screen === 'live') pop();
    else go('live', key ? { focusKey: key } : undefined);
  };

  useAction((action) => {
    if (picker) return false;
    // Back is the Guide button: the channel keeps playing in the guide's preview tile.
    if (action === 'back') {
      toGuide();
      return true;
    }
    if (action === 'record') {
      toggleRec();
      return true;
    }
    if (!ov) {
      switch (action) {
        case 'up': step(-1); return true;
        case 'down': step(1); return true;
        case 'left': case 'rewind': ctl.seekBy(-10); poke(); return true;
        case 'right': case 'forward': ctl.seekBy(30); poke(); return true;
        case 'playPause': case 'play': case 'pause': ctl.togglePause(); poke(); return true;
        case 'menu': return false;
        default: poke(); return true;
      }
    }
    poke();
    switch (action) {
      case 'playPause': ctl.togglePause(); return true;
      case 'play': ctl.play(); return true;
      case 'pause': ctl.pause(); return true;
      case 'rewind': ctl.seekBy(-10); return true;
      case 'forward': ctl.seekBy(30); return true;
      default: return false;
    }
  });
  useHints(picker ? null : ov ? [['OK', 'Select'], ['R', 'Record'], ['Back', 'Guide']] : []);
  useEffect(() => { void np?.setSubtitleLift?.(ov ? 0.3 : 0); }, [np, ov]);

  if (session.channelsLoading || !session.channelId) return <Loading cover="black" />;
  if (!channel) return <ErrorView message={session.channelsError || "This channel isn't in the guide any more."} retry={session.reloadChannels} />;
  if (ctl.state === 'error') return <ErrorView message={ctl.error || "Couldn't play this channel."} retry={ctl.retry} />;

  const len = program ? program.stop - program.start : 1;
  const elapsed = program ? now - program.start : 0;
  const pickerSections: IPickerSection[] = [{
    title: 'Captions',
    options: [
      { key: 'off', label: 'Off', sub: ctl.captionsFound ? undefined : 'This channel sends no captions', selected: !ctl.captionsOn, onPick: () => { if (ctl.captionsOn) ctl.toggleCaptions(); } },
      ...(ctl.captionsFound ? [{ key: 'on', label: 'On', selected: ctl.captionsOn, onPick: () => { if (!ctl.captionsOn) ctl.toggleCaptions(); } }] : []),
    ],
  }];
  return (
    <>
      {ctl.state === 'tuning' ? (ctl.started ? <Loading cover="dim" label="Buffering" /> : <Loading cover="black" label="Tuning" />) : null}
      <Chrome
        ov={ov}
        tile={channel}
        title={program ? program.headline || program.title : channel.name}
        sub={[program?.secondary, channel.name].filter(Boolean).join(' · ')}
        badge={<LiveBadge behind={ctl.behind} rec={Boolean(mark?.on)} />}
        left={program ? timeOfDay(program.start) : ''}
        right={program ? timeOfDay(program.stop) : ''}
        pos={program ? (elapsed - ctl.behind * 1000) / len : 1}
        buf={program ? elapsed / len : 1}
        controls={(
          <>
            <Ctl k="ctl-back" icon={<Back10Icon size={40} />} label="Back 10s" onOk={() => ctl.seekBy(-10)} dim={!ctl.canBack} />
            <Ctl k="ctl-play" auto icon={ctl.paused ? <PlayIcon size={40} /> : <PauseIcon size={40} />} label={ctl.paused ? 'Play' : 'Pause'} onOk={ctl.togglePause} />
            <Ctl k="ctl-fwd" icon={<Fwd30Icon size={40} />} label="Fwd 30s" onOk={() => ctl.seekBy(30)} dim={ctl.behind === 0} />
            {ctl.behind > 0 ? <Ctl k="ctl-live" icon={<LiveEdgeIcon size={40} />} label="Go live" onOk={() => { ctl.goLive(); focus.focusKey('ctl-play'); }} /> : null}
            <div style={{ width: 2, height: 64, background: '#ffffff26', margin: '28px 12px 0' }} />
            <Ctl
              k="ctl-rec"
              wide
              icon={<span style={{ width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--red)', boxShadow: '0 0 0 3px #0B0B0D66' }} /></span>}
              label={mark?.on ? 'Stop rec' : 'Record'}
              onOk={toggleRec}
              dim={!program}
            />
            <Ctl k="ctl-guide" icon={<GuideIcon size={40} />} label="Guide" onOk={toGuide} />
            {np ? null : <Ctl k="ctl-cc" icon={<CcIcon size={40} />} label="Captions" onOk={() => setPicker(true)} />}
          </>
        )}
      />
      {picker ? <SidePicker title="Captions" onClose={() => setPicker(false)} sections={pickerSections} /> : null}
    </>
  );
};

// ---------------------------------------------------------------------------------------------

/** Full-screen video: a library file or a live channel. mpv in the desktop app, else a <video>. */
export const PlayerScreen = ({ params }: ScreenProps<'player'>) => {
  const native = Boolean(platform.nativePlayer);
  const isLive = params.kind === 'live';
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);

  useEffect(() => {
    useAudio.getState().pause();
    // mpv draws under the page: the page goes see-through (the live session does this for live).
    if (!native || isLive) return undefined;
    document.documentElement.classList.add('native-video');
    return () => document.documentElement.classList.remove('native-video');
  }, [native, isLive]);

  // Live video is the live session's, drawn under this layer.
  return (
    <div className="layer" style={{ background: native || isLive ? 'transparent' : '#000' }}>
      {native || isLive ? null : <video ref={setVideo} playsInline style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#000' }} />}
      {params.kind === 'live'
        ? <LivePlayer startChannel={params.channelId} />
        : <FilePlayer key={params.fileId} params={params} video={video} />}
    </div>
  );
};
