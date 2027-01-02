import { createMemo, createSignal, on, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { followFinger } from '../lib/finger';
import { phone } from '../lib/phone';
import type { PhoneSwipeAction } from '../lib/swipe';
import { phoneSwipeLeft, phoneSwipeRight } from '../lib/swipeActions';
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

type Does = Exclude<PhoneSwipeAction, 'none'>;

const ICONS: Record<Does, (p: { size?: number }) => JSX.Element> = {
  trash: TrashIcon,
  archive: ArchiveIcon,
  move: FolderIcon,
  read: UnreadIcon,
  star: StarIcon,
  snooze: ClockIcon,
  spam: ShieldAlertIcon,
};

interface Swiped {
  id: number;
  /** what the way it is now does: null for nothing, and the row is in its place */
  does: Does | null;
  /** how far it is from its place: left of it below 0 */
  dx: number;
  /** far enough: let go, and it's done */
  enough: boolean;
  /** the finger is on it (else it slides) */
  held: boolean;
}

/**
 * On a phone: a list's rows swiped sideways with a finger (Settings › General says what each way
 * does). The row goes along with the finger, back through its place and out the other way too,
 * and what will be done shows where it was. Let go far enough, it's `done`. If the row `leaves`
 * for that, it slides out and the ones below move up over it; else it slides back.
 */
export function useRowSwipe(o: {
  list: () => HTMLElement;
  /** Whether that can be done to it here: if not, that way does nothing. */
  can: (does: Does, id: number) => boolean;
  /** A row starts to be swiped: what it's done to can be got ready. */
  starts: (id: number) => void;
  leaves: (does: Does, id: number) => boolean;
  /** The rows below `row`, which is out, move up over it and stay there (`closed`) until they're
   *  `letGo`. `now`: they're there at once. */
  closeGap: (row: HTMLElement) => { closed: Promise<unknown>; now: () => void; letGo: () => void };
  /** `left`, if it leaves: it's out and the gap is closed. Take it off the list and call what
   *  this gives, in the same moment: nothing moves then. */
  done: (does: Does, id: number, row: HTMLElement, left?: Promise<() => void>) => void;
}) {
  const [swiped, setSwiped] = createSignal<Swiped | null>(null);
  /** What a row let go of still does is over at once (another is swiped). */
  let hurry: (() => void) | undefined;
  /** It slides to `dx`. Gives false if it was hurried there. */
  const slide = (s: Swiped, dx: number) =>
    new Promise<boolean>((resolve) => {
      setSwiped({ ...s, dx, held: false });
      const end = (byItself: boolean) => {
        clearTimeout(timer);
        hurry = undefined;
        resolve(byItself);
      };
      const timer = setTimeout(() => end(true), SLIDE_MS);
      hurry = () => end(false);
    });
  /** (Unless a finger has one by then.) */
  const over = () => {
    if (!swiped()?.held) setSwiped(null);
  };
  const back = (s: Swiped) => void slide(s, 0).then(over);
  const out = async (s: Swiped, row: HTMLElement) => {
    const gap = (await slide(s, Math.sign(s.dx) * row.offsetWidth)) ? o.closeGap(row) : null;
    if (gap) {
      hurry = gap.now;
      await gap.closed;
      hurry = undefined;
    }
    return () => {
      gap?.letGo();
      over();
    };
  };

  onMount(() => {
    const list = o.list();
    let from = { x: 0, y: 0 };
    let id = 0;
    const letGo = (done: boolean) => {
      const s = swiped();
      if (!s?.held) return;
      // As it is now: it may have been drawn anew under the finger (mail coming in), or be gone.
      const row = list.querySelector<HTMLElement>(`.row[data-id="${s.id}"]`);
      if (!row || !s.does) return void setSwiped(null);
      if (done && s.enough && o.leaves(s.does, s.id)) return o.done(s.does, s.id, row, out(s, row));
      back(s);
      if (done && s.enough) o.done(s.does, s.id, row);
    };
    /** What a swipe that way does to it. */
    const way = (dx: number): Does | null => {
      const does = dx < 0 ? phoneSwipeLeft() : phoneSwipeRight();
      return does !== 'none' && o.can(does, id) ? does : null;
    };
    const stop = followFinger(list, {
      start(e) {
        const f = e.touches[0]!;
        from = { x: f.clientX, y: f.clientY };
        const row = (e.target as Element).closest<HTMLElement>('.row[data-id]');
        id = Number(row?.dataset.id);
        // The one before is still on its way (several swiped quickly): it's there now.
        hurry?.();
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
          // Up or down, or it scrolls already; or nothing to do either way.
          if (!sideways || !e.cancelable || contextMenuOpen() || !(way(-1) || way(1))) return false;
          o.starts(id);
          s = { id, does: null, dx, enough: false, held: true };
        }
        e.preventDefault();
        const does = way(dx);
        const enough = !!does && Math.abs(dx) >= Math.min(ENOUGH_PX, list.clientWidth * ENOUGH);
        setSwiped({ ...s, does, dx: does ? dx : 0, enough });
        return true;
      },
      end: () => letGo(true),
      cancel: () => letGo(false),
    });
    onCleanup(() => {
      stop();
      hurry?.();
    });
  });

  const of = (id: number | undefined) => {
    const s = swiped();
    return s?.does && s.id === id ? { ...s, does: s.does } : null;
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
