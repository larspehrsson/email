import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { RefreshIcon } from './Icons';
import { followFinger } from '../lib/finger';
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
    /** Where the finger came down, with the list at its top. */
    let from = { x: 0, y: 0 };
    const letGo = (pulled: boolean) => {
      if (!held()) return;
      setHeld(false);
      if (pulled && y() >= ENOUGH) void run();
      else setY(0);
    };
    onCleanup(
      followFinger(list, {
        start(e) {
          from = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
          return !busy() && list.scrollTop <= 0;
        },
        move(e) {
          const f = e.touches[0]!;
          const down = f.clientY - from.y;
          if (!held()) {
            const across = Math.abs(f.clientX - from.x);
            if (!down && !across) return true;
            // Up or sideways, or it scrolls already.
            if (down <= across || !e.cancelable) return false;
            setHeld(true);
          }
          e.preventDefault();
          setY(Math.min(MOST, Math.max(0, down * FOLLOWS)));
          return true;
        },
        end: () => letGo(true),
        cancel: () => letGo(false),
      }),
    );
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
