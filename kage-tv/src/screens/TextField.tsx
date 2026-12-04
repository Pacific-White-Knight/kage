import { F } from '../ui/Focusable';

/** Apply an on-screen / physical key to a value: "\b" deletes, "clear" empties, else appends. */
export const typeInto = (value: string, key: string, max = 128) => {
  if (key === '\b') return value.slice(0, -1);
  if (key === 'clear') return '';
  return (value + key).slice(0, max);
};

/**
 * A text field the remote can land on. OK makes it the keyboard's target (or, when it already
 * is, runs `onSubmit`). Passwords show dots.
 */
export const TextField = ({ k, label, value, active, secret, placeholder, auto, onOk }: {
  k: string; label: string; value: string; active: boolean; secret?: boolean; placeholder?: string; auto?: boolean; onOk: () => void;
}) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
    <span className="t3" style={{ fontSize: 20 }}>{label}</span>
    <F
      k={k}
      auto={auto}
      onOk={onOk}
      style={{ height: 84, borderRadius: 14, background: 'var(--s1)', border: `2px solid ${active ? 'var(--gold)' : 'var(--line2)'}`, display: 'flex', alignItems: 'center', gap: 4, padding: '0 24px', minWidth: 0 }}
    >
      {value ? (
        <span style={{ fontSize: 32, fontWeight: 500, whiteSpace: 'pre', overflow: 'hidden', letterSpacing: secret ? '0.15em' : undefined }}>
          {secret ? '•'.repeat(value.length) : value}
        </span>
      ) : <span className="t4" style={{ fontSize: 26 }}>{placeholder}</span>}
      {active ? <span style={{ width: 3, height: 40, background: 'var(--gold)', flexShrink: 0 }} /> : null}
    </F>
  </div>
);
