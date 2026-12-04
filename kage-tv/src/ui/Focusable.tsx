import { CSSProperties, ReactNode, useEffect, useState } from 'react';
import { focus } from '../nav/focus';

export interface IFocusableProps {
  /** Stable key, unique on the screen: focus memory and Back restore it. */
  k: string;
  onOk?: () => void;
  /** The screen's (or modal's) default focus. */
  auto?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  label?: string;
  /** Settings rows: Left / Right change the value instead of moving (see Settings). */
  cycle?: string;
}

/**
 * Anything the remote can land on. OK (or a click) runs `onOk`. The focus colour is applied by
 * nav/focus to the whole element (background gold, text dark), as in the design.
 */
export const F = ({ k, onOk, auto, className, style, children, label, cycle }: IFocusableProps) => (
  <div
    data-f="1"
    data-k={k}
    data-auto={auto ? '1' : undefined}
    data-cycle={cycle}
    tabIndex={-1}
    role="button"
    aria-label={label}
    className={className}
    style={style}
    onClick={onOk}
  >
    {children}
  </div>
);

/** The focused key (re-renders when it changes): for panels that describe the focused item. */
export const useFocusedKey = () => {
  const [key, setKey] = useState(focus.key);
  useEffect(() => focus.subscribe(setKey), []);
  return key;
};
