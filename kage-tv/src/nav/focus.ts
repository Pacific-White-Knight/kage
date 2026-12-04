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

const FOCUS_CSS = 'background:#E8BC5A!important;color:#1A1200!important;border-color:#E8BC5A!important';

class FocusManager {
  private stage: HTMLElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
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
    if (this.key && this.screen && !this.inModal(this.el(this.key))) this.last.set(this.screen, this.key);
    this.screen = uid;
    this.pending = { want: want ?? this.last.get(uid) ?? null, until: Date.now() + 2500 };
    this.schedule();
  }

  /** Forget a screen's remembered key (a new visit to a pushed screen starts fresh). */
  forget(uid: string) {
    this.last.delete(uid);
  }

  /** A modal opened (focus its default) or closed (back to where focus was). Call after it rendered. */
  modalChanged() {
    const open = this.root() !== this.stage;
    this.pending = { want: open ? null : this.last.get(this.screen) ?? null, until: Date.now() + 1500 };
    this.schedule();
  }

  /** Focus a key now (or as soon as it renders). */
  focusKey(key: string) {
    const el = this.find(key);
    if (el) {
      this.pending = null;
      this.set(el, true);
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
        if (!sc.closest('[data-modal]') && sc.scrollTop > 0) sc.scrollTo({ top: 0, behavior: instant ? 'auto' : 'smooth' });
      });
    }
    if (this.key === key) return;
    this.key = key;
    if (!this.inModal(el)) this.last.set(this.screen, key);
    if (this.styleEl) this.styleEl.textContent = `[data-k="${CSS.escape(key)}"]{${FOCUS_CSS}}`;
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
    if (this.styleEl) this.styleEl.textContent = `[data-k="${CSS.escape(el.dataset.k)}"]{${FOCUS_CSS}}`;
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
        const r = el.getBoundingClientRect();
        const p = a.getBoundingClientRect();
        let left = a.scrollLeft;
        let top = a.scrollTop;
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
          const inContent = (r.bottom - p.top) / s + a.scrollTop;
          if (inContent < (p.height / s) * 0.8) top = 0;
        }
        if (Math.abs(left - a.scrollLeft) > 0.5 || Math.abs(top - a.scrollTop) > 0.5) {
          a.scrollTo({ left: Math.max(0, left), top: Math.max(0, top), behavior: instant ? 'auto' : 'smooth' });
        }
      }
      a = a.parentElement;
    }
  }
}

export const focus = new FocusManager();
