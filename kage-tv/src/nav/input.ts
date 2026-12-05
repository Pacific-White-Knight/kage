import { useEffect, useRef } from 'react';
import { Action, platform } from '../platform';

/**
 * Every input device becomes the same few actions (platform/types Action): keyboard, TV remotes
 * (platform key codes), gamepads (polled) and media keys. Screens and overlays push handlers;
 * the newest gets each action first and returns true when it used it. What nobody uses goes to
 * the default handler (App: spatial focus, Back, tabs).
 */

type Handler = (action: Action) => boolean | void;
type TextHandler = (key: string) => boolean;

const handlers: Array<{ fn: { current: Handler } }> = [];
const textHandlers: Array<{ fn: { current: TextHandler } }> = [];
let fallback: Handler = () => false;
const pointerListeners = new Set<(pointer: boolean) => void>();

export const setDefaultHandler = (fn: Handler) => { fallback = fn; };

export const dispatch = (action: Action) => {
  for (let i = handlers.length - 1; i >= 0; i -= 1) {
    if (handlers[i].fn.current(action) === true) return;
  }
  fallback(action);
};

/** Handle actions while mounted (and `enabled`); return true to stop them going further. */
export const useAction = (fn: Handler, enabled = true) => {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!enabled) return undefined;
    const entry = { fn: ref };
    handlers.push(entry);
    return () => {
      const i = handlers.indexOf(entry);
      if (i >= 0) handlers.splice(i, 1);
    };
  }, [enabled]);
};

/** Typed characters (any printable one; Backspace as "\b") while mounted: search, sign-in. Return true to take it. */
export const useTextInput = (fn: TextHandler, enabled = true) => {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!enabled) return undefined;
    const entry = { fn: ref };
    textHandlers.push(entry);
    return () => {
      const i = textHandlers.indexOf(entry);
      if (i >= 0) textHandlers.splice(i, 1);
    };
  }, [enabled]);
};

/** Whether the pointer (mouse, Magic Remote) is in use: show the cursor and hover focus. */
export const onPointerMode = (cb: (pointer: boolean) => void) => {
  pointerListeners.add(cb);
  return () => { pointerListeners.delete(cb); };
};
const pointerMode = (on: boolean) => pointerListeners.forEach((cb) => cb(on));

const KEYS: Record<string, Action> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Enter: 'ok', NumpadEnter: 'ok', ' ': 'ok',
  Escape: 'back', Backspace: 'back', BrowserBack: 'back', GoBack: 'back',
  PageUp: 'up', PageDown: 'down',
  MediaPlayPause: 'playPause', MediaPlay: 'play', MediaPause: 'pause', MediaStop: 'stop',
  MediaFastForward: 'forward', MediaRewind: 'rewind', MediaTrackNext: 'next', MediaTrackPrevious: 'previous',
  r: 'record', R: 'record', '[': 'tabPrev', ']': 'tabNext', i: 'info', I: 'info',
  ContextMenu: 'menu', m: 'menu', M: 'menu',
};

/**
 * A held key repeats about 30 times a second (keyboards, TV remotes): faster than focus and the
 * smooth scroll can follow. While held, a move goes through at most every REPEAT_MS and only once
 * the previous one has been drawn; held OK, Back and the rest don't repeat at all.
 */
/** Repeats arrive every ~33 ms, so this lands at about 7 moves a second. */
const REPEAT_MS = 110;
/** First repeat of a held gamepad direction (keyboards and remotes have their own delay). */
const GAMEPAD_DELAY_MS = 380;
const REPEATS = new Set<Action>(['up', 'down', 'left', 'right', 'rewind', 'forward']);
let lastRepeat = 0;
let drawing = false;

/** Dispatch a held key's repeat, if it's one that repeats and it's time. */
const repeatDispatch = (action: Action) => {
  if (!REPEATS.has(action) || drawing) return;
  const now = performance.now();
  if (now - lastRepeat < REPEAT_MS) return;
  lastRepeat = now;
  pressDispatch(action);
};

/** Dispatch now, and hold back repeats until the result has been drawn. */
const pressDispatch = (action: Action) => {
  pointerMode(false);
  drawing = true;
  requestAnimationFrame(() => { drawing = false; });
  lastRepeat = performance.now();
  dispatch(action);
};

const onKeyDown = (event: KeyboardEvent) => {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  const top = textHandlers[textHandlers.length - 1];
  if (top) {
    // Any printable character (passwords take symbols); each text handler decides what it accepts.
    const key = event.key === 'Backspace' ? '\b' : event.key;
    if (key.length === 1 || key === '\b') {
      if (top.fn.current(key)) {
        event.preventDefault();
        pointerMode(false);
        return;
      }
    }
  }
  const action = platform.keyCodes[event.keyCode] ?? KEYS[event.key];
  if (!action) return;
  event.preventDefault();
  if (event.repeat) repeatDispatch(action);
  else pressDispatch(action);
};

/** Gamepad: D-pad / left stick (with key-like repeat), A ok, B back, X play-pause, Y record, bumpers switch tabs, Start the quick menu. */
const BUTTONS: Array<[number, Action]> = [[0, 'ok'], [1, 'back'], [2, 'playPause'], [3, 'record'], [4, 'tabPrev'], [5, 'tabNext'], [6, 'rewind'], [7, 'forward'], [9, 'menu']];

const gamepadLoop = () => {
  const prev: Record<number, boolean> = {};
  let held: Action | null = null;
  let repeatAt = 0;
  const poll = (t: number) => {
    const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
    const gp = pads.find(Boolean);
    if (gp) {
      const pressed = (i: number) => Boolean(gp.buttons[i]?.pressed);
      const x = gp.axes[0] || 0;
      const y = gp.axes[1] || 0;
      const dir: Action | null = pressed(12) || y < -0.6 ? 'up'
        : pressed(13) || y > 0.6 ? 'down'
          : pressed(14) || x < -0.6 ? 'left'
            : pressed(15) || x > 0.6 ? 'right' : null;
      if (dir !== held) {
        held = dir;
        if (dir) {
          pressDispatch(dir);
          repeatAt = t + GAMEPAD_DELAY_MS;
        }
      } else if (dir && t > repeatAt) {
        repeatDispatch(dir);
      }
      BUTTONS.forEach(([i, action]) => {
        const p = pressed(i);
        if (p && !prev[i]) {
          pointerMode(false);
          dispatch(action);
        }
        prev[i] = p;
      });
    }
    requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);
};

let started = false;
/** Start listening (once, from App). */
export const inputStart = () => {
  if (started) return;
  started = true;
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('mousemove', () => pointerMode(true), { passive: true });
  // Only poll once a pad has been used (no idle rAF loop otherwise).
  window.addEventListener('gamepadconnected', gamepadLoop, { once: true });
};
