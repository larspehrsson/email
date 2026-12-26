import { lazy, Show, Suspense } from 'solid-js';
import { backCloses, hideReader } from '../lib/phone';
import { chats, unreadChats } from '../lib/chats';
import { askToCloseCompose, composeHere } from '../lib/windows';
import { mainView, setMainView, type MainView } from '../state';
import { t } from '../locales';
import { openSettings } from './Settings';
import { BackIcon, ChatIcon, GearIcon, MailIcon, PeopleIcon } from './Icons';

// The parts only the phone's layout has (lib/phone.ts).

/** Over what's open: the way back to the list. */
export function PhoneBackBar() {
  return (
    <div class="phone-back">
      <button class="icon-btn" aria-label={t('phone.back')} onClick={hideReader}>
        <BackIcon size={20} />
      </button>
    </div>
  );
}

/** Along the bottom: the views the sidebar's top switches between, and Settings. */
export function PhoneTabs() {
  const tab = (view: MainView, label: string, icon: typeof MailIcon, unread = 0) => (
    <button class="phone-tab" classList={{ on: mainView() === view }} aria-pressed={mainView() === view} onClick={() => setMainView(view)}>
      <span class="phone-tab-icon">
        {icon({ size: 20 })}
        <Show when={unread > 0}>
          <span class="rail-badge" aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        </Show>
      </span>
      {label}
    </button>
  );
  return (
    <nav class="phone-tabs" aria-label={t('phone.views')}>
      {tab('mail', t('sidebar.mail'), MailIcon)}
      <Show when={chats().length > 0 || mainView() === 'chats'}>{tab('chats', t('chat.chats'), ChatIcon, unreadChats())}</Show>
      {tab('contacts', t('sidebar.addressBook'), PeopleIcon)}
      <button class="phone-tab" onClick={() => openSettings()}>
        <span class="phone-tab-icon">
          <GearIcon size={20} />
        </span>
        {t('settings.title')}
      </button>
    </nav>
  );
}

const Compose = lazy(() => import('./ComposeWindow').then((m) => ({ default: m.ComposeWindow })));

/** The message being written, over everything: a compose window's page, on a phone. */
export function PhoneCompose() {
  backCloses(() => composeHere() != null, askToCloseCompose);
  return (
    <Show when={composeHere()} keyed>
      {(_id) => (
        <div class="phone-compose">
          <Suspense>
            <Compose here />
          </Suspense>
        </div>
      )}
    </Show>
  );
}
