import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import type { Container } from '@earendil-works/pi-tui';
import { builds, fixtures, type Build } from './fixtures.ts';

// pi-galette in Pi's own interactive mode: Pi's resource loader loads src/index.ts as `pi -e` does
// (the bundle hands it the bundle's own modules), and a real InteractiveMode binds it, so
// session_start gets Pi's own ctx.ui and the install meets Pi's real chatContainer. No part of the
// mode is faked but the terminal.
const root = resolve(import.meta.dirname, '..');
type Mode = { bindCurrentSessionExtensions(): Promise<void>; getRegisteredToolDefinition(name: string): unknown; documentContainer: Container; chatContainer: Container };

async function interactive({ Pi }: Build) {
  const dir = mkdtempSync(join(tmpdir(), 'galette-interactive-'));
  const settingsManager = Pi.SettingsManager.inMemory();
  const resourceLoaderOptions = { noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: [join(root, 'src/index.ts')] };
  const runtime = await Pi.createAgentSessionRuntime(async ({ cwd, agentDir, sessionManager, sessionStartEvent }) => {
    const services = await Pi.createAgentSessionServices({ cwd, agentDir, settingsManager, resourceLoaderOptions });
    return { ...(await Pi.createAgentSessionFromServices({ services, sessionManager, sessionStartEvent })), services, diagnostics: services.diagnostics };
  }, { cwd: dir, agentDir: dir, sessionManager: Pi.SessionManager.inMemory(dir) });
  const terminal = new Proxy({ columns: 80, rows: 24 }, { get: (target, key) => (key in target ? target[key as 'rows'] : () => {}) });
  const mode = new Pi.InteractiveMode(runtime, { terminal: terminal as never }) as unknown as Mode;
  // What InteractiveMode.init does for extensions: session_start, with Pi's ctx.ui.
  await mode.bindCurrentSessionExtensions();
  const close = async () => {
    await runtime.dispose().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  };
  return { mode, close };
}

for (const build of builds) {
  test(`in Pi's interactive mode (${build.name}), pi-galette installs on Pi's chat container`, async () => {
    const { user, says, plain } = fixtures(build);
    const { mode, close } = await interactive(build);
    // A read call as Pi's mode builds it: with the renderers Pi's resolvers return, pi-galette's included.
    const read = (path: string) => {
      const tool = new build.Pi.ToolExecutionComponent('read', path, { path }, {}, mode.getRegisteredToolDefinition('read') as never, { requestRender() {} } as never, '/work');
      tool.markExecutionStarted();
      tool.setArgsComplete();
      tool.updateResult({ content: [{ type: 'text', text: 'ok' }], isError: false, durationMs: 120 } as never);
      return tool;
    };
    try {
      const notices = mode.documentContainer.render(200).map(plain).filter(line => line.includes('pi-galette'));
      assert.deepEqual(notices, [], 'installed without a notice');
      mode.chatContainer.children = [user('go'), read('a.ts'), read('b.ts'), says('done')];
      const lines = mode.chatContainer.render(80).map(plain);
      assert.ok(lines.some(line => line.startsWith(' ▸ ✓ read a.ts')), `runs fold\n${lines.join('\n')}`);
    } finally {
      await close();
    }
  });
}

// A Pi that renamed chatContainer: a copy of this Pi with the field renamed in both builds.
// pi-galette must install nothing and show Pi's usual notice, so the test above fails.
test('a Pi that renames chatContainer gets a notice and native rendering', { skip: !!process.env.PI_GALETTE_MATRIX && 'in check:matrix', timeout: 120_000 }, () => {
  const pkg = dirname(dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'))));
  const modules = dirname(dirname(pkg));
  const dir = join(root, '.mutants-chat');
  rmSync(dir, { recursive: true, force: true });
  try {
    const scope = join(dir, 'node_modules/@earendil-works');
    mkdirSync(scope, { recursive: true });
    for (const name of readdirSync(modules)) if (name !== '@earendil-works') symlinkSync(join(modules, name), join(dir, 'node_modules', name));
    for (const name of readdirSync(join(modules, '@earendil-works'))) if (name !== 'pi-coding-agent') symlinkSync(join(modules, '@earendil-works', name), join(scope, name));
    const copy = join(scope, 'pi-coding-agent');
    cpSync(pkg, copy, { recursive: true });
    const files = readdirSync(join(copy, 'dist'), { recursive: true }).map(String).filter(name => name.endsWith('.js'));
    const renamed = files.filter(name => {
      const file = join(copy, 'dist', name);
      const text = readFileSync(file, 'utf8');
      if (!text.includes('chatContainer')) return false;
      writeFileSync(file, text.replaceAll('chatContainer', 'chatPane'));
      return true;
    });
    assert.ok(renamed.length >= 2, `renamed in dist and the bundle: ${renamed.join(', ')}`);
    for (const name of ['src', 'test', 'package.json']) cpSync(join(root, name), join(dir, name), { recursive: true });
    // A nested run of the test above in the copy, always in TAP. NODE_TEST_CONTEXT would make it a
    // no-op, and NODE_OPTIONS could add a second reporter.
    const { NODE_TEST_CONTEXT: _, NODE_OPTIONS: __, ...env } = process.env;
    const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-reporter-destination=stdout', '--test-name-pattern=installs on Pi.s chat', 'test/interactive.test.ts'], { cwd: dir, encoding: 'utf8', timeout: 100_000, env: { ...env, PI_GALETTE_MATRIX: 'mutant' } });
    assert.notEqual(run.status, 0, `the interactive test fails on the mutant\n${run.stdout}${run.stderr}`);
    const notice = /Warning: pi-galette: Pi's InteractiveMode\.chatContainer differs; Pi renders natively/g;
    // Each build's test fails on the notice (TAP prints it twice per failure).
    for (const build of builds) assert.match(run.stdout, new RegExp(`not ok \\d+ - in Pi's interactive mode \\(${build.name}\\)`));
    assert.ok((run.stdout.match(notice) ?? []).length >= builds.length, `every build shows Pi's notice\n${run.stdout}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
