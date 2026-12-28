import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { RefreshIcon } from './Icons';
import { t } from '../locales';

/** The disc follows the finger at this share of its way, */
const FOLLOWS = 0.5;
/** this far at most (px), */
const MOST = 110;
/** refreshes when let go from here on, */
const ENOUGH = 68;
/** and waits here while it does. */
const RESTS = 66;
/** At least this long, so a refresh that finds nothing still visibly happened. */
const SHOWN_MS = 700;

/**
 * On a phone: a list pulled down with a finger from its top is refreshed. A disc comes down over
 * it and turns until `refresh` is done; the rows stay where they are. Goes just before the list
 * it's for, whose top edge it comes out from.
 */
export function PullRefresh(props: { list: () => HTMLElement; refresh: () => Promise<unknown> }) {
  const [y, setY] = createSignal(0);
  const [held, setHeld] = createSignal(false);
  const [busy, setBusy] = createSignal(false);

  const run = async () => {
    setBusy(true);
    setY(RESTS);
    await Promise.all([props.refresh().catch((e) => console.warn('refresh failed', e)), new Promise((r) => setTimeout(r, SHOWN_MS))]);
    setBusy(false);
    setY(0);
  };

  onMount(() => {
    const list = props.list();
    /** Where the finger came down, with the list at its top; null: nothing to pull (anymore). */
    let from: { x: number; y: number } | null = null;
    /** What the finger is on: it's told of the finger until it's up, and of a row drawn anew
     *  meanwhile (mail coming in), only that is told, not the list. */
    let on: EventTarget | null = null;
    const start = (e: TouchEvent) => {
      const f = e.touches[0]!;
      letGo(false);
      if (e.touches.length > 1 || busy() || list.scrollTop > 0) return;
      from = { x: f.clientX, y: f.clientY };
      on = e.target!;
      on.addEventListener('touchmove', move as EventListener, { passive: false });
      on.addEventListener('touchend', end);
      on.addEventListener('touchcancel', cancel);
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const f = e.touches[0]!;
      const down = f.clientY - from.y;
      if (!held()) {
        const across = Math.abs(f.clientX - from.x);
        if (!down && !across) return;
        // Up or sideways, or it scrolls already: the list's own, until the next touch.
        if (down <= across || !e.cancelable) {
          from = null;
          return;
        }
        setHeld(true);
      }
      // Its first move decides: let through, the list would scroll (and spring, on an iPhone).
      e.preventDefault();
      setY(Math.min(MOST, Math.max(0, down * FOLLOWS)));
    };
    const letGo = (pulled: boolean) => {
      from = null;
      on?.removeEventListener('touchmove', move as EventListener);
      on?.removeEventListener('touchend', end);
      on?.removeEventListener('touchcancel', cancel);
      on = null;
      if (!held()) return;
      setHeld(false);
      if (pulled && y() >= ENOUGH) void run();
      else setY(0);
    };
    const end = () => letGo(true);
    const cancel = () => letGo(false);
    // The browser asks before it scrolls only where someone listens like this from the start.
    const asked = () => {};
    list.addEventListener('touchstart', start, { passive: true });
    list.addEventListener('touchmove', asked, { passive: false });
    onCleanup(() => {
      letGo(false);
      list.removeEventListener('touchstart', start);
      list.removeEventListener('touchmove', asked);
    });
  });

  return (
    <div class="pull" role="status">
      <div class="pull-disc" classList={{ held: held(), enough: y() >= ENOUGH, busy: busy() }} style={{ transform: `translateY(${y()}px)` }}>
        <span class="pull-turn" style={{ transform: `rotate(${y() * 3}deg)` }}>
          <RefreshIcon size={20} />
        </span>
        <Show when={busy()}>
          <span class="pull-label">{t('sync.checkMail')}</span>
        </Show>
      </div>
    </div>
  );
}
