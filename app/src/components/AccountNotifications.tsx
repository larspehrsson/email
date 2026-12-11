import { createSignal, type JSX } from 'solid-js';
import { api, errorMessage, type AccountDetails, type AccountNotifications } from '../api';
import { notifyDetails, notifyNewMail, reloadAccounts } from '../state';
import { t } from '../locales';
import { accountDetailsChanged } from '../lib/accountDetails';

/** Its tab's title on an account's page. */
export const notificationsTabTitle = t('accountNotifications.tab');

/** An account's Notifications tab: whether new mail in its Inbox notifies, with who it's from
 *  and the subject, and with a sound. Within Settings › Notifications, which goes for every
 *  account: what's off there shows off here, and the account's own choice comes back when it's
 *  turned on again. The line under them is always there (no shift), saying what applies. */
export function AccountNotificationsTab(props: { d: AccountDetails; onError: (text: string) => void }) {
  const [own, setOwn] = createSignal<AccountNotifications>({ ...props.d.notifications });
  const change = (patch: Partial<AccountNotifications>) => {
    const before = own();
    const next = { ...before, ...patch };
    setOwn(next);
    api.setAccountNotifications(props.d.id, next).then(
      () => {
        accountDetailsChanged();
        // Muting shows in the sidebar and rail (the accounts' list carries it), here and in the other windows.
        if (next.muted !== before.muted) void reloadAccounts();
      },
      (err) => {
        setOwn(before);
        props.onError(errorMessage(err));
      },
    );
  };
  const note = () =>
    own().muted
      ? t('accountNotifications.note.muted')
      : !notifyNewMail()
      ? t('accountNotifications.note.allOff')
      : !notifyDetails()
        ? t('accountNotifications.note.detailsOff')
        : !own().newMail
          ? t('accountNotifications.note.snoozed')
          : t('accountNotifications.note.usual');
  const row = (label: string, body: () => JSX.Element) => (
    <div class="st-field">
      <span class="st-field-label">{label}</span>
      <span class="st-field-value">{body()}</span>
    </div>
  );
  // Muted: the others are kept as set, for when it's unmuted, but don't apply meanwhile.
  const off = () => own().muted;
  return (
    <>
      {row(t('accountNotifications.mute'), () => (
        <label class="st-check">
          <input type="checkbox" name="notify-muted" checked={own().muted} onChange={(e) => change({ muted: e.currentTarget.checked })} />
          {t('accountNotifications.muteThis')}
        </label>
      ))}
      {row(t('accountNotifications.newMail'), () => (
        <label class="st-check">
          <input
            type="checkbox"
            name="notify-new-mail"
            checked={notifyNewMail() && own().newMail}
            disabled={!notifyNewMail() || off()}
            onChange={(e) => change({ newMail: e.currentTarget.checked })}
          />
          {t('accountNotifications.notify')}
        </label>
      ))}
      {row('', () => (
        <label class="st-check">
          <input
            type="checkbox"
            name="notify-details"
            checked={notifyNewMail() && notifyDetails() && own().details}
            disabled={!notifyNewMail() || !notifyDetails() || off()}
            onChange={(e) => change({ details: e.currentTarget.checked })}
          />
          {t('accountNotifications.details')}
        </label>
      ))}
      {row('', () => (
        <label class="st-check">
          <input
            type="checkbox"
            name="notify-sound"
            checked={notifyNewMail() && own().sound}
            disabled={!notifyNewMail() || off()}
            onChange={(e) => change({ sound: e.currentTarget.checked })}
          />
          {t('accountNotifications.sound')}
        </label>
      ))}
      {row('', () => (
        <span class="st-muted an-note">{note()}</span>
      ))}
    </>
  );
}

/** Settings › Notifications: where each account's own are. */
export function EachAccountNote() {
  return <span class="st-muted">{t('accountNotifications.eachAccount')}</span>;
}
