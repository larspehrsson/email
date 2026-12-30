import { createEffect, createSignal, onCleanup } from 'solid-js';
import { api } from '../api';
import { phone, reading } from './phone';
import { android } from './platform';

// A phone turned sideways has little height. So what's over an open message there (the arrow
// back, the buttons, the subject) is one page with it: it scrolls away as the message does, and
// is back at the message's top; and so is what's over the message list (the search field, the
// folder's name). It lies over the top of what scrolls, which has that much room free, and
// phone.css moves it along (`with-the-page`). What's along the list's bottom (the views, the new
// message's button) goes as the list is scrolled down with a finger, and is back once it's
// scrolled up a little. Android's status bar is away for as long as the phone is sideways.

// (As wide as a phone's long side: upright with its keyboard out, a small one is wider than high.)
const turned = window.matchMedia('(orientation: landscape) and (max-height: 480px) and (min-width: 540px)');
const [low, setLow] = createSignal(turned.matches);
turned.addEventListener('change', () => setLow(turned.matches));
/** A phone turned sideways. */
export const sideways = () => low() && phone();

const FINGER = ['touchmove', 'wheel'];

// ------------------------------------------------------------- over the open message

let readingPane: HTMLElement | undefined;
let last = 0;
let band = 0;
/** A finger has scrolled the message since it was opened. Until then the band stays, wherever the
 *  app scrolls to (`head-stays`): a conversation opens at its newest message, and would have
 *  nothing to go back by. */
let touched = false;
/** Where the message's scrolling takes the band with it from: its top, or, opened further down,
 *  there, until it has gone. */
let from = 0;
function leavesFrom(y: number): void {
  from = y;
  readingPane?.style.setProperty('--head-from', `${y}px`);
  readingPane?.classList.toggle('head-over', y > 0);
}
function opened(): void {
  touched = false;
  readingPane?.classList.add('head-stays');
}

/** A finger moving on the message; or on its own document, whose touches the page doesn't get. */
export function fingerMoved(): void {
  if (touched) return;
  touched = true;
  last = readingPane?.querySelector('.conv-scroll, .reader-scroll')?.scrollTop ?? 0;
  leavesFrom(Math.max(0, last));
  readingPane?.classList.remove('head-stays');
}

/** The pane messages are read in. */
export function watchReading(el: HTMLElement): void {
  readingPane = el;
  for (const type of FINGER) el.addEventListener(type, fingerMoved, { capture: true, passive: true });
  // (A scroll isn't told to what it's in: caught on its way down.)
  const scrolled = (e: Event): void => {
    const pane = e.target as HTMLElement;
    if (!pane.matches('.conv-scroll, .reader-scroll')) return;
    const top = Math.max(0, pane.scrollTop);
    if (!touched) return void el.classList.toggle('head-over', top > 0);
    const before = last;
    last = top;
    // Gone, or at the top: from now on it's the message's top that has it.
    if (from > 0 && (top === 0 || top >= from + band)) leavesFrom(0);
    // Scrolled up from where it opened, the band over it: it goes from where that ends.
    else if (top > before && before < from) leavesFrom(before);
  };
  el.addEventListener('scroll', scrolled, { capture: true, passive: true });
  // Opened again from the list, where it was left.
  createEffect(() => {
    if (reading()) opened();
  });
}

/** The band over a message: its height is the room left for it at the message's top, and it's there
 *  for each message opened. */
export function watchBand(el: HTMLElement): void {
  if (!phone()) return;
  opened();
  const ro = new ResizeObserver(() => {
    band = el.offsetHeight;
    document.documentElement.style.setProperty('--band-h', `${band}px`);
  });
  ro.observe(el);
  onCleanup(() => ro.disconnect());
}

// ------------------------------------------------------------- along the list's bottom

/** How far the list is scrolled one way before that counts. */
const FAR = 12;
const [footAway, setFootAway] = createSignal(false);
/** What's along the message list's bottom has gone. */
export const listFootAway = () => footAway() && sideways();
/** A list just opened starts with it there. */
export const showListFoot = () => setFootAway(false);

/** The pane the lists are in: there for as long as the app's own page is. */
export function watchLists(el: HTMLElement): void {
  /** When a finger last moved, or the scrolling it started last went on: what the app scrolls
   *  itself isn't the user going down the list. */
  let moved = -Infinity;
  let list: Element | null = null;
  let was = 0;
  /** Where it turned to go the way it's going. */
  let turn = 0;
  for (const type of FINGER) el.addEventListener(type, () => (moved = performance.now()), { capture: true, passive: true });
  const scrolled = (e: Event): void => {
    const pane = e.target as HTMLElement;
    if (!pane.matches('.list-scroll')) return;
    const top = pane.scrollTop;
    const before = pane === list ? was : top;
    list = pane;
    was = top;
    if (top <= 0) setFootAway(false);
    const now = performance.now();
    if (now - moved > 250) {
      turn = top;
      return;
    }
    moved = now;
    if (top === before) return;
    if (top > before ? turn > before : turn < before) turn = before;
    if (top - turn > FAR) setFootAway(true);
    else if (turn - top > FAR) setFootAway(false);
  };
  el.addEventListener('scroll', scrolled, { capture: true, passive: true });
  // Turned upright, it's there.
  createEffect(() => {
    if (!low()) setFootAway(false);
  });
  if (!android) return;
  let shown = true;
  createEffect(() => {
    const show = !sideways();
    if (show === shown) return;
    shown = show;
    api.showStatusBar(show).catch((e) => console.warn('show_status_bar failed', e));
  });
}
