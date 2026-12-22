import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { api, errorMessage, mailImageUrl, type Addr, type MessageDetail } from '../api';
import { createMessageBody } from '../lib/body';
import { fmtSize, linkify, longDate } from '../lib/format';
import { rescueHttpImages } from '../lib/images';
import { httpPictures } from '../lib/privacy';
import { analyzePlain, collapseHtmlQuotes, type QNode } from '../lib/quotes';
import { endBoot, printTarget, requestCloseThisWindow, setWindowTitle } from '../lib/windows';
import { t } from '../locales';

// A message, or a whole conversation, to print or save as a PDF (Print…, Ctrl/⌘+P): a window of
// its own, as `window.print()` prints the window it's called in, on every system. It opens the
// system's print dialog once everything is in, and stays as a preview until it's closed.
//
// Each HTML body is in a shadow root, not a frame: a frame doesn't break across pages. It's
// sanitized by the core, and what the reader's frame has in its content policy, this page gets
// before any body is put in it (`contentPolicy`): no remote pictures, fonts or styles, unless
// they're allowed for the messages printed.

/** A picture that doesn't come holds the dialog back this long at most. */
const PICTURES_MS = 10_000;

function contentPolicy(remote: boolean) {
  const meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content =
    `img-src data:${remote ? ' https: http: mailimg:' : ''}; media-src 'none'; frame-src 'none'; object-src 'none'; ` +
    `style-src 'self' 'unsafe-inline'; font-src 'self' data:${remote ? ' https:' : ''}`;
  document.head.appendChild(meta);
}

const BODY_CSS = `
:host{display:block;color:#1d1d1f;font:14px/1.5 -apple-system,"SF Pro Text","Inter",system-ui,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;overflow-wrap:break-word}
img{max-width:100%;height:auto}
pre{white-space:pre-wrap}
blockquote{margin:.6em 0;padding:0 0 0 12px;border-left:2px solid #c3c8d1;color:#4b5058}
a{color:#0a64d6}
details.mail-quote{display:none}
`;

/** `html` in `host`'s shadow root; what its <body> says (a background, a font) on a box around it. */
function putBody(host: HTMLElement, html: string): ShadowRoot {
  const root = host.attachShadow({ mode: 'open' });
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const style = document.createElement('style');
  style.textContent = BODY_CSS;
  const box = document.createElement('div');
  box.style.cssText = doc.body.getAttribute('style') ?? '';
  // Not a page of its own here: it flows with the rest.
  box.style.position = 'static';
  box.style.height = 'auto';
  box.style.margin = '0';
  box.append(...[...doc.head.querySelectorAll('style')].map((s) => document.importNode(s, true)), ...[...doc.body.childNodes].map((n) => document.importNode(n, true)));
  root.append(style, box);
  return root;
}

const who = (a: Addr) => (a.name && a.name !== a.addr ? `${a.name} <${a.addr}>` : a.addr);

function Lines(props: { nodes: QNode[] }) {
  return (
    <For each={props.nodes}>
      {(n) =>
        n.t === 'text' ? (
          <span class="pt">
            <For each={linkify(n.text)}>{(p) => (p.t === 'link' ? <a href={p.href}>{p.v}</a> : p.v)}</For>
          </span>
        ) : (
          <div class="pq">
            <Lines nodes={n.children} />
          </div>
        )
      }
    </For>
  );
}

function Message(props: { d: MessageDetail; remote: boolean; whole: boolean }) {
  const d = props.d;
  const plain = () => {
    const r = analyzePlain(d.text ?? '');
    return [...r.head, ...(props.whole ? (r.collapsed ?? []) : []), ...(r.tail ?? [])];
  };
  const Line = (p: { label: string; list: Addr[] }) => (
    <Show when={p.list.length > 0}>
      <dt>{p.label}</dt>
      <dd>{p.list.map(who).join(', ')}</dd>
    </Show>
  );
  return (
    <article class="print-msg">
      <header class="print-head">
        <span class="print-from">{who(d.from)}</span>
        <time class="print-date">{longDate(d.date)}</time>
        <dl class="print-to">
          <Line label={t('messageReader.to')} list={d.to} />
          <Line label={t('messageReader.cc')} list={d.cc} />
          <Line label={t('messageReader.bcc')} list={d.bcc ?? []} />
          <Show when={d.attachments.length > 0}>
            <dt>{t('print.attachments')}</dt>
            <dd>{d.attachments.map((a) => `${a.name} (${fmtSize(a.size)})`).join(', ')}</dd>
          </Show>
        </dl>
      </header>
      <Show when={d.html} fallback={<div class="print-plain"><Lines nodes={plain()} /></div>}>
        {(html) => (
          <div
            class="print-body"
            ref={(el) => {
              // Of a conversation, each message without the ones it quotes: they're printed above it.
              const root = putBody(el, props.whole ? html() : collapseHtmlQuotes(html(), { show: '', hide: '' }));
              if (props.remote && httpPictures()) rescueHttpImages({ images: root.querySelectorAll('img') }, mailImageUrl);
            }}
          />
        )}
      </Show>
    </article>
  );
}

/** A message's body once it's in (downloaded first when it isn't here yet). */
function bodyOf(id: number): Promise<MessageDetail> {
  return new Promise((resolve, reject) => {
    const b = createMessageBody(id);
    const wait = setInterval(() => {
      const s = b.shown();
      if (b.phase() === 'ready' && s) resolve(s.d);
      else if (b.phase() === 'error') reject(new Error(b.error() ?? ''));
      else return;
      clearInterval(wait);
    }, 50);
    onCleanup(() => clearInterval(wait));
  });
}

export function PrintWindow() {
  const [messages, setMessages] = createSignal<MessageDetail[]>([]);
  const [remote, setRemote] = createSignal(false);
  const [blocked, setBlocked] = createSignal(false);
  const [ready, setReady] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  let sheet!: HTMLElement;
  const subject = () => messages()[0]?.subject.trim() || t('common.noSubject');
  const print = () => void window.print();

  /** Every picture in, or failed. */
  const pictures = () => {
    const imgs = [...sheet.querySelectorAll('.print-body')].flatMap((h) => [...(h.shadowRoot?.querySelectorAll('img') ?? [])]);
    const all = imgs.map((i) => (i.complete ? null : new Promise((ok) => ['load', 'error'].forEach((e) => i.addEventListener(e, ok, { once: true })))));
    return Promise.race([Promise.all(all), new Promise((ok) => setTimeout(ok, PICTURES_MS))]);
  };

  const target = printTarget();
  // (Bodies are loaded here, not in an async function: they're let go with the window.)
  const show = async (loads: Promise<MessageDetail>[]) => {
    const list = await Promise.all(loads);
    const withPictures = list.filter((d) => d.hasRemoteContent);
    // One policy for the page: pictures only when they're allowed for every message that has some.
    const allowed = withPictures.length > 0 && withPictures.every((d) => d.remoteAllowed);
    contentPolicy(allowed);
    setRemote(allowed);
    setBlocked(withPictures.length > 0 && !allowed);
    setMessages(list);
    // A PDF is named by it.
    document.title = subject();
    setWindowTitle(subject());
    endBoot();
    await pictures();
    // (Laid out once with the last of them.)
    await new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 0)));
    setReady(true);
    print();
  };
  const failed = (e: unknown) => {
    endBoot();
    setError(errorMessage(e) || t('print.failed'));
  };
  const [ids, setIds] = createSignal<number[]>([]);
  onMount(() => {
    if (!target) return failed(new Error(t('print.failed')));
    if ('ids' in target) return void setIds(target.ids);
    // The conversation as it's kept: with the user's replies in Sent, without Trash, drafts and reactions.
    api
      .getThread(target.threadId, target.folderId, 'all', false)
      .then((v) => {
        const list = v.messages.filter((m) => m.draftId == null && !m.reaction).map((m) => m.id);
        if (!list.length) throw new Error(t('print.failed'));
        setIds(list);
      })
      .catch(failed);
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      requestCloseThisWindow();
    } else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      if (ready()) print();
    }
  };
  window.addEventListener('keydown', onKey);
  onCleanup(() => window.removeEventListener('keydown', onKey));

  return (
    <div class="print-window">
      <Show when={ids().length > 0 ? ids() : null} keyed>
        {(list) => {
          void show(list.map(bodyOf)).catch(failed);
          return null;
        }}
      </Show>
      <div class="print-bar">
        <span class="print-note" role="status">
          {error() ?? (!ready() ? t('print.preparing') : blocked() ? t('print.blocked') : '')}
        </span>
        <button class="btn primary" disabled={!ready()} onClick={print}>
          {t('print.print')}
        </button>
      </div>
      <main class="print-sheet" ref={sheet}>
        <Show when={messages().length > 0}>
          <h1 class="print-subject">{subject()}</h1>
          <For each={messages()}>{(d) => <Message d={d} remote={remote()} whole={messages().length === 1} />}</For>
        </Show>
      </main>
    </div>
  );
}
