// `npm run tauri …`: the Tauri CLI, with the dev icons added to `dev` (tauri-args.js).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tauriArgs } from './tauri-args.js';

// The CLI's own script, run by this Node with no shell between: on Windows a shell would split a
// path with a space in it (C:\Users\John Doe\…) and an argument such as --config '{…}'.
const cli = fileURLToPath(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url));
const r = spawnSync(process.execPath, [cli, ...tauriArgs(process.argv.slice(2))], { stdio: 'inherit' });
process.exit(r.status ?? 1);
