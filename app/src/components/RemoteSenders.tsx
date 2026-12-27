import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import { api, errorMessage, type RemoteSender } from '../api';
import { language, t } from '../locales';
import { smartDate } from '../lib/format';
import { domainRules, setDomainRules } from '../lib/privacy';
import { phone } from '../lib/phone';
import { pictureLevel } from '../lib/senderIcons';
import { broadcast } from '../lib/windows';
import { Avatar } from './Avatar';
import { ChevronIcon, CloseIcon } from './Icons';
import { Field } from './Settings';
import { Choice } from './SettingsControls';

// Settings › General › Remote images: whose pictures always load ("Always load…" in the reader).
// General says how many, in one line however long the list gets; Manage… opens a page of them
// over General, which stays as it was underneath (scrolled where it was).

/** From this many on, the page has a field to find one. */
const FILTER_FROM = 8;
/** How many circles General's line shows. */
const FACES = 5;

const isCompany = (s: RemoteSender) => s.addr.startsWith('@');
/** A company's domain, or the address. */
const shown = (s: RemoteSender) => (isCompany(s) ? s.addr.slice(1) : s.addr);

/** Them all, once known: quick to read. */
const [list, setList] = createSignal<RemoteSender[] | null>(null);
const all = () => list() ?? [];
/** With each one's name and mail, by address: that reads every message's sender, so it's done
 *  ahead, while General shows. The page never waits for it (it fills in what's still to come). */
const [withMail, setWithMail] = createSignal<ReadonlyMap<string, RemoteSender>>(new Map());
let reading = 0;
async function read(): Promise<void> {
  const mine = ++reading;
  try {
    const now = await api.remoteSenders(false);
    if (mine === reading) setList(now);
    const full = now.length ? await api.remoteSenders(true) : [];
    if (mine === reading) setWithMail((m) => new Map([...m, ...full.map((s) => [s.addr, s] as const)]));
  } catch (e) {
    console.warn('remote_senders', e);
    if (mine === reading && !list()) setList([]);
  }
}

/** The page is open. */
export const [sendersPage, setSendersPage] = createSignal(false);
/** It's sliding out, back to General. */
const [leaving, setLeaving] = createSignal(false);
export const sendersPageShown = () => sendersPage() || leaving();
/** Back to General, the page sliding out. (Another section chosen: it's just gone.) */
export function leaveSendersPage(): void {
  setLeaving(true);
  setSendersPage(false);
}

/** What the page is sorted by, within each group. The newest first to start with: one just
 *  allowed by mistake is at the top. */
type Column = 'name' | 'messages' | 'latest' | 'added';
const COLUMNS: Column[] = ['name', 'messages', 'latest', 'added'];
const [sort, setSort] = createSignal<{ by: Column; up: boolean }>({ by: 'added', up: false });
const title = (s: RemoteSender) => (s.name && !isCompany(s) ? s.name : shown(s));
function compare(a: RemoteSender, b: RemoteSender): number {
  const { by, up } = sort();
  const byName = title(a).localeCompare(title(b));
  const d = by === 'name' ? byName : (a[by] ?? 0) - (b[by] ?? 0);
  return (up ? d : -d) || byName;
}
const [query, setQuery] = createSignal('');
/** Esc on the page: empties the search, then goes back to General. */
export function sendersPageEscape(): void {
  if (query()) setQuery('');
  else leaveSendersPage();
}

const COLUMN_TITLES = {
  name: 'settings.general.columnName',
  messages: 'settings.general.columnMessages',
  latest: 'settings.general.columnLatest',
  added: 'settings.general.columnAdded',
} as const;

/** A sender's circle: the company's logo if it's kept from before (none is looked up for this
 *  list, so opening it contacts nobody), else initials. */
function Face(props: { s: RemoteSender; size: number }) {
  const logos = () => pictureLevel() === 'known' || pictureLevel() === 'all';
  // A company's initial is its name's: "shop" of mail.shop.example.
  const name = () => (isCompany(props.s) ? shown(props.s).split('.').slice(0, -1).reduce((a, b) => (b.length >= a.length ? b : a), '') : props.s.name);
  return <Avatar name={name()} addr={props.s.addr} size={props.size} picture={logos() ? props.s.icon : null} />;
}

/** General's line. */
export function RemoteSenders() {
  let manage: HTMLButtonElement | undefined;
  const openPage = () => {
    setLeaving(false);
    setSendersPage(true);
  };
  onMount(() => {
    void read();
    // Back in Settings' window (closing it only hides it): someone may have been added meanwhile.
    const onFocus = () => void read();
    window.addEventListener('focus', onFocus);
    onCleanup(() => window.removeEventListener('focus', onFocus));
  });
  createEffect(
    on(
      sendersPage,
      (open) => {
        if (open) return;
        void read();
        manage?.focus({ preventScroll: true });
      },
      { defer: true },
    ),
  );
  const summary = () => {
    const companies = all().filter(isCompany).length;
    const senders = all().length - companies;
    const co = companies ? t(domainRules() ? 'settings.general.companies' : 'settings.general.companiesOff', { count: companies }) : '';
    const se = senders ? t('settings.general.senders', { count: senders }) : '';
    return t('settings.general.alwaysLoaded', { who: co && se ? t('settings.general.companiesAndSenders', { companies: co, senders: se }) : co || se });
  };
  return (
    <Field label={t('settings.general.remoteImages')} class="st-field-top st-divided">
      <div class="st-remote">
        <Choice
          checked={domainRules()}
          onChange={(on) => void setDomainRules(on)}
          label={t('settings.general.domainRules')}
          note={t('settings.general.domainRulesNote')}
        />
        <div class="st-remote-always">
          <Show when={all().length > 0} fallback={<span class="st-muted">{list() ? t('settings.general.noRemoteSenders') : ''}</span>}>
            <span class="rs-faces" aria-hidden="true">
              <For each={all().slice(0, FACES)}>{(s) => <Face s={s} size={26} />}</For>
            </span>
            <span class="rs-summary">{summary()}</span>
            <button ref={manage} class="btn secondary" type="button" onClick={openPage}>
              {t('settings.general.manageRemoteSenders')}
            </button>
          </Show>
        </div>
      </div>
    </Field>
  );
}

/** The page. One taken off stays in its place, crossed out, until the page closes: nothing
 *  moves under the pointer, and it can be put back. */
export function RemoteSendersPage() {
  // As it was when opened.
  const listed = all();
  const rows = createMemo(() => listed.map((s) => withMail().get(s.addr) ?? s));
  const [removed, setRemoved] = createSignal<ReadonlySet<string>>(new Set<string>());
  const [err, setErr] = createSignal<string | null>(null);
  let filter: HTMLInputElement | undefined;
  let page!: HTMLDivElement;
  setQuery('');
  onCleanup(() => setLeaving(false));
  // (On a phone the field would bring the keyboard up, over the list.)
  onMount(() => ((!phone() && filter) || page).focus({ preventScroll: true }));
  const found = createMemo(() => {
    const words = query().toLowerCase().split(/\s+/).filter(Boolean);
    return rows().filter((s) => {
      const hay = `${s.name ?? ''} ${s.addr}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  });
  const groups = createMemo(() =>
    [
      { company: true, title: t('settings.general.companiesTitle'), rows: found().filter(isCompany).sort(compare) },
      { company: false, title: t('settings.general.sendersTitle'), rows: found().filter((s) => !isCompany(s)).sort(compare) },
    ].filter((g) => g.rows.length > 0),
  );

  const busy = new Set<string>();
  const toggle = async ({ addr, added }: RemoteSender) => {
    if (busy.has(addr)) return;
    busy.add(addr);
    const on = removed().has(addr);
    setErr(null);
    try {
      await api.setRemoteSender(addr, on, on ? added : null);
      // The main window forgets what it read with the rule as it was (lib/body.ts).
      broadcast('setting-changed', { name: 'remoteSenders' });
      setRemoved((r) => {
        const next = new Set(r);
        if (on) next.delete(addr);
        else next.add(addr);
        return next;
      });
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      busy.delete(addr);
    }
  };

  return (
    <div class="rs-slide" classList={{ leaving: leaving() }} inert={leaving()} onAnimationEnd={(e) => e.target === page && setLeaving(false)}>
      <div class="st-body rs-page" ref={page} tabIndex={-1}>
        <p class="st-note">{t('settings.general.remoteSendersNote')}</p>
        <Show when={listed.length >= FILTER_FROM}>
          <input
            ref={filter}
            class="st-input rs-filter"
            type="search"
            placeholder={t('settings.general.findRemoteSender')}
            aria-label={t('settings.general.findRemoteSender')}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
        </Show>
        <Show when={err()}>
          <div class="form-error" role="alert">
            {err()}
          </div>
        </Show>
        <div class="rs-cols" role="group" aria-label={t('settings.general.sortBy')}>
          <For each={COLUMNS}>
            {(c) => (
              <button
                type="button"
                class={`rs-col rs-${c}`}
                classList={{ on: sort().by === c, up: sort().by === c && sort().up }}
                aria-pressed={sort().by === c}
                onClick={() => setSort((s) => ({ by: c, up: s.by === c ? !s.up : c === 'name' }))}
              >
                {t(COLUMN_TITLES[c])}
                <ChevronIcon size={10} />
              </button>
            )}
          </For>
        </div>
        <For each={groups()} fallback={<p class="st-muted">{t('settings.general.noSuchRemoteSender')}</p>}>
          {(g) => {
            const off = () => g.company && !domainRules();
            return (
              <section class="rs-group">
                <h4 class="st-sect-title">
                  {g.title}
                  <span class="rs-count">{g.rows.filter((s) => !removed().has(s.addr)).length}</span>
                  <Show when={off()}>
                    <span class="rs-off">{t('settings.general.companyRulesOff')}</span>
                  </Show>
                </h4>
                <ul class="rs-card">
                  <For each={g.rows}>
                    {(s) => {
                      const gone = () => removed().has(s.addr);
                      const known = () => withMail().has(s.addr);
                      return (
                        <li classList={{ gone: gone(), off: off() }}>
                          <Face s={s} size={32} />
                          <span class="rs-who">
                            <span class="rs-title" title={shown(s)}>
                              {title(s)}
                            </span>
                            <Show when={s.name && !g.company}>
                              <span class="rs-addr" title={s.addr}>
                                {s.addr}
                              </span>
                            </Show>
                          </span>
                          <span class="rs-messages">{s.messages ? s.messages.toLocaleString(language) : known() ? '–' : '…'}</span>
                          <span class="rs-latest">{s.latest ? smartDate(s.latest) : known() ? '–' : '…'}</span>
                          <span class="rs-added">{smartDate(s.added)}</span>
                          <span class="rs-do">
                            <button
                              type="button"
                              classList={{ 'act-btn danger': !gone(), 'link-btn': gone() }}
                              title={gone() ? undefined : t('settings.remove')}
                              aria-label={t(gone() ? 'settings.general.loadAgain' : 'settings.general.stopLoading', { address: shown(s) })}
                              onClick={() => void toggle(s)}
                            >
                              <Show when={gone()} fallback={<CloseIcon size={11} />}>
                                {t('common.undo')}
                              </Show>
                            </button>
                          </span>
                        </li>
                      );
                    }}
                  </For>
                </ul>
              </section>
            );
          }}
        </For>
      </div>
    </div>
  );
}
