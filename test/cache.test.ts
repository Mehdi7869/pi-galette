import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Container } from '@earendil-works/pi-tui';
import { builds, fixtures } from './fixtures.ts';

const W = 100;
const FRAMES = 20;

for (const build of builds) describe(build.name, () => {
  const { Pi, Tui, install, chat, user, thinking, says, read, edit, plain } = fixtures(build);
  // Ctrl+O on Pi's mode for `transcript`; Pi's ctx.ui.getToolsExpanded reads `mode`.
  const mode = { toolOutputExpanded: false, chatContainer: undefined as Container | undefined, loadedResourcesContainer: { children: [] }, pendingMessagesContainer: { children: [] }, showStatus() {} };
  const setToolsExpanded = (transcript: Container, value: boolean) => {
    mode.chatContainer = transcript;
    (Pi.InteractiveMode.prototype as unknown as { setToolsExpanded(value: boolean): void }).setToolsExpanded.call(mode, value);
  };

  /** Pi's Markdown renders that change its width: each one lays the whole block out again. */
  function countLayouts(t: { after(fn: () => void): void }) {
    const proto = Tui.Markdown.prototype;
    const render = proto.render;
    const widths = new WeakMap<object, number>();
    const counter = { layouts: 0 };
    proto.render = function (this: object, width: number) {
      if (widths.has(this) && widths.get(this) !== width) counter.layouts++;
      widths.set(this, width);
      return render.call(this, width);
    };
    t.after(() => { proto.render = render; });
    return counter;
  }

  test('edit-heavy folded runs: steady frames read no step and draw no row again', t => {
    const count = { calls: 0 };
    const counting = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => (count.calls++, fn(...args));
    install(t, { tui: { ...Tui, visibleWidth: counting(Tui.visibleWidth), truncateToWidth: counting(Tui.truncateToWidth), stripTerminalSequences: counting(Tui.stripTerminalSequences) } });
    const edits = Array.from({ length: 20 }, (_, i) => edit(`src/${i}.ts`));
    const transcript = chat(...edits.flatMap((step, i) => [user(`q${i}`), thinking(), read(`a${i}.ts`), step, says('done', true)]));
    transcript.render(W);
    count.calls = 0;
    for (let k = 0; k < FRAMES; k++) transcript.render(W);
    assert.equal(count.calls, 0, 'every frame after the first reuses each step and row');
    edits[3]!.updateResult({ content: [{ type: 'text', text: 'no match' }], isError: true } as never);
    const lines = transcript.render(W).map(plain);
    assert.equal(lines.filter(line => /^ {3}✗ edit src\/3\.ts +failed$/.test(line)).length, 1, 'a new result is read again');
  });

  for (const open of [false, true]) test(`${open ? 'open' : 'folded'} runs with thinking lay each message out once per width`, t => {
    mode.toolOutputExpanded = false;
    install(t, { toolsExpanded: () => mode.toolOutputExpanded });
    const layouts = countLayouts(t);
    const mixed = Array.from({ length: 10 }, (_, i) => says(`Answer ${i}: ${'words that wrap '.repeat(20)}`, true));
    const transcript = chat(...mixed.flatMap((message, i) => [user(`q${i}`), thinking(), read(`a${i}.ts`), message]));
    setToolsExpanded(transcript, open);
    transcript.render(W);
    layouts.layouts = 0;
    for (let k = 0; k < FRAMES; k++) transcript.render(W);
    assert.equal(layouts.layouts, 0, 'no message is laid out again at another width');
    mixed[2]!.updateContent({ role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'Changed answer.' }], stopReason: 'stop' } as never);
    const lines = transcript.render(W).map(plain);
    assert.equal(lines.some(line => line.startsWith('▾')), open, open ? 'runs are open' : 'runs are folded');
    assert.ok(lines.some(line => line.includes('Changed answer.')), 'new content is drawn');
    assert.ok(!lines.some(line => line.includes('Answer 2:')), 'the old content is gone');
  });
});
