// Run the test suite against every Pi release from the floor to the latest.
// Each release is installed once into .matrix/pi-<v> (exact versions, cached). The suite is copied,
// not linked, next to a node_modules link: Node resolves imports from a file's real path.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

const VERSIONS = ['1.6.0', '1.6.1', '1.7.0', '1.8.0'];
const root = resolve(import.meta.dirname, '..');
const cache = join(root, '.matrix');
const only = process.argv.slice(2);

function installed(dir, version) {
  const manifest = join(dir, 'node_modules/@earendil-works/pi-coding-agent/package.json');
  return existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).version === version;
}

function install(version) {
  const dir = join(cache, `pi-${version}`);
  if (installed(dir, version)) return dir;
  mkdirSync(dir, { recursive: true });
  const packages = [`@earendil-works/pi-coding-agent@${version}`, `@earendil-works/pi-tui@${version}`, '@types/node@22.20.7'];
  const result = spawnSync('npm', ['install', '--no-save', '--no-audit', '--no-fund', '--prefix', dir, ...packages], { stdio: 'inherit', timeout: 600_000 });
  if (result.status !== 0 || !installed(dir, version)) throw new Error(`could not install Pi ${version}`);
  return dir;
}

function copy(version, dir) {
  const run = join(cache, `run-${version}`);
  rmSync(run, { recursive: true, force: true });
  mkdirSync(run, { recursive: true });
  for (const name of ['src', 'test', 'package.json']) cpSync(join(root, name), join(run, name), { recursive: true });
  symlinkSync(join(dir, 'node_modules'), join(run, 'node_modules'));
  return run;
}

let failed = [];
for (const version of only.length ? only : VERSIONS) {
  const run = copy(version, install(version));
  console.log(`\n== Pi ${version}`);
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=dot', 'test/*.test.ts'], {
    cwd: run,
    stdio: 'inherit',
    timeout: 300_000,
    env: { ...process.env, PI_GALETTE_MATRIX: version },
  });
  if (result.status !== 0) failed.push(version);
}
if (failed.length) {
  console.error(`\ncheck:matrix failed on Pi ${failed.join(', ')}`);
  process.exit(1);
}
console.log('\ncheck:matrix passed');
