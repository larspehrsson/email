import { LANGUAGE_KEY, LANGUAGES, type Language } from '../locales';
import { localSetting } from './settings';
import { isComposeWindow } from './windows';

/** Settings › General › Language. The window's text is read in its language as it starts, so a
 *  change starts the main window and Settings' again (here, and in the other one through the
 *  storage event). A compose window keeps its language until the next one opens: what's being
 *  written isn't lost. */
export const [languageChoice, setLanguageChoice] = localSetting<Language>(
  LANGUAGE_KEY,
  (raw) => (LANGUAGES.some((l) => l.id === raw) ? (raw as Language) : 'en'),
  {
    effect: () => {
      if (!isComposeWindow) location.reload();
    },
  },
);
