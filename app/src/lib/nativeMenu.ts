// The webview's own right-click menu (Back, Reload, Inspect Element…) is for developers. In a
// release build it shows only where it helps: in a field being typed in (cut, copy, paste,
// spelling suggestions) and on selected text (copy). Elsewhere a right-click shows the app's own
// menu where there is one, else nothing. The inspector stays at Settings › Troubleshooting ›
// Developer tools (and on a Mac, Help › Developer Tools). A dev build (`npm run tauri dev`, the
// browser preview) keeps the webview's menu everywhere; `?release-menu` tries the release
// behavior there.

const TYPED_IN = 'textarea, [contenteditable=""], [contenteditable="true"], input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"], input[type="number"]';

/** Whether a right-click on `target`, with `selected` text selected, keeps the webview's menu. */
export function keepsNativeMenu(target: EventTarget | null, selected: string): boolean {
  if (selected.trim()) return true;
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  return !!el && (!!el.closest(TYPED_IN) || (el instanceof HTMLElement && el.isContentEditable));
}

/** Leave the webview's menu out where it isn't wanted (see above), in this window. */
export function limitNativeMenu(): void {
  const release = !import.meta.env.DEV || new URLSearchParams(location.search).has('release-menu');
  if (!release) return;
  window.addEventListener('contextmenu', (e) => {
    if (!e.defaultPrevented && !keepsNativeMenu(e.target, window.getSelection()?.toString() ?? '')) e.preventDefault();
  });
}
