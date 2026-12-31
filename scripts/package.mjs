import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
// No version in the name, so the README can link to the latest download.
const file = resolve('release/shifts-to-calendar.zip');
mkdirSync('release', { recursive: true });
rmSync(file, { force: true });
execFileSync('zip', ['-qr', file, '.'], { cwd: 'dist' });
console.log(file);
