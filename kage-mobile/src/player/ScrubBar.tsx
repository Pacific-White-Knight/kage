import { ComponentRef, useRef } from 'react';
import { GestureResponderEvent, StyleSheet, Text, View } from 'react-native';

import { fonts } from '@/theme';

import { timeLabel } from './format';
import { P } from './parts';

interface IScrubBarProps {
  position: number;
  duration: number;
  buffered: number;
  /** Chapter marks in seconds: where the recap / intro / credits start and end (desktop chapterMarks). */
  marks?: number[];
  /** The time under the finger while dragging, else null. */
  scrub: number | null;
  onScrub: (seconds: number) => void;
  onRelease: (seconds: number) => void;
  onCancel: () => void;
}

/**
 * The design's seek track: 40px touch area, 6px track (10px while dragging), buffered and gold
 * played bars, an 18px knob with a 5px ring, and the time in a bubble above the knob while dragging.
 */
export const ScrubBar = ({ position, duration, buffered, marks = [], scrub, onScrub, onRelease, onCancel }: IScrubBarProps) => {
  const hit = useRef<ComponentRef<typeof View>>(null);
  const box = useRef({ x: 0, width: 1 });
  const at = (pageX: number) => Math.min(1, Math.max(0, (pageX - box.current.x) / box.current.width)) * duration;

  const shown = scrub ?? position;
  const pct = `${duration ? Math.min(100, (shown / duration) * 100) : 0}%` as const;
  const buf = `${duration ? Math.min(100, (buffered / duration) * 100) : 0}%` as const;

  return (
    <View
      ref={hit}
      style={styles.hit}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(event: GestureResponderEvent) => {
        const pageX = event.nativeEvent.pageX;
        hit.current?.measureInWindow((x, _y, width) => {
          box.current = { x, width: Math.max(1, width) };
          onScrub(at(pageX));
        });
      }}
      onResponderMove={(event) => onScrub(at(event.nativeEvent.pageX))}
      onResponderRelease={(event) => onRelease(at(event.nativeEvent.pageX))}
      onResponderTerminate={onCancel}
    >
      {scrub !== null && duration ? (
        // The design also shows a 220px 16:9 frame above the time; it comes with seek thumbnails
        // ("Generate seek thumbnails" isn't implemented on the server yet).
        <View pointerEvents="none" style={[styles.bubble, { left: pct }]}>
          <Text style={styles.bubbleText}>{timeLabel(scrub)}</Text>
        </View>
      ) : null}
      <View style={[styles.track, { height: scrub !== null ? 10 : 6 }]}>
        <View style={[styles.fill, { width: buf, backgroundColor: '#ffffff4d' }]} />
        {duration ? marks.filter((mark) => mark > 0 && mark < duration).map((mark) => (
          <View key={mark} pointerEvents="none" style={[styles.mark, { left: `${(mark / duration) * 100}%` }]} />
        )) : null}
        <View style={[styles.fill, { width: pct, backgroundColor: P.accent }]} />
        <View pointerEvents="none" style={[styles.ring, { left: pct }]}>
          <View style={styles.knob} />
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  hit: { height: 40, justifyContent: 'center' },
  track: { width: '100%', borderRadius: 4, backgroundColor: '#ffffff2e' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 4 },
  // Drawn over the buffered bar, under the played one: a dark notch, like the desktop.
  mark: { position: 'absolute', top: 0, bottom: 0, width: 3, marginLeft: -1.5, backgroundColor: '#000000b3' },
  ring: {
    position: 'absolute', top: '50%', width: 28, height: 28, marginLeft: -14, marginTop: -14, borderRadius: 14,
    backgroundColor: '#E8BC5A33', alignItems: 'center', justifyContent: 'center',
  },
  knob: { width: 18, height: 18, borderRadius: 9, backgroundColor: P.accent },
  bubble: { position: 'absolute', bottom: 40, width: 120, marginLeft: -60, alignItems: 'center' },
  bubbleText: {
    fontFamily: fonts.monoMedium, fontSize: 14, color: P.ink, backgroundColor: '#0B0B0Dcc', borderRadius: 4,
    paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden',
  },
});
