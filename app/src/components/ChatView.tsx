import { createEffect, createMemo, createResource, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { api, errorMessage, events, type MessageSummary, type SendRequest } from '../api';
import { accounts, folderById } from '../state';
import { createMessageBody } from '../lib/body';
import { chatText, commonTail, htmlPictures, htmlText, signatureLines, withoutTail } from '../lib/chat';
import { pastedPictures, scalePicture } from '../lib/pictures';
import { loadSignatures } from '../lib/signatures';
import { chatUndoSeconds, sendingToast, type ComposeState } from '../lib/compose';
import { longDate } from '../lib/format';
import { showToast } from './Toast';
import { LinkifiedText } from './Reader';
import { Avatar } from './Avatar';
import { ChatIcon } from './Icons';
import { t } from '../locales';

// A conversation as a chat (#131, a proof of concept): a bubble per message with only what its
// sender wrote this time (`lib/chat.ts`), the user's on the right, from every folder but Trash
// and Spam; a box at the bottom answers the newest message from the other side. What goes out
// is an ordinary reply (the quote under it), so it reads as mail in any other program.

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The time of day, or the day and time for another day. */
const timeOf = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayOf = (ts: number) => new Date(ts * 1000).toDateString();

function Bubble(props: {
  m: MessageSummary;
  mine: boolean;
  first: boolean;
  onLoaded: () => void;
  /** Its text, once loaded, for learning its sender's signature. */
  onText: (text: string) => void;
  /** Signatures to cut off its end: its sender's, learned; the user's own, from Settings. */
  tails: string[][];
}) {
  const body = createMessageBody(props.m.id);
  const [whole, setWhole] = createSignal(false);
  const parts = createMemo(() => {
    const d = body.shown()?.d;
    if (!d) return null;
    // Its plain text; or its HTML's, without the quote (and the whole, with it).
    const full = d.text ?? (d.html ? htmlText(d.html) : '');
    const all = (d.text ?? (d.html ? htmlText(d.html, true) : '')).trim();
    const c = chatText(full);
    return { text: c.text, cut: c.cut || full.trim() !== all, all };
  });
  /** What's shown: without a signature at its end. */
  const shownText = createMemo(() => {
    const p = parts();
    if (!p) return null;
    const text = props.tails.reduce((x, tail) => withoutTail(x, tail), p.text);
    return { text, cut: p.cut || text !== p.text };
  });
  createEffect(on(parts, (p) => p && props.onText(p.text)));
  // Its pictures: in its body (not the quote), and attached picture files (a click opens one).
  const [files] = createResource(
    () => body.shown()?.d ?? false,
    async (d) => {
      const pics = d.attachments.filter((a) => /^image\/(png|jpe?g|gif|webp)$/i.test(a.mime) && a.size <= 15 << 20);
      const urls = await Promise.all(pics.map((a) => api.pictureAttachment(props.m.id, a.index).catch(() => null)));
      return pics.map((a, i) => ({ index: a.index, name: a.name, src: urls[i] })).filter((x): x is { index: number; name: string; src: string } => !!x.src);
    },
  );
  const inline = createMemo(() => {
    const s = body.shown();
    return s?.d.html ? htmlPictures(s.d.html, s.remote) : [];
  });
  // Marked read once its words are on screen.
  createEffect(
    on(parts, (p) => {
      if (!p) return;
      props.onLoaded();
      if (props.m.unread) api.setRead(props.m.id, true).catch(() => {});
    }),
  );
  return (
    <div class="chat-row" classList={{ mine: props.mine, first: props.first }} data-mid={props.m.id}>
      <Show when={!props.mine}>
        <span class="chat-avatar">
          <Show when={props.first}>
            <Avatar name={props.m.fromName} addr={props.m.fromAddr} vouched={props.m.fromVouched} size={28} />
          </Show>
        </span>
      </Show>
      <div class="chat-bubble" title={longDate(props.m.date)}>
        <Show when={parts()} fallback={<span class="chat-loading">{props.m.snippet || '…'}</span>}>
          {(p) => (
            <>
              <Show when={whole() ? p().all : (shownText()?.text ?? p().text)}>
                {(x) => (
                  <div class="chat-text">
                    <LinkifiedText text={x()} />
                  </div>
                )}
              </Show>
              <Show when={inline().length + (files()?.length ?? 0) > 0}>
                <div class="chat-pics">
                  <For each={inline()}>{(src) => <img class="chat-pic" src={src} alt="" loading="lazy" />}</For>
                  <For each={files() ?? []}>
                    {(f) => (
                      <img
                        class="chat-pic file"
                        src={f.src}
                        alt={f.name}
                        title={f.name}
                        loading="lazy"
                        onClick={() => void api.openAttachment(props.m.id, f.index).catch((e) => showToast({ kind: 'error', text: errorMessage(e) }))}
                      />
                    )}
                  </For>
                </div>
              </Show>
              <Show when={shownText()?.cut}>
                <button type="button" class="chat-more" onClick={() => setWhole((v) => !v)}>
                  {whole() ? t('chatView.showLess') : t('chatView.showAll')}
                </button>
              </Show>
            </>
          )}
        </Show>
        <span class="chat-time">{timeOf(props.m.date)}</span>
      </div>
    </div>
  );
}

export function ChatView(props: { messages: MessageSummary[]; folderId: number }) {
  let scrollEl!: HTMLDivElement;
  let input!: HTMLTextAreaElement;
  const emails = createMemo(() => new Set((accounts() ?? []).map((a) => a.email.toLowerCase())));
  const mine = (m: MessageSummary) => {
    const role = folderById(m.folderId)?.role;
    return role === 'sent' || role === 'drafts' || emails().has(m.fromAddr.toLowerCase());
  };
  /** The chat: no drafts, nothing in Trash or Spam, oldest first. */
  const shown = createMemo(() =>
    props.messages.filter((m) => {
      const role = folderById(m.folderId)?.role;
      return role !== 'trash' && role !== 'junk' && role !== 'drafts' && m.draftId == null;
    }),
  );
  const other = createMemo(() => [...shown()].reverse().find((m) => !mine(m)) ?? null);
  const [text, setText] = createSignal('');
  // Signatures: each sender's, as their messages here share it; the user's own, from Settings.
  const [texts, setTexts] = createSignal<Record<number, string>>({});
  const [own] = createResource(() => loadSignatures().then((s) => s.signatures.map((x) => signatureLines(htmlText(x.html, true))).filter((l) => l.length > 0), () => []));
  const learned = createMemo(() => {
    const by = new Map<string, string[]>();
    for (const m of shown()) {
      const x = texts()[m.id];
      if (x != null) by.set(m.fromAddr.toLowerCase(), [...(by.get(m.fromAddr.toLowerCase()) ?? []), x]);
    }
    return new Map([...by].map(([k, v]) => [k, commonTail(v)]));
  });
  const tailsOf = (m: MessageSummary) => [learned().get(m.fromAddr.toLowerCase()) ?? [], ...(mine(m) ? (own() ?? []) : [])];
  const [sending, setSending] = createSignal(false);
  /** Pictures pasted into the box, sent in the message as the compose window would. */
  const [pics, setPics] = createSignal<{ src: string; width: number; height: number }[]>([]);
  const onPaste = (e: ClipboardEvent) => {
    const found = pastedPictures(e.clipboardData);
    if (!found.length) return;
    e.preventDefault();
    for (const f of found) {
      scalePicture(f, { max: 1600, budget: 900_000, showMax: 480 }).then(
        (p) => setPics((cur) => [...cur, p]),
        () => showToast({ kind: 'error', text: t('pictures.unreadable') }),
      );
    }
  };

  // At the bottom when opened and when a message comes, as a chat is read.
  const toBottom = () => requestAnimationFrame(() => (scrollEl.scrollTop = scrollEl.scrollHeight));
  let atBottom = true;
  createEffect(on(() => shown().length, toBottom));

  async function send() {
    const body = text().trim();
    const target = other() ?? shown()[shown().length - 1];
    if ((!body && pics().length === 0) || !target || sending()) return;
    setSending(true);
    try {
      const r = await api.replyContext(target.id, 'reply');
      const html =
        (body ? `<p>${escapeHtml(body).replace(/\n/g, '<br>')}</p>` : '') +
        pics()
          .map((p) => `<p><img src="${p.src}" width="${p.width}" height="${p.height}"></p>`)
          .join('');
      // As the compose window would have it: Undo reopens it there.
      const draft: Omit<ComposeState, 'key'> = {
        mode: 'reply',
        accountId: r.accountId,
        fromIdentity: r.fromIdentity,
        to: r.to,
        cc: r.cc,
        bcc: [],
        showCc: r.cc.length > 0,
        subject: r.subject,
        html,
        replyingTo: r.replyingTo,
        forwarding: null,
        quoteHtml: r.quoteHtml,
        quoteRemote: r.remoteAllowed,
        fwdAttachments: [],
        signatureId: null,
        signatureHtml: null,
        edited: true,
      };
      const request: SendRequest = {
        accountId: r.accountId,
        fromIdentity: r.fromIdentity,
        to: r.to,
        cc: r.cc,
        bcc: [],
        subject: r.subject,
        html: html + (r.quoteHtml ?? ''),
        attachments: [],
        replyingTo: r.replyingTo,
        forwarding: null,
        forwardAttachments: [],
        forwardMessages: [],
        draft: { ...draft, key: 0 },
        draftId: null,
        listed: true,
        replaces: null,
        delaySecs: chatUndoSeconds(),
      };
      const q = await api.sendMessage(request);
      setText('');
      setPics([]);
      input.style.height = '';
      sendingToast(q.id, q.sendAt);
    } catch (e) {
      showToast({ kind: 'error', text: errorMessage(e) });
    } finally {
      setSending(false);
      input.focus();
    }
  }

  return (
    <div class="chat-view">
      <div
        class="chat-scroll"
        ref={scrollEl}
        tabIndex={-1}
        onScroll={() => (atBottom = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 40)}
      >
        <For each={shown()}>
          {(m, i) => {
            const prev = () => shown()[i() - 1];
            const newDay = () => !prev() || dayOf(prev()!.date) !== dayOf(m.date);
            const first = () => newDay() || !prev() || mine(prev()!) !== mine(m) || prev()!.fromAddr !== m.fromAddr;
            return (
              <>
                <Show when={newDay()}>
                  <div class="chat-day">{new Date(m.date * 1000).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div>
                </Show>
                <Bubble
                  m={m}
                  mine={mine(m)}
                  first={first()}
                  onLoaded={() => atBottom && toBottom()}
                  onText={(x) => setTexts((cur) => ({ ...cur, [m.id]: x }))}
                  tails={tailsOf(m)}
                />
              </>
            );
          }}
        </For>
      </div>
      <form
        class="chat-compose"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Show when={pics().length > 0}>
          <div class="chat-pending">
            <For each={pics()}>
              {(p, i) => (
                <span class="chat-pending-pic">
                  <img src={p.src} alt="" />
                  <button type="button" aria-label={t('chatView.removePicture')} onClick={() => setPics((cur) => cur.filter((_, k) => k !== i()))}>
                    ×
                  </button>
                </span>
              )}
            </For>
          </div>
        </Show>
        <textarea
          ref={input}
          onPaste={onPaste}
          class="chat-input"
          rows={1}
          value={text()}
          placeholder={t('chatView.placeholder', { name: other()?.fromName || other()?.fromAddr || '' })}
          onInput={(e) => {
            setText(e.currentTarget.value);
            // Grows with what's written, up to a few lines.
            e.currentTarget.style.height = '';
            e.currentTarget.style.height = `${Math.min(e.currentTarget.scrollHeight, 160)}px`;
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button type="submit" class="btn primary chat-send" disabled={(!text().trim() && pics().length === 0) || sending()}>
          {t('chatView.send')}
        </button>
      </form>
    </div>
  );
}

/** Conversations shown as a chat: their ids, on this computer. */
const CHAT_KEY = 'ui.chatThreads';
export const chatThreads = (): number[] => {
  try {
    return JSON.parse(localStorage.getItem(CHAT_KEY) ?? '[]') as number[];
  } catch {
    return [];
  }
};
export function rememberChat(threadId: number, on: boolean) {
  const rest = chatThreads().filter((id) => id !== threadId);
  localStorage.setItem(CHAT_KEY, JSON.stringify(on ? [...rest, threadId] : rest));
}

/** The header's switch between the messages and the chat. */
export function ChatToggle(props: { on: boolean; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      class="chat-toggle"
      classList={{ on: props.on }}
      aria-pressed={props.on}
      disabled={props.disabled}
      title={props.on ? t('chatView.showAsMessages') : t('chatView.showAsChat')}
      onClick={() => props.onToggle()}
    >
      <ChatIcon size={14} />
      <span>{t('chatView.toggle')}</span>
    </button>
  );
}

/** The chat of a conversation, loaded by itself (the single-message reader's), kept up to date. */
export function ThreadChat(props: { threadId: number; folderId: number }) {
  const [messages, setMessages] = createSignal<MessageSummary[] | null>(null);
  let token = 0;
  const load = async () => {
    const my = ++token;
    try {
      const v = await api.getThread(props.threadId, props.folderId, 'all', true);
      if (my === token) setMessages(v.messages);
    } catch (e) {
      if (my === token) showToast({ kind: 'error', text: errorMessage(e) });
    }
  };
  createEffect(on(() => [props.threadId, props.folderId], () => void load()));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const un = events.onMessagesChanged(() => {
    clearTimeout(timer);
    timer = setTimeout(() => void load(), 120);
  });
  onCleanup(() => {
    token++;
    clearTimeout(timer);
    void un.then((f) => f());
  });
  return (
    <Show when={messages()}>
      {(ms) => <ChatView messages={ms()} folderId={props.folderId} />}
    </Show>
  );
}
