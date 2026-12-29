import { createEffect, Match, onCleanup, onMount, Show, Switch } from 'solid-js';
import { createMessageBody } from '../lib/body';
import { showSenderAddress } from '../lib/addresses';
import { longDate } from '../lib/format';
import { endBoot, fileMessageId, setWindowTitle, windowLabel } from '../lib/windows';
import { events } from '../api';
import { loadAccountsOnly } from '../state';
import { t } from '../locales';
import { ConfirmHost } from './Actions';
import { addressMenu } from './AddressMenu';
import { AttachmentChips } from './Attachments';
import { AutoHeightFrame } from './AutoHeightFrame';
import { Avatar } from './Avatar';
import { messageItems, printMessage, saveMessage } from './BodyMenu';
import { ContextMenuHost, openContextMenu } from './ContextMenu';
import { ImageIcon, MoreIcon } from './Icons';
import { LinkPeek } from './LinkPeek';
import { BodySkeleton, buildSrcdoc, PAGE_FRAME_CSS, PlainBody, Recipients, TrackersBlocked } from './Reader';
import { openSource, SourceHost } from './SourceView';
import { ToastHost } from './Toast';
import { WhoStrip } from './WhoStrip';

// A message opened from a file (an .eml: opened with Email, or attached to another message), in a
// window of its own. The core reads it into memory and gives it an id (`file_message.rs`), so it's
// loaded, printed and its attachments saved as any message's are. It's in no folder: there's
// nothing to answer, move or mark here, and it isn't added to the mail.

export function FileWindow() {
  const id = fileMessageId;
  const body = createMessageBody(id);
  const detail = () => body.shown()?.d;
  let scrollEl: HTMLDivElement | undefined;
  let fromEl: HTMLDivElement | undefined;

  // (For writing to an address in it.)
  onMount(() => void loadAccountsOnly().catch(() => {}));
  createEffect(() => {
    const d = detail();
    if (d) setWindowTitle(d.subject.trim() || t('common.noSubject'));
    if (d || body.phase() === 'error') endBoot();
  });

  const onKey = (e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || !detail()) return;
    const key = e.key.toLowerCase();
    if (key !== 'p' && key !== 'u') return;
    e.preventDefault();
    if (key === 'p') printMessage(id);
    else openSource(id);
  };
  window.addEventListener('keydown', onKey);
  onCleanup(() => window.removeEventListener('keydown', onKey));
  // (A Mac's File › Print… and Save Message As… come from its menu.)
  void events.onFileMenu((m) => {
    if (m.window !== windowLabel) return;
    if (m.id === 'print') printMessage(id);
    else void saveMessage(id);
  });

  return (
    <div class="file-window">
      <Show
        when={detail()}
        fallback={
          <Switch>
            <Match when={body.phase() === 'error'}>
              <div class="body-error">
                <div class="body-error-title">{t('messageReader.openFailed')}</div>
                <div class="body-error-sub">{body.error()}</div>
              </div>
            </Match>
            <Match when={true}>
              <BodySkeleton downloading={false} />
            </Match>
          </Switch>
        }
      >
        {(d) => (
          <section class="reader" aria-label={t('messageReader.label')}>
            <header class="reader-band">
              <div class="band-title">
                <h1 class="reader-subject" title={d().subject || t('common.noSubject')}>
                  {d().subject || t('common.noSubject')}
                </h1>
              </div>
              <div class="band-meta">
                <Show when={d().date > 0}>
                  <time dateTime={new Date(d().date * 1000).toISOString()}>{longDate(d().date)}</time>
                  <span class="dot-sep">·</span>
                </Show>
                <span title={t('fileWindow.fromFileTitle')}>{t('fileWindow.fromFile')}</span>
                <div class="act-bar">
                  <button
                    class="act-btn"
                    aria-label={t('actions.more')}
                    title={t('actions.more')}
                    aria-haspopup="menu"
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      openContextMenu(new MouseEvent('contextmenu', { clientX: r.left, clientY: r.bottom + 4 }), messageItems(id, null), e.currentTarget);
                    }}
                  >
                    <MoreIcon />
                  </button>
                </div>
              </div>
            </header>
            <div class="who-dock">
              <WhoStrip from={d().from} to={d().to} cc={d().cc} bcc={d().bcc} known head={() => fromEl} scroller={() => scrollEl} />
            </div>
            <div class="reader-scroll" tabIndex={-1} ref={scrollEl}>
              <div class="reader-page">
                <div class="reader-head">
                  <div class="reader-from" ref={fromEl}>
                    <Avatar name={d().from.name} addr={d().from.addr} vouched={false} size={40} />
                    <div class="reader-from-text">
                      <div class="reader-from-line">
                        <span class="reader-from-name" onContextMenu={(e) => addressMenu(e, d().from)}>
                          {d().from.name || d().from.addr}
                        </span>
                        <Show when={d().from.name && showSenderAddress()}>
                          <span class="reader-from-addr" onContextMenu={(e) => addressMenu(e, d().from)}>
                            &lt;{d().from.addr}&gt;
                          </span>
                        </Show>
                      </div>
                      <div class="recips">
                        <Recipients to={d().to} cc={d().cc} bcc={d().bcc} known />
                      </div>
                    </div>
                  </div>
                  <Show when={d().attachments.length > 0}>
                    <AttachmentChips messageId={id} list={d().attachments} />
                  </Show>
                </div>
                <Show when={d().hasRemoteContent && !body.shown()?.remote}>
                  <div class="remote-banner">
                    <ImageIcon size={14} />
                    <span>{t('messageReader.remoteBlocked')}</span>
                    <span class="dot-sep">·</span>
                    <button class="link-btn" onClick={() => body.loadImages()}>
                      {t('messageReader.loadImages')}
                    </button>
                    <TrackersBlocked count={d().trackers} />
                  </div>
                </Show>
                <div class="reader-body">
                  <Show when={d().html} fallback={<PlainBody text={d().text ?? ''} sender={d().from.addr} messageId={id} />}>
                    {(html) => <AutoHeightFrame doc={buildSrcdoc(html(), !!body.shown()?.remote, PAGE_FRAME_CSS)} sender={d().from.addr} messageId={id} remote={!!body.shown()?.remote} />}
                  </Show>
                </div>
              </div>
            </div>
          </section>
        )}
      </Show>
      <SourceHost />
      <ToastHost />
      <ConfirmHost />
      <LinkPeek />
      <ContextMenuHost />
    </div>
  );
}
