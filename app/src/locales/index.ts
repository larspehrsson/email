import { translator } from '../lib/i18n';
import { en } from './en';

/** The UI's text (#92): `t('tags.menu.manage')`, `t('tags.removeNamed', { name })`. English
 *  only for now; another language is a catalog beside `en.ts` with the same keys, chosen here. */
export const { t, parts } = translator(en, 'en');
