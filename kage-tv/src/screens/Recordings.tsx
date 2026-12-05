import type { ILiveTvChannel, ILiveTvRecording, ILiveTvSeriesRule } from '@kage/shared';
import { useState } from 'react';
import { go } from '../app/router';
import { api } from '../app/session';
import { bytes, clock, dayLabel, plural, timeOfDay } from '../lib/format';
import { playFile } from '../lib/play';
import { useQuery } from '../lib/query';
import { focus } from '../nav/focus';
import { useAction } from '../nav/input';
import { ChannelTile } from '../ui/ChannelTile';
import { F } from '../ui/Focusable';
import { ActionRow, Sheet, useHints } from '../ui/overlays';
import { Chip, Failed, Loading, PageHead, WideCard } from '../ui/parts';
import { gridCell } from '../ui/layout';
import { useRecordings } from './live-recordings';
import { ScreenProps } from './types';

/** 4 columns on a 16:9 stage. */
const CELL = gridCell(4);
const RED = '#FF6369';

type Tab = 'recorded' | 'scheduled';
let tabKept: Tab = 'recorded';

/** What a sheet is open on. */
type Open =
  | { kind: 'recorded'; rec: ILiveTvRecording; confirm?: boolean }
  | { kind: 'scheduled'; rec: ILiveTvRecording }
  | { kind: 'rule'; rule: ILiveTvSeriesRule };

const when = (rec: ILiveTvRecording) => `${dayLabel(rec.start)} ${timeOfDay(rec.start)}`;

const play = (rec: ILiveTvRecording, fromStart = false) => {
  if (!rec.fileId) return;
  playFile({
    fileId: rec.fileId,
    itemKind: 'recording',
    itemId: rec.fileId,
    title: rec.title,
    subtitle: rec.subtitle ?? rec.channelName,
    start: fromStart ? 0 : rec.position || undefined,
  });
};

/** A channel tile from what a recording knows about its channel. */
const channelOf = (channels: Map<string, ILiveTvChannel>, id: string, name: string): Pick<ILiveTvChannel, 'name' | 'logo' | 'logoDark'> => (
  channels.get(id) ?? { name, logo: null, logoDark: false }
);

const Storage = () => {
  const storage = useQuery('live:storage', () => api.liveStorage(), { staleMs: 60_000 });
  const s = storage.data;
  if (!s || s.total == null || s.free == null) return null;
  const used = s.total - s.free;
  const recPct = Math.min(100, (s.recordings / s.total) * 100);
  const otherPct = Math.max(0, Math.min(100 - recPct, ((used - s.recordings) / s.total) * 100));
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
      <span className="mono t3" style={{ fontSize: 20, whiteSpace: 'nowrap' }}>
        {`${bytes(s.free)} free of ${bytes(s.total)}`}{s.hoursLeft != null ? ` · about ${plural(Math.floor(s.hoursLeft), 'hour')}` : ''}
      </span>
      <div style={{ width: 240, height: 8, borderRadius: 4, background: 'var(--line)', display: 'flex', overflow: 'hidden' }}>
        <div style={{ width: `${recPct}%`, background: 'var(--gold)' }} />
        <div style={{ width: `${otherPct}%`, background: '#5A5852' }} />
      </div>
    </div>
  );
};

const Tag = ({ children, red, warn }: { children: string; red?: boolean; warn?: boolean }) => (
  <span className="mono" style={{ height: 30, padding: '0 12px', borderRadius: 6, background: warn ? '#2A1416' : '#1C1C21', color: warn ? '#FFB3B5' : 'var(--tx)', fontSize: 16, fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
    {red || warn ? <span className="dot" style={{ background: RED }} /> : null}{children}
  </span>
);

export const RecordingsScreen = (_props: ScreenProps<'recordings'>) => {
  const recordings = useRecordings();
  const channelsQuery = useQuery('live:channels', () => api.liveChannels(), { staleMs: 60_000 });
  const [tab, setTabState] = useState<Tab>(tabKept);
  const [open, setOpen] = useState<Open | null>(null);
  const setTab = (next: Tab) => { tabKept = next; setTabState(next); };

  const channels = new Map((channelsQuery.data?.channels ?? []).map((c) => [c.id, c]));
  const all = recordings.data?.recordings ?? [];
  const recorded = all.filter((r) => r.status === 'done' || (r.status === 'failed' && r.fileId));
  const scheduled = recordings.active.slice().sort((a, b) => a.start - b.start);
  const rules = recordings.data?.series ?? [];

  const openRecorded = (rec: ILiveTvRecording) => {
    if (rec.link) {
      go(rec.link.kind === 'movie' ? 'movie' : 'show', { id: rec.link.id });
      return;
    }
    setOpen({ kind: 'recorded', rec });
  };

  // The red (record) key deletes the focused recording, after a confirm; on a scheduled row it cancels.
  useAction((action) => {
    if (open || action !== 'record') return false;
    const key = focus.key ?? '';
    const rec = key.startsWith('rec-') ? recorded.find((r) => `rec-${r.id}` === key)
      : key.startsWith('sch-') ? scheduled.find((r) => `sch-${r.id}` === key) : undefined;
    if (rec) setOpen(key.startsWith('rec-') ? { kind: 'recorded', rec, confirm: true } : { kind: 'scheduled', rec });
    return true;
  });
  useHints(open ? [['OK', 'Select'], ['Back', 'Close']] : tab === 'recorded' ? [['OK', 'Play / Options'], ['R', 'Delete'], ['Back', 'Back']] : [['OK', 'Options'], ['R', 'Cancel'], ['Back', 'Back']]);

  const close = () => setOpen(null);

  const sheet = (() => {
    if (!open) return null;
    if (open.kind === 'recorded') {
      const rec = open.rec;
      if (open.confirm) {
        return (
          <Sheet onClose={close}>
            <h2 className="display" style={{ margin: 0, fontSize: 48, lineHeight: 1.05 }}>{`Delete ${rec.title}?`}</h2>
            <div className="t3" style={{ fontSize: 22 }}>{`The recording and its file (${bytes(rec.size)}) are removed from the server.`}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
              <ActionRow k="rs-del-yes" dot label="Delete" onOk={() => { void recordings.remove(rec); close(); }} />
              <ActionRow k="rs-del-no" auto label="Keep it" onOk={() => setOpen({ kind: 'recorded', rec })} />
            </div>
          </Sheet>
        );
      }
      const resume = rec.position > 0 && rec.progress > 0 && rec.progress < 0.97;
      return (
        <Sheet onClose={close}>
          <span className="t3" style={{ fontSize: 22 }}>{`${rec.channelName} · ${when(rec)}`}</span>
          <h2 className="display clamp2" style={{ margin: 0, fontSize: 52, lineHeight: 1.05 }}>{rec.title}</h2>
          {rec.subtitle ? <div className="t2" style={{ fontSize: 26 }}>{rec.subtitle}</div> : null}
          {rec.description ? <p className="t3 clamp3" style={{ margin: 0, fontSize: 22, lineHeight: 1.45 }}>{rec.description}</p> : null}
          {rec.error ? <div style={{ padding: '14px 18px', borderRadius: 12, background: '#2A1416', color: '#FFB3B5', fontSize: 20 }}>{rec.error}</div> : null}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
            {rec.fileId ? <ActionRow k="rs-play" auto label={resume ? `Resume from ${clock(rec.position)}` : 'Play'} onOk={() => { close(); play(rec); }} /> : null}
            {rec.fileId && resume ? <ActionRow k="rs-start" label="Play from the start" onOk={() => { close(); play(rec, true); }} /> : null}
            <ActionRow k="rs-del" auto={!rec.fileId} label="Delete" note={rec.size ? bytes(rec.size) : undefined} onOk={() => setOpen({ kind: 'recorded', rec, confirm: true })} />
            <ActionRow k="rs-close" label="Close" onOk={close} />
          </div>
        </Sheet>
      );
    }
    if (open.kind === 'scheduled') {
      const rec = open.rec;
      const now = rec.status === 'recording';
      return (
        <Sheet onClose={close}>
          <span className="t3" style={{ fontSize: 22 }}>{`${rec.channelName} · ${when(rec)} – ${timeOfDay(rec.stop)}`}</span>
          <h2 className="display clamp2" style={{ margin: 0, fontSize: 52, lineHeight: 1.05 }}>{rec.title}</h2>
          {rec.subtitle ? <div className="t2" style={{ fontSize: 26 }}>{rec.subtitle}</div> : null}
          {rec.conflict && recordings.conflictMessage ? (
            <div style={{ padding: '14px 18px', borderRadius: 12, background: '#2A1416', color: '#FFB3B5', fontSize: 20, lineHeight: 1.4 }}>{recordings.conflictMessage}</div>
          ) : null}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
            <ActionRow k="rs-cancel" auto dot label={now ? 'Stop recording' : 'Cancel recording'} onOk={() => { void recordings.cancel(rec); close(); }} />
            <ActionRow k="rs-close" label="Close" onOk={close} />
          </div>
        </Sheet>
      );
    }
    const rule = open.rule;
    return (
      <Sheet onClose={close}>
        <span className="t3" style={{ fontSize: 22 }}>{`Series · ${rule.channelName}`}</span>
        <h2 className="display clamp2" style={{ margin: 0, fontSize: 52, lineHeight: 1.05 }}>{rule.title}</h2>
        <div className="t3" style={{ fontSize: 22 }}>{rule.upcoming ? `${plural(rule.upcoming, 'airing')} scheduled from the guide.` : 'Nothing in the guide yet.'}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
          <ActionRow k="rs-stop" auto dot label="Stop recording this series" onOk={() => { void recordings.seriesRemove(rule); close(); }} />
          <ActionRow k="rs-close" label="Close" onOk={close} />
        </div>
      </Sheet>
    );
  })();

  const body = (() => {
    if (!recordings.data && recordings.loading) return <div style={{ position: 'relative', flex: 1 }}><Loading /></div>;
    if (!recordings.data) return <div style={{ position: 'relative', flex: 1 }}><Failed message={recordings.error ?? undefined} retry={() => void recordings.reload()} /></div>;

    if (tab === 'recorded') {
      if (!recorded.length) return <div className="empty">Nothing recorded yet. Press R on a program in the guide to record it.</div>;
      return (
        <div className="page-body" data-scroll="y" data-pad="40">
          <div className="grid" style={{ gridTemplateColumns: `repeat(auto-fill, ${CELL}px)` }}>
            {recorded.map((rec, i) => (
              <WideCard
                key={rec.id}
                k={`rec-${rec.id}`}
                auto={i === 0}
                width={CELL}
                title={rec.title}
                sub={[rec.subtitle, `${when(rec)} · ${rec.channelName}`].filter(Boolean).join(' · ')}
                src={rec.image}
                seed={rec.title}
                progress={rec.progress}
                titleSize={23}
                onOk={() => openRecorded(rec)}
                overlay={(
                  <div style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', gap: 8 }}>
                    {rec.status === 'failed' ? <span className="mono" style={{ padding: '4px 10px', borderRadius: 6, background: '#2A1416', color: '#FFB3B5', fontSize: 16 }}>Partial</span> : null}
                    {rec.link ? <span className="mono" style={{ padding: '4px 10px', borderRadius: 6, background: '#000000b3', fontSize: 16 }}>In library</span> : null}
                    {rec.duration ? <span className="mono" style={{ padding: '4px 10px', borderRadius: 6, background: '#000000b3', fontSize: 16 }}>{clock(rec.duration)}</span> : null}
                  </div>
                )}
              />
            ))}
          </div>
        </div>
      );
    }

    return (
      <div className="page-body" data-scroll="y" data-pad="40">
        <div style={{ padding: '0 var(--pad) 120px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {recordings.conflictMessage ? (
            <div style={{ padding: '18px 24px', borderRadius: 14, background: '#2A1416', color: '#FFB3B5', fontSize: 22, lineHeight: 1.4, display: 'flex', alignItems: 'center', gap: 14, marginBottom: 10 }}>
              <span className="dot" style={{ background: RED, flexShrink: 0 }} />{recordings.conflictMessage}
            </div>
          ) : null}
          {!scheduled.length ? <div className="t3" style={{ fontSize: 24, padding: '20px 0' }}>Nothing scheduled. Press R on a program in the guide to record it.</div> : null}
          {scheduled.map((rec, i) => (
            <F
              key={rec.id}
              k={`sch-${rec.id}`}
              auto={i === 0}
              onOk={() => setOpen({ kind: 'scheduled', rec })}
              style={{ height: 104, borderRadius: 14, background: 'var(--s1)', padding: '0 24px', display: 'flex', alignItems: 'center', gap: 24, boxShadow: rec.conflict ? `inset 0 0 0 2px ${RED}` : 'none' }}
            >
              <div className="mono" style={{ width: 170, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="t3" style={{ fontSize: 18 }}>{dayLabel(rec.start)}</span>
                <span style={{ fontSize: 24 }}>{timeOfDay(rec.start)}</span>
              </div>
              <ChannelTile channel={channelOf(channels, rec.channelId, rec.channelName)} width={112} height={64} radius={8} fontSize={18} />
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="ellip" style={{ fontSize: 26, fontWeight: 600 }}>{rec.title}</span>
                <span className="t3 ellip" style={{ fontSize: 20 }}>{[rec.subtitle, rec.episode, rec.channelName].filter(Boolean).join(' · ')}</span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {rec.status === 'recording' ? <Tag red>Recording</Tag> : null}
                {rec.conflict ? <Tag warn>Conflict</Tag> : null}
                {rec.seriesId ? <Tag>Series</Tag> : null}
              </div>
            </F>
          ))}

          <div className="t2" style={{ fontSize: 28, fontWeight: 600, margin: '36px 0 8px' }}>Series rules</div>
          {!rules.length ? <div className="t3" style={{ fontSize: 22 }}>No series rules. Choose Record series on an episode in the guide to record every new one.</div> : null}
          {rules.map((rule) => (
            <F
              key={rule.id}
              k={`rule-${rule.id}`}
              onOk={() => setOpen({ kind: 'rule', rule })}
              style={{ height: 92, borderRadius: 14, background: 'var(--s1)', padding: '0 24px', display: 'flex', alignItems: 'center', gap: 24 }}
            >
              <ChannelTile channel={channelOf(channels, rule.channelId, rule.channelName)} width={112} height={64} radius={8} fontSize={18} />
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="ellip" style={{ fontSize: 26, fontWeight: 600 }}>{rule.title}</span>
                <span className="t3 ellip" style={{ fontSize: 20 }}>{`New episodes on ${rule.channelName}`}</span>
              </div>
              <span className="mono t3" style={{ fontSize: 20 }}>{rule.upcoming ? `${plural(rule.upcoming, 'upcoming', 'upcoming')}` : 'None upcoming'}</span>
            </F>
          ))}
        </div>
      </div>
    );
  })();

  return (
    <div className="under-nav">
      <PageHead title="Recordings" right={<Storage />}>
        <Chip k="rt-recorded" on={tab === 'recorded'} n={recorded.length} onOk={() => setTab('recorded')}>Recorded</Chip>
        <Chip k="rt-scheduled" on={tab === 'scheduled'} n={scheduled.length} onOk={() => setTab('scheduled')}>Scheduled</Chip>
      </PageHead>
      {body}
      {sheet}
    </div>
  );
};
