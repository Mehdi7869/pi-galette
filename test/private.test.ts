import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

// check:private must catch every way to read a private Pi member or patch Pi outside
// src/pi-private.ts. Each mutant is a copy of src with one such use added in a new file.
const root = resolve(import.meta.dirname, '..');
const prelude = `import * as Pi from '@earendil-works/pi-coding-agent';
import type { Component, Container } from '@earendil-works/pi-tui';
declare const m: Pi.ToolExecutionComponent;
declare const c: Container;
declare const k: Component;
declare const mode: Pi.InteractiveMode;
`;
const mutants: Record<string, string> = {
  'bracket read': `void m['result'];`,
  'dot read under @ts-ignore': `// @ts-ignore\nvoid m.result;`,
  'dot read under @ts-expect-error': `// @ts-expect-error\nvoid m.result;`,
  'double cast': `void (m as unknown as { result?: unknown }).result;`,
  'as any': `void (m as any).result;`,
  'any-typed value': `const x: any = m; void x.result;`,
  'narrowing cast': `void (k as { toolCallId?: string }).toolCallId;`,
  'angle-bracket cast': `void (<{ result?: unknown }><unknown>m).result;`,
  'satisfies, then a wider type': `const o = m satisfies object; const w: { result?: unknown } = o; void w.result;`,
  'object, then a weak type': `const o: object = m; const w: { result?: unknown } | string = o; void w;`,
  'a weak type with a shared member': `const w: { children: Component[]; result?: unknown } = c; void w.result;`,
  'a parameter that renames it': `const list: object[] = [m]; list.map((x: { result?: unknown }) => x.result);`,
  'a return type that renames it': `export function g(x: object): { result?: unknown } { return x; }`,
  'an argument that renames it': `function h(x: { result?: unknown }) { return x.result; } h(m as object);`,
  'an argument without a cast': `function h(x: { result?: unknown }) { return x.result; } const o: object = m; h(o);`,
  destructuring: `const { result } = m; void result;`,
  'computed destructuring': `const { ['result']: r } = m; void r;`,
  'in test': `void ('result' in m);`,
  'in test on unknown, then a read': `function peek(x: unknown) { return typeof x === 'object' && x !== null && 'chatContainer' in x ? x.chatContainer : undefined; } peek(mode);`,
  'in test on a widened local': `const u: unknown = mode; if (typeof u === 'object' && u !== null && 'contentContainer' in u) void u.contentContainer;`,
  'a type predicate': `function has(x: unknown): x is { chatContainer: unknown } { return !!x; } const u: unknown = mode; if (has(u)) void u.chatContainer;`,
  'an assertion predicate': `function has(x: unknown): asserts x is { chatContainer: unknown } { void x; } const u: unknown = mode; has(u); void u.chatContainer;`,
  'a read through any from a library': `void JSON.parse(JSON.stringify(m)).result;`,
  'any given a type': `const w: { chatContainer?: unknown } = JSON.parse('{}'); void w;`,
  'a spread read through an index signature': `const r: Record<string, unknown> = { ...mode }; void r['chatContainer'];`,
  'for...in': `for (const key in mode) void key;`,
  'Object.hasOwn': `void Object.hasOwn(mode, 'chatContainer');`,
  'Reflect.get': `void Reflect.get(m, 'result');`,
  'Reflect, aliased': `const { get } = Reflect; void get(m, 'result');`,
  'Object.getOwnPropertyDescriptor': `void Object.getOwnPropertyDescriptor(m, 'result');`,
  'Object reflection, destructured': `const { getOwnPropertyDescriptor } = Object; void getOwnPropertyDescriptor(m, 'result');`,
  'Object.entries': `void Object.entries(m);`,
  'Object.defineProperty patch': `Object.defineProperty(c, 'render', { value: () => [] });`,
  'prototype patch': `Pi.ToolExecutionComponent.prototype.render = () => [];`,
  'prototype patch, bracket': `Pi.ToolExecutionComponent['prototype']['render'] = () => [];`,
  'prototype delete': `delete (Pi.InteractiveMode.prototype as Partial<Pi.InteractiveMode>).setToolsExpanded;`,
  'instance method patch': `c.render = () => [];`,
  'a tag outside the seam': `// pi-private: read:InteractiveMode.chatContainer\nvoid 0;`,
};

// A property of the source, not of a Pi release: check:matrix copies only src and test, so it skips this.
test('check:private fails on every form of private use outside src/pi-private.ts', { skip: !!process.env.PI_GALETTE_MATRIX && 'in check:matrix' }, t => {
  const dir = join(root, '.mutants');
  rmSync(dir, { recursive: true, force: true });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const names = ['clean', ...Object.keys(mutants)];
  const srcs = names.map((name, i) => {
    const src = join(dir, String(i), 'src');
    mkdirSync(src, { recursive: true });
    cpSync(join(root, 'src'), src, { recursive: true });
    if (name !== 'clean') writeFileSync(join(src, 'mutant.ts'), `${prelude}${mutants[name]}\n`);
    return src;
  });
  const run = spawnSync(process.execPath, [join(root, 'scripts/private.mjs'), '--src', ...srcs], { encoding: 'utf8' });
  const lines = run.stderr.split('\n');
  names.forEach((name, i) => {
    const hits = lines.filter(line => line.startsWith(`.mutants/${i}/`));
    if (name === 'clean') assert.deepEqual(hits, [], 'an unchanged src passes');
    else assert.ok(hits.some(line => line.startsWith(`.mutants/${i}/src/mutant.ts:`)), `${name}: not caught\n${run.stderr}`);
  });
  assert.equal(run.status, 1);
});

// The allowlist only shrinks: an entry a baseline's allowlist lacks fails, even one an earlier allowlist
// had. With no baseline besides HEAD (a depth-1 clone, no main), it must fail loudly instead.
test('check:private fails when the allowlist regains a removed entry', { skip: !!process.env.PI_GALETTE_MATRIX && 'in check:matrix' }, t => {
  const dir = join(root, '.mutants-list');
  rmSync(dir, { recursive: true, force: true });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(dir, 'src');
  mkdirSync(src, { recursive: true });
  cpSync(join(root, 'src'), src, { recursive: true });
  const id = 'read:ToolExecutionComponent.isPartial';
  appendFileSync(join(src, 'pi-private.ts'), `\nexport function partial(c: unknown): unknown {\n  // pi-private: ${id}\n  return (c as { isPartial?: unknown }).isPartial;\n}\n`);
  const list = JSON.parse(readFileSync(join(root, 'private-allowlist.json'), 'utf8'));
  writeFileSync(join(dir, 'allowlist.json'), JSON.stringify([...list, { id, kind: 'read', what: 'a removed read, back' }]));
  const run = spawnSync(process.execPath, [join(root, 'scripts/private.mjs'), '--list', join(dir, 'allowlist.json'), '--src', src], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, new RegExp(`"${id}" is not in the allowlist at HEAD `));
  const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const depth1 = git('rev-parse', '--is-shallow-repository').stdout.trim() === 'true' && git('rev-list', '--count', 'HEAD').stdout.trim() === '1';
  const main = ['main', 'origin/main'].some(ref => git('rev-parse', '--verify', '-q', ref).status === 0);
  if (depth1 || !main) assert.match(run.stderr, /no baseline besides HEAD to compare with \(tried /);
  else assert.match(run.stderr, new RegExp(`"${id}" is not in the allowlist at (HEAD~1|merge-base with)`));
});
