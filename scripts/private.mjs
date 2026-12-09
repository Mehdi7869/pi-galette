// check:private: the private Pi members pi-galette reads and the methods it patches.
// Every use carries a `pi-private: <id>` tag on its line or the line above, every id is in
// private-allowlist.json, and the allowlist never gains an entry it didn't have when it was added.
// Casts and patches are uses too: an untagged one fails. Once src/pi-private.ts exists, it is the
// only file allowed to have any.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const LIST = 'private-allowlist.json';
const SUSPECT = [/\bas unknown as\b/, /\bas any\b/, /:\s*any\b/, /\.prototype\.\w+\s*=[^=]/, /\bdefineProperty\(/, /\bgetOwnPropertyDescriptor\(/];
const TAG = /pi-private: ([\w.:-]+(?:, [\w.:-]+)*)/g;

const files = readdirSync(join(root, 'src'), { recursive: true }).filter(name => String(name).endsWith('.ts')).map(name => join(root, 'src', String(name)));
const seam = join(root, 'src/pi-private.ts');
const list = JSON.parse(readFileSync(join(root, LIST), 'utf8'));
const ids = new Set(list.map(entry => entry.id));
const problems = [];
const used = new Set();

for (const file of files) {
  const name = relative(root, file);
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const id of [...line.matchAll(TAG)].flatMap(match => match[1].split(', '))) {
      used.add(id);
      if (!ids.has(id)) problems.push(`${name}:${i + 1}: "${id}" is not in ${LIST}`);
      if (existsSync(seam) && file !== seam) problems.push(`${name}:${i + 1}: private use outside src/pi-private.ts`);
    }
    if (!SUSPECT.some(pattern => pattern.test(line))) return;
    const tagged = TAG.test(line) || TAG.test(lines[i - 1] ?? '');
    TAG.lastIndex = 0;
    if (existsSync(seam) && file !== seam) problems.push(`${name}:${i + 1}: cast or patch outside src/pi-private.ts: ${line.trim()}`);
    else if (!tagged) problems.push(`${name}:${i + 1}: untagged cast or patch: ${line.trim()}`);
  });
}
for (const id of ids) if (!used.has(id)) problems.push(`${LIST}: "${id}" is no longer used; remove it`);

// The allowlist only shrinks: compare with the version that added it.
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const added = git('log', '--diff-filter=A', '--format=%H', '--', LIST).split('\n').filter(Boolean).at(-1);
if (added) {
  const start = new Set(JSON.parse(git('show', `${added}:${LIST}`)).map(entry => entry.id));
  for (const id of ids) if (!start.has(id)) problems.push(`${LIST}: "${id}" is new since ${added.slice(0, 7)}; the allowlist only shrinks`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`check:private failed (${problems.length})`);
  process.exit(1);
}
console.log(`check:private passed: ${ids.size} private uses`);
