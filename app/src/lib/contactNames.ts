// A contact's first and last name. Plain logic, no imports (the unit tests run it as it is).

const SUFFIX = /^(jr|sr|ii|iii|iv|phd|md|dds|esq|cpa|mba)$/i;
const isSuffix = (word: string) => SUFFIX.test(word.replaceAll('.', ''));

/** A whole name as [first, last], as near as can be told (as `addressbook::split_name`):
 *  "Jane Q. Doe", or "Doe, Jane". */
export function splitName(whole: string): [string, string] {
  const name = whole.trim();
  const comma = name.indexOf(',');
  if (comma >= 0 && !isSuffix(name.slice(comma + 1).trim())) return [name.slice(comma + 1).trim(), name.slice(0, comma).trim()];
  let end = name.length;
  for (let at; (at = name.slice(0, end).trimEnd().lastIndexOf(' ')) >= 0; end = at) {
    if (!isSuffix(name.slice(at, end).trim())) return [name.slice(0, at).trim(), name.slice(at).trim()];
  }
  return [name, ''];
}

const CJK = /^[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+$/;
/** The whole name (as `addressbook::join_name`). */
export function joinName(first: string, last: string): string {
  const [f, l] = [first.trim(), last.trim()];
  return CJK.test(f) && CJK.test(l) ? l + f : [f, l].filter(Boolean).join(' ');
}
