import { createEffect, createSignal, onCleanup } from 'solid-js';

// A phone's narrow screen shows one thing at a time: the list, with the folders sliding in from
// the left, or what's open from it over the list. Below PHONE_BELOW px the main window is laid
// out this way (the desktop app's can't be that narrow; its compose and Settings windows can, and
// keep their own layout).
//
// What's on top closes with the phone's Back: each thing opened over the list is a layer, with a
// step in the page's history, which is what Android goes back in.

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
    setPhone(narrow.matches);
    document.documentElement.classList.toggle('phone', narrow.matches);
    if (!narrow.matches) setReading(false);
  };
  set();
  narrow.addEventListener('change', set);
}

// ------------------------------------------------------------- Back

interface Layer {
  /** Back was pressed. Resolves to false when it stays open after all (a draft kept open). */
  close: () => void | Promise<boolean | void>;
}
/** What's open over the list, the topmost last; the page's history is as many steps in. */
const layers: Layer[] = [];
/** Steps back made here, for a layer closed some other way: nothing to close when they arrive. */
let own = 0;

const step = () => history.pushState({ layers: layers.length }, '');

/** Something opened over what's there: Back closes it. Returns what to call once it's closed
 *  (by Back too: nothing happens then). */
function openLayer(close: Layer['close']): () => void {
  const layer: Layer = { close };
  layers.push(layer);
  step();
  return () => {
    const at = layers.indexOf(layer);
    if (at < 0) return;
    layers.splice(at, 1);
    own++;
    history.back();
  };
}

if (mainPage) {
  window.addEventListener('popstate', () => {
    if (own > 0) {
      own--;
      return;
    }
    const layer = layers.pop();
    if (!layer) return;
    void Promise.resolve(layer.close()).then((closed) => {
      if (closed !== false) return;
      layers.push(layer);
      step();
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
