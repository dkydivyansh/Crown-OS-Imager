import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const isRelease = process.argv.includes('--release');
const profile = isRelease ? 'release' : 'debug';

const rustcInfo = execSync('rustc -vV', { encoding: 'utf8' });
const hostLine = rustcInfo.split(/\r?\n/).find((line) => line.startsWith('host:'));
if (!hostLine) {
  throw new Error('Could not determine host target triple from `rustc -vV`');
}
const targetTriple = hostLine.split(':')[1].trim();
const ext = process.platform === 'win32' ? '.exe' : '';

console.log(`Building crown-flasher (${profile}) for ${targetTriple}...`);
execSync(`cargo build -p crown-flasher${isRelease ? ' --release' : ''}`, {
  cwd: root,
  stdio: 'inherit',
});

const srcBinary = join(root, 'target', profile, `crown-flasher${ext}`);
const binDir = join(root, 'src-tauri', 'binaries');
mkdirSync(binDir, { recursive: true });
const destBinary = join(binDir, `crown-flasher-${targetTriple}${ext}`);
copyFileSync(srcBinary, destBinary);
console.log(`Copied sidecar to ${destBinary}`);
