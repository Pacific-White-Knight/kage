import { ReactNode, useEffect, useLayoutEffect } from 'react';
import { create } from 'zustand';
import { focus } from '../nav/focus';
import { useAction } from '../nav/input';
import { F } from './Focusable';
import { CheckIcon } from './icons';

/** Focus moves into a modal when it opens and back out when it closes; Back closes it. */
const useModal = (onClose: () => void) => {
  useLayoutEffect(() => {
    focus.modalChanged();
    return () => { requestAnimationFrame(() => focus.modalChanged()); };
  }, []);
  useAction((action) => {
    if (action === 'back') {
      onClose();
      return true;
    }
    return false;
  });
};

/** Centred sheet (program options, confirmations). Its first action should be `auto`. */
export const Sheet = ({ onClose, children, width = 880 }: { onClose: () => void; children: ReactNode; width?: number }) => {
  useModal(onClose);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" data-modal="1" style={{ width }}>{children}</div>
    </>
  );
};

export interface IPickerSection {
  title: string;
  options: Array<{ key: string; label: string; sub?: string; selected: boolean; onPick: () => void }>;
}

/** Right-hand panel of choices (audio and subtitle tracks, versions). Picking keeps it open; Back closes. */
export const SidePicker = ({ title, sections, onClose }: { title: string; sections: IPickerSection[]; onClose: () => void }) => {
  useModal(onClose);
  const firstSelected = sections[0]?.options.find((o) => o.selected)?.key ?? sections[0]?.options[0]?.key;
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="side-panel" data-modal="1" data-scroll="y" data-pad="40">
        <h2 className="display" style={{ margin: '0 0 8px', fontSize: 44 }}>{title}</h2>
        {sections.map((sec) => (
          <div key={sec.title}>
            <div className="mono t4" style={{ padding: '28px 24px 10px', fontSize: 19, letterSpacing: '0.08em', textTransform: 'uppercase' }}>{sec.title}</div>
            {sec.options.map((o) => (
              <F key={o.key} k={`pick-${o.key}`} auto={o.key === firstSelected} onOk={o.onPick} className="opt-row" style={{ height: o.sub ? 84 : 72 }}>
                <span style={{ opacity: o.selected ? 1 : 0, flexShrink: 0, display: 'flex' }}><CheckIcon size={26} /></span>
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                  <span className="ellip">{o.label}</span>
                  {o.sub ? <span className="ellip" style={{ fontSize: 18, opacity: 0.7 }}>{o.sub}</span> : null}
                </span>
              </F>
            ))}
          </div>
        ))}
      </div>
    </>
  );
};

/** A row of a sheet's actions. */
export const ActionRow = ({ k, label, note, dot, auto, onOk }: { k: string; label: string; note?: string; dot?: boolean; auto?: boolean; onOk: () => void }) => (
  <F k={k} auto={auto} onOk={onOk} className="action-row">
    {dot ? <span style={{ width: 14, height: 14, borderRadius: '50%', background: 'var(--red)', flexShrink: 0 }} /> : null}
    <span>{label}</span>
    {note ? <span style={{ marginLeft: 'auto', fontSize: 20, opacity: 0.7 }}>{note}</span> : null}
  </F>
);

// ---- Toast ----

interface IToast { text: string; dot: string; id: number }
const useToastStore = create<{ toast: IToast | null }>(() => ({ toast: null }));
let toastTimer = 0;

/** A short message bottom-left (dot colour: red for recording, grey for cancelled…). */
export const toast = (text: string, dot = '#E8BC5A', ms = 3200) => {
  window.clearTimeout(toastTimer);
  useToastStore.setState({ toast: { text, dot, id: Date.now() } });
  toastTimer = window.setTimeout(() => useToastStore.setState({ toast: null }), ms);
};

export const Toast = () => {
  const t = useToastStore((s) => s.toast);
  if (!t) return null;
  return <div className="toast"><span style={{ width: 10, height: 10, borderRadius: '50%', background: t.dot }} />{t.text}</div>;
};

// ---- Button hints (bottom right) ----

export type Hint = [key: string, label: string];
const useHintStore = create<{ stack: Array<{ id: number; hints: Hint[] }> }>(() => ({ stack: [] }));
let hintId = 0;

/** Show these hints while mounted (the newest wins: a sheet over a screen). */
export const useHints = (hints: Hint[] | null) => {
  const text = hints ? JSON.stringify(hints) : '';
  useEffect(() => {
    if (!text) return undefined;
    const id = (hintId += 1);
    useHintStore.setState((s) => ({ stack: [...s.stack, { id, hints: JSON.parse(text) as Hint[] }] }));
    return () => useHintStore.setState((s) => ({ stack: s.stack.filter((h) => h.id !== id) }));
  }, [text]);
};

export const Hints = ({ fallback, hidden }: { fallback: Hint[]; hidden?: boolean }) => {
  const stack = useHintStore((s) => s.stack);
  if (hidden) return null;
  const hints = stack.length ? stack[stack.length - 1].hints : fallback;
  if (!hints.length) return null;
  return (
    <div className="hints">
      {hints.map(([key, label]) => (
        <div key={key + label} style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span className="hint-key">{key}</span>{label}</div>
      ))}
    </div>
  );
};
