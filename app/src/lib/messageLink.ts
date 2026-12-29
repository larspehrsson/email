import { createSignal } from 'solid-js';
import { api, errorMessage } from '../api';
import { t } from '../locales';
import type { MenuItem } from '../components/ContextMenu';
import { showToast } from '../components/Toast';
import { broadcast, onBroadcast } from './windows';

// Copy message ID: a message's id, on the clipboard, for an AI app (the MCP tools take a
// message by id: "draft a reply to 'Email message 50834'"). Offered only while MCP is on
// (Settings › AI apps): without it no AI app can open the message.

const [mcpOn, setMcpOn] = createSignal(false);
export { mcpOn };

/** Asks the core whether MCP is on: at start, and when another window changes it. */
export function loadMcpOn(): void {
  void api.mcpStatus().then(
    (s) => setMcpOn(s.settings.enabled),
    () => {},
  );
}
onBroadcast('setting-changed', (p) => {
  if (p.name === 'mcp') loadMcpOn();
});

/** Settings › AI apps turned MCP on or off: this window and the others follow. */
export function mcpChanged(on: boolean): void {
  setMcpOn(on);
  broadcast('setting-changed', { name: 'mcp' });
}

/** What's copied: the message as the MCP tools know it, in quotes, so it reads as one thing in the
 *  middle of a sentence. */
export const messageLinkText = (id: number): string => `'${t('messageMenu.link', { id: String(id) })}'`;

/** The menu's Copy message ID, while MCP is on (else nothing; nor for a message opened from a
 *  file, below zero: only its window knows it). */
export function messageLinkItems(id: number): MenuItem[] {
  if (!mcpOn() || id < 0) return [];
  return [
    {
      label: t('messageMenu.copyId'),
      run: () =>
        void navigator.clipboard.writeText(messageLinkText(id)).then(
          () => showToast({ kind: 'ok', text: t('messageMenu.idCopied'), ms: 2000 }),
          (e) => showToast({ kind: 'error', text: errorMessage(e) }),
        ),
    },
  ];
}
