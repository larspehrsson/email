import { createEffect, createSignal, onCleanup } from 'solid-js';
import { api } from '../api';
import { phone, reading } from './phone';
import { android } from './platform';

// A phone turned sideways has little height. So what's over an open message there (the arrow
// back, the buttons, the subject, the sender's strip) goes away as the message is scrolled down
// with a finger, and is back once it's scrolled up a little, wherever in the message that is. It
// lies over the message (phone.css), which doesn't move for it. Android's status bar is away for
// as long as the message is open.

const sideways = window.matchMedia('(orientation: landscape) and (max-height: 480px)');
const [low, setLow] = createSignal(sideways.matches);
sideways.addEventListener('change', () => setLow(sideways.matches));

const [away, setAway] = createSignal(false);
/** What's over the message has gone. */
export const headAway = () => away() && low() && phone() && reading();

const [bandHeight, setBandHeight] = createSignal(0);
/** How much of the open message's top the band lies over, while it's there. */
export const bandOver = () => (low() && phone() ? bandHeight() : 0);

/** How far it's scrolled one way before that counts. */
const FAR = 12;
/** When a finger last moved on the message, or the scrolling it started last went on. What the app
 *  scrolls itself (to a conversation's newest message, say) isn't the user reading on. */
let moved = -Infinity;
/** A finger on a message's own document, whose touches the page doesn't get. */
export function fingerOnMessage(): void {
  moved = performance.now();
}

let pane: Element | null = null;
let last = 0;
/** Where it turned to go the way it's going. */
let turned = 0;
function scrolled(e: Event): void {
  const el = e.target as HTMLElement;
  if (!el.matches('.conv-scroll, .reader-scroll')) return;
  const top = el.scrollTop;
  const before = el === pane ? last : top;
  pane = el;
  last = top;
  if (top <= 0) setAway(false);
  const now = performance.now();
  if (now - moved > 250) {
    turned = top;
    return;
  }
  moved = now;
  if (top === before) return;
  if (top > before ? turned > before : turned < before) turned = before;
  if (top - turned > FAR) setAway(true);
  else if (turned - top > FAR) setAway(false);
}

/** The pane messages are read in: watched for as long as it's there. */
export function watchReading(el: HTMLElement): void {
  // (A scroll isn't told to what it's in: caught on its way down.)
  el.addEventListener('scroll', scrolled, { capture: true, passive: true });
  for (const type of ['touchstart', 'touchmove', 'wheel']) el.addEventListener(type, fingerOnMessage, { capture: true, passive: true });
  // The next one opened starts with it all there; so does one turned upright.
  createEffect(() => {
    if (!reading() || !low()) setAway(false);
  });
  if (!android) return;
  let shown = true;
  createEffect(() => {
    const show = !(low() && reading());
    if (show === shown) return;
    shown = show;
    api.showStatusBar(show).catch((e) => console.warn('show_status_bar failed', e));
  });
}

/** The band over a message: its height is the room left for it at the message's top, and it's there
 *  for each message opened. */
export function watchBand(el: HTMLElement): void {
  if (!phone()) return;
  setAway(false);
  const ro = new ResizeObserver(() => {
    setBandHeight(el.offsetHeight);
    document.documentElement.style.setProperty('--band-h', `${el.offsetHeight}px`);
  });
  ro.observe(el);
  onCleanup(() => ro.disconnect());
}
