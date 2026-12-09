import { createSignal } from 'solid-js';
import { onChanged, tellChanged } from './settings';

// What Settings shows on an account's page (kept by the core): its name, servers, Offline,
// notifications. Settings fetches them when it shows the accounts, and again when one changes,
// here or in another window, so a page opened again shows what was saved.

const [turn, setTurn] = createSignal(0);
/** Changes each time the details change: what fetches them follows it. */
export { turn as accountDetailsTurn };

/** An account's details were saved: fetch them again, here and in the other windows. */
export function accountDetailsChanged(tell = true): void {
  setTurn((n) => n + 1);
  if (tell) tellChanged('accountDetails');
}
onChanged('accountDetails', () => accountDetailsChanged(false));
