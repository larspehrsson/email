import { Select } from './Select';
import { batch, createEffect, createMemo, createResource, createRoot, createSignal, For, Index, on, onMount, Show } from 'solid-js';
import { api, errorMessage, type Card, type ContactDay, type ContactDetails, type Labeled } from '../api';
import { cards, emptyCard, loadCards, reloadCards } from '../lib/addressBook';
import { inNameOrder, joinName, listedAs, splitName, type NameOrder } from '../lib/contactNames';
import { localSetting } from '../lib/settings';
import { newMessageTo } from '../lib/compose';
import { chipsOf as chips, inSource, STARRED, where } from '../lib/contactSources';
import { hint } from '../lib/shortcuts';
import { intlLocale, t } from '../locales';
import { accounts, setMainView, setSearchQuery, setSearchScope } from '../state';
import { senderPictures } from '../lib/senderIcons';
import { Avatar } from './Avatar';
import { googleStatus, isOutlook, OUTLOOK_MAX, reloadGoogleStatus, syncGoogle, syncGoogleSoon } from '../lib/googleContacts';
import { confirmDialog } from './Actions';
import { openContextMenu } from './ContextMenu';
import { CloseIcon, PeopleIcon, PlusIcon, SlidersIcon } from './Icons';
import { focusSearch } from './SearchBar';

// The address book, a view of its own: everyone kept, searchable, in the list pane
// (`ContactList`); the one chosen in the reader pane (`ContactCard`), to change, write to, or
// see their mail. With Google or Outlook contacts linked, the sidebar chooses whose
// (lib/contactSources): everyone, one account's, one of its groups (Outlook's categories), or
// the contacts kept only on this computer.

/** A contact to show when the view opens (e.g. "In contacts" in the sender panel), or a new one
 *  prefilled (name, address). */
const [opening, setOpening] = createSignal<{ id: number } | { name: string; email: string } | null>(null);
export function openContacts(at?: { id: number } | { name: string; email: string }): void {
  setOpening(at ?? null);
  setMainView('contacts');
}

/** "14 May 1971", or "14 May" for a birthday without a year (in the user's language). */
function dayText(d: ContactDay): string {
  const date = new Date(Date.UTC(d.year ?? 2000, d.month - 1, d.day));
  return date.toLocaleDateString(intlLocale, { day: 'numeric', month: 'long', ...(d.year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
}

// The state they share (the list on the left, the contact on the right), here so either can be
// placed where the layout wants it: the list in the list pane or the sidebar, the contact in
// the reader pane.
const [query, setQuery] = createSignal('');
const [form, setForm] = createSignal<Card | null>(null);
const [saved, setSaved] = createSignal<string>('');
const [msg, setMsg] = createSignal<string | null>(null);
let search: HTMLInputElement | undefined;
let nameInput: HTMLInputElement | undefined;

/** How the list writes names, and sorts them: "Jane Doe" or "Doe, Jane". */
const [nameOrder, setNameOrder] = localSetting<NameOrder>('contacts.nameOrder', (raw) => (raw === 'last' ? 'last' : 'first'));
const sorted = createRoot(() => createMemo(() => inNameOrder(cards(), nameOrder(), intlLocale)));

const shown = createRoot(() =>
  createMemo(() => {
    const q = query().trim().toLowerCase();
    const s = where();
    return sorted().filter(
      (c) => inSource(c, s) && (!q || [c.name, listedAs(c, nameOrder()), c.company, c.notes, ...c.emails, ...c.phones].some((f) => f.toLowerCase().includes(q))),
    );
  }),
);

const key = (c: Card | null) => JSON.stringify(c);
const dirty = () => !!form() && key(form()) !== saved();
/** Something written and not saved: kept while another view is open. (Not a new contact with
 *  nothing in it yet.) */
const unfinished = () => {
  const f = form();
  return !!f && dirty() && (f.id !== 0 || [f.first, f.last, f.company, f.notes, ...f.emails, ...f.phones].some((x) => x.trim()));
};
/** A card as the form holds it: a copy, with a line to type an address in. */
const forForm = (c: Card): Card => ({ ...c, emails: c.emails.length ? [...c.emails] : [''], phones: [...c.phones] });
function choose(c: Card | null) {
  const copy = c ? forForm(c) : null;
  batch(() => {
    setForm(copy);
    setSaved(key(copy));
    setMsg(null);
  });
}
/** The contact shown was changed elsewhere (a sync, another window): show it as it is now. What's
 *  been typed and not saved stays, and saving it then doesn't put the other fields back. */
function follow(c: Card) {
  const f = form();
  const now = forForm(c);
  if (!f || key(now) === saved()) return;
  const before = JSON.parse(saved()) as Card;
  const typed = (Object.keys(f) as (keyof Card)[]).filter((k) => JSON.stringify(f[k]) !== JSON.stringify(before[k]));
  batch(() => {
    setForm({ ...now, ...Object.fromEntries(typed.map((k) => [k, f[k]])) });
    setSaved(key(now));
    setMsg(null);
  });
}
/** Where a new contact goes: the account being looked at, else the last place chosen, if
 *  still linked. */
const lastPlace = () => {
  const s = where();
  if (s.kind === 'account' || s.kind === 'group') return s.id;
  if (s.kind === 'local') return null;
  const g = Number(localStorage.getItem('contacts.saveIn') ?? 0);
  return googleStatus()?.links.some((l) => l.accountId === g) ? g : null;
};
function startNew(name = '', email = '') {
  const [first, last] = splitName(name);
  choose({ ...emptyCard(), first, last, emails: [email], google: lastPlace() });
  setSaved('');
  queueMicrotask(() => nameInput?.focus());
}
async function newContact() {
  if (dirty() && !(await confirmDialog(t('addressBook.leaveConfirm'), t('addressBook.leave')))) return;
  startNew();
}
async function pick(c: Card) {
  if (dirty() && !(await confirmDialog(t('addressBook.leaveConfirm'), t('addressBook.leave')))) return;
  choose(c);
}

const set = (patch: Partial<Card>) => form() && setForm({ ...form()!, ...patch });

// What Google or Outlook has beyond these fields (photo, title, addresses, birthday…), for a
// contact of theirs: shown, and edited there. Fetched again when another contact is chosen, and
// when the cards change (a sync brought something in).
// A resource keeps its last value while it has nothing to fetch (a new contact) or is
// fetching another's: shown only when it's this contact's.
const [fetched, { refetch: refetchDetails }] = createRoot(() =>
  createResource(
    () => (form()?.google != null && form()!.id ? form()!.id : null),
    async (id, { value }: { value: { id: number; d: ContactDetails | null } | undefined }) => {
      const now = { id, d: await api.contactDetails(id).catch(() => null) };
      // The same again: nothing on screen is redrawn.
      return JSON.stringify(now) === JSON.stringify(value) ? value! : now;
    },
  ),
);
const details = () => {
  const f = fetched();
  return f && form()?.google != null && f.id === form()?.id ? f.d : null;
};
/** Google's or Outlook's kind ("Mobile", "Work") for an address or number as typed here. */
const kindOf = (list: Labeled[] | undefined, value: string) => {
  const v = value.trim().toLowerCase();
  const plain = (s: string) => s.replace(/[^\d+]/g, '');
  return list?.find((l) => l.value.toLowerCase() === v || (plain(v).length > 4 && plain(l.value) === plain(v)))?.label ?? '';
};
const role = () => [details()?.title, details()?.department].filter(Boolean).join(' · ');
const googleExtras = () => {
  const d = details();
  return !!d && (d.addresses.length > 0 || !!d.birthday || d.events.length > 0 || d.websites.length > 0 || d.relations.length > 0 || d.chat.length > 0);
};

async function save() {
  const f = form();
  if (!f) return;
  try {
    // A new one made while looking at a group of the account it goes in: in that group.
    const s = where();
    const groups = f.id === 0 ? (s.kind === 'group' && f.google === s.id ? [s.group] : []) : f.groups;
    const id = await api.saveCard({ ...f, emails: f.emails.filter((e) => e.trim()), phones: f.phones.filter((p) => p.trim()), groups });
    if (f.id === 0) {
      try {
        localStorage.setItem('contacts.saveIn', String(f.google ?? 0));
      } catch {
        /* only a convenience */
      }
    }
    if (f.google != null) syncGoogleSoon(f.google);
    await reloadCards();
    choose(cards().find((c) => c.id === id) ?? null);
    setMsg(t('addressBook.saved'));
  } catch (e) {
    setMsg(errorMessage(e));
  }
}
async function remove() {
  const f = form();
  if (!f) return;
  const who = f.name || f.company || f.emails[0] || t('addressBook.thisContact');
  const there = f.google != null ? googleEmail(f.google) : null;
  const text = there ? t(isOutlook(f.google) ? 'addressBook.deleteOutlook' : 'addressBook.deleteGoogle', { name: who, account: there }) : t('addressBook.deleteConfirm', { name: who });
  if (f.id && !(await confirmDialog(text, t('addressBook.delete')))) return;
  try {
    if (f.id) await api.deleteCard(f.id);
    if (f.id && f.google != null) syncGoogleSoon(f.google);
    await reloadCards();
    choose(shown()[0] ?? null);
  } catch (e) {
    setMsg(errorMessage(e));
  }
}
const addresses = () => (form()?.emails ?? []).map((e) => e.trim()).filter(Boolean);
const googleEmail = (accountId: number) =>
  googleStatus()?.links.find((l) => l.accountId === accountId)?.googleEmail ?? accounts()?.find((a) => a.id === accountId)?.email ?? 'Google';
/** Where a linked account's contacts are kept: "Google Contacts · john.doe@example.com". */
const keptIn = (accountId: number) => t(isOutlook(accountId) ? 'addressBook.outlookContacts' : 'addressBook.googleContacts', { email: googleEmail(accountId) });
/** Whether the contact has room for another address or phone number (Outlook's have a few places). */
const roomFor = (what: 'emails' | 'phones') => !isOutlook(form()?.google) || form()![what].length < OUTLOOK_MAX[what];
// The browser may be signed in to several Google accounts: open the contact in the one it's in.
const googleHref = (href: string) => {
  const g = form()?.google;
  if (g == null || isOutlook(g)) return href;
  const email = googleEmail(g);
  return email.includes('@') ? `${href}?authuser=${encodeURIComponent(email)}` : href;
};
function write() {
  const f = form();
  if (!f || !addresses().length) return;
  newMessageTo([{ name: f.name || joinName(f.first, f.last) || null, addr: addresses()[0]! }]);
}
function showMail() {
  const a = addresses()[0];
  if (!a) return;
  setMainView('mail');
  setSearchScope('all');
  setSearchQuery(`from:${a}`);
  queueMicrotask(() => focusSearch());
}

/** While the address book is open, wherever its list is: what opening it shows, and the
 *  choice following the source and changes made elsewhere. */
export function ContactsSession() {
  onMount(() => {
    batch(() => {
      setQuery('');
      if (!unfinished()) choose(null);
    });
    // Opening it brings in what changed in Google meanwhile.
    void reloadGoogleStatus(false).then(() => syncGoogle());
    void loadCards().then(async () => {
      const o = opening();
      setOpening(null);
      // Left with something unsaved: still there, unless someone else is asked for and it may go.
      if (unfinished()) {
        if (!o || ('id' in o && o.id === form()?.id)) return;
        if (!(await confirmDialog(t('addressBook.leaveConfirm'), t('addressBook.leave')))) return;
      }
      if (o && 'id' in o) choose(cards().find((c) => c.id === o.id) ?? null);
      else if (o) startNew(o.name, o.email);
      else if (cards().length) choose(sorted()[0]!);
      else queueMicrotask(() => search?.focus());
    });
  });

  // Another source: the first of its contacts, unless the one chosen is in it (or being edited).
  createEffect(
    on(where, () => {
      const f = form();
      if (dirty() || (f?.id && shown().some((c) => c.id === f.id))) return;
      choose(shown()[0] ?? null);
    }, { defer: true }),
  );

  // The contact shown keeps up when cards change underneath (a sync, another window saved).
  createEffect(
    on(cards, () => {
      const f = form();
      if (!f?.id) return;
      const c = cards().find((x) => x.id === f.id);
      if (c) {
        follow(c);
        if (c.google != null) void refetchDetails();
      } else if (!dirty()) choose(sorted()[0] ?? null);
    }, { defer: true }),
  );

  return null;
}

/** The list's View options: how names are written, and so sorted. */
function NameOrderButton() {
  const open = (e: MouseEvent & { currentTarget: HTMLElement }) => {
    // Under the button, however it was pressed (a key has no place of its own).
    const r = e.currentTarget.getBoundingClientRect();
    e.stopPropagation();
    const choice = (order: NameOrder, label: string) => ({ label, checked: nameOrder() === order, run: () => setNameOrder(order) });
    openContextMenu(new MouseEvent('click', { clientX: r.left, clientY: r.bottom + 4 }), [
      choice('first', t('addressBook.firstLast')),
      choice('last', t('addressBook.lastFirst')),
    ]);
  };
  return (
    <button class="icon-btn ct-order" aria-haspopup="menu" title={t('addressBook.nameOrder')} aria-label={t('addressBook.nameOrder')} onClick={open}>
      <SlidersIcon />
    </button>
  );
}

/** Everyone kept (of the source chosen), searchable: in the list pane, or (`aside`) in the
 *  sidebar's place when there's no one's contacts to choose between, where the sidebar's title
 *  is its title and New contact goes beside the search field. */
export function ContactList(props: { aside?: boolean }) {
  return (
    <div class="ct-list" classList={{ 'ct-list-side': !!props.aside }}>
      <Show when={!props.aside}>
        <header class="ct-head">
          <span class="ct-title">
            <PeopleIcon /> {t('addressBook.title')}
          </span>
          <NameOrderButton />
          <button class="icon-btn" title={t('addressBook.newContact')} aria-label={t('addressBook.newContact')} onClick={() => void newContact()}>
            <PlusIcon />
          </button>
        </header>
      </Show>
      <div class="ct-search-row">
        <input
          ref={search}
          class="st-input ct-search"
          type="search"
          placeholder={t('addressBook.search')}
          aria-label={t('addressBook.searchLabel')}
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <Show when={props.aside}>
          <NameOrderButton />
          <button class="icon-btn" title={t('addressBook.newContact')} aria-label={t('addressBook.newContact')} onClick={() => void newContact()}>
            <PlusIcon />
          </button>
        </Show>
      </div>
      <div class="ct-rows" role="listbox" aria-label={t('addressBook.contacts')}>
        <For
          each={shown()}
          fallback={
            <p class="ct-empty">
              {query().trim() ? t('addressBook.noMatch') : where().kind !== 'all' ? t('addressBook.noOneHere') : cards().length ? t('addressBook.noMatch') : t('addressBook.none', { key: hint('sender') })}
            </p>
          }
        >
          {(c) => (
            <button
              role="option"
              aria-selected={form()?.id === c.id}
              class="ct-row"
              classList={{ on: form()?.id === c.id }}
              onClick={() => void pick(c)}
            >
              <Show when={senderPictures()}>
                <Avatar name={c.name || c.company || null} addr={c.emails[0] ?? ''} vouched size={32} class="ct-avatar" lazy />
              </Show>
              <span class="ct-row-text">
                <span class="ct-name">
                  {listedAs(c, nameOrder())}
                </span>
                <span class="ct-sub">
                  <For each={chips(c)}>{(g) => <span class="ct-chip" classList={{ star: g.resource === STARRED }}>{g.name}</span>}</For>
                  {c.emails[0] ?? c.company}
                </span>
              </span>
            </button>
          )}
        </For>
      </div>
    </div>
  );
}

/** The contact chosen: to change, write to, see their mail, or delete. */
export function ContactCard() {
  return (
    <div class="ct-detail">
      <Show when={form()} fallback={<p class="ct-empty ct-none">{t('addressBook.chooseSomeone')}</p>}>
        {(f) => (
          <div class="ct-form">
            <div class="ct-head" classList={{ 'has-photo': !!details()?.photo }}>
              <Show when={details()?.photo}>{(src) => <img class="ct-photo" src={src()} alt="" />}</Show>
              <div class="ct-head-text">
                <div class="ct-names">
                  <input
                    ref={(el) => (nameInput = el)}
                    class="ct-big ct-first"
                    type="text"
                    placeholder={t('addressBook.firstName')}
                    aria-label={t('addressBook.firstName')}
                    value={f().first}
                    onInput={(e) => set({ first: e.currentTarget.value })}
                  />
                  <input
                    class="ct-big ct-last"
                    type="text"
                    placeholder={t('addressBook.lastName')}
                    aria-label={t('addressBook.lastName')}
                    value={f().last}
                    onInput={(e) => set({ last: e.currentTarget.value })}
                  />
                </div>
                <Show when={role() || details()?.nicknames.length}>
                  <div class="ct-role">
                    {role()}
                    <Show when={details()?.nicknames.length}>
                      <span class="ct-nick">
                        {role() ? ' · ' : ''}“{details()!.nicknames.join('”, “')}”
                      </span>
                    </Show>
                  </div>
                </Show>
              </div>
            </div>
            <div class="ct-field ct-where">
              <span>{t('addressBook.savedIn')}</span>
              <Show
                when={f().id === 0 && (googleStatus()?.links.length ?? 0) > 0}
                fallback={<span class="ct-where-text">{f().google != null ? keptIn(f().google!) : t('addressBook.thisComputer')}</span>}
              >
                <Select
                  class="ct-save-in"
                  label={t('addressBook.saveIn')}
                  value={f().google ?? null}
                  options={[
                    { value: null, label: t('addressBook.thisComputer') },
                    ...(googleStatus()?.links ?? []).map((l) => ({ value: l.accountId as number | null, label: keptIn(l.accountId) })),
                  ]}
                  onChange={(google) => set({ google })}
                />
              </Show>
            </div>
            <label class="ct-field">
              <span>{t('addressBook.company')}</span>
              <input class="st-input" type="text" value={f().company} onInput={(e) => set({ company: e.currentTarget.value })} />
            </label>
            <div class="ct-field">
              <span>{t('addressBook.email')}</span>
              <div class="ct-multi">
                <Index each={f().emails}>
                  {(e, i) => (
                    <div class="ct-line">
                      <input
                        class="st-input"
                        type="email"
                        aria-label={t('addressBook.emailN', { n: i + 1 })}
                        value={e()}
                        onInput={(ev) => set({ emails: f().emails.map((x, j) => (j === i ? ev.currentTarget.value : x)) })}
                      />
                      <Show when={kindOf(details()?.emails, e())}>{(k) => <span class="ct-kind">{k()}</span>}</Show>
                      <Show when={f().emails.length > 1}>
                        <button class="icon-btn" aria-label={t('addressBook.removeEmail', { n: i + 1 })} onClick={() => set({ emails: f().emails.filter((_, j) => j !== i) })}>
                          <CloseIcon size={11} />
                        </button>
                      </Show>
                    </div>
                  )}
                </Index>
                <Show when={roomFor('emails')} fallback={<span class="ct-add ct-full">{t('addressBook.outlookEmails', { count: OUTLOOK_MAX.emails })}</span>}>
                  <button class="link-btn ct-add" onClick={() => set({ emails: [...f().emails, ''] })}>
                    {t('addressBook.addAddress')}
                  </button>
                </Show>
              </div>
            </div>
            <div class="ct-field">
              <span>{t('addressBook.phone')}</span>
              <div class="ct-multi">
                <Index each={f().phones}>
                  {(p, i) => (
                    <div class="ct-line">
                      <input
                        class="st-input"
                        type="tel"
                        aria-label={t('addressBook.phoneN', { n: i + 1 })}
                        value={p()}
                        onInput={(ev) => set({ phones: f().phones.map((x, j) => (j === i ? ev.currentTarget.value : x)) })}
                      />
                      <Show when={kindOf(details()?.phones, p())}>{(k) => <span class="ct-kind">{k()}</span>}</Show>
                      <button class="icon-btn" aria-label={t('addressBook.removePhone', { n: i + 1 })} onClick={() => set({ phones: f().phones.filter((_, j) => j !== i) })}>
                        <CloseIcon size={11} />
                      </button>
                    </div>
                  )}
                </Index>
                <Show when={roomFor('phones')} fallback={<span class="ct-add ct-full">{t('addressBook.outlookPhones', { count: OUTLOOK_MAX.phones })}</span>}>
                  <button class="link-btn ct-add" onClick={() => set({ phones: [...f().phones, ''] })}>
                    {t('addressBook.addPhone')}
                  </button>
                </Show>
              </div>
            </div>
            <Show when={googleExtras() && details()}>
              {(d) => (
                <div class="ct-google-more" aria-label={t(isOutlook(f().google) ? 'addressBook.fromOutlook' : 'addressBook.fromGoogle')}>
                  <For each={d().addresses}>
                    {(a) => (
                      <div class="ct-field ct-ro">
                        <span>{t('addressBook.address')}</span>
                        <div class="ct-ro-value ct-address">
                          {a.value}
                          <Show when={a.label}>
                            <span class="ct-kind ct-kind-after">{a.label}</span>
                          </Show>
                        </div>
                      </div>
                    )}
                  </For>
                  <Show when={d().birthday}>
                    {(b) => (
                      <div class="ct-field ct-ro">
                        <span>{t('addressBook.birthday')}</span>
                        <div class="ct-ro-value">{dayText(b())}</div>
                      </div>
                    )}
                  </Show>
                  <For each={d().events}>
                    {([day, kind]) => (
                      <div class="ct-field ct-ro">
                        <span>{kind || t('addressBook.date')}</span>
                        <div class="ct-ro-value">{dayText(day)}</div>
                      </div>
                    )}
                  </For>
                  <For each={d().websites}>
                    {(w) => (
                      <div class="ct-field ct-ro">
                        <span>{t('addressBook.website')}</span>
                        <div class="ct-ro-value">
                          <Show when={/^https?:\/\//i.test(w.value)} fallback={w.value}>
                            <a href={w.value} target="_blank" rel="noopener noreferrer">
                              {w.value.replace(/^https?:\/\//i, '')}
                            </a>
                          </Show>
                          <Show when={w.label}>
                            <span class="ct-kind ct-kind-after">{w.label}</span>
                          </Show>
                        </div>
                      </div>
                    )}
                  </For>
                  <For each={d().relations}>
                    {(r) => (
                      <div class="ct-field ct-ro">
                        <span>{r.label || t('addressBook.related')}</span>
                        <div class="ct-ro-value">{r.value}</div>
                      </div>
                    )}
                  </For>
                  <For each={d().chat}>
                    {(c) => (
                      <div class="ct-field ct-ro">
                        <span>{c.label || t('addressBook.chat')}</span>
                        <div class="ct-ro-value">{c.value}</div>
                      </div>
                    )}
                  </For>
                </div>
              )}
            </Show>
            <Show when={details()?.link}>
              {(href) => (
                <div class="ct-field ct-ro">
                  <span />
                  <a class="ct-google-link" href={googleHref(href())} target="_blank" rel="noopener noreferrer">
                    {t(isOutlook(f().google) ? 'addressBook.editInOutlook' : 'addressBook.editInGoogle')}
                  </a>
                </div>
              )}
            </Show>
            <label class="ct-field">
              <span>{t('addressBook.notes')}</span>
              <textarea class="st-input ct-notes" rows={4} value={f().notes} onInput={(e) => set({ notes: e.currentTarget.value })} />
            </label>
            <div class="ct-actions">
              <button class="btn secondary" disabled={!addresses().length} title={addresses().length ? undefined : t('addressBook.noAddress')} onClick={write}>
                {t('addressBook.write')}
              </button>
              <button class="btn secondary" disabled={!addresses().length} title={addresses().length ? undefined : t('addressBook.noAddress')} onClick={showMail}>
                {t('addressBook.showMail')}
              </button>
              <span class="ct-fill" />
              <span class="ct-msg">{msg() ?? ''}</span>
              <Show when={f().id || dirty()}>
                <button class="link-btn ct-delete" onClick={() => void remove()}>
                  {f().id ? t('addressBook.delete') : t('addressBook.discard')}
                </button>
              </Show>
              <button class="btn primary" disabled={!dirty()} onClick={() => void save()}>
                {t('addressBook.save')}
              </button>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}
