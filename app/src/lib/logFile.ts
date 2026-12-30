import { api } from '../api';
import { showToast } from '../components/Toast';
import { t } from '../locales';
import { newMessageToSelf } from './compose';
import { ios } from './platform';
import { esc } from './settingsFile';

// The app's log, on a phone: its own folder can't be shown there, so a copy of the log is saved
// where attachments are, or sent (Settings › Troubleshooting).

/** Save a copy of the log to Downloads (an iPhone's Files). */
export async function saveLog(): Promise<void> {
  const path = await api.saveLog();
  const name = path.split(/[\\/]/).pop() ?? path;
  showToast({ kind: 'ok', text: t(ios ? 'attachmentChips.savedToFiles' : 'attachmentChips.saved', { name }), path });
}

/** A new message to the first account's own address with the log attached, for the user to send
 *  (or to address to someone else). */
export async function mailLog(): Promise<void> {
  const from = (await api.listAccounts()).find((a) => a.sharedOf == null);
  if (!from) throw t('settings.troubleshooting.mailLogNoAccount');
  const files = await api.fileInfo([await api.logToSend()]);
  const version = await api.appVersion().catch(() => '?');
  const text = t('settings.troubleshooting.mailLogText', { version, system: ios ? 'iOS' : 'Android' });
  await newMessageToSelf(from.id, t('settings.troubleshooting.mailLogSubject'), `<p>${esc(text)}</p>`, files);
}
