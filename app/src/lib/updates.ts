import { createSignal } from 'solid-js';
import { api, events, type UpdateStatus } from '../api';
import { localSetting, onUnlessOff } from './settings';

// Updates (app/src-tauri/src/updater.rs): a copy installed from the GitHub releases asks for a
// newer version at start and every few hours (unless turned off in Settings), downloads it in
// the background, and offers Restart to update. A copy built on this computer doesn't update
// itself (`supported` false). On Android the version is only offered (`offered`): it's downloaded
// when the user says so, and Android's installer asks them. Each window (the main one, Settings') keeps the status, and the
// backend tells them all when it changes (`update-status`): a check from Settings shows Restart
// in the sidebar, and one from the main window shows in Settings.

const FIRST_CHECK_MS = 20_000;
const EVERY_MS = 6 * 60 * 60 * 1000;
/** On coming back to the phone's app, if it last looked this long ago. */
const BACK_MS = 15 * 60 * 1000;

const [status, setStatus] = createSignal<UpdateStatus | null>(null);
export { status as updateStatus };
/** The version to install: downloaded already or, on Android, to download first. */
export const updateWaiting = () => status()?.ready ?? status()?.offered ?? null;
/** The user downloads a new version, not the app on its own (Android). */
export const updateAsks = () => status()?.offered !== undefined;

export const [autoUpdates, setAutoUpdates] = localSetting('updates.auto', onUnlessOff, {
  tell: (on) => {
    if (on) void checkForUpdate();
  },
});

/** Ask now (Settings' Check now, and the timer); the status after. */
export async function checkForUpdate(): Promise<void> {
  if (status()?.supported === false) return;
  setStatus((s) => (s ? { ...s, checking: true } : s));
  try {
    setStatus(await api.checkForUpdate());
  } catch {
    setStatus(await api.updateStatus().catch(() => null));
  }
}

/** Install the version waiting (downloaded first, on Android) and start it; a message when it
 *  can't. */
export async function restartToUpdate(): Promise<void> {
  await api.installUpdate();
}

let watching: Promise<UpdateStatus | null> | null = null;
/** Any window, once: this copy's status now, and whenever it changes. */
export function watchUpdateStatus(): Promise<UpdateStatus | null> {
  watching ??= (async () => {
    void events.onUpdateStatus(setStatus).catch(() => {});
    const s = await api.updateStatus().catch(() => null);
    if (s) setStatus(s);
    return s;
  })();
  return watching;
}

let started = false;
/** The main window, once: learn whether this copy updates itself, then look now and then. */
export function startUpdateChecks(): void {
  if (started) return;
  started = true;
  void watchUpdateStatus()
    .then((s) => {
      if (!s) return;
      if (!s.supported) return;
      const tick = () => {
        if (autoUpdates()) void checkForUpdate();
      };
      setTimeout(tick, FIRST_CHECK_MS);
      setInterval(tick, EVERY_MS);
      // A phone's timers stand still while another app is in front, and the app is seldom
      // started: it runs on behind them for days. Coming back to it is what a start is elsewhere.
      if (updateAsks()) {
        document.addEventListener('visibilitychange', () => {
          const s = status();
          if (document.visibilityState !== 'visible' || s?.checked == null) return;
          // (Looked without an answer, as with no network: again now.)
          if (s.error || Date.now() - s.checked * 1000 > BACK_MS) tick();
        });
      }
    });
}
