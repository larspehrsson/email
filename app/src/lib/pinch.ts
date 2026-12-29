// Two fingers on a message (on a phone): it alone gets larger, with the page around it as it was.
// The page's own zoom, which would take the header and the buttons along, is off over a message
// (`touch-action` in phone.css).

export interface Pinch {
  /** The fingers are down, their middle at `x`, `y` on the page. */
  start: (x: number, y: number) => void;
  /** They're `factor` times as far apart as they were then. */
  move: (factor: number, x: number, y: number) => void;
}

/** Tell `pinch` of two fingers on `on`: something in the page, or a message frame's document
 *  (`onPage`: where a point of it is on the page; as it changes with the zoom, only asked as
 *  they come down). */
export function watchPinch(on: Document | HTMLElement, pinch: Pinch, onPage = (x: number, y: number): [number, number] => [x, y]): void {
  /** How far apart they came down, and how far the page is from the screen's corner, which is
   *  what a finger's place is told from while the message under it changes. */
  let from: { apart: number; x: number; y: number } | null = null;
  const look = (t: TouchList) => {
    const [a, b] = [t[0]!, t[1]!];
    return { apart: Math.hypot(a.screenX - b.screenX, a.screenY - b.screenY), x: (a.screenX + b.screenX) / 2, y: (a.screenY + b.screenY) / 2 };
  };
  const move = (e: Event) => {
    const t = (e as TouchEvent).touches;
    if (!from || t.length < 2) return;
    // (Not a scroll as well.)
    if (e.cancelable) e.preventDefault();
    const now = look(t);
    pinch.move(now.apart / from.apart, now.x + from.x, now.y + from.y);
  };
  const end = (e: Event) => {
    if ((e as TouchEvent).touches.length >= 2) return;
    from = null;
    on.removeEventListener('touchmove', move);
  };
  on.addEventListener(
    'touchstart',
    (e) => {
      const t = (e as TouchEvent).touches;
      if (t.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const now = look(t);
      const [x, y] = onPage((t[0]!.clientX + t[1]!.clientX) / 2, (t[0]!.clientY + t[1]!.clientY) / 2);
      from = { apart: Math.max(1, now.apart), x: x - now.x, y: y - now.y };
      pinch.start(x, y);
      on.addEventListener('touchmove', move, { passive: false });
    },
    { passive: false },
  );
  on.addEventListener('touchend', end);
  on.addEventListener('touchcancel', end);
}
