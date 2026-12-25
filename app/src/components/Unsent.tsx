import { createResource, createSignal, onCleanup, Show } from 'solid-js';
import { api, errorMessage, events } from '../api';
import { reopen } from '../lib/compose';
import { t } from '../locales';
import { AlertIcon } from './Icons';
import { showToast } from './Toast';

/** What became of a message of ours that couldn't be sent, while it's open: why, and sending it
 *  again or taking it back to edit. `failed`: its row says it wasn't sent (its place is kept from
 *  the start, the reason comes a moment later). */
function createUnsent(messageId: number, failed: () => boolean) {
  const [state, setState] = createSignal<'sending' | 'sent' | null>(null);
  // Asked again when any send fails: this one may have, while it's open.
  const [asked, setAsked] = createSignal(0);
  const [info] = createResource(asked, () => api.unsent(messageId).catch(() => null));
  let qid: number | null = null;
  const off = [
    events.onSendFailed(({ id }) => {
      if (id === qid) setState(null);
      setAsked((n) => n + 1);
    }),
    events.onMessageSent(({ id }) => id === qid && setState('sent')),
  ];
  onCleanup(() => off.forEach((o) => void o.then((f) => f())));
  const fail = (e: unknown) => showToast({ kind: 'error', text: errorMessage(e) });
  return {
    state,
    info: () => info.latest ?? null,
    /** Not sent, or sent again from here: what's shown stays until the message is closed. */
    shown: () => state() != null || (info.state === 'ready' ? info() != null : info.latest != null || failed()),
    again() {
      const i = info.latest;
      if (!i) return;
      qid = i.id;
      setState('sending');
      api.sendAgain(i.id).catch((e) => {
        setState(null);
        setAsked((n) => n + 1);
        fail(e);
      });
    },
    edit() {
      const i = info.latest;
      if (i) void api.cancelSend(i.id).then(reopen, fail);
    },
  };
}

/** Over a message of ours that couldn't be sent: why, with Send again and Edit. Sent again, it
 *  says how that goes in the same place and height (on a phone the reason has lines of its own), so
 *  the message under it doesn't move. */
export function UnsentBanner(props: { messageId: number; failed: boolean; class?: string }) {
  const u = createUnsent(props.messageId, () => props.failed);
  const [height, setHeight] = createSignal<number>();
  let el!: HTMLDivElement;
  return (
    <Show when={u.shown()}>
      <div
        ref={el}
        class={`remote-banner unsent-banner ${props.class ?? ''}`}
        classList={{ failed: u.state() == null }}
        style={{ 'min-height': height() && `${height()}px` }}
        role="status"
      >
        <Show when={u.state() == null} fallback={<span>{t(u.state() === 'sent' ? 'composer.sent' : 'composer.sending')}</span>}>
          <AlertIcon size={14} />
          <span class="unsent-what">{t('messageList.notSent')}</span>
          <span class="unsent-why" title={u.info()?.reason}>
            {u.info()?.reason}
          </span>
          <button
            class="link-btn"
            disabled={!u.info()}
            onClick={() => {
              setHeight(el.getBoundingClientRect().height);
              u.again();
            }}
          >
            {t('composer.sendAgain')}
          </button>
          <Show when={u.info()?.editable}>
            <span class="dot-sep">·</span>
            <button class="link-btn" onClick={() => u.edit()}>
              {t('composer.edit')}
            </button>
          </Show>
        </Show>
      </div>
    </Show>
  );
}

/** The same on a chat's bubble, after its "Not sent". */
export function UnsentActions(props: { messageId: number }) {
  const u = createUnsent(props.messageId, () => true);
  return (
    <Show when={u.state() == null && u.info()}>
      {(i) => (
        <>
          <span class="dot-sep">·</span>
          <button type="button" class="chat-undo" title={i().reason} onClick={() => u.again()}>
            {t('composer.sendAgain')}
          </button>
          <Show when={i().editable}>
            <span class="dot-sep">·</span>
            <button type="button" class="chat-undo" onClick={() => u.edit()}>
              {t('composer.edit')}
            </button>
          </Show>
        </>
      )}
    </Show>
  );
}
