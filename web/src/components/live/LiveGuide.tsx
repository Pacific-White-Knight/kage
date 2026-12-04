import type { VirtualItem } from '@tanstack/react-virtual';
import { MouseEvent, useEffect } from 'react';
import { ILiveTvChannel, ILiveTvProgram } from '../../types';
import { Bone } from '../Skeleton';
import { ChannelLogo, CloseIcon } from './live-bits';
import { RecordButtons, RecordIcon } from './LiveRecord';
import {
  CHANNEL_W, episodeLabel, GRID_ROW_H, guideLine, GUIDE_HEADER_H, programTitle, PX_PER_MIN, rangeLabel, relativeLabel, SLOT_MS,
  TEXT_MIN_W, timeLabel,
} from './live-format';
import { blockKey, BLOCK_MS, BLOCKS, IProgramCache } from './useProgramCache';
import { IRecordMark } from './useRecordings';

export type ProgramClick = (event: MouseEvent<HTMLElement>, channel: ILiveTvChannel, program: ILiveTvProgram) => void;

const BONE_SHARES = [0.42, 0.3, 0.28];

/** The sticky channel column of a row: logo, name and source; tuning in, and a ★ for favorites. */
const ChannelCell = ({ channel, source, selected, onTune, onFavorite }: {
  channel: ILiveTvChannel; source: string; selected: boolean; onTune: () => void; onFavorite: () => void;
}) => (
  <div
    className="group/ch sticky left-0 z-[4] flex shrink-0 items-center border-r border-surface-2 hover:!bg-surface-1"
    style={{ width: CHANNEL_W, background: selected ? '#17160F' : '#0B0B0D', boxShadow: `inset 3px 0 0 ${selected ? '#E8BC5A' : 'transparent'}` }}
  >
    <button type="button" className="flex h-full min-w-0 flex-1 items-center gap-3 pl-10 text-left" title={source ? `${channel.name} · ${source}` : channel.name} onClick={onTune}>
      <ChannelLogo channel={channel} size="row" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm" style={{ color: selected ? '#E8BC5A' : '#F2F0EB' }}>{channel.name}</div>
        <div className="mt-0.5 truncate font-mono text-[11px] text-text-3">{source}</div>
      </div>
    </button>
    <button
      type="button"
      title={channel.favorite ? 'Remove from favorites' : 'Add to favorites'}
      className="ml-1.5 mr-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-sm hover:bg-surface-3 hover:!text-accent"
      style={{ color: channel.favorite ? '#E8BC5A' : '#4A4943' }}
      onClick={onFavorite}
    >
      ★
    </button>
  </div>
);

/** A source's name without its region ("Pluto TV · Canada" is "Pluto TV" in the rows). */
export const sourceShort = (name: string) => name.split(' · ')[0];

interface IGuideProps {
  channels: ILiveTvChannel[];
  /** Short source names by source id. */
  sources: Map<string, string>;
  items: VirtualItem[];
  totalSize: number;
  cache: IProgramCache;
  now: number;
  selectedId: string | null;
  onTune: (id: string) => void;
  onInfo: ProgramClick;
  onFavorite: (channel: ILiveTvChannel) => void;
  visibleBlocks: number[];
  /** Recorded / scheduled airings: a red dot, and a red outline where too many overlap. */
  markOf: (channelId: string, program: ILiveTvProgram) => IRecordMark;
}

/** The guide: channels down the side, a day of programs across. */
export const GuideGrid = ({ channels, sources, items, totalSize, cache, now, selectedId, onTune, onInfo, onFavorite, visibleBlocks, markOf }: IGuideProps) => {
  const from = cache.origin;
  const to = from + BLOCKS * BLOCK_MS;
  const gridW = ((to - from) / 60_000) * PX_PER_MIN;
  const blockW = (BLOCK_MS / 60_000) * PX_PER_MIN;
  const xOf = (ms: number) => ((Math.min(Math.max(ms, from), to) - from) / 60_000) * PX_PER_MIN;
  const slots: number[] = [];
  for (let t = from; t < to; t += SLOT_MS) slots.push(t);
  const nowOn = now >= from && now < to;

  return (
    <div className="relative" style={{ width: CHANNEL_W + gridW, height: Math.max(totalSize, GUIDE_HEADER_H) }}>
      <div className="sticky top-0 z-[5] flex border-b border-surface-2 bg-bg" style={{ height: GUIDE_HEADER_H, width: CHANNEL_W + gridW }}>
        <div className="sticky left-0 z-[6] flex shrink-0 items-center border-r border-surface-2 bg-bg pl-10 pr-4 font-mono text-xs text-text-3" style={{ width: CHANNEL_W }}>
          {channels.length} channel{channels.length === 1 ? '' : 's'}
        </div>
        <div className="relative" style={{ width: gridW }}>
          {slots.map((t) => (
            <div key={t} className="absolute inset-y-0 flex items-center whitespace-nowrap border-l border-surface-2 pl-2.5 font-mono text-xs text-text-2" style={{ left: xOf(t) }}>
              {timeLabel(t)}
            </div>
          ))}
          {nowOn ? (
            <div className="absolute top-[9px] flex h-[22px] -translate-x-1/2 items-center whitespace-nowrap rounded-[11px] bg-accent px-2 font-mono text-[11px] font-medium text-accent-on" style={{ left: xOf(now) }}>
              {timeLabel(now)}
            </div>
          ) : null}
        </div>
      </div>
      {nowOn ? (
        <div className="pointer-events-none absolute bottom-0 z-[3] -ml-px w-0.5 bg-accent" style={{ top: GUIDE_HEADER_H, left: CHANNEL_W + xOf(now) }} />
      ) : null}

      {items.map((item) => {
        const channel = channels[item.index];
        if (!channel) return null;
        const selected = channel.id === selectedId;
        const programs = cache.sorted.get(channel.id) ?? [];
        const waiting = visibleBlocks.filter((block) => !cache.loaded.has(blockKey(channel.id, block)));
        return (
          <div
            key={channel.id}
            className="absolute left-0 flex border-b border-surface-1"
            style={{ top: item.start, height: GRID_ROW_H, width: CHANNEL_W + gridW, background: selected ? '#E8BC5A0a' : undefined }}
          >
            <ChannelCell channel={channel} source={sources.get(channel.sourceId) ?? ''} selected={selected} onTune={() => onTune(channel.id)} onFavorite={() => onFavorite(channel)} />
            <div className="relative shrink-0" style={{ width: gridW }}>
              {waiting.flatMap((block) => {
                let left = block * blockW;
                return BONE_SHARES.map((share, index) => {
                  const width = blockW * share;
                  const bone = <Bone key={`${block}-${index}`} className="absolute inset-y-1 rounded-md" style={{ left: left + 2, width: width - 4 }} />;
                  left += width;
                  return bone;
                });
              })}
              {programs.map((program) => {
                const left = xOf(program.start);
                const width = xOf(program.stop) - left;
                if (width < 3) return null;
                const live = program.start <= now && program.stop > now;
                const past = program.stop <= now;
                const name = programTitle(program);
                const episode = guideLine(program);
                const cellW = width - 4;
                const mark = markOf(channel.id, program);
                // Guide data is uneven: one line that always says what's on, an optional muted
                // one, and no times (the ruler has them, and the tooltip).
                return (
                  <button
                    key={program.start}
                    type="button"
                    title={[name, episodeLabel(program)].filter(Boolean).join(' · ') + `\n${rangeLabel(program)}`}
                    className={`absolute inset-y-1 overflow-clip rounded-md text-left ${live ? 'hover:!bg-surface-3' : 'hover:shadow-[inset_0_0_0_1px_#2E2E36]'}`}
                    style={{
                      left: left + 2,
                      width: Math.max(4, width - 4),
                      background: selected && live ? '#E8BC5A24' : live ? '#1C1C21' : past ? '#0F0F12' : '#141417',
                      boxShadow: mark.conflict ? 'inset 0 0 0 1px #FF636980' : selected && live ? 'inset 0 0 0 1px #E8BC5A80' : undefined,
                    }}
                    onClick={(event) => onInfo(event, channel, program)}
                  >
                    <div className="sticky flex h-full w-max max-w-full flex-col justify-center gap-0.5 px-3" style={{ left: CHANNEL_W }}>
                      {cellW >= TEXT_MIN_W ? (
                        <div className={`flex min-w-0 items-center gap-1.5 text-sm ${program.muted ? 'font-normal' : 'font-medium'}`} style={{ color: past || program.muted ? '#85837D' : '#F2F0EB' }}>
                          {mark.on ? <span className="shrink-0 text-[#FF6369]" title={mark.recording ? 'Recording' : mark.rec?.status === 'done' ? 'Recorded' : 'Scheduled to record'}><RecordIcon size={7} /></span> : null}
                          <span className="truncate">{name}</span>
                        </div>
                      ) : null}
                      {episode && cellW >= TEXT_MIN_W ? (
                        <div className="truncate text-xs" style={{ color: past ? '#85837D' : '#A8A6A0' }}>{episode}</div>
                      ) : null}
                    </div>
                  </button>
                );
              })}
              {!programs.length && !waiting.length ? (
                <button
                  type="button"
                  className="absolute inset-y-1 left-0.5 right-0.5 overflow-clip rounded-md bg-surface-1 text-left text-[13px] text-text-3 hover:bg-surface-2"
                  onClick={() => onTune(channel.id)}
                >
                  <span className="sticky px-3" style={{ left: CHANNEL_W }}>No guide information</span>
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
};

export interface IProgramInfo {
  channel: ILiveTvChannel;
  program: ILiveTvProgram;
  left: number;
  top: number | null;
  bottom: number | null;
}

/** Where the popover goes: under the program, or above it near the bottom of the window. */
export const programInfoAt = (event: MouseEvent<HTMLElement>, channel: ILiveTvChannel, program: ILiveTvProgram): IProgramInfo => {
  const rect = event.currentTarget.getBoundingClientRect();
  const width = 340;
  const left = Math.max(16, Math.min(rect.left + 8, window.innerWidth - width - 16));
  const below = rect.bottom + 8 + 260 < window.innerHeight;
  return { channel, program, left, top: below ? rect.bottom + 6 : null, bottom: below ? null : window.innerHeight - rect.top + 6 };
};

/** A program's details, from a click in the guide (the channel's name tunes it straight away). */
export const ProgramPopover = ({ info, now, nowTitle, admin, onClose, onWatch, onHide, mark, canSeries, onRecord, onSeries, conflictMessage }: {
  info: IProgramInfo;
  now: number;
  nowTitle: string | null;
  admin: boolean;
  onClose: () => void;
  onWatch: () => void;
  onHide: () => void;
  mark: IRecordMark;
  canSeries: boolean;
  onRecord: () => void;
  onSeries: () => void;
  conflictMessage: string | null;
}) => {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const { channel, program } = info;
  const episode = episodeLabel(program);
  const onNow = program.start <= now && program.stop > now;
  return (
    <>
      <div className="fixed inset-0 z-[40]" onClick={onClose} />
      <div
        className="fixed z-[41] flex w-[340px] flex-col gap-2 rounded-[10px] border border-line bg-surface-2 p-4 shadow-[0_16px_40px_#00000099]"
        style={{ left: info.left, top: info.top ?? undefined, bottom: info.bottom ?? undefined }}
      >
        <div className="flex items-center gap-2">
          <span className="min-w-0 truncate font-mono text-[11px] text-text-3">{channel.name}</span>
          <button type="button" title="Close (Esc)" className="-m-1.5 ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-2 hover:bg-surface-3 hover:text-text-1" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div className="font-display text-xl font-bold leading-tight tracking-[-0.01em]">{programTitle(program)}</div>
        {episode ? <div className="-mt-1 text-sm text-[#D6D3CC]">{episode}</div> : null}
        <div className="flex gap-2.5 font-mono text-xs text-text-2">
          <span>{rangeLabel(program)}</span><span className="text-[#4A4943]">·</span><span>{relativeLabel(program, now)}</span>
        </div>
        {program.desc ? <p className="m-0 line-clamp-3 text-[13px] leading-normal text-text-2">{program.desc}</p> : null}
        {program.stop > now ? (
          <div className="mt-1">
            <RecordButtons mark={mark} live={program.start <= now} canSeries={canSeries} onRecord={onRecord} onSeries={onSeries} small />
            {mark.conflict && conflictMessage ? <div className="mt-2 text-xs leading-[1.45] text-[#FF6369]">{conflictMessage}</div> : null}
          </div>
        ) : null}
        <div className="my-1 h-px bg-line" />
        <div className="flex items-center gap-3">
          <button type="button" className="flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-accent px-3.5 text-[13px] font-semibold text-accent-on hover:bg-accent-hover" onClick={onWatch}>
            ▶ {onNow ? 'Watch now' : 'Watch channel'}
          </button>
          {nowTitle && !onNow ? <span className="min-w-0 truncate text-xs text-text-3">Now: {nowTitle}</span> : null}
        </div>
        {admin ? (
          <button type="button" className="self-start text-xs text-text-3 hover:text-danger" onClick={onHide}>Hide this channel from the guide</button>
        ) : null}
      </div>
    </>
  );
};
