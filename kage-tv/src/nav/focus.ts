/**
 * Spatial focus for the 10-foot UI (remote, gamepad, keyboard), as in the KageTV design.
 *
 * Every focusable element carries `data-f` and a stable `data-k` key (see ui/Focusable). One key is
 * focused at a time; a generated style rule paints it, so it survives React re-rendering or even
 * replacing the element. Arrow moves pick the nearest element in that direction, measured on
 * screen. Scroll containers are marked `data-scroll="x|y|xy"` (`data-pad`: margin kept around the
 * focused item; `data-sl` / `data-st`: sticky columns / rows the item must not hide under), and are
 * scrolled so the focused item shows. A `data-modal` element (sheet, picker) traps focus.
 *
 * Each screen remembers its last focused key (by the router entry's uid), so Back and tab
 * switches land where you left. Screens mark their default with `data-auto="1"`.
 */

type Dir = 'up' | 'down' | 'left' | 'right';

/**
 * The focused element carries `data-on`, painted by one fixed rule. Changing an attribute restyles
 * two elements; rewriting a style rule per move restyled the whole page (thousands of nodes on a
 * long grid, slow on TV hardware).
 */
const FOCUS_CSS = '[data-f][data-on]{background:#E8BC5A!important;color:#1A1200!important;border-color:#E8BC5A!important}';

/**
 * Scroll animation that can change target mid-flight: a critically damped spring on each
 * container's scroll position, so a new move while it glides bends the motion instead of
 * restarting it (the browser's smooth scroll restarts on every call, which stutters when moves
 * come quickly). One requestAnimationFrame loop drives every container that is moving.
 */
interface IGlide { el: HTMLElement; x: number; y: number; vx: number; vy: number; tx: number; ty: number; wroteX: number; wroteY: number }
/** Spring stiffness (rad/s): settles in about a third of a second. */
const OMEGA = 17;

class Glider {
  private glides = new Map<HTMLElement, IGlide>();
  private frame = 0;
  private last = 0;

  /** Glide `el` to (left, top); `instant` jumps there. */
  to(el: HTMLElement, left: number, top: number, instant: boolean) {
    const maxX = Math.max(0, el.scrollWidth - el.clientWidth);
    const maxY = Math.max(0, el.scrollHeight - el.clientHeight);
    const tx = Math.min(maxX, Math.max(0, left));
    const ty = Math.min(maxY, Math.max(0, top));
    if (instant) {
      this.glides.delete(el);
      el.scrollLeft = tx;
      el.scrollTop = ty;
      return;
    }
    const g = this.glides.get(el);
    if (g) {
      g.tx = tx;
      g.ty = ty;
    } else {
      const x = el.scrollLeft;
      const y = el.scrollTop;
      if (Math.abs(tx - x) < 0.5 && Math.abs(ty - y) < 0.5) return;
      this.glides.set(el, { el, x, y, vx: 0, vy: 0, tx, ty, wroteX: x, wroteY: y });
    }
    if (!this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame(this.step);
    }
  }

  /** Where `el` is headed (its target while gliding), for working out the next target. */
  target(el: HTMLElement) {
    const g = this.glides.get(el);
    return g ? { left: g.tx, top: g.ty } : { left: el.scrollLeft, top: el.scrollTop };
  }

  private step = (now: number) => {
    // Clamped so a stalled frame (busy main thread) doesn't fling it past the target.
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.glides.forEach((g) => {
      // Something else scrolled it (a screen resetting its position): that wins.
      if (Math.abs(g.el.scrollLeft - g.wroteX) > 2 || Math.abs(g.el.scrollTop - g.wroteY) > 2 || !g.el.isConnected) {
        this.glides.delete(g.el);
        return;
      }
      g.vx += (OMEGA * OMEGA * (g.tx - g.x) - 2 * OMEGA * g.vx) * dt;
      g.vy += (OMEGA * OMEGA * (g.ty - g.y) - 2 * OMEGA * g.vy) * dt;
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      const done = Math.abs(g.tx - g.x) < 0.5 && Math.abs(g.ty - g.y) < 0.5 && Math.abs(g.vx) < 20 && Math.abs(g.vy) < 20;
      if (done) {
        g.x = g.tx;
        g.y = g.ty;
      }
      g.el.scrollLeft = g.x;
      g.el.scrollTop = g.y;
      // What the element actually took (whole or device pixels): compared next frame.
      g.wroteX = g.el.scrollLeft;
      g.wroteY = g.el.scrollTop;
      if (done) this.glides.delete(g.el);
    });
    this.frame = this.glides.size ? requestAnimationFrame(this.step) : 0;
  };
}

const glider = new Glider();

class FocusManager {
  private stage: HTMLElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  /** The element carrying `data-on` (the focused key's, until React replaces it). */
  private onEl: HTMLElement | null = null;
  private observer: MutationObserver | null = null;
  private scale = 1;
  /** The focused key. */
  key: string | null = null;
  /** The screen (router uid) focus belongs to, and each screen's last key. */
  private screen = '';
  private last = new Map<string, string>();
  /** Waiting for the screen's content to render: the key to land on, until when. */
  private pending: { want: string | null; until: number; seen?: number } | null = null;
  private frame = 0;
  private listeners = new Set<(key: string | null) => void>();

  attach(stage: HTMLElement) {
    this.stage = stage;
    if (!this.styleEl) {
      this.styleEl = document.createElement('style');
      this.styleEl.textContent = FOCUS_CSS;
      document.head.appendChild(this.styleEl);
    }
    this.observer?.disconnect();
    this.observer = new MutationObserver(() => this.schedule());
    this.observer.observe(stage, { childList: true, subtree: true });
  }

  detach() {
    this.observer?.disconnect();
    this.observer = null;
    this.styleEl?.remove();
    this.styleEl = null;
    this.mark(null);
    this.stage = null;
  }

  setScale(scale: number) {
    this.scale = scale || 1;
  }

  /** Called with the new key whenever focus moves (live guide's "focused program" panel). */
  subscribe(cb: (key: string | null) => void) {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  /** The router moved to another screen: land on its remembered key, or its default, once it renders. */
  enterScreen(uid: string, want?: string | null) {
    // Only a key that's still on the page: a modal row that went away in the same update (a menu
    // row that opened this screen) mustn't become the old screen's remembered place.
    const was = this.el(this.key);
    if (was && this.screen && !this.inModal(was)) this.last.set(this.screen, this.key!);
    this.screen = uid;
    this.pending = { want: want ?? this.last.get(uid) ?? null, until: Date.now() + 2500 };
    this.schedule();
  }

  /** Forget a screen's remembered key (a new visit to a pushed screen starts fresh). */
  forget(uid: string) {
    this.last.delete(uid);
  }

  /** What had focus when each open modal opened, oldest first (modals stack: Settings over the menu). */
  private modalKeys: Array<string | null> = [];

  /**
   * A modal opened (focus its default) or closed (back to what had focus when it opened, if that's
   * still there: the menu row under Settings, the gear; else the screen's remembered place).
   * Call after it rendered.
   */
  modalChanged() {
    const count = this.stage?.querySelectorAll('[data-modal]').length ?? 0;
    let before: string | null = null;
    while (this.modalKeys.length > count) before = this.modalKeys.pop() ?? null;
    let want: string | null = null;
    if (count > this.modalKeys.length) {
      while (this.modalKeys.length < count) this.modalKeys.push(this.key);
    } else if (before && this.find(before)) {
      want = before;
    } else if (!count) {
      want = this.last.get(this.screen) ?? null;
    }
    this.pending = { want, until: Date.now() + 1500 };
    this.schedule();
  }

  /** Focus a key now (or as soon as it renders); `glide` scrolls there smoothly instead of jumping. */
  focusKey(key: string, glide = false) {
    const el = this.find(key);
    if (el) {
      this.pending = null;
      this.set(el, !glide);
    } else this.pending = { want: key, until: Date.now() + 2500 };
  }

  private schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.sync();
    });
  }

  private root(): HTMLElement | null {
    if (!this.stage) return null;
    const modals = this.stage.querySelectorAll<HTMLElement>('[data-modal]');
    return modals.length ? modals[modals.length - 1] : this.stage;
  }

  private inModal(el: Element | null) {
    return Boolean(el?.closest('[data-modal]'));
  }

  private find(key: string): HTMLElement | null {
    return this.stage?.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`) ?? null;
  }

  el(key: string | null = this.key): HTMLElement | null {
    return key ? this.find(key) : null;
  }

  /** After DOM changes: finish a pending landing, or recover when the focused element went away. */
  private sync() {
    const root = this.root();
    if (!root) return;
    const current = this.el();
    // React replaced the focused element (a re-keyed list, a reloaded row): mark the new one.
    if (current && current !== this.onEl) this.mark(current);
    const pending = this.pending;
    if (pending) {
      const now = Date.now();
      let wanted = pending.want ? root.querySelector<HTMLElement>(`[data-k="${CSS.escape(pending.want)}"]`) : null;
      // The top bar is shared: a remembered tab means "the top bar", so the active tab.
      if (wanted?.closest('[data-nav]') && wanted.closest('[data-tab]')) {
        const tab = root.querySelector<HTMLElement>('[data-nav] [data-tab="y"]');
        wanted = (tab?.matches('[data-f]') ? tab : tab?.querySelector<HTMLElement>('[data-f]')) ?? wanted;
      }
      const auto = root.querySelector<HTMLElement>('[data-auto="1"]');
      const content = this.firstContent(root);
      // The remembered key may still be loading: wait for it until `until`. Without one, the
      // screen's default; a screen with no default gets its first item once it has settled.
      if (!pending.seen && content) pending.seen = now;
      const pick = wanted
        || (auto && (!pending.want || now > pending.until) ? auto : null)
        || (!pending.want && content && pending.seen && now - pending.seen > 350 ? content : null)
        || (now > pending.until ? content || root.querySelector<HTMLElement>('[data-f]') : null);
      if (pick) {
        this.pending = null;
        this.set(pick, true);
        return;
      }
      if (now <= pending.until + 100) window.setTimeout(() => this.schedule(), 120);
      else this.pending = null;
      return;
    }
    if (!current || !root.contains(current)) {
      const fallback = root.querySelector<HTMLElement>('[data-auto="1"]') || this.firstContent(root) || root.querySelector<HTMLElement>('[data-f]');
      if (fallback) this.set(fallback, true);
    }
  }

  /** Move `data-on` (the focus colour) to `el`. */
  private mark(el: HTMLElement | null) {
    if (this.onEl === el) return;
    this.onEl?.removeAttribute('data-on');
    this.onEl = el;
    el?.setAttribute('data-on', '');
  }

  /** The first focusable outside the top bar. */
  private firstContent(root: HTMLElement) {
    return Array.from(root.querySelectorAll<HTMLElement>('[data-f]')).find((el) => !el.closest('[data-nav]')) ?? null;
  }

  /** Make `el` the focused element (and scroll it into view). */
  set(el: HTMLElement, instant = false) {
    const key = el.dataset.k;
    if (!key) return;
    try { el.focus({ preventScroll: true }); } catch { /* old engines */ }
    this.reveal(el, instant);
    // Up into the top bar: back to the top of the page under it.
    if (el.closest('[data-nav]') && this.stage) {
      this.stage.querySelectorAll<HTMLElement>('[data-scroll*="y"]').forEach((sc) => {
        if (!sc.closest('[data-modal]') && glider.target(sc).top > 0) glider.to(sc, glider.target(sc).left, 0, instant);
      });
    }
    this.mark(el);
    if (this.key === key) return;
    this.key = key;
    if (!this.inModal(el)) this.last.set(this.screen, key);
    this.listeners.forEach((cb) => cb(key));
  }

  /** Pointer hover (mouse, LG Magic Remote): focus follows it, without scrolling. */
  hover(target: EventTarget | null) {
    const el = (target as Element | null)?.closest?.<HTMLElement>('[data-f]');
    if (!el || !el.dataset.k || el.dataset.k === this.key) return;
    const root = this.root();
    if (root && !root.contains(el)) return;
    this.key = el.dataset.k;
    if (!this.inModal(el)) this.last.set(this.screen, el.dataset.k);
    this.mark(el);
    this.listeners.forEach((cb) => cb(this.key));
  }

  /** OK: activate the focused element. */
  activate() {
    const el = this.el();
    const root = this.root();
    if (el && root?.contains(el)) el.click();
    else this.modalChanged();
  }

  /** The visible part of an element (inside its scroller, past sticky headers). */
  private clip(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    const s = this.scale;
    let left = r.left;
    let right = r.right;
    let top = r.top;
    let bottom = r.bottom;
    const sc = el.closest<HTMLElement>('[data-scroll]');
    if (sc) {
      const p = sc.getBoundingClientRect();
      left = Math.max(left, p.left + (Number(sc.dataset.sl) || 0) * s);
      right = Math.min(right, p.right);
      top = Math.max(top, p.top + (Number(sc.dataset.st) || 0) * s);
      bottom = Math.min(bottom, p.bottom);
      if (right < left) right = left + 1;
      if (bottom < top) bottom = top + 1;
    }
    return { left, right, top, bottom, width: right - left };
  }

  move(dir: Dir): boolean {
    const root = this.root();
    if (!root || !this.stage) return false;
    const cur = this.el();
    if (!cur || !root.contains(cur)) {
      this.modalChanged();
      return false;
    }
    const c = this.clip(cur);
    const ax = c.left + Math.min(40 * this.scale, c.width / 2);
    const cy = (c.top + c.bottom) / 2;
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    // From the page, the top bar is only reached when nothing on the page lies that way.
    let navBest: HTMLElement | null = null;
    let navScore = Infinity;
    const fromNav = Boolean(cur.closest('[data-nav]'));
    root.querySelectorAll<HTMLElement>('[data-f]').forEach((el) => {
      if (el === cur) return;
      const inNav = !fromNav && Boolean(el.closest('[data-nav]'));
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const overlapGap = Math.max(0, Math.max(c.top, r.top) - Math.min(c.bottom, r.bottom));
      let score: number;
      if (dir === 'left' || dir === 'right') {
        if (overlapGap > 0) return;
        if (dir === 'right' ? r.left < c.right - 4 : r.right > c.left + 4) return;
        score = (dir === 'right' ? r.left - c.right : c.left - r.right) + Math.abs((r.top + r.bottom) / 2 - cy) * 0.1;
      } else {
        if (dir === 'down' ? r.top < c.bottom - 4 : r.bottom > c.top + 4) return;
        const primary = dir === 'down' ? r.top - c.bottom : c.top - r.bottom;
        const tie = ax < r.left ? r.left - ax : ax > r.right ? ax - r.right : 0;
        score = primary + tie * 2;
      }
      if (inNav) {
        if (score < navScore) {
          navScore = score;
          navBest = el;
        }
      } else if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    });
    best = best ?? navBest;
    if (!best) return false;
    let target: HTMLElement = best;
    // Into the top bar: the active tab, not whichever tab is nearest.
    if (target.closest('[data-nav]') && !cur.closest('[data-nav]')) {
      const tab = this.stage.querySelector<HTMLElement>('[data-nav] [data-tab="y"]');
      target = (tab?.matches('[data-f]') ? tab : tab?.querySelector<HTMLElement>('[data-f]')) ?? target;
    }
    this.set(target);
    return true;
  }

  /** Scroll every `data-scroll` ancestor so `el` shows (with its padding). */
  reveal(el: HTMLElement, instant = false) {
    const s = this.scale;
    let a = el.parentElement;
    while (a && a !== this.stage) {
      const axis = a.dataset.scroll;
      if (axis) {
        const pad = (Number(a.dataset.pad) || 0) * s;
        const sl = (Number(a.dataset.sl) || 0) * s;
        const st = (Number(a.dataset.st) || 0) * s;
        // Measured where this container is headed, not where it is mid-glide: quick moves then
        // build on each other instead of pulling the scroll back.
        const goal = glider.target(a);
        const now = el.getBoundingClientRect();
        const ox = (a.scrollLeft - goal.left) * s;
        const oy = (a.scrollTop - goal.top) * s;
        const r = { left: now.left + ox, right: now.right + ox, top: now.top + oy, bottom: now.bottom + oy };
        const p = a.getBoundingClientRect();
        let left = goal.left;
        let top = goal.top;
        if (axis.includes('x')) {
          const vl = p.left + sl + pad;
          const vr = p.right - pad;
          let d = 0;
          if (r.right > vr) d = r.right - vr;
          if (r.left - d < vl) d = r.left - vl;
          left += d / s;
        }
        if (axis.includes('y')) {
          const vt = p.top + st + pad;
          const vb = p.bottom - pad;
          let d = 0;
          if (r.bottom > vb) d = r.bottom - vb;
          if (r.top - d < vt) d = r.top - vt;
          top += d / s;
          // Near the start of the page: show the page from its top (hero, headings), not a sliver.
          const inContent = (r.bottom - p.top) / s + goal.top;
          if (inContent < (p.height / s) * 0.8) top = 0;
        }
        if (Math.abs(left - goal.left) > 0.5 || Math.abs(top - goal.top) > 0.5 || (instant && (Math.abs(left - a.scrollLeft) > 0.5 || Math.abs(top - a.scrollTop) > 0.5))) {
          glider.to(a, left, top, instant);
        }
      }
      a = a.parentElement;
    }
  }
}

export const focus = new FocusManager();
