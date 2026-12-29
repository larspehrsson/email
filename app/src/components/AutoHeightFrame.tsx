import { createEffect, onCleanup } from 'solid-js';
import { forwardFrameKeys } from '../lib/frameKeys';
import { rescueHttpImages, zoomableImages } from '../lib/images';
import { httpPictures } from '../lib/privacy';
import { mailImageUrl } from '../api';
import { watchFrameLinks } from './LinkPeek';
import { watchFrameMenu } from './BodyMenu';
import { watchBodyMarks } from '../lib/bodyMarks';
import { noteBodyShown } from '../lib/findInMessage';
import { phone } from '../lib/phone';
import { fingerOnMessage } from '../lib/headAway';
import { watchPinch } from '../lib/pinch';
import { t } from '../locales';

/** On a phone a message wider than the screen is shown smaller, so all of its width is there: down
 *  to this much of its size. Two fingers on it make it larger, up to this. What's wider than the
 *  screen then scrolls sideways under the header, which stays. */
const SMALLEST = 0.4;
const LARGEST = 4;

/**
 * Sandboxed HTML body that grows to its content height.
 * `allow-same-origin` lets the parent read the inner document to measure it; with
 * `allow-scripts` the app's own listeners run in it under WebKit (keys, quote toggles). The
 * email can't run code: it's sanitised and the document's CSP has script-src 'none' (see
 * `buildSrcdoc`). Built imperatively so sandbox + srcdoc are set before attachment.
 * `marks`: a message's own text, where the search's words are marked while searching.
 */
export function AutoHeightFrame(props: {
  doc: string;
  sender?: string;
  messageId?: number;
  remote?: boolean;
  floor?: number;
  marks?: boolean;
  onLoad?: (f: HTMLIFrameElement) => void;
}) {
  let host!: HTMLDivElement;
  createEffect(() => {
    const f = document.createElement('iframe');
    f.className = 'card-frame';
    f.title = t('messageReader.frameTitle');
    f.setAttribute('sandbox', 'allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox');
    f.setAttribute('referrerpolicy', 'no-referrer');
    // Until its images are in (they give most HTML mail its height), the frame keeps at least
    // the room left in the pane: a long message opens at about its size instead of growing from
    // a strip as each image arrives; a short one shrinks once, at the end.
    // (`floor`: a small part of a message, as an inline answer's blocks, starts at its own.)
    let floor = props.floor ?? 160;
    const pane = host.closest('.conv-scroll, .reader-scroll');
    if (pane && props.floor == null) floor = Math.max(floor, Math.floor(pane.getBoundingClientRect().bottom - host.getBoundingClientRect().top - 16));
    let settled = false;
    f.style.height = `${floor}px`;
    f.srcdoc = props.doc;

    // A message wider than the pane (a picture at its actual size, a too-wide email) widens its
    // card (or the reader's page), and the pane scrolls sideways: one scrollbar, at the bottom of
    // the pane, not one at the end of a long message. Its width is measured at the pane's width (so a
    // picture fitted again lets the card narrow back).
    let wide = false;
    const widen = (de: HTMLElement) => {
      const card = host.closest<HTMLElement>('.card-msg, .reader-page');
      if (!card || (!wide && de.scrollWidth <= de.clientWidth + 1)) return;
      card.style.width = '';
      const extra = de.scrollWidth - de.clientWidth;
      wide = extra > 1;
      if (!wide) return;
      card.style.width = `${card.offsetWidth + extra}px`;
      // Still as much wider at the new width: the content follows the frame's width (a template
      // sized to 100% with padding on top), it isn't wide. Widening would never end (the card
      // grew on every measure): it stays at the pane's width.
      if (de.scrollWidth - de.clientWidth > 1) {
        card.style.width = '';
        wide = false;
      }
    };
    // On a phone (and not for a part of a message, or the original under a reply), instead: how
    // large it's shown, smaller to fit the screen (`fit`), times what two fingers made it (`zoom`),
    // and the box of that size it's in.
    const box = phone() && host.closest('.card-msg, .reader-page') ? document.createElement('div') : null;
    if (box) box.className = 'card-frame-box';
    let fit = 1;
    let zoom = 1;
    const show = () => {
      const own = !f.style.width; // the pane's width, at its own size
      f.style.transform = own ? '' : `scale(${fit * zoom})`;
      box!.style.width = own ? '' : `${f.offsetWidth * fit * zoom}px`;
      box!.style.height = own ? '' : `${Math.ceil(last * fit * zoom)}px`;
    };
    /** Laid out at the width it needs, and shown as much smaller as fits the screen (not with a
     *  picture tapped to see it at its actual size). */
    const shrink = (de: HTMLElement) => {
      box!.style.width = '';
      f.style.width = '';
      fit = 1;
      const room = de.clientWidth;
      wide = de.scrollWidth > room + 1;
      if (wide) {
        // (With the page's own margin on the right, which what's too wide runs over.)
        const need = de.scrollWidth + (parseFloat(getComputedStyle(de.querySelector('body')!).paddingRight) || 0);
        f.style.width = `${need}px`;
        // (Else it follows the frame's width, as above.)
        wide = de.scrollWidth - de.clientWidth <= 1;
        if (wide && !de.querySelector('img.mail-full')) fit = Math.max(SMALLEST, room / need);
      }
      if (!wide) f.style.width = zoom === 1 ? '' : `${room}px`;
    };
    /** Two fingers: what's between them stays there, as it gets larger or smaller. */
    const pinch = (doc: Document) => {
      let start = 1;
      let at = { x: 0, y: 0 };
      const place = () => f.getBoundingClientRect();
      watchPinch(
        doc,
        {
          start: (x, y) => {
            const p = place();
            start = zoom;
            at = { x: (x - p.left) / (fit * zoom), y: (y - p.top) / (fit * zoom) };
          },
          move: (factor, x, y) => {
            zoom = Math.min(LARGEST / fit, Math.max(1, start * factor));
            if (!wide) f.style.width = zoom === 1 ? '' : `${host.clientWidth}px`;
            show();
            const p = place();
            host.scrollLeft += p.left + at.x * fit * zoom - x;
            if (pane) pane.scrollTop += p.top + at.y * fit * zoom - y;
          },
        },
        (x, y) => {
          const p = place();
          return [p.left + x * fit * zoom, p.top + y * fit * zoom];
        },
      );
    };
    let ro: ResizeObserver | undefined;
    let paneRo: ResizeObserver | undefined;
    let unmark: (() => void) | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    let last = -1;
    const measure = () => {
      const doc = f.contentDocument;
      const de = doc?.documentElement;
      const body = doc?.body;
      if (!doc || !de || !body) return;
      const cs = doc.defaultView?.getComputedStyle(body);
      const margins = cs ? parseFloat(cs.marginTop) + parseFloat(cs.marginBottom) : 0;
      // The html box's own height shrinks with content (unlike scrollHeight, which is floored
      // at the viewport); body.scrollHeight catches overflowing children.
      const left = host.scrollLeft;
      if (box) shrink(de);
      else widen(de);
      const h = Math.ceil(Math.max(de.getBoundingClientRect().height, body.scrollHeight + margins, settled ? 24 : floor / fit));
      if (Math.abs(h - last) > 1) {
        last = h;
        f.style.height = `${h}px`;
      }
      if (box) {
        show();
        host.scrollLeft = left; // (measuring took it back to its left edge)
      }
    };
    f.addEventListener('load', () => {
      const doc = f.contentDocument;
      if (!doc) return;
      forwardFrameKeys(f);
      watchFrameLinks(f, props.sender ?? null);
      watchFrameMenu(f, props.messageId ?? null);
      if (box) {
        pinch(doc);
        for (const type of ['touchstart', 'touchmove']) doc.addEventListener(type, fingerOnMessage, { passive: true });
      }
      zoomableImages(doc, () => measure());
      if (props.remote && httpPictures()) rescueHttpImages(doc, mailImageUrl);
      unmark?.();
      if (props.marks) {
        unmark = watchBodyMarks(f);
        noteBodyShown();
      }
      props.onLoad?.(f);
      last = -1;
      measure();
      ro?.disconnect();
      ro = new ResizeObserver(() => measure());
      ro.observe(doc.documentElement);
      if (doc.body) ro.observe(doc.body);
      ro.observe(f); // width changes (pane resize) reflow the content
      // A widened card has a width of its own, which a pane made wider or narrower doesn't change:
      // it's measured again then. (Only for another width: measuring takes a pane scrolled
      // sideways back to its left edge.)
      paneRo?.disconnect();
      if (pane) {
        let paneW = pane.clientWidth;
        paneRo = new ResizeObserver(() => {
          if (pane.clientWidth === paneW) return;
          paneW = pane.clientWidth;
          // (A phone turned: it fits the screen again.)
          const zoomed = zoom !== 1;
          zoom = 1;
          if (wide || zoomed) measure();
        });
        paneRo.observe(pane);
      }
      // Expanding/collapsing quoted history (native <details>): 'toggle' doesn't bubble, so capture.
      doc.addEventListener('toggle', measure, true);
      // Settled once every image has loaded (or failed), or after a while regardless.
      let pending = 0;
      const settle = () => {
        if (settled) return;
        settled = true;
        clearTimeout(settleTimer);
        measure();
      };
      const imageDone = () => {
        measure();
        if (--pending === 0) settle();
      };
      doc.querySelectorAll('img').forEach((img) => {
        if (!img.complete) {
          pending++;
          img.addEventListener('load', imageDone, { once: true });
          img.addEventListener('error', imageDone, { once: true });
        }
      });
      if (pending === 0) settle();
      else settleTimer = setTimeout(settle, 2500);
      void doc.fonts?.ready.then(measure);
    });
    box?.append(f);
    host.replaceChildren(box ?? f);
    onCleanup(() => {
      unmark?.();
      ro?.disconnect();
      paneRo?.disconnect();
      clearTimeout(settleTimer);
    });
  });
  return <div class="card-frame-wrap" ref={host} />;
}
