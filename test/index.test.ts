import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Container } from '@earendil-works/pi-tui';
import galette from '../src/index.ts';
import { builds, click, fixtures, theme } from './fixtures.ts';

// The extension entry point with a fake `pi`: it installs in TUI sessions only, and each session
// starts with fresh run state.
const dist = builds.find(build => build.name === 'dist')!;
const { Pi, user, read, says, plain } = fixtures(dist);

function fakePi() {
  const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
  const pi = {
    on: (event: string, handler: (event: unknown, ctx: unknown) => void) => void handlers.set(event, handler),
    registerToolRenderer() {},
  };
  galette(pi as never);
  return { emit: (event: string, ctx: unknown = {}) => handlers.get(event)?.({ type: event }, ctx) };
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
