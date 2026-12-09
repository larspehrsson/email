import type { CoreMessageCode } from '../types';
import { t } from '../locales';

// The core's messages are English. Those it gives a code (a known cause) are said here in the
// user's language; others show as the core wrote them.

const TEXT: Record<CoreMessageCode, () => string> = {
  keywordsNotKept: () => t('coreMessages.keywordsNotKept'),
};

/** What to show for a message from the core. */
export function coreMessage(p: { message: string; code?: CoreMessageCode }): string {
  const text = p.code ? TEXT[p.code] : undefined;
  return text ? text() : p.message;
}
