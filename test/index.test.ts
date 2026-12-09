import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Container } from '@earendil-works/pi-tui';
import galette from '../src/index.ts';
import { builds, click, fixtures, theme } from './fixtures.ts';

// The extension entry point with a fake `pi`: it installs in TUI sessions only, and each session
// starts with fresh run state.
const dist = builds.find(build => build.name === 'dist')!;
const { Pi, user, read, says, plain } = fixtures(dist);
type Resolver = (toolName: string, next: () => unknown) => unknown;

function fakePi() {
  const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
  const resolvers: Resolver[] = [];
  const pi = {
    on: (event: string, handler: (event: unknown, ctx: unknown) => void) => void handlers.set(event, handler),
    registerToolRenderer: (resolver: Resolver) => void resolvers.push(resolver),
  };
  galette(pi as never);
  // Pi's runner: each tool component gets what the resolvers return for its definition.
  const resolve = (name: string, definition: unknown) => resolvers.reduceRight<() => unknown>((next, resolver) => () => resolver(name, next), () => definition)();
  return { emit: (event: string, ctx: unknown = {}) => handlers.get(event)?.({ type: event }, ctx), resolve };
}

function session(transcript: Container, mode = 'tui', hasUI = true) {
  const piMode = { toolOutputExpanded: false, chatContainer: transcript, loadedResourcesContainer: { children: [] }, pendingMessagesContainer: { children: [] }, showStatus() {} };
  const notices: string[] = [];
  const ui = {
    theme,
    getToolsExpanded: () => piMode.toolOutputExpanded,
    setToolsExpanded: (value: boolean) => (Pi.InteractiveMode.prototype as unknown as { setToolsExpanded(value: boolean): void }).setToolsExpanded.call(piMode, value),
    notify: (message: string) => notices.push(message),
  };
  return { ctx: { mode, hasUI, ui }, notices };
}

const transcript = () => {
  const container = new dist.Tui.Container();
  container.children = [user('go'), read('a.ts'), read('b.ts'), says('done')];
  return container;
};
const folded = (lines: readonly string[]) => lines.map(plain).some(line => line.startsWith(' ▸ ✓ read a.ts'));
const open = (lines: readonly string[]) => lines.map(plain).some(line => line.startsWith('╭─▾'));

test('the extension projects only TUI sessions with a UI, and only until shutdown', () => {
  for (const [mode, hasUI] of [['print', false], ['rpc', true], ['tui', false]] as const) {
    const chat = transcript();
    const native = [...chat.render(80)];
    const pi = fakePi();
    pi.emit('session_start', session(chat, mode, hasUI).ctx);
    assert.deepEqual([...chat.render(80)], native, `${mode}, hasUI ${hasUI}: native`);
    pi.emit('session_shutdown');
  }
  const chat = transcript();
  const native = [...chat.render(80)];
  const pi = fakePi();
  const { ctx, notices } = session(chat);
  pi.emit('session_start', ctx);
  assert.ok(folded(chat.render(80)), 'a TUI session folds its runs');
  assert.deepEqual(notices, []);
  pi.emit('session_shutdown');
  assert.deepEqual([...chat.render(80)], native, 'shutdown restores native rendering');
});

test('each session starts with fresh run state', () => {
  const chat = transcript();
  const pi = fakePi();
  pi.emit('session_start', session(chat).ctx);
  const lines = chat.render(80);
  chat.handleMouse(click(lines.map(plain).findIndex(line => line.includes('▸'))));
  assert.ok(open(chat.render(80)), 'the mouse opened the run');
  pi.emit('session_start', session(chat).ctx);
  assert.ok(folded(chat.render(80)) && !open(chat.render(80)), 'a new session folds it again');
  pi.emit('session_shutdown');
});

// Pi builds a resumed, forked or new session's history before it emits session_start
// (rebindCurrentSession with renderBeforeBind). Those components fold as they would in a fresh session.
test('tools Pi builds before session_start fold as they do after it', () => {
  const ui = { requestRender() {} } as never;
  const build = (pi: ReturnType<typeof fakePi>) => {
    const tool = (name: string, args: Record<string, unknown>, definition: unknown, isError: boolean) => {
      const component = new Pi.ToolExecutionComponent(name, `${name}-1`, args, {}, pi.resolve(name, definition) as never, ui, '/work');
      component.markExecutionStarted();
      component.setArgsComplete();
      component.updateResult({ content: [{ type: 'text', text: isError ? 'no such file' : 'ok' }], isError, durationMs: 80 } as never);
      return component;
    };
    const container = new dist.Tui.Container();
    container.children = [
      user('go'),
      tool('edit', { path: 'missing.ts', edits: [{ oldText: 'a', newText: 'b' }] }, Pi.createEditToolDefinition('/work'), true),
      tool('bash', { command: `echo ${'long '.repeat(40)}` }, Pi.createBashToolDefinition('/work'), false),
      says('done'),
    ];
    return container;
  };
  const rows = (before: boolean) => {
    const pi = fakePi();
    let chat = before ? build(pi) : undefined;
    const start = (container: Container) => pi.emit('session_start', session(container).ctx);
    if (chat) start(chat);
    else {
      start(new dist.Tui.Container());
      chat = build(pi);
      start(chat);
    }
    const lines = chat.render(80).map(plain).filter(line => line.startsWith(' ▸ ') || line.startsWith('   '));
    pi.emit('session_shutdown');
    return lines;
  };
  const fresh = rows(false);
  assert.ok(fresh.some(line => /✗ edit missing\.ts.*failed/.test(line)), `fresh: ${fresh.join('\n')}`);
  assert.ok(fresh.some(line => /✓ \$ echo long.*…/.test(line)), `fresh: ${fresh.join('\n')}`);
  assert.deepEqual(rows(true), fresh);
});
