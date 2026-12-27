// A message's HTML is shown in a frame as tall as its content (`AutoHeightFrame`), so a media
// query on the frame's height asks about the message itself: one that changes the layout when
// the frame is wider than tall (`orientation: landscape`, for a phone held sideways) can make it
// taller, then not landscape, then shorter, then landscape again, and the message never settles
// (a Google mail did, at some window sizes). Such queries are answered as for a page of any
// height: portrait, as tall as any min-height and taller than any max-height, narrower than
// tall. Width queries are left as they are: the frame's width is the pane's, not the content's.

/** Always true, and never true: what a query on the height is replaced with. */
const ALWAYS = '(min-width: 0px)';
const NEVER = '(max-width: 0px)';

function answer(feature: string, value: string): string {
  const f = feature.toLowerCase();
  if (f === 'orientation') return value.trim().toLowerCase() === 'portrait' ? ALWAYS : NEVER;
  if (f === 'min-height' || f === 'max-aspect-ratio') return ALWAYS;
  // max-height, height, min-aspect-ratio, aspect-ratio
  return NEVER;
}

/** A media query list with what it asks of the height answered (see above). Not the device's
 *  (`device-height`): that's the screen's, as it is. */
export function tallMedia(query: string): string {
  return query.replace(/\(\s*(orientation|(?:min-|max-)?height|(?:min-|max-)?aspect-ratio)\s*:\s*([^)]*)\)/gi, (_, feature: string, value: string) => answer(feature, value));
}

/** An email's HTML with each `@media` rule's query, and each `<style media>` / `<link media>`,
 *  answered for a frame as tall as its content. */
export function tallFrameMedia(html: string): string {
  return html
    .replace(/@media\b([^{;]*)\{/gi, (_, query: string) => `@media${tallMedia(query)}{`)
    .replace(/(<(?:style|link)\b[^>]*?\bmedia\s*=\s*)(["'])(.*?)\2/gi, (_, head: string, q: string, query: string) => `${head}${q}${tallMedia(query)}${q}`);
}

// The window's height, as a length (`height: 100vh`), is the frame's there: a block that tall with
// anything over or under it (the reader's own padding is enough) makes the message taller, so the
// frame, so the block, for ever. Such lengths are answered for a page of one height instead.

/** The height, in px, of the page a message's `100vh` is a part of: a small window's, so a
 *  template that fills its window doesn't leave an empty stretch to scroll past. */
const PAGE_HEIGHT = 600;

/** CSS with its lengths in parts of the window's height made px (`vh`, `vb`, `vmax`: the frame is
 *  narrower than tall), and `vmin` a part of its width. */
export function tallLengths(css: string): string {
  return css.replace(/(^|[\s:,(*])([+-]?(?:\d+\.?\d*|\.\d+))[sld]?v(h|b|max|min)\b/gi, (_, before: string, n: string, unit: string) =>
    unit.toLowerCase() === 'min' ? `${before}${n}vw` : `${before}${+((Number(n) * PAGE_HEIGHT) / 100).toFixed(2)}px`,
  );
}

/** An email's HTML with the lengths in its style sheets and its elements' own styles answered for
 *  a page of one height (see above). What the message says is left alone. */
export function tallFrameLengths(html: string): string {
  return html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style)|<[a-z](?:"[^"]*"|'[^']*'|[^"'>])*>/gi, (tag: string, open?: string, css?: string, close?: string) =>
    open !== undefined ? `${open}${tallLengths(css!)}${close}` : tag.replace(/(\sstyle\s*=\s*)("[^"]*"|'[^']*')/i, (_, name: string, value: string) => `${name}${value[0]}${tallLengths(value.slice(1, -1))}${value[0]}`),
  );
}
