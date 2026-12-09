import { parts, t } from '../locales';
import { createSignal, onCleanup, Show } from 'solid-js';
import { api, errorMessage, type DiskUsage } from '../api';
import { fmtSize } from '../lib/format';
import { Modal } from './Modal';
import { showToast } from './Toast';

// Compacting Email's databases gives back the disk space deleted mail left (a removed account,
// stored attachments removed). Every write waits until it's done, minutes for a large mailbox,
// so it's never automatic: offered after those removals when it's worth it, and from Settings ›
// Accounts. It says how much comes back, and the window waits with it, saying so.

/** Offered after a removal when at least this much would come back. */
const WORTH_ASKING = 100 * 1024 * 1024;
/** Less than this isn't worth the wait (Settings doesn't offer it). */
export const WORTH_COMPACTING = 50 * 1024 * 1024;

const [request, setRequest] = createSignal<{ usage: DiskUsage; afterRemoval: boolean } | null>(null);
/** Bumped after each compacting, for figures shown elsewhere to be read again. */
const [compacted, setCompacted] = createSignal(0);
export { compacted };

/** Ask whether to compact now (Settings › Accounts › Compact…). */
export function askCompact(usage: DiskUsage): void {
  setRequest({ usage, afterRemoval: false });
}

/** After removing mail: offer to compact if it would give back enough to be worth the wait. */
export async function offerCompact(): Promise<void> {
  const usage = await api.diskUsage().catch(() => null);
  if (usage && usage.reclaimableBytes >= WORTH_ASKING) setRequest({ usage, afterRemoval: true });
}

/** Room enough on the disk for compacting (unknown counts as enough). */
export function roomToCompact(u: DiskUsage): boolean {
  return u.availableBytes == null || u.availableBytes >= u.neededBytes;
}

export function CompactHost() {
  return (
    <Show when={request()} keyed>
      {(r) => <CompactDialog usage={r.usage} afterRemoval={r.afterRemoval} onClose={() => setRequest(null)} />}
    </Show>
  );
}

const elapsed = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function CompactDialog(props: { usage: DiskUsage; afterRemoval: boolean; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [secs, setSecs] = createSignal(0);
  const [err, setErr] = createSignal<string | null>(null);
  let timer: ReturnType<typeof setInterval> | undefined;
  onCleanup(() => clearInterval(timer));
  const u = props.usage;
  const room = roomToCompact(u);
  // Nothing closes it while compacting: Email can't be used until it's done anyway.
  const close = () => {
    if (!busy()) props.onClose();
  };
  const go = async () => {
    setErr(null);
    setBusy(true);
    const t0 = Date.now();
    setSecs(0);
    timer = setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 1000);
    try {
      const freed = await api.compactStorage();
      setCompacted((n) => n + 1);
      props.onClose();
      showToast({ kind: 'ok', text: freed > 0 ? t('compact.gaveBack', { size: fmtSize(freed) }) : t('compact.nothingBack') });
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      clearInterval(timer);
      setBusy(false);
    }
  };
  return (
    <Modal label={t('compact.label')} role="alertdialog" class="compact-dialog" onClose={close} onBackdrop={false} focusCard>
      <div class="modal-head">
        <h2>{t('compact.title')}</h2>
      </div>
      <div class="acct-dialog-body">
        <p>
          {props.afterRemoval ? t('compact.afterRemoval') : ''}
          {parts('compact.givesBack', {
            size: <strong>{fmtSize(u.reclaimableBytes)}</strong>,
            total: <span class="nowrap">{fmtSize(u.bytes)}</span>,
          })}
        </p>
        <p>
          {u.bytes > 2 * 1024 ** 3
            ? parts('compact.waitLong', { blocked: <strong>{t('compact.blocked')}</strong> })
            : parts('compact.waitShort', { blocked: <strong>{t('compact.blocked')}</strong> })}
        </p>
        {/* What's happening, in one place: the hint, the progress, or why it can't. */}
        <div class="swap">
          <p class="st-muted" aria-hidden={busy() || !room}>
            {props.afterRemoval ? t('compact.later') : ' '}
          </p>
          <p class="st-muted compact-progress" role="status" aria-hidden={!busy()}>
            <span class="spinner small" /> {t('compact.compacting')} {elapsed(secs())}
          </p>
          {/* (fixed for the dialog's life: never appears or goes while it's open) */}
          <Show when={!room}>
            <p class="st-acct-msg error">
              {t('compact.noRoom', { needed: fmtSize(u.neededBytes), available: fmtSize(u.availableBytes ?? 0) })}
            </p>
          </Show>
        </div>
        <Show when={err()}>
          <p class="st-acct-msg error">{err()}</p>
        </Show>
      </div>
      <div class="form-actions">
        <button class="btn secondary" disabled={busy()} onClick={close}>
          {props.afterRemoval ? t('compact.notNow') : t('common.cancel')}
        </button>
        <button class="btn primary swap" classList={{ busy: busy() }} disabled={busy() || !room} onClick={() => void go()}>
          <span aria-hidden={busy()}>{t('compact.compactNow')}</span>
          <span aria-hidden={!busy()}>
            <span class="spinner small on-accent" /> {t('compact.compacting')}
          </span>
        </button>
      </div>
    </Modal>
  );
}
