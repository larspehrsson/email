import { createMemo, createSignal, on, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { followFinger } from '../lib/finger';
import { phone } from '../lib/phone';
import { swipeLeft, swipeRight, type SwipeDoes } from '../lib/swipe';
import { contextMenuOpen } from './ContextMenu';
import { ArchiveIcon, ClockIcon, FolderIcon, ShieldAlertIcon, StarIcon, TrashIcon, UnreadIcon } from './Icons';

/** A row swiped this share of its width, but no further than so many px, and let go: it's done. */
const ENOUGH = 1 / 3;
const ENOUGH_PX = 150;
/** Its first moves, before it's clear where it goes (px). */
const UNCLEAR = 6;
/** From the screen's edges in, the system's own swipe goes Back. */
const EDGE = 16;
/** How long it slides after it's let go (as in phone.css). */
const SLIDE_MS = 180;

const ICONS: Record<Exclude<SwipeDoes, 'none'>, (p: { size?: number }) => JSX.Element> = {
  delete: TrashIcon,
  archive: ArchiveIcon,
  move: FolderIcon,
  unread: UnreadIcon,
  star: StarIcon,
  snooze: ClockIcon,
  spam: ShieldAlertIcon,
};

type Does = Exclude<SwipeDoes, 'none'>;

interface Swiped {
  id: number;
  does: Does;
  /** how far it is from its place: left of it below 0 */
  dx: number;
  /** far enough: let go, and it's done */
  enough: boolean;
  /** the finger is on it (else it slides) */
  held: boolean;
}

/**
 * On a phone: a list's rows swiped sideways with a finger (Settings › General says what each way
 * does). The row goes along with the finger, and what will be done shows where it was. Let go far
 * enough, it's `done`; the row slides out if it `leaves` for that, else back.
 */
export function useRowSwipe(o: {
  list: () => HTMLElement;
  /** A row starts to be swiped: what it's done to can be got ready. False: that can't be done to
   *  it here, so it isn't swiped that way. */
  starts: (does: Does, id: number) => boolean;
  leaves: (does: Does, id: number) => boolean;
  /** `slid`: the row has got where it goes (out: take it off the list in the same moment). */
  done: (does: Does, id: number, row: HTMLElement, slid: Promise<void>) => void;
}) {
  const [swiped, setSwiped] = createSignal<Swiped | null>(null);
  let sliding: ReturnType<typeof setTimeout> | undefined;
  let there: (() => void) | undefined;
  const slide = (s: Swiped, dx: number) =>
    new Promise<void>((resolve) => {
      setSwiped({ ...s, dx, held: false });
      there = () => {
        clearTimeout(sliding);
        there = undefined;
        resolve();
        // (After what waits for it: a row that's out is off the list before it'd be back.)
        queueMicrotask(() => queueMicrotask(() => setSwiped(null)));
      };
      sliding = setTimeout(there, SLIDE_MS);
    });

  onMount(() => {
    const list = o.list();
    let from = { x: 0, y: 0 };
    let id = 0;
    const letGo = (done: boolean) => {
      const s = swiped();
      if (!s?.held) return;
      // As it is now: it may have been drawn anew under the finger (mail coming in), or be gone.
      const row = list.querySelector<HTMLElement>(`.row[data-id="${s.id}"]`);
      if (!row) return void setSwiped(null);
      if (!done || !s.enough) return void slide(s, 0);
      o.done(s.does, s.id, row, slide(s, o.leaves(s.does, s.id) ? Math.sign(s.dx) * row.offsetWidth : 0));
    };
    const stop = followFinger(list, {
      start(e) {
        const f = e.touches[0]!;
        from = { x: f.clientX, y: f.clientY };
        const row = (e.target as Element).closest<HTMLElement>('.row[data-id]');
        id = Number(row?.dataset.id);
        // The one before still slides (several swiped quickly): it's there now.
        there?.();
        return phone() && !!row && !contextMenuOpen() && f.clientX >= EDGE && f.clientX <= window.innerWidth - EDGE;
      },
      move(e) {
        const f = e.touches[0]!;
        const dx = f.clientX - from.x;
        let s = swiped();
        if (!s?.held) {
          const down = Math.abs(f.clientY - from.y);
          const sideways = Math.abs(dx) >= down * 1.5;
          if (Math.abs(dx) < UNCLEAR && down < UNCLEAR) {
            // (Let through, the first move would have the list scroll, and it's too late then.)
            if (dx && sideways && e.cancelable) e.preventDefault();
            return true;
          }
          const does = dx < 0 ? swipeLeft() : swipeRight();
          // Up or down, or it scrolls already; or nothing to do that way.
          if (!sideways || !e.cancelable || does === 'none' || contextMenuOpen() || !o.starts(does, id)) return false;
          s = { id, does, dx, enough: false, held: true };
        }
        e.preventDefault();
        // The way it started, and no other: back past its place, it stays there.
        const at = Math.sign(dx) === Math.sign(s.dx) ? dx : Math.sign(s.dx) * 0.01;
        setSwiped({ ...s, dx: at, enough: Math.abs(at) >= Math.min(ENOUGH_PX, list.clientWidth * ENOUGH) });
        return true;
      },
      end: () => letGo(true),
      cancel: () => letGo(false),
    });
    onCleanup(() => {
      stop();
      there?.();
    });
  });

  const of = (id: number | undefined) => {
    const s = swiped();
    return s && s.id === id ? s : null;
  };
  return {
    /** For the row's class and style. */
    cls: (id: number | undefined) => ({ swiped: !!of(id), sliding: of(id)?.held === false }),
    style: (id: number | undefined): Record<string, string> => {
      const s = of(id);
      return s ? { '--swiped': `${s.dx}px` } : {};
    },
    /** Behind the row, where it was: what will be done. */
    under: (id: () => number | undefined, label: (does: Does) => string) => (
      <Show when={of(id())}>
        {(s) => {
          const does = createMemo(() => s().does);
          // As it was when swiped: done, a row slides back still saying what was done to it.
          const text = createMemo(on(does, (d) => label(d)));
          return (
            <div class="swipe" classList={{ right: s().dx > 0, enough: s().enough }} data-does={does()} style={{ width: `${Math.abs(s().dx)}px` }} aria-hidden="true">
              <span class="swipe-does">
                {ICONS[does()]({ size: 20 })}
                <span>{text()}</span>
              </span>
            </div>
          );
        }}
      </Show>
    ),
  };
}
