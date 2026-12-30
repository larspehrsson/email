import { createEffect, createSignal, onCleanup } from 'solid-js';
import { api } from '../api';
import { phone, reading } from './phone';
import { android } from './platform';

// A phone turned sideways has little height. So what's over an open message there (the arrow
// back, the buttons, the subject, the sender's strip) goes away as the message is scrolled down
// with a finger, and is back once it's scrolled up a little, wherever in the message that is; and
// so does what's around the message list (the search field, the folder's name, the views along
// the bottom, the new message's button). It lies over what scrolls (phone.css), which doesn't
// move for it. Android's status bar is away for as long as the phone is sideways.

// (As wide as a phone's long side: upright with its keyboard out, a small one is wider than high.)
const turned = window.matchMedia('(orientation: landscape) and (max-height: 480px) and (min-width: 540px)');
const [low, setLow] = createSignal(turned.matches);
turned.addEventListener('change', () => setLow(turned.matches));
/** A phone turned sideways. */
export const sideways = () => low() && phone();

/** How far it's scrolled one way before that counts. */
const FAR = 12;
/** When a finger last moved, or the scrolling it started last went on. What the app scrolls itself
 *  (to a conversation's newest message, say) isn't the user reading on. */
let moved = -Infinity;
/** A finger moving on a message's own document, whose touches the page doesn't get. */
export function fingerMoved(): void {
  moved = performance.now();
}

/** What's over `scrollers`: whether it has gone, by how those are scrolled. */
function goes(scrollers: string) {
  const [away, setAway] = createSignal(false);
  let pane: Element | null = null;
  let last = 0;
  /** Where it turned to go the way it's going. */
  let from = 0;
  const scrolled = (e: Event): void => {
    const el = e.target as HTMLElement;
    if (!el.matches(scrollers)) return;
    const top = el.scrollTop;
    const before = el === pane ? last : top;
    pane = el;
    last = top;
    if (top <= 0) setAway(false);
    const now = performance.now();
    if (now - moved > 250) {
      from = top;
      return;
    }
    moved = now;
    if (top === before) return;
    if (top > before ? from > before : from < before) from = before;
    if (top - from > FAR) setAway(true);
    else if (from - top > FAR) setAway(false);
  };
  /** Watch `el`, which they're in, for as long as it's there. */
  const watch = (el: HTMLElement): void => {
    // (A scroll isn't told to what it's in: caught on its way down.)
    el.addEventListener('scroll', scrolled, { capture: true, passive: true });
    for (const type of ['touchmove', 'wheel']) el.addEventListener(type, fingerMoved, { capture: true, passive: true });
    // Turned upright, it's all there.
    createEffect(() => {
      if (!low()) setAway(false);
    });
  };
  return { away, setAway, watch };
}

const message = goes('.conv-scroll, .reader-scroll');
const list = goes('.list-scroll');

/** What's over the message has gone. */
export const headAway = () => message.away() && sideways() && reading();
/** What's around the message list has gone. */
export const listHeadAway = () => list.away() && sideways();
/** A list just opened starts with it all there. */
export const showListHead = () => list.setAway(false);

/** The pane messages are read in. */
export function watchReading(el: HTMLElement): void {
  message.watch(el);
  // The next one opened starts with it all there.
  createEffect(() => {
    if (!reading()) message.setAway(false);
  });
}

/** The pane the lists are in: there for as long as the app's own page is. */
export function watchLists(el: HTMLElement): void {
  list.watch(el);
  if (!android) return;
  let shown = true;
  createEffect(() => {
    const show = !sideways();
    if (show === shown) return;
    shown = show;
    api.showStatusBar(show).catch((e) => console.warn('show_status_bar failed', e));
  });
}

const [bandHeight, setBandHeight] = createSignal(0);
/** How much of the open message's top the band lies over, while it's there. */
export const bandOver = () => (sideways() ? bandHeight() : 0);

/** The band over a message: its height is the room left for it at the message's top, and it's there
 *  for each message opened. */
export function watchBand(el: HTMLElement): void {
  if (!phone()) return;
  message.setAway(false);
  const ro = new ResizeObserver(() => {
    setBandHeight(el.offsetHeight);
    document.documentElement.style.setProperty('--band-h', `${el.offsetHeight}px`);
  });
  ro.observe(el);
  onCleanup(() => ro.disconnect());
}
