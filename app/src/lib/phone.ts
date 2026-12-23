import { createEffect, createSignal, onCleanup } from 'solid-js';
import { mobile } from './platform';

// A phone's narrow screen shows one thing at a time: the list, with the folders sliding in from
// the left, or what's open from it over the list. The main window is laid out this way on Android
// and iOS, whichever way the phone is turned (and on a tablet): a message being written and
// Settings are in the page there, as the app can't open windows. Elsewhere it is below
// PHONE_BELOW px, to try it in a browser (the desktop app's can't be that narrow; its compose and
// Settings windows can, and keep their own layout).
//
// What's on top closes with the phone's Back: each thing opened over the list is a layer, with a
// step in the page's history, which is what Android goes back in, and iOS on a swipe from the
// left edge (iphone.rs).

const PHONE_BELOW = 640;

const mainPage =
  typeof window !== 'undefined' &&
  !(window as unknown as { __EMAIL_WINDOW?: string }).__EMAIL_WINDOW &&
  !/[?&](compose|settings)(=|&|$)/.test(location.search);

const [phone, setPhone] = createSignal(false);
/** The one-pane layout is on. */
export { phone };

/** On a phone: what's chosen in the list is open, over it. */
const [reading, setReading] = createSignal(false);
export { reading };
/** Open what's been chosen in the list over it (nothing on a wider screen: it's beside it). */
export function showReader(): void {
  if (phone()) setReading(true);
}
export function hideReader(): void {
  setReading(false);
}

if (mainPage) {
  const narrow = window.matchMedia(`(max-width: ${PHONE_BELOW - 1}px)`);
  const set = () => {
    const on = mobile || narrow.matches;
    setPhone(on);
    document.documentElement.classList.toggle('phone', on);
    if (!on) setReading(false);
  };
  set();
  narrow.addEventListener('change', set);
}

// ------------------------------------------------------------- Back

interface Layer {
  /** Back was pressed. A promise of false: it stays open after all (a draft kept open). (Only a
   *  promise says so: a signal's setter returns the false it was given.) */
  close: () => void | Promise<boolean | void>;
}
/** What's open over the list, the topmost last; the page's history is as many steps in. */
const layers: Layer[] = [];
/** How many steps in the history is. */
const steps = () => (history.state as { layers?: number } | null)?.layers ?? 0;
/** Going back here, for layers closed some other way: nothing to close when that arrives. */
let own = false;
let settling = false;

/** Bring the history in step with what's open: once what's going on is done, as one thing closing
 *  and another opening (Settings, for a dialog of its own) is no step at all. */
function settle(): void {
  if (settling) return;
  settling = true;
  setTimeout(() => {
    settling = false;
    if (own) return;
    if (steps() > layers.length) {
      own = true;
      history.go(layers.length - steps());
    } else {
      while (steps() < layers.length) history.pushState({ layers: steps() + 1 }, '');
    }
  });
}

/** Something opened over what's there: Back closes it. Returns what to call once it's closed
 *  (by Back too: nothing happens then). */
function openLayer(close: Layer['close']): () => void {
  const layer: Layer = { close };
  layers.push(layer);
  // At once, so a Back right after it closes this; unless something else is just closing.
  if (!own && !settling && steps() === layers.length - 1) history.pushState({ layers: layers.length }, '');
  else settle();
  return () => {
    const at = layers.indexOf(layer);
    if (at < 0) return;
    layers.splice(at, 1);
    settle();
  };
}

if (mainPage) {
  window.addEventListener('popstate', () => {
    if (own) {
      own = false;
      settle();
      return;
    }
    const layer = layers.pop();
    if (!layer) return;
    const closing = layer.close();
    void Promise.resolve(closing).then((closed) => {
      if (closing instanceof Promise && closed === false) layers.push(layer);
      settle();
    });
  });
}

/** While `open`, on a phone, Back closes it with `close` (in a component: until it's gone). */
export function backCloses(open: () => boolean, close: Layer['close']): void {
  let closed: (() => void) | undefined;
  createEffect(() => {
    if (phone() && open()) closed ??= openLayer(close);
    else {
      closed?.();
      closed = undefined;
    }
  });
  onCleanup(() => closed?.());
}
