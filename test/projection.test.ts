import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Component, Container } from '@earendil-works/pi-tui';
import { installProjection } from '../src/install.ts';
import { HEADER_LINE_WIDTH, renderCapturing, wrapRenderers } from '../src/project.ts';
import { formatDuration } from '../src/view.ts';
import { builds, click, fixtures, theme } from './fixtures.ts';

const W = 80;

for (const build of builds) describe(build.name, () => {
  const { Pi, Tui, host, install, chat, adopt, user, thinking, says, read, bash, edit, codemode, tool, plain, nativeHeader } = fixtures(build);
  const rows = (lines: readonly string[]) => lines.map(plain);
  const indexOf = (lines: readonly string[], text: string) => rows(lines).findIndex(line => line.includes(text));

  test('consecutive steps fold into one run, in Pi order', t => {
    install(t);
    const lines = chat(
      user('add a retry'),
      thinking(),
      read('src/upload.ts'),
      bash('rg -n "retry" src'),
      says('There is already a retry helper.'),
      read('src/net/retry.ts'),
      says('Done.'),
    ).render(W);
    const text = rows(lines);
    const first = indexOf(lines, '∴ Thinking...');
    assert.match(text[first]!, /^ ▸ ∴ Thinking\.\.\./);
    assert.match(text[first + 1]!, /^   ✓ read src\/upload\.ts +0\.1s$/);
    assert.match(text[first + 2]!, /^   ✓ \$ rg -n "retry" src +0\.2s$/);
    const helper = indexOf(lines, 'There is already a retry helper.');
    const second = indexOf(lines, 'read src/net/retry.ts');
    const done = indexOf(lines, 'Done.');
    assert.ok(first < helper && helper < second && second < done);
    assert.match(text[second]!, /^ ▸ ✓ read src\/net\/retry\.ts/, 'agent text starts a new run');
    assert.equal(text.filter(line => line.includes('▸')).length, 2);
  });

  test('agent text is never folded, even next to thinking', t => {
    install(t);
    const mixed = says('I will look at uploads first.', true);
    const native = mixed.render(W);
    const text = native.slice(native.findIndex(line => plain(line).includes('I will look')) - 1);
    const lines = chat(read('a.ts'), mixed, read('b.ts')).render(W);
    const at = lines.indexOf(text[0]!, lines.findIndex(line => plain(line).includes('∴')));
    assert.deepEqual(lines.slice(at, at + text.length), [...text], 'the text lines are Pi\'s, byte for byte');
    assert.equal(rows(lines).filter(line => line.includes('▸')).length, 2);
  });

  test('thinking in a message with text is a ∴ row in the run before it; the text stays below', t => {
    install(t);
    const tool = read('a.ts');
    const mixed = says('Uploads retry already.', true);
    const native = [...mixed.render(W - 2)];
    const transcript = chat(user('go'), tool, mixed);
    const lines = rows(transcript.render(W));
    const run = lines.findIndex(line => line.startsWith(' ▸ ✓ read a.ts'));
    assert.match(lines[run + 1]!, /^   ∴ Thinking\.\.\.$/, 'the thinking joins the tool\'s run');
    assert.ok(lines.findIndex(line => line.includes('Uploads retry already.')) > run + 1, 'the text follows, unfolded');
    assert.equal(lines.filter(line => line.includes('Thinking...')).length, 1);
    transcript.handleMouse(click(run));
    const open = transcript.render(W);
    const label = native.findIndex(line => plain(line).includes('Thinking...'));
    const at = open.indexOf(theme.fg('borderMuted', '│') + ' ' + native[label]!);
    assert.ok(at >= 0, 'the open run shows Pi\'s thinking bytes');
    assert.ok(open.findIndex(line => plain(line).includes('Uploads retry already.')) > at, 'the text stays after the run');
  });

  test('folded and open runs keep Pi\'s OSC 133 zone markers, in Pi\'s order, at the line starts Pi puts them', t => {
    // The parts of InteractiveMode that Pi's own setToolsExpanded touches, driven through Pi's method.
    const mode = { toolOutputExpanded: false, chatContainer: new Tui.Container(), loadedResourcesContainer: new Tui.Container(), pendingMessagesContainer: new Tui.Container(), showStatus() {} };
    install(t, { toolsExpanded: () => mode.toolOutputExpanded });
    const MARK = /\x1b\]133;[^\x07\x1b]*(?:\x07|\x1b\\)/g;
    const marks = (lines: readonly string[]) => lines.join('\n').match(MARK) ?? [];
    // Pi's prompt jump (Ctrl+Shift+Up/Down in fullscreen) finds the lines that start with a marker.
    const starting = (lines: readonly string[]) => lines.flatMap(line => line.match(/^(?:\x1b\]133;[^\x07\x1b]*(?:\x07|\x1b\\))+/)?.[0].match(MARK) ?? []);
    const message = (content: unknown[]) => new Pi.AssistantMessageComponent({ role: 'assistant', content, stopReason: 'stop' } as never, true);
    const transcripts = [
      () => [user('q'), message([{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'Answer.' }])],
      () => [user('q'), message([{ type: 'text', text: 'Answer.' }, { type: 'thinking', thinking: 'hmm' }])],
      () => [user('q'), message([{ type: 'thinking', thinking: 'hmm' }])],
      () => [user('q'), read('a.ts'), message([{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'Answer.' }])],
      () => [user('q'), read('a.ts'), message([{ type: 'thinking', thinking: 'a' }, { type: 'text', text: 'B.' }, { type: 'thinking', thinking: 'c' }]), user('r'), says('Done.')],
    ];
    const setToolsExpanded = (transcript: Container, value: boolean) => {
      mode.chatContainer = transcript;
      (Pi.InteractiveMode.prototype as unknown as { setToolsExpanded(expanded: boolean): void }).setToolsExpanded.call(mode, value);
    };
    for (const make of transcripts) {
      const native = new Tui.Container();
      native.children = make();
      const nativeLines = native.render(W);
      assert.ok(marks(nativeLines).length > 0);
      const transcript = chat(...make());
      setToolsExpanded(transcript, false);
      const folded = transcript.render(W);
      assert.ok(rows(folded).some(line => line.includes('▸')), 'something folded');
      setToolsExpanded(transcript, true);
      const open = transcript.render(W);
      assert.ok(rows(open).some(line => line.startsWith('▾')), 'something open');
      for (const [name, lines] of [['folded', folded], ['open', open]] as const) {
        assert.deepEqual(marks(lines), marks(nativeLines), `${name}: every marker, in Pi's order`);
        assert.deepEqual(starting(lines).filter(mark => mark.includes(';A')), starting(nativeLines).filter(mark => mark.includes(';A')), `${name}: every prompt start begins a line`);
      }
      assert.deepEqual(starting(open), starting(nativeLines), 'open: the markers that start a native line start a line');
    }
  });

  test('a tool-call-only assistant message does not split a run', t => {
    install(t);
    const silent = new Pi.AssistantMessageComponent({ role: 'assistant', content: [{ type: 'toolCall', id: 'x', name: 'read', arguments: {} }], stopReason: 'toolUse' } as never, true);
    const lines = chat(read('a.ts'), silent, read('b.ts')).render(W);
    assert.equal(rows(lines).filter(line => line.includes('▸')).length, 1);
    assert.match(rows(lines).join('\n'), /▸ ✓ read a\.ts.*\n   ✓ read b\.ts/);
  });

  test('folded row: expander, status, native header with its colors, right-aligned duration', t => {
    const step = read('src/upload.ts', { durationMs: 1234 });
    const header = nativeHeader(step, W);
    assert.ok(step.render(W).some(line => line.includes(header)), 'header bytes come from Pi\'s own render');
    install(t);
    const lines = chat(step, bash('npm test', { durationMs: 90_000 })).render(W);
    const row = lines[1]!;
    assert.ok(row.startsWith(` ${theme.fg('dim', '▸')} ${theme.fg('success', '✓')} ${header}`), JSON.stringify(row));
    assert.ok(row.endsWith(`${theme.fg('dim', '1.2s')}`));
    assert.equal(Tui.visibleWidth(row), W - 1);
    assert.match(plain(lines[2]!), /^   ✓ \$ npm test +1m 30s$/);
    assert.equal(lines[0], '', 'a run keeps Pi\'s blank line before it');
  });

  test('a long header is one line of Pi\'s header, cut with an ellipsis, duration kept', t => {
    const step = bash(`echo ${'x'.repeat(100)} tail`);
    const header = nativeHeader(step, 1000);
    assert.match(plain(header), /^\$ echo x{100} tail$/, 'Pi\'s header on one line');
    install(t);
    const lines = chat(step).render(W);
    assert.equal(lines.length, 2);
    const row = lines[1]!;
    assert.equal(Tui.visibleWidth(row), W - 1);
    assert.match(plain(row), /^ ▸ ✓ \$ echo x+…  0\.2s$/);
    const prefix = ` ${theme.fg('dim', '▸')} ${theme.fg('success', '✓')} `;
    const cut = row.slice(prefix.length, row.indexOf('…')).replace(/(\x1b\[0m)+$/, '');
    assert.ok(Tui.visibleWidth(cut) > 60 && header.startsWith(cut), `visible prefix is Pi's header bytes: ${JSON.stringify(cut)}`);
  });

  test('a self-render tool folds to its real title, with Pi\'s colors and no box fill', t => {
    install(t);
    const steps = [edit('src/a.ts', 'running'), edit('src/b.ts'), edit('src/c.ts', { isError: true, output: 'boom' })];
    const headers = steps.map(step => nativeHeader(step, W));
    assert.deepEqual(headers.map(plain), ['edit src/a.ts', 'edit src/b.ts', 'edit src/c.ts']);
    steps.forEach((step, i) => assert.ok(step.render(W).some(line => line.includes(headers[i]!)), 'header bytes come from Pi\'s own render'));
    const lines = chat(...steps).render(W);
    const glyphs = [theme.fg('dim', '…'), theme.fg('success', '✓'), theme.fg('error', '✗')];
    steps.forEach((_, i) => {
      const row = lines[1 + i]!;
      assert.ok(row.startsWith(` ${i === 0 ? theme.fg('dim', '▸') : ' '} ${glyphs[i]} ${headers[i]}`), JSON.stringify(row));
      assert.doesNotMatch(row, /\x1b\[(48;|49m)/, 'no box fill');
    });
    assert.match(plain(lines[3]!), /^   ✗ edit src\/c\.ts +failed$/);
  });

  // Pi's resolver chain: resolvers in load order, the first outermost. This decorator prefixes a
  // header's line `at` (0), or its first line with visible text (undefined).
  type Renderers = { renderCall?: (args: unknown, theme: unknown, context: { lastComponent?: unknown }) => Component; renderShell?: string };
  const badge = (base: Renderers, at?: number): Renderers => ({ ...base, renderCall: (args, t, context) => {
    const last = context.lastComponent as { inner?: Component } | undefined;
    const inner = base.renderCall!(args, t, { ...context, lastComponent: last?.inner });
    return { inner, render: (width: number) => {
      const lines = [...inner.render(width)];
      const line = at ?? lines.findIndex(line => plain(line).trim() !== '');
      if (line >= 0) lines[line] = theme.fg('warning', '[sandbox] ') + lines[line];
      return lines;
    }, invalidate: () => inner.invalidate() } as Component;
  } });
  // `outside`: the decorator loads before galette (outermost); otherwise after (galette wraps it).
  const decorated = (name: string, args: Record<string, unknown>, definition: unknown, outcome: 'running' | 'done' | 'failed', at?: number, outside = true) => {
    const renderers = outside ? badge(wrapRenderers(definition as never) as unknown as Renderers, at) : wrapRenderers(badge(definition as Renderers, at) as never);
    const component = new Pi.ToolExecutionComponent(name, `${name}-${Math.random()}`, args, {}, renderers as never, { requestRender() {} } as never, '/w');
    component.markExecutionStarted();
    component.setArgsComplete();
    if (outcome !== 'running') component.updateResult({ content: [{ type: 'text', text: 'ok' }], isError: outcome === 'failed', durationMs: 100 } as never);
    return component;
  };

  test('a header another extension decorates through next() folds to what Pi draws, state from Pi', t => {
    const step = decorated('bash', { command: 'ls' }, Pi.createBashToolDefinition('/w'), 'done', 0);
    const header = nativeHeader(step, W);
    assert.equal(plain(header), '[sandbox] $ ls', 'Pi draws the decoration');
    install(t);
    const lines = chat(step).render(W);
    assert.ok(lines[1]!.startsWith(` ${theme.fg('dim', '▸')} ${theme.fg('success', '✓')} ${header}`), JSON.stringify(lines[1]));
    assert.ok(lines[1]!.endsWith(theme.fg('dim', '0.1s')));
    assert.doesNotMatch(lines[1]!, /\x1b\[(48;|49m)/, 'no box fill, none left open');
  });

  test('a decorated box header (edit) folds to a titled row without fill, or shows Pi\'s lines', t => {
    install(t);
    const rail = theme.fg('borderMuted', '│') + ' ';
    for (const outside of [true, false]) for (const at of [0, undefined]) for (const width of [60, 200]) for (const outcome of ['running', 'done', 'failed'] as const) {
      const step = decorated('edit', { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b' }] }, Pi.createEditToolDefinition('/w'), outcome, at, outside);
      const native = [...step.render(width - 2)];
      const lines = chat(step).render(width).slice(1);
      const name = `${outside ? 'before' : 'after'} galette, line ${at ?? 'title'}, ${width} cols, ${outcome}`;
      if (lines.length === 1) {
        assert.match(plain(lines[0]!), /edit a\.ts/, `${name}: the row names the step`);
        assert.doesNotMatch(lines[0]!, /\x1b\[(4[0-7]|48;[\d;]*|10[0-7])m/, `${name}: no background`);
      } else {
        assert.deepEqual(lines, native.map(line => rail + line), `${name}: Pi's lines behind the rail`);
      }
      if (outcome === 'running') step.updateResult({ content: [], isError: false } as never); // stops Pi's timers
    }
  });

  test('a header renders on one line once per change, never every frame', t => {
    install(t);
    const step = bash(`echo ${'x'.repeat(100)} tail`, 'running');
    const header = renderCapturing(step, W - 2).header!;
    const widths: number[] = [];
    const inner = header.inner;
    const render = inner.render.bind(inner);
    inner.render = (width: number) => { widths.push(width); return render(width); };
    const transcript = chat(step);
    const wide = () => widths.filter(width => width > W).length;
    for (let frame = 0; frame < 50; frame++) transcript.render(W);
    assert.equal(wide(), 1, 'one one-line render over 50 frames');
    step.updateResult({ content: [{ type: 'text', text: 'ok' }], isError: false, durationMs: 5 } as never);
    header.inner.render = (width: number) => { widths.push(width); return render(width); };
    for (let frame = 0; frame < 50; frame++) transcript.render(W);
    assert.equal(wide(), 2, 'again once after Pi renders the call again');
    transcript.invalidate();
    for (let frame = 0; frame < 50; frame++) transcript.render(W);
    assert.equal(wide(), 3, 'and once after an invalidate');
    assert.ok(widths.every(width => width <= HEADER_LINE_WIDTH), 'never wider than the named bound');
    for (const width of [20, 60, 200]) for (const line of transcript.render(width)) assert.ok(Tui.visibleWidth(line) <= width);
  });

  test('folded rows never exceed their width', t => {
    install(t);
    const transcript = chat(thinking(), edit('src/a.ts', { isError: true }), bash('npm test', { durationMs: 3_723_000 }), bash('sleep 1', 'running'), read('src/upload.ts'));
    for (let width = 5; width <= 30; width++) {
      for (const line of transcript.render(width)) assert.ok(Tui.visibleWidth(line) <= width, `${width}: ${JSON.stringify(plain(line))}`);
    }
  });

  test('a step Pi marks failed inside its row folds to ✗', t => {
    install(t);
    const details = { calls: [{ id: 'c/1', name: 'read', args: '{"path":"a.ts"}', status: 'ok', durationMs: 5 }, { id: 'c/2', name: 'bash', args: '{"command":"false"}', status: 'error', durationMs: 7 }] };
    const failed = codemode('await tools.bash({ command: "false" })', { durationMs: 40, output: 'done', details });
    const ok = codemode('await tools.read({ path: "a.ts" })', { durationMs: 40, output: 'done', details: { calls: [details.calls[0]] } });
    assert.ok(failed.render(W).some(line => line.includes(theme.fg('error', '✗'))), 'Pi draws the nested failure');
    const lines = chat(failed, ok).render(W);
    assert.ok(lines[1]!.includes(theme.fg('error', '✗')), JSON.stringify(plain(lines[1]!)));
    assert.ok(lines[2]!.includes(theme.fg('success', '✓')), JSON.stringify(plain(lines[2]!)));
  });

  test('a running step Pi already marks failed folds to ✗; open, its rail stays dim', t => {
    install(t);
    const step = codemode('await tools.bash({ command: "false" }); await tools.read({ path: "a.ts" })', 'running');
    const calls = [{ id: 'c/1', name: 'bash', args: '{"command":"false"}', status: 'error', durationMs: 7 }, { id: 'c/2', name: 'read', args: '{}', status: 'running' }];
    step.updateResult({ content: [{ type: 'text', text: '' }], isError: false, details: { calls } } as never, true);
    t.after(() => step.updateResult({ content: [{ type: 'text', text: '' }], isError: true, details: { calls } } as never)); // stops Pi's elapsed timer
    assert.ok(step.render(W - 2).some(line => line.includes(theme.fg('error', '✗'))), 'Pi draws the nested failure while running');
    const transcript = chat(step);
    const lines = transcript.render(W);
    assert.ok(lines[1]!.includes(theme.fg('error', '✗')), JSON.stringify(plain(lines[1]!)));
    assert.ok(lines[1]!.endsWith(theme.fg('error', 'failed')));
    transcript.handleMouse(click(1));
    const open = transcript.render(W);
    assert.ok(open[0]!.startsWith(theme.fg('dim', '▾') + ' '));
    assert.ok(open.slice(1).every(line => line.startsWith(theme.fg('borderMuted', '│') + ' ')), 'the rail is dim, not red');
  });

  test('at narrow widths the title goes before the status meta is cut', t => {
    install(t);
    const transcript = chat(bash('npm test', { isError: true, output: 'boom' }), read('src/upload.ts', { durationMs: 200 }));
    const at = (width: number) => rows(transcript.render(width)).slice(1);
    assert.deepEqual(at(12), [' ▸ ✗ failed', '   ✓   0.2s'], 'no room for a title: the meta stays whole');
    assert.deepEqual(at(11), [' ▸ ✗ failed', '   ✓  0.2s']);
    assert.deepEqual(at(16), [' ▸ ✗ $…  failed', '   ✓ rea…  0.2s']);
    for (let width = 12; width <= 40; width++) {
      const [failed, done] = at(width);
      assert.ok(failed!.endsWith('failed') && done!.endsWith('0.2s'), `${width}: ${JSON.stringify([failed, done])}`);
    }
  });

  test('a container other than Pi\'s chat renders natively', t => {
    const other = new Tui.Container();
    other.children = [user('go'), thinking(), read('a.ts'), says('ok'), new Tui.Spacer(1), user('again'), read('b.ts')];
    const native = [...other.render(W)];
    install(t);
    chat(user('go'), read('c.ts'));
    assert.deepEqual([...other.render(W)], native);
  });

  test('failed and running steps are marked while folded', t => {
    install(t);
    const lines = chat(bash('npm test', { isError: true, durationMs: 50, output: 'boom' }), bash('sleep 10', 'running')).render(W);
    assert.ok(lines[1]!.includes(theme.fg('error', '✗')));
    assert.ok(lines[1]!.endsWith(theme.fg('error', 'failed')));
    assert.match(plain(lines[2]!), /^   … \$ sleep 10$/);
  });

  // A tool without renderCall gives pi-galette no context: only what Pi draws can tell its state.
  const outcomes = { running: 'running', failed: { isError: true, output: 'scripted failure' }, done: { output: 'ok' } } as const;

  test('without renderCall, a state is read from backgrounds the theme keeps apart', t => {
    install(t);
    for (const [name, outcome] of Object.entries(outcomes)) {
      const line = rows(chat(tool('slow', { s: 3 }, { name: 'slow' }, outcome)).render(W))[1]!;
      const glyph = { running: '…', failed: '✗', done: '✓' }[name];
      assert.match(line, new RegExp(`^ ▸ ${glyph} slow s=3`), name);
    }
  });

  test('a state pi-galette cannot read is never folded to a status: Pi\'s lines show instead', t => {
    // Pi's system theme on a terminal that reports no background paints no tool backgrounds.
    const flat = new Proxy(theme, { get: (target, key) => key === 'bg' ? (_name: string, text: string) => text : Reflect.get(target, key, target) });
    install(t, { theme: () => flat });
    for (const [name, outcome] of Object.entries(outcomes)) {
      const member = tool('slow', { s: 3 }, { name: 'slow' }, outcome);
      const lines = rows(chat(member, read('a.ts')).render(W));
      assert.ok(!lines.some(line => /[▸ ] [✓…✗] slow/.test(line)), `${name}: no status row`);
      const native = rows(member.render(W - 2));
      assert.deepEqual(lines.slice(1, 1 + native.length), native.map(line => `│ ${line}`), `${name}: Pi's lines behind the rail`);
      assert.match(lines[1 + native.length]!, /^   ✓ read a\.ts/, `${name}: the other steps stay folded`);
    }
    // A self-render tool with only renderResult draws no background in any theme.
    const self = tool('deploy', { env: 'prod' }, { name: 'deploy', renderShell: 'self', renderResult: () => new Tui.Text('deploying', 0, 0) }, 'running');
    self.updateResult({ content: [{ type: 'text', text: 'step 1' }], isError: false } as never, true);
    const lines = rows(chat(self).render(W));
    assert.ok(!lines.some(line => line.includes('✓')), 'a running self-render step is not done');
    assert.ok(lines.some(line => line.includes('deploying')));
  });

  test('open run: a dim rail left of Pi\'s lines, verbatim; the ▾ line folds it', t => {
    const steps = [thinking(), read('src/upload.ts'), bash('npm test', { isError: true, output: 'boom' })];
    const native = steps.flatMap(step => [...step.render(W - 2)]);
    install(t);
    const transcript = chat(user('go'), ...steps, says('Tests fail.'));
    const folded = transcript.render(W);
    const row = indexOf(folded, '▸');
    assert.equal(transcript.handleMouse(click(row + 1))?.handled, true, 'any row opens the run');
    const open = transcript.render(W);
    const top = indexOf(open, '▾');
    assert.equal(top, row - 1, 'no padding row: the ▾ sits on Pi\'s first line');
    const rail = theme.fg('borderMuted', '│') + ' ';
    native.forEach((line, i) => {
      const prefix = i === 0 ? theme.fg('dim', '▾') + ' ' : rail;
      assert.equal(open[top + i], prefix + line, `line ${i}: the rail, then Pi's bytes; a failure keeps the rail's color`);
    });
    assert.ok(open.slice(top, top + native.length).every(line => !/[╭╮╰╯]|│$/.test(plain(line))), 'no corner or right edge');
    assert.doesNotMatch(plain(open[top + native.length]!), /^[│╰▾]/, 'no bottom edge: the rail ends with Pi\'s last line');
    assert.ok(indexOf(open, 'Tests fail.') >= top + native.length);

    transcript.handleMouse(click(top));
    assert.deepEqual(transcript.render(W), folded);
  });

  test('clicks inside an open run reach Pi\'s own components', t => {
    install(t);
    const step = bash('seq 30', { durationMs: 10, output: Array.from({ length: 30 }, (_, i) => `${i}`).join('\n') });
    const transcript = chat(step);
    transcript.render(W);
    transcript.handleMouse(click(1));
    const open = transcript.render(W);
    const header = indexOf(open, '$ seq 30');
    assert.equal((step as unknown as { expanded: boolean }).expanded, false);
    assert.equal(transcript.handleMouse(click(header))?.handled, true);
    assert.equal((step as unknown as { expanded: boolean }).expanded, true, 'Pi toggled its own expansion');
    assert.ok(rows(transcript.render(W)).some(line => line.startsWith('▾')), 'the run stays open');
    assert.equal(transcript.handleMouse(click(header, 0)), undefined, 'the rail does nothing');
    assert.equal((step as unknown as { expanded: boolean }).expanded, true);
  });

  test('new steps while streaming: folded by default, joining an open run keeps it open', t => {
    install(t);
    const transcript = chat(user('go'), read('a.ts'));
    transcript.render(W);
    transcript.children.push(bash('ls', 'running'));
    assert.equal(indexOf(transcript.render(W), '▾'), -1);
    const row = indexOf(transcript.render(W), '▸');
    transcript.handleMouse(click(row));
    transcript.children.push(read('c.ts'));
    const open = transcript.render(W);
    assert.ok(indexOf(open, 'read c.ts') > indexOf(open, '▾'));
    transcript.children.push(says('Next.'), read('d.ts'));
    const lines = rows(transcript.render(W));
    assert.match(lines.find(line => line.includes('read d.ts'))!, /^ ▸ ✓ read d\.ts/);
  });

  test('an opened thinking run stays open when its message\'s text starts streaming; a folded one stays folded', t => {
    for (const expanded of [false, true]) {
      const { dispose } = install(t, { toolsExpanded: () => expanded });
      const message = new Pi.AssistantMessageComponent(undefined, true);
      const thought = { type: 'thinking', thinking: 'Considering the upload path.' };
      const stream = (content: object[]) => message.updateContent({ role: 'assistant', content, stopReason: 'stop' } as never, true);
      stream([thought]);
      const transcript = chat(user('go'), message);
      const open = () => rows(transcript.render(W)).some(line => line.startsWith('▾'));
      assert.equal(open(), expanded);
      transcript.handleMouse(click(indexOf(transcript.render(W), expanded ? '▾' : '▸')));
      assert.equal(open(), !expanded, 'the click flips the run');
      stream([thought, { type: 'text', text: 'Here is the answer.' }]);
      assert.equal(open(), !expanded, 'the run keeps its state once the text arrives');
      assert.ok(indexOf(transcript.render(W), 'Here is the answer.') >= 0, 'the text shows');
      dispose?.();
    }
  });

  const frames = (lines: readonly string[]) => rows(lines).filter(line => line.startsWith('▾')).length;
  /** The parts of InteractiveMode that Pi's own setToolsExpanded touches, driven through Pi's method. */
  const interactive = (transcript: Container) => {
    const mode = {
      toolOutputExpanded: false,
      loadedResourcesContainer: chat(),
      chatContainer: transcript,
      pendingMessagesContainer: chat(),
      showStatus() {},
    };
    const proto = () => Pi.InteractiveMode.prototype as unknown as { setToolsExpanded(expanded: boolean): void };
    return { mode, setToolsExpanded: (value: boolean) => proto().setToolsExpanded.call(mode, value) };
  };

  test('Pi\'s expand-tools action opens and folds every run; tools keep their own expansion', t => {
    const steps = [read('a.ts'), bash('ls'), read('b.ts')];
    const transcript = chat(user('go'), steps[0]!, steps[1]!, says('Next.'), steps[2]!);
    const { mode, setToolsExpanded } = interactive(transcript);
    const expanded = () => steps.map(step => (step as unknown as { expanded: boolean }).expanded);
    install(t, { toolsExpanded: () => mode.toolOutputExpanded });
    assert.equal(frames(transcript.render(W)), 0);

    setToolsExpanded(true);
    assert.equal(frames(transcript.render(W)), 2, 'every run opens');
    assert.deepEqual(expanded(), [true, true, true], 'Pi expanded its tools as it always does');

    const folded = transcript.render(W);
    transcript.handleMouse(click(indexOf(folded, '▾')));
    assert.equal(frames(transcript.render(W)), 1, 'the mouse still folds one run');
    assert.deepEqual(expanded(), [true, true, true], 'folding a run leaves tools alone');

    setToolsExpanded(false);
    assert.equal(frames(transcript.render(W)), 0, 'every run folds');
    assert.deepEqual(expanded(), [false, false, false]);

    transcript.handleMouse(click(indexOf(transcript.render(W), '▸')));
    assert.equal(frames(transcript.render(W)), 1, 'the mouse still opens one run');
    assert.deepEqual(expanded(), [false, false, false], 'opening a run leaves tools alone');
    setToolsExpanded(true);
    assert.equal(frames(transcript.render(W)), 2);
  });

  test('two expand-tools actions before one render fold every run', t => {
    const transcript = chat(user('go'), read('a.ts'), says('Next.'), read('b.ts'));
    const { mode, setToolsExpanded } = interactive(transcript);
    install(t, { toolsExpanded: () => mode.toolOutputExpanded });
    adopt(transcript);
    transcript.handleMouse(click(indexOf(transcript.render(W), 'read b.ts')));
    assert.equal(frames(transcript.render(W)), 1, 'the mouse opens one run');

    setToolsExpanded(true);
    setToolsExpanded(false);
    assert.equal(frames(transcript.render(W)), 0, 'Pi is collapsed, so every run folds');

    setToolsExpanded(true);
    transcript.handleMouse(click(indexOf(transcript.render(W), '▾')));
    setToolsExpanded(true);
    assert.equal(frames(transcript.render(W)), 1, 'a call that changes nothing keeps the mouse fold');
    setToolsExpanded(false);
    setToolsExpanded(true);
    assert.equal(frames(transcript.render(W)), 2, 'Pi is expanded, so every run opens');
  });

  test('a faint rule precedes every user message except the first', t => {
    install(t);
    const lines = chat(user('one'), says('a'), new Tui.Spacer(1), user('two'), says('b'), new Tui.Spacer(1), user('three')).render(W);
    const rule = theme.fg('borderMuted', '─'.repeat(W));
    const rules = lines.flatMap((line, i) => line === rule ? [i] : []);
    assert.equal(rules.length, 2);
    assert.ok(rules[0]! > indexOf(lines, 'a') && rules[0]! < indexOf(lines, 'two'));
    assert.equal(lines[rules[0]! - 1], '');
    assert.equal(lines[rules[0]! + 1], '', 'Pi\'s own spacer follows the rule');
    assert.ok(rules[1]! > indexOf(lines, 'b') && rules[1]! < indexOf(lines, 'three'));
  });

  test('no rule comes between a skill invocation and its user message', t => {
    install(t);
    const skill = new Pi.SkillInvocationMessageComponent({ name: 'review', location: '/skills/review', content: 'Review it.' } as never);
    const lines = chat(user('one'), says('a'), new Tui.Spacer(1), skill, user('run the review'), says('b')).render(W);
    const rule = theme.fg('borderMuted', '─'.repeat(W));
    const rules = lines.flatMap((line, i) => line === rule ? [i] : []);
    assert.equal(rules.length, 1, 'one rule, before the skill');
    assert.ok(rules[0]! > indexOf(lines, 'a') && rules[0]! < indexOf(lines, '[skill]'));
  });

  test('the chat container keeps its own children', t => {
    install(t);
    const children = [user('go'), read('a.ts'), read('b.ts')];
    const transcript = chat(...children);
    const before = transcript.children;
    transcript.render(W);
    transcript.handleMouse(click(4));
    transcript.render(W);
    assert.equal(transcript.children, before);
    assert.deepEqual(transcript.children, children);
  });

  test('dispose restores native rendering byte for byte', () => {
    const transcript = chat(user('go'), thinking(), read('a.ts'), says('ok'), new Tui.Spacer(1), user('again'));
    const native = [...transcript.render(W)];
    const mode = Pi.InteractiveMode.prototype;
    const modeDescriptor = Object.getOwnPropertyDescriptor(mode, 'setToolsExpanded');
    const render = Tui.Container.prototype.render;
    const dispose = installProjection(host())!;
    adopt(transcript);
    assert.equal(Tui.Container.prototype.render, render, 'Container.prototype is never patched');
    assert.ok(Object.hasOwn(transcript, 'render'), 'only the chat instance is');
    assert.notDeepEqual([...transcript.render(W)], native);
    assert.notEqual(Object.getOwnPropertyDescriptor(mode, 'setToolsExpanded')!.value, modeDescriptor!.value);
    dispose();
    assert.ok(!Object.hasOwn(transcript, 'render'), 'the chat instance is restored');
    assert.deepEqual([...transcript.render(W)], native);
    assert.deepEqual(Object.getOwnPropertyDescriptor(mode, 'setToolsExpanded'), modeDescriptor, 'setToolsExpanded restored exactly');
  });

  test('a disposed install left under another wrapper only calls Pi\'s setToolsExpanded', () => {
    const transcript = chat(user('go'), read('a.ts'));
    const { mode } = interactive(transcript);
    let stale = false;
    const proto = Pi.InteractiveMode.prototype as unknown as { setToolsExpanded(expanded: boolean): void };
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'setToolsExpanded')!;
    const dispose = installProjection(host({ toolsExpanded: () => { if (stale) throw new Error('ctx is stale'); return false; } }))!;
    const ours = proto.setToolsExpanded;
    proto.setToolsExpanded = function (this: never, expanded: boolean) { ours.call(this, expanded); }; // another extension
    try {
      dispose();
      stale = true;
      proto.setToolsExpanded.call(mode, true);
      assert.equal(mode.toolOutputExpanded, true, 'Pi expanded its tools');
    } finally {
      Object.defineProperty(proto, 'setToolsExpanded', descriptor);
      dispose();
    }
  });

  test('the guard steps aside when a private member Pi uses is renamed or missing', () => {
    class Renamed extends Pi.AssistantMessageComponent {
      constructor(...args: ConstructorParameters<typeof Pi.AssistantMessageComponent>) {
        super(...args);
        const self = this as unknown as Record<string, unknown>;
        self.blocks = self.contentContainer;
        delete self.contentContainer;
      }
    }
    class NoExpand extends Pi.InteractiveMode {}
    Object.defineProperty(NoExpand.prototype, 'setToolsExpanded', { value: undefined });
    const transcript = chat(user('go'), thinking(), read('a.ts'), says('ok'));
    const native = [...transcript.render(W)];
    const render = Tui.Container.prototype.render;
    const setToolsExpanded = Object.getOwnPropertyDescriptor(Pi.InteractiveMode.prototype, 'setToolsExpanded')!.value;
    const renamed = { ...Pi, AssistantMessageComponent: Renamed };
    for (const pi of [renamed, { ...Pi, InteractiveMode: NoExpand }]) {
      const h = host({ pi: pi as never });
      assert.equal(installProjection(h), undefined);
      assert.equal(Tui.Container.prototype.render, render, 'nothing installed');
      assert.deepEqual([...transcript.render(W)], native);
      assert.equal(Object.getOwnPropertyDescriptor(Pi.InteractiveMode.prototype, 'setToolsExpanded')!.value, setToolsExpanded, 'nothing installed');
      assert.deepEqual(h.notices, [`Pi's ${pi === renamed ? 'AssistantMessageComponent.contentContainer' : 'InteractiveMode.setToolsExpanded'} differs; Pi renders natively`]);
    }
  });

  test('the guard steps aside when Pi\'s mode has no chatContainer', () => {
    const proto = Pi.InteractiveMode.prototype as unknown as { setToolsExpanded(expanded: boolean): void };
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'setToolsExpanded');
    const transcript = new Tui.Container();
    const h = host({ setToolsExpanded: value => proto.setToolsExpanded.call({ toolOutputExpanded: value, chatPane: transcript }, value) });
    assert.equal(installProjection(h), undefined);
    assert.deepEqual(h.notices, ["Pi's InteractiveMode.chatContainer differs; Pi renders natively"]);
    assert.deepEqual(Object.getOwnPropertyDescriptor(proto, 'setToolsExpanded'), descriptor, 'nothing installed');
    assert.ok(!Object.hasOwn(transcript, 'render'));
  });

  test('only one copy installs at a time', t => {
    install(t);
    const h = host();
    assert.equal(installProjection(h), undefined);
    assert.equal(h.notices.length, 1);
  });

  test('a projection error falls back to native rendering', () => {
    const transcript = chat(user('go'), read('a.ts'));
    const native = [...transcript.render(W)];
    const original = Tui.Container.prototype.render;
    let broken = false;
    const h = host({ theme: () => { if (broken) throw new Error('theme gone'); return theme; } });
    installProjection(h);
    adopt(transcript);
    broken = true;
    assert.deepEqual([...transcript.render(W)], native);
    assert.equal(Tui.Container.prototype.render, original);
    assert.ok(!Object.hasOwn(transcript, 'render'), 'uninstalled');
    assert.equal(h.notices.length, 1);
    assert.match(h.notices[0]!, /projection failed/);
  });
});

test('durations use Pi\'s format', () => {
  assert.equal(formatDuration(120), '0.1s');
  assert.equal(formatDuration(90_000), '1m 30s');
  assert.equal(formatDuration(3_723_000), '1h 2m 3s');
});
