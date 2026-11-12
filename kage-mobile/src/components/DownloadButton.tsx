import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { useConnectivity } from '@/lib/connectivity';
import { dlButtonState, fileSizes } from '@/lib/download-ui';
import { IEnqueue, useDownloads } from '@/lib/downloads';
import { tabGo } from '@/lib/tabs';
import { sizeText } from '@/lib/video';
import { colors, fonts } from '@/theme';

import { DownloadIcon, FailedMark, SavedMark } from './icons';
import { ListSheet, SheetRow } from './ListSheet';
import { useToast } from './Toast';

/** One piece of a bulk download the confirm sheet offers on its own (a show's season). */
export interface IDownloadPart {
  label: string;
  fileIds: string[];
}

/**
 * The design's download button for a movie, show, season or episode (`dlBtn`): the download icon,
 * then a live percentage (gold while downloading, grey when queued or paused, "II" when paused),
 * then the gold saved mark; red when it failed (tap to retry). A finished one opens "Remove
 * download"; a busy one leads to the Downloads tab.
 *
 * - `hero`: the 52 px square on the detail header;
 * - `row`: the 44 px round button on an episode row;
 * - `season`: the "Download season" link over the episode list.
 *
 * Starting a download of more than one file (a season, a whole show) asks first: what's in it,
 * how big it is against the tablet's free space, and Cancel. `parts` (a show's seasons) are listed
 * in that sheet, each one downloadable on its own.
 */
export const DownloadButton = ({ request, variant, parts }: {
  request: IEnqueue | null;
  variant: 'hero' | 'row' | 'season';
  parts?: IDownloadPart[];
}) => {
  const { items, activeId, storage, enqueue, remove, retry } = useDownloads();
  const { offline } = useConnectivity();
  const toast = useToast();
  const [sheet, setSheet] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const keys = request?.fileIds || [];
  const label = request?.label || '';
  const st = dlButtonState(keys, items, activeId);

  const onPress = () => {
    if (st.done) {
      setSheet(true);
      return;
    }
    if (st.fail) {
      if (offline) toast('Downloading needs a connection to your server');
      else retry(st.pend);
      return;
    }
    if (st.busy) {
      tabGo('downloads');
      return;
    }
    if (offline) {
      toast('Downloading needs a connection to your server');
      return;
    }
    if (!request || !keys.length) {
      toast('There’s no file to download here');
      return;
    }
    if (keys.length > 1) setConfirm(true);
    else enqueue(request);
  };

  /** The confirm sheet's rows: download everything new, or one part, or cancel. */
  const confirmSheet = () => {
    if (!request) return { sub: '', rows: [] as SheetRow[] };
    const sizes = fileSizes(request);
    const missing = (ids: string[]) => ids.filter((id) => !items[id]);
    const bytes = (ids: string[]) => ids.reduce((sum, id) => sum + (sizes[id] || 0), 0);
    const unit = request.kind === 'show' ? 'episode' : 'file';
    const count = (n: number) => `${n} ${unit}${n === 1 ? '' : 's'}`;
    const free = storage?.freeBytes ?? null;
    const fits = (n: number) => free == null || n < free;
    const start = (ids: string[], what: string) => {
      setConfirm(false);
      if (!fits(bytes(ids))) toast('Not enough space on this tablet');
      else enqueue({ ...request, fileIds: ids, label: what });
    };

    const all = missing(keys);
    const total = bytes(all);
    const already = keys.length - all.length;
    const sub = [count(keys.length), sizeText(bytes(keys)), 'Original quality', already ? `${already} already on this tablet` : '']
      .filter(Boolean).join(' · ');
    const freeText = free != null ? `${sizeText(free)} free on this tablet` : '';
    const rows: SheetRow[] = [
      fits(total)
        ? { label: `Download ${count(all.length)}`, sub: [sizeText(total), freeText].filter(Boolean).join(' · '), accent: true, onPress: () => start(all, label) }
        : { label: 'Not enough space', sub: `Needs ${sizeText(total)} · ${freeText}`, dim: true, onPress: () => start(all, label) },
    ];
    const open = (parts || []).map((part) => ({ ...part, ids: missing(part.fileIds) })).filter((part) => part.ids.length);
    if (open.length > 1) {
      rows.push({ kind: 'header', label: 'Or just one' });
      for (const part of open) {
        rows.push({
          key: part.label,
          label: part.label,
          sub: count(part.ids.length),
          right: sizeText(bytes(part.ids)),
          dim: !fits(bytes(part.ids)),
          onPress: () => start(part.ids, `${label} · ${part.label}`),
        });
      }
    }
    rows.push({ kind: 'header', label: '' }, { label: 'Cancel', onPress: () => setConfirm(false) });
    return { sub, rows };
  };
  const ask = confirm ? confirmSheet() : null;

  const a11y = st.done ? 'Downloaded' : st.fail ? 'Download failed, retry' : st.busy ? `Downloading, ${st.pct}` : 'Download';
  const glyph = (iconSize: number, iconColor: string) => (
    <>
      {st.none ? <DownloadIcon size={iconSize} color={iconColor} /> : null}
      {st.busy ? <Text style={[styles.pct, { color: st.pctColor }]}>{st.pct}</Text> : null}
      {st.fail ? <FailedMark size={22} /> : null}
      {st.done ? <SavedMark size={22} /> : null}
    </>
  );

  return (
    <>
      {variant === 'season' ? (
        <Pressable onPress={onPress} style={styles.season} accessibilityRole="button" accessibilityLabel={st.label}>
          {st.none ? <DownloadIcon size={16} color={st.color} width={2.2} /> : null}
          <Text style={[styles.seasonText, { color: st.color }]}>{st.label}</Text>
        </Pressable>
      ) : variant === 'hero' ? (
        <Pressable
          onPress={onPress}
          style={({ pressed }) => [styles.hero, pressed && { backgroundColor: '#ffffff2e' }]}
          accessibilityRole="button"
          accessibilityLabel={a11y}
        >
          {glyph(20, colors.text1)}
        </Pressable>
      ) : (
        <Pressable
          onPress={onPress}
          style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface2 }]}
          accessibilityRole="button"
          accessibilityLabel={a11y}
        >
          {glyph(20, colors.text2)}
        </Pressable>
      )}
      <ListSheet
        visible={sheet}
        title={label}
        sub="Downloaded to this tablet"
        rows={[{ label: 'Remove download', danger: true, onPress: () => { setSheet(false); remove(st.present, label); } }]}
        onClose={() => setSheet(false)}
      />
      <ListSheet visible={Boolean(ask)} title={`Download ${label}?`} sub={ask?.sub} rows={ask?.rows || []} onClose={() => setConfirm(false)} />
    </>
  );
};

const styles = StyleSheet.create({
  hero: {
    height: 52, minWidth: 52, paddingHorizontal: 6, borderRadius: 10, backgroundColor: '#ffffff1f', alignItems: 'center', justifyContent: 'center',
  },
  row: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  pct: { fontFamily: fonts.mono, fontSize: 11 },
  season: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  seasonText: { fontFamily: fonts.uiMedium, fontSize: 14 },
});
