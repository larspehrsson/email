// Conservative detection of quoted reply history.
//
// The one hard rule: NEVER collapse when the author wrote inline (interleaved with the quote)
// or below it. A signature below it isn't writing: many mail programs put the sender's "-- "
// signature (or their marked signature block) under the quote of a reply written on top; it
// stays shown, under the folded quote. When in doubt, leave the message alone. Pure functions; the HTML part needs a
// DOMParser (browser), the plain-text part runs anywhere (see scripts/quotes-selfcheck.js).

/** Minimum size of a quote worth collapsing. */
const MIN_QUOTE_CHARS = 200;
const MIN_QUOTE_LINES = 3;
/** An attribution ("On … wrote:") is short and ends with a colon. */
const MAX_ATTRIBUTION_CHARS = 200;

const ZW = /[​‌‍﻿]/g;
const isBlank = (s: string) => s.replace(ZW, '').trim() === '';
const looksLikeAttribution = (s: string) => {
  const t = s.replace(ZW, '').trim();
  return t.length > 0 && t.length < MAX_ATTRIBUTION_CHARS && /:\s*$/.test(t);
};

// ===================================================================== HTML

const QUOTE_SEL = 'blockquote, div.gmail_quote';
/** The pill's words, folded and open (in the window's language: the caller's, as this file
 *  has no imports). */
export interface QuotePill {
  show: string;
  hide: string;
}

/** CSS for the collapsed-quote pill inside the message iframe. */
export const QUOTE_FRAME_CSS = `
details.mail-quote{margin:.8em 0}
details.mail-quote>summary{list-style:none;display:inline-flex;align-items:center;cursor:pointer;font:500 11.5px/18px -apple-system,"SF Pro Text","Inter",system-ui,sans-serif;padding:1px 10px;border-radius:9px;background:#eef0f3;color:#5c6170;user-select:none;-webkit-user-select:none}
details.mail-quote>summary:hover{background:#e3e6eb;color:#3b3f48}
details.mail-quote>summary::-webkit-details-marker{display:none}
details.mail-quote>summary::marker{content:''}
details.mail-quote .mq-hide{display:none}
details.mail-quote[open]>summary .mq-show{display:none}
details.mail-quote[open]>summary .mq-hide{display:inline}
details.mail-quote[open]>summary{margin-bottom:.6em}
`;

/** Text of a DOM range, ignoring <style>/<script>; images count as content. */
function rangeHasContent(doc: Document, setup: (r: Range) => void): boolean {
  const r = doc.createRange();
  setup(r);
  const frag = r.cloneContents();
  frag.querySelectorAll('style, script, template, title, meta, link').forEach((e) => e.remove());
  // Media counts as content even without text (e.g. an image signature after the quote).
  if (frag.querySelector('img, video, iframe, object, embed, svg, canvas')) return true;
  return !isBlank(frag.textContent ?? '');
}

/** Outermost quote regions (a gmail_quote div counts once, not its inner blockquote). */
export function findQuoteRegions(body: HTMLElement): Element[] {
  return [...body.querySelectorAll(QUOTE_SEL)].filter((el) => !el.parentElement?.closest(QUOTE_SEL));
}

function isSubstantial(region: Element): boolean {
  const text = (region.textContent ?? '').replace(ZW, '').trim();
  if (text.length >= MIN_QUOTE_CHARS) return true;
  const breaks = region.querySelectorAll('br, p, div, li, tr').length;
  const lines = text.split('\n').filter((l) => l.trim()).length;
  return Math.max(breaks, lines) >= MIN_QUOTE_LINES;
}

/**
 * Attribution right before the region: the immediately preceding element sibling if it's
 * .moz-cite-prefix / .gmail_attr / a short block ending with ":", or a trailing text line
 * (after the last <br>) ending with ":". Returns the nodes to move into the collapsed part.
 */
function findAttribution(region: Element): Node[] {
  const nodes: Node[] = [];
  let n = region.previousSibling;
  // Skip whitespace-only text between the attribution and the quote.
  while (n && n.nodeType === Node.TEXT_NODE && isBlank(n.textContent ?? '')) n = n.previousSibling;
  if (!n) return nodes;
  if (n.nodeType === Node.ELEMENT_NODE) {
    const el = n as Element;
    if (el.tagName === 'BR') {
      // "On … wrote:<br><blockquote>" — gather the text line before the <br>.
      const line: Node[] = [el];
      let p = el.previousSibling;
      while (p && !(p.nodeType === Node.ELEMENT_NODE && ((p as Element).tagName === 'BR' || isBlock(p as Element)))) {
        line.unshift(p);
        p = p.previousSibling;
      }
      const text = line.map((x) => x.textContent ?? '').join('');
      return looksLikeAttribution(text) ? line : nodes;
    }
    if (el.matches('.moz-cite-prefix, .gmail_attr') || (isBlock(el) && looksLikeAttribution(el.textContent ?? ''))) {
      return [el];
    }
    return nodes;
  }
  if (n.nodeType === Node.TEXT_NODE) {
    // Bare text directly before the quote, on a line of its own.
    const t = n.textContent ?? '';
    const prev = n.previousSibling;
    const startsLine =
      !prev || (prev.nodeType === Node.ELEMENT_NODE && ((prev as Element).tagName === 'BR' || isBlock(prev as Element)));
    if (startsLine && !t.trim().includes('\n') && looksLikeAttribution(t)) return [n];
  }
  return nodes;
}

const BLOCKS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'TABLE', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'HR', 'BLOCKQUOTE']);
function isBlock(el: Element) {
  return BLOCKS.has(el.tagName);
}

/** Signature blocks as mail programs mark them (Gmail, Thunderbird, Apple Mail's id). */
const SIGNATURE_SEL = '.gmail_signature, [data-smartmail="gmail_signature"], .moz-signature, #signature, #Signature';

/** What comes after the quote is only a signature: marked as one by the mail program, or text
 *  starting with the standard "-- " line (a picture in it, a logo, too). */
function onlySignatureAfter(doc: Document, region: Element): boolean {
  const r = doc.createRange();
  r.setStartAfter(region);
  r.setEnd(doc.body, doc.body.childNodes.length);
  const frag = r.cloneContents();
  frag.querySelectorAll('style, script, template, title, meta, link').forEach((e) => e.remove());
  frag.querySelectorAll(SIGNATURE_SEL).forEach((e) => e.remove());
  // The rest as lines (a <br> or a block ends one).
  frag.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
  frag.querySelectorAll('p, div, li, tr, pre').forEach((b) => b.append('\n'));
  const lines = (frag.textContent ?? '').replace(ZW, '').split('\n');
  const first = lines.findIndex((l) => !isBlank(l));
  // Only marked signatures: fine, unless a picture is left outside them (one sent below the quote).
  if (first < 0) return !frag.querySelector('img, video, iframe, object, embed, svg, canvas');
  return SIG_LINE.test(lines[first]!);
}

export interface HtmlQuoteDecision {
  collapse: boolean;
  reason: string;
}

/** Decide (without modifying) whether this document's quote history may be collapsed. */
export function decideHtml(doc: Document): HtmlQuoteDecision & { region?: Element; attribution?: Node[] } {
  const body = doc.body;
  if (!body) return { collapse: false, reason: 'no body' };
  const regions = findQuoteRegions(body);
  // Outlook history (no quote markup) vetoes collapsing only when it is this message's own
  // structure. Markers *inside* a quote are just an older Outlook message being quoted.
  const outlook = [...body.querySelectorAll('#divRplyFwdMsg, #appendonsend')].some(
    (el) => !regions.some((r) => r.contains(el)),
  );
  if (outlook) {
    return { collapse: false, reason: 'outlook-style history' };
  }
  if (regions.length === 0) return { collapse: false, reason: 'no quote' };
  if (regions.length > 1) return { collapse: false, reason: 'several quotes (inline reply)' };
  const region = regions[0]!;
  const attribution = findAttribution(region);
  const first = attribution[0] ?? region;
  if (rangeHasContent(doc, (r) => { r.setStartAfter(region); r.setEnd(body, body.childNodes.length); }) && !onlySignatureAfter(doc, region)) {
    return { collapse: false, reason: 'content after quote (bottom/inline reply)' };
  }
  if (!rangeHasContent(doc, (r) => { r.setStart(body, 0); r.setEndBefore(first); })) {
    return { collapse: false, reason: 'nothing written before quote' };
  }
  if (!isSubstantial(region)) return { collapse: false, reason: 'quote too short' };
  return { collapse: true, reason: 'top-post with trailing history', region, attribution };
}

/**
 * Wrap a trailing quote history in <details class="mail-quote"> when it is safe to do so.
 * Returns the input unchanged in every other case.
 */
export function collapseHtmlQuotes(html: string, pill: QuotePill): string {
  if (typeof DOMParser === 'undefined' || !/blockquote|gmail_quote/i.test(html)) return html;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(html, 'text/html');
  } catch {
    return html;
  }
  const d = decideHtml(doc);
  if (!d.collapse || !d.region) return html;
  const details = doc.createElement('details');
  details.className = 'mail-quote';
  const summary = details.appendChild(doc.createElement('summary'));
  for (const [cls, text] of [['mq-show', pill.show], ['mq-hide', pill.hide]] as const) {
    const span = summary.appendChild(doc.createElement('span'));
    span.className = cls;
    span.textContent = text;
  }
  const first = d.attribution?.[0] ?? d.region;
  first.parentNode!.insertBefore(details, first);
  for (const n of d.attribution ?? []) details.appendChild(n);
  details.appendChild(d.region);
  // Keep head styles and <body> attributes (the outer srcdoc parser merges them).
  return doc.head.innerHTML + doc.body.outerHTML;
}

// ===================================================================== plain text

export type QNode = { t: 'text'; text: string } | { t: 'quote'; children: QNode[] };

export interface PlainQuoteResult {
  /** rendered as-is */
  head: QNode[];
  /** collapsed behind the pill (attribution + quote), or null */
  collapsed: QNode[] | null;
  /** shown under the pill: the sender's signature, when it comes after the quote */
  tail?: QNode[];
  reason: string;
}

interface Line {
  level: number;
  text: string;
}

const QUOTE_PREFIX = /^(?:[ \t]*>)+[ \t]?/;
/** The standard signature line, "-- " (often sent without its space). */
const SIG_LINE = /^[ \t]*--[ \t]?$/;
/** A mailing list's footer starts with a long rule ("-----…" or "_____…"); a few short lines
 *  after it end the message. */
const FOOTER_RULE = /^[ \t]*(?:-{20,}|_{20,})[ \t]*$/;
const MAX_FOOTER_LINES = 6;
/** Lines `after` (what follows a quote, from its first non-blank line) are only what the
 *  sender's mail program or list adds: a signature, or a list's footer. */
function onlyAdded(after: Line[]): boolean {
  if (SIG_LINE.test(after[0]!.text)) return true;
  if (!FOOTER_RULE.test(after[0]!.text)) return false;
  const rest = after.slice(1).filter((l) => !isBlank(l.text));
  return rest.length <= MAX_FOOTER_LINES && rest.every((l) => l.level === 0 && l.text.length <= 120);
}

export function parseLines(text: string): Line[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((raw) => {
    const m = QUOTE_PREFIX.exec(raw);
    if (!m) return { level: 0, text: raw };
    return { level: (m[0].match(/>/g) ?? []).length, text: raw.slice(m[0].length) };
  });
  // Blank lines between two quoted lines belong to the quote block.
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.level !== 0 || !isBlank(l.text)) continue;
    let a = i - 1;
    while (a >= 0 && lines[a]!.level === 0 && isBlank(lines[a]!.text)) a--;
    let b = i + 1;
    while (b < lines.length && lines[b]!.level === 0 && isBlank(lines[b]!.text)) b++;
    const la = a >= 0 ? lines[a]!.level : 0;
    const lb = b < lines.length ? lines[b]!.level : 0;
    if (la > 0 && lb > 0) l.level = Math.min(la, lb);
  }
  return lines;
}

/** Lines → nested nodes (consecutive lines of a level become one text node). */
export function buildTree(lines: Line[], depth = 0): QNode[] {
  const out: QNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    if (l.level <= depth) {
      const buf: string[] = [];
      while (i < lines.length && lines[i]!.level <= depth) buf.push(lines[i++]!.text);
      out.push({ t: 'text', text: buf.join('\n') });
    } else {
      const start = i;
      while (i < lines.length && lines[i]!.level > depth) i++;
      out.push({ t: 'quote', children: buildTree(lines.slice(start, i), depth + 1) });
    }
  }
  return out;
}

export function analyzePlain(text: string): PlainQuoteResult {
  const lines = parseLines(text);
  const all = (reason: string): PlainQuoteResult => ({ head: buildTree(trimTrailingBlank(lines)), collapsed: null, reason });
  // Top-level quote blocks = maximal runs of quoted lines.
  const blocks: [number, number][] = [];
  for (let i = 0; i < lines.length; ) {
    if (lines[i]!.level > 0) {
      const s = i;
      while (i < lines.length && lines[i]!.level > 0) i++;
      blocks.push([s, i]);
    } else i++;
  }
  if (blocks.length === 0) return all('no quote');
  if (blocks.length > 1) return all('several quotes (inline reply)');
  const [qs, qe] = blocks[0]!;
  // After the quote: nothing, or a signature (from its "-- " line on) or a list's footer,
  // shown under the pill.
  const after = lines.slice(qe);
  const sigAt = after.findIndex((l) => !isBlank(l.text));
  const signature = sigAt >= 0 && onlyAdded(after.slice(sigAt)) ? trimTrailingBlank(after.slice(sigAt)) : null;
  if (sigAt >= 0 && !signature) return all('content after quote (bottom/inline reply)');
  const quoted = lines.slice(qs, qe).filter((l) => !isBlank(l.text)).length;
  // Attribution: the last non-blank line before the quote, if it ends with ":"; with the line
  // above it when a mail program broke it in two inside the address ("On …, Jane Doe <" /
  // "jane@example.com> wrote:"), the two fitting an attribution's length.
  let a = qs - 1;
  while (a >= 0 && isBlank(lines[a]!.text)) a--;
  const hasAttr = a >= 0 && looksLikeAttribution(lines[a]!.text);
  let attrStart = a;
  if (hasAttr && a > 0) {
    const above = lines[a - 1]!.text;
    const broken = /<\s*$/.test(above) || /^\s*[^\s<>@]+@[^\s<>]+>/.test(lines[a]!.text);
    if (!isBlank(above) && broken && (above + lines[a]!.text).length < MAX_ATTRIBUTION_CHARS) attrStart = a - 1;
  }
  const headEnd = hasAttr ? attrStart : qs;
  if (!lines.slice(0, headEnd).some((l) => !isBlank(l.text))) return all('nothing written before quote');
  if (quoted < MIN_QUOTE_LINES) return all('quote too short');
  const headLines = trimTrailingBlank(lines.slice(0, headEnd));
  const collapsed: QNode[] = [];
  if (hasAttr) collapsed.push({ t: 'text', text: lines.slice(attrStart, a + 1).map((l) => l.text).join('\n') });
  collapsed.push(...buildTree(lines.slice(qs, qe)));
  return { head: buildTree(headLines), collapsed, tail: signature ? buildTree(signature) : [], reason: 'top-post with trailing history' };
}

function trimTrailingBlank(lines: Line[]): Line[] {
  let e = lines.length;
  while (e > 0 && lines[e - 1]!.level === 0 && isBlank(lines[e - 1]!.text)) e--;
  return lines.slice(0, e);
}
