import { useState } from 'react';
import { F } from './Focusable';
import { DeleteKeyIcon } from './icons';

const LOWER = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('');
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890'.split('');
const SYMBOLS = '!@#$%^&*()-_=+[]{};:\'",.<>/?\\|`~'.split('');

/**
 * On-screen keyboard (6 columns, as the design's search). `full` adds Shift and symbols for
 * passwords and names; search only needs letters, digits and space. A physical keyboard works too
 * (screens listen with useTextInput).
 */
export const Keyboard = ({ onKey, full, prefix = 'key' }: { onKey: (key: string) => void; full?: boolean; prefix?: string }) => {
  const [mode, setMode] = useState<'lower' | 'upper' | 'symbols'>('lower');
  const keys = mode === 'upper' ? UPPER : mode === 'symbols' ? SYMBOLS : LOWER;
  const key = { height: 76, borderRadius: 12, background: 'var(--s1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 30, fontWeight: 500 } as const;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8 }}>
        {keys.map((c, i) => (
          <F key={`${mode}-${i}`} k={`${prefix}-${i}`} onOk={() => onKey(c)} style={key}>{c}</F>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: full ? '1fr 1fr 2fr 1fr 1fr' : '2fr 1fr 1fr', gap: 8 }}>
        {full ? <F k={`${prefix}-shift`} onOk={() => setMode(mode === 'upper' ? 'lower' : 'upper')} style={{ ...key, fontSize: 22, background: mode === 'upper' ? 'var(--s2)' : key.background }}>Shift</F> : null}
        {full ? <F k={`${prefix}-sym`} onOk={() => setMode(mode === 'symbols' ? 'lower' : 'symbols')} style={{ ...key, fontSize: 22 }}>{mode === 'symbols' ? 'abc' : '#+='}</F> : null}
        <F k={`${prefix}-space`} onOk={() => onKey(' ')} style={{ ...key, fontSize: 24 }}>Space</F>
        <F k={`${prefix}-del`} onOk={() => onKey('\b')} label="Delete" style={key}><DeleteKeyIcon size={32} /></F>
        <F k={`${prefix}-clear`} onOk={() => onKey('clear')} style={{ ...key, fontSize: 24 }}>Clear</F>
      </div>
    </div>
  );
};
