/** The UI's text by key (#92): the words live in a catalog per language (`src/locales/`), and
 *  components show them with `t('area.key', { params })`. Plain logic, no imports, so the unit
 *  tests run it as is.
 *
 *  A catalog is nested objects of strings. A string may hold `{name}` holes, filled from the
 *  params (numbers formatted as numbers). A count is an object of plural forms, chosen with
 *  `Intl.PluralRules` for `{count}`: `{ one: '{count} tag', other: '{count} tags' }`, and an
 *  optional `zero` for 0 in any language ("No tags"). The keys, the holes and `count` are all
 *  checked by TypeScript. */

/** A count's forms, by `Intl.PluralRules` category (`other` always), and `zero` for 0. */
export type Plural = { other: string; zero?: string; one?: string; two?: string; few?: string; many?: string };

/** A language's text. (A group can't have a key named `other`: that marks a `Plural`.) */
export interface Catalog {
  readonly [key: string]: string | Plural | Catalog;
}

/** Another language's text for catalog `C` (`satisfies Translation<typeof en>`): only keys `C`
 *  has, each a string where it has a string and plural forms where it has a count. Any may be
 *  missing: the fallback's text shows there. (Their holes are checked by the unit tests.) */
export type Translation<C> = {
  readonly [K in keyof C]?: C[K] extends string ? string : C[K] extends { other: string } ? Plural : Translation<C[K]>;
};

/** Every key in catalog `C`, dotted: 'tags.manage.title'. */
export type Key<C> = {
  [K in keyof C & string]: C[K] extends string | { other: string } ? K : `${K}.${Key<C[K]>}`;
}[keyof C & string];

/** The text at key `K`. */
type At<C, K extends string> = K extends `${infer H}.${infer R}` ? (H extends keyof C ? At<C[H], R> : never) : K extends keyof C ? C[K] : never;

/** The `{holes}` in string `S`. */
type Holes<S> = S extends `${string}{${infer P}}${infer R}` ? P | Holes<R> : never;

type HolesOf<L> = L extends string ? Holes<L> : L extends Plural ? Holes<L[keyof L] & string> | 'count' : never;

/** What the text at a key needs: each of its holes, `count` a number. */
export type Params<L, V = never> = { [P in HolesOf<L>]: P extends 'count' ? number : string | number | V };

/** No params for text without holes; else all of them. */
type Args<L, V = never> = [HolesOf<L>] extends [never] ? [] : [params: Params<L, V>];

export interface Translator<C> {
  /** The text at `key`, its holes filled. */
  t<K extends Key<C>>(key: K, ...args: Args<At<C, K>>): string;
  /** The same in pieces, for a hole that holds markup (a name in bold): strings, and the
   *  params' other values where their holes are. */
  parts<K extends Key<C>, P extends Params<At<C, K>, unknown>>(key: K, params: P): (string | Exclude<P[keyof P], string | number>)[];
}

/** `t` and `parts` for `messages`, in language `lang` (its plural rules), taking text missing
 *  there from `fallback` (a language still being translated). */
export function translator<C extends Catalog>(messages: C, lang: string, fallback?: Catalog): Translator<C> {
  const rules = new Intl.PluralRules(lang);
  // Numbers as the rest of the app shows them (`fmtNum`): the system's way.
  const nums = new Intl.NumberFormat();
  const find = (c: Catalog | undefined, key: string) => {
    let node: unknown = c;
    for (const k of key.split('.')) node = node && typeof node === 'object' ? (node as Catalog)[k] : undefined;
    return node as string | Plural | undefined;
  };
  const text = (key: string, params: Record<string, unknown>): string => {
    const leaf = find(messages, key) ?? find(fallback, key);
    // Missing: the key itself, so it shows (and a UI test catches it) rather than nothing.
    if (leaf === undefined) return key;
    if (typeof leaf === 'string') return leaf;
    const n = Number(params.count);
    return (n === 0 ? leaf.zero : undefined) ?? leaf[rules.select(n) as keyof Plural] ?? leaf.other;
  };
  const show = (v: unknown) => (typeof v === 'number' ? nums.format(v) : String(v));
  const split = (s: string, params: Record<string, unknown>): unknown[] => {
    const out: unknown[] = [];
    let last = 0;
    for (const m of s.matchAll(/\{(\w+)\}/g)) {
      if (!(m[1]! in params)) continue;
      out.push(s.slice(last, m.index));
      const v = params[m[1]!];
      out.push(typeof v === 'string' || typeof v === 'number' ? show(v) : v);
      last = m.index + m[0].length;
    }
    out.push(s.slice(last));
    return out;
  };
  return {
    t: (key: string, params: Record<string, unknown> = {}) => split(text(key, params), params).join(''),
    parts: (key: string, params: Record<string, unknown> = {}) => {
      // Neighboring strings joined, empty ones dropped.
      const out: unknown[] = [];
      for (const p of split(text(key, params), params)) {
        if (typeof p === 'string' && typeof out[out.length - 1] === 'string') out[out.length - 1] += p;
        else if (p !== '') out.push(p);
      }
      return out;
    },
  } as Translator<C>;
}
