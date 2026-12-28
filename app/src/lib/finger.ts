/** What is done with a finger that comes down in a list (`followFinger`). */
export interface Finger {
  /** It came down (alone). True: follow it. */
  start(e: TouchEvent): boolean;
  /** It moved. False: it's not for us after all (the list's own scrolling), until the next one.
   *  Call `preventDefault` on the first move that is, and on each after: let through, the list
   *  would scroll (and spring, on an iPhone). */
  move(e: TouchEvent): boolean;
  /** It's up; or `cancel`: the system took it, or a second finger came. */
  end(): void;
  cancel(): void;
}

/** Whose the finger is, once one has kept it from the list (`preventDefault`): no one else's (a
 *  pull that goes on sideways isn't a swipe too). */
let taken: Finger | null = null;

/** Follow a finger from where it comes down in `list` until it's up. Returns what stops it. */
export function followFinger(list: HTMLElement, f: Finger): () => void {
  /** What it's on: that is told of the finger until it's up, and of a row drawn anew meanwhile
   *  (mail coming in), only that, not the list. */
  let on: EventTarget | null = null;
  const leave = () => {
    on?.removeEventListener('touchmove', move as EventListener);
    on?.removeEventListener('touchend', end);
    on?.removeEventListener('touchcancel', cancel);
    on = null;
    if (taken === f) taken = null;
  };
  const start = (e: TouchEvent) => {
    if (on) cancel();
    if (e.touches.length > 1 || !f.start(e)) return;
    on = e.target!;
    on.addEventListener('touchmove', move as EventListener, { passive: false });
    on.addEventListener('touchend', end);
    on.addEventListener('touchcancel', cancel);
  };
  const move = (e: TouchEvent) => {
    if ((taken && taken !== f) || !f.move(e)) return leave();
    if (e.defaultPrevented) taken = f;
  };
  const end = () => {
    leave();
    f.end();
  };
  const cancel = () => {
    leave();
    f.cancel();
  };
  // The browser asks before it scrolls only where someone listens like this from the start.
  const asked = () => {};
  list.addEventListener('touchstart', start, { passive: true });
  list.addEventListener('touchmove', asked, { passive: false });
  return () => {
    if (on) cancel();
    list.removeEventListener('touchstart', start);
    list.removeEventListener('touchmove', asked);
  };
}
