// Builds the unpacked extension. Set S2C_GOOGLE_CLIENT_ID and S2C_EXTENSION_KEY to turn on Google sync.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const test = process.argv.includes('--test');
const out = test ? 'dist-test' : 'dist';
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const { S2C_GOOGLE_CLIENT_ID: clientId, S2C_EXTENSION_KEY: key } = process.env;
if (!test && Boolean(clientId) !== Boolean(key)) throw new Error('Set both S2C_GOOGLE_CLIENT_ID and S2C_EXTENSION_KEY, or neither');

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const shared = { bundle: true, target: 'chrome120', outdir: out, legalComments: 'none' };
await build({ ...shared, entryPoints: { background: 'src/background.ts', review: 'src/ui/review.ts' }, format: 'esm' });
// The last expression is what chrome.scripting.executeScript returns.
await build({ ...shared, entryPoints: { scan: 'src/scan.ts' }, format: 'iife', globalName: '__s2c', footer: { js: '__s2c.run();' } });

// Tests use a fake Google, so any client ID will do.
const google = test || (clientId && key);
await writeFile(`${out}/manifest.json`, JSON.stringify({
  manifest_version: 3,
  name: 'Shifts to Calendar',
  version,
  description: 'Turn the work schedule on your screen into calendar events. Reads a page only when you click.',
  minimum_chrome_version: '120',
  icons: { 16: 'icon16.png', 32: 'icon32.png', 48: 'icon48.png', 128: 'icon128.png' },
  action: { default_title: 'Read shifts on this page', default_icon: { 16: 'icon16.png', 32: 'icon32.png' } },
  background: { service_worker: 'background.js', type: 'module' },
  // Also works in pop-up windows, which have no toolbar.
  commands: { _execute_action: { suggested_key: { default: 'Alt+Shift+S' } } },
  permissions: ['activeTab', 'scripting', 'storage', ...(google ? ['identity'] : [])],
  ...(google && { ...(key && { key }), oauth2: { client_id: clientId ?? 'test.apps.googleusercontent.com', scopes: ['https://www.googleapis.com/auth/calendar.app.created'] } }),
  ...(test && { host_permissions: ['http://127.0.0.1/*'] }), // tests cannot click the toolbar, which grants activeTab
}, null, 2));
await cp('src/ui/review.html', `${out}/review.html`);
await cp('src/ui/review.css', `${out}/review.css`);
await cp('LICENSE', `${out}/LICENSE`);
await cp('src/ui/icons', out, { recursive: true });
console.log(`Built ${out}/ (Google sync ${google ? 'on' : 'off'})`);
