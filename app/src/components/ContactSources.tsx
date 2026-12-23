import { For, Show, type JSX } from 'solid-js';
import { t } from '../locales';
import type { GoogleLink } from '../api';
import { accountName, accounts, accountTitle } from '../state';
import { AccountDot } from './FolderSwitcher';
import { contactLinks, MY_CONTACTS, setSource, sourceCount, sourceKey, STARRED, where, type Source } from '../lib/contactSources';
import { ContactsIcon, FolderIcon, PeopleIcon, StarIcon, TagIcon } from './Icons';

/** Whose contacts the address book lists: all, each linked account (its marker and name as in
 *  Mail) and its groups, this computer's. In the sidebar while the address book is open, as the
 *  folders are there, and on the rail (`rail`: an icon each, its name and count in the tooltip). */
export function ContactSources(props: { class?: string; rail?: boolean }) {
  const account = (l: GoogleLink) => accounts()?.find((a) => a.id === l.accountId);
  // Google's may be another address than the account's: then that one says whose they are.
  const same = (l: GoogleLink) => account(l)?.email.toLowerCase() === l.googleEmail.toLowerCase();
  function Row(p: { label: string; title?: string; icon: JSX.Element; s: Source; heading?: boolean; nested?: boolean }) {
    const on = () => sourceKey(where()) === sourceKey(p.s);
    if (props.rail) {
      const tip = () => `${p.title ?? p.label} · ${t('rail.total', { count: sourceCount(p.s) })}`;
      return (
        <button
          class="rail-btn ct-source-rail"
          classList={{ selected: on(), heading: !!p.heading }}
          aria-current={on() ? 'true' : undefined}
          title={tip()}
          aria-label={tip()}
          onClick={() => setSource(p.s)}
        >
          {p.icon}
        </button>
      );
    }
    return (
      <button
        class="ct-source"
        classList={{ on: on(), heading: !!p.heading, nested: !!p.nested }}
        aria-current={on() ? 'true' : undefined}
        title={p.title ?? p.label}
        onClick={() => setSource(p.s)}
      >
        <span class="ct-source-icon">{p.icon}</span>
        <span class="ct-source-name">{p.label}</span>
        <span class="ct-source-count">{sourceCount(p.s)}</span>
      </button>
    );
  }
  return (
    <nav class={`ct-sources${props.rail ? ' ct-sources-rail' : ''}${props.class ? ` ${props.class}` : ''}`} aria-label={t('addressBook.sources.label')}>
      <Row label={t('addressBook.sources.all')} icon={<ContactsIcon size={props.rail ? 17 : 14} />} s={{ kind: 'all' }} />
      <For each={contactLinks()}>
        {(l) => (
          <>
            <Row
              label={same(l) ? accountName(account(l)!) : l.googleEmail}
              title={same(l) ? accountTitle(account(l)!) : l.googleEmail}
              icon={<Show when={account(l)}>{(a) => <AccountDot account={a()} size={props.rail ? 20 : 16} />}</Show>}
              s={{ kind: 'account', id: l.accountId }}
              heading
            />
            <For each={l.groups ?? []}>
              {(g) => (
                <Row
                  label={g.name}
                  icon={g.resource === STARRED ? <StarIcon size={props.rail ? 16 : 13} /> : g.resource === MY_CONTACTS ? <PeopleIcon size={props.rail ? 16 : 13} /> : <TagIcon size={props.rail ? 16 : 13} />}
                  s={{ kind: 'group', id: l.accountId, group: g.resource }}
                  nested
                />
              )}
            </For>
          </>
        )}
      </For>
      <Show when={contactLinks().length > 0}>
        <Row label={t('addressBook.thisComputer')} icon={<FolderIcon size={props.rail ? 17 : 14} />} s={{ kind: 'local' }} heading />
      </Show>
    </nav>
  );
}
