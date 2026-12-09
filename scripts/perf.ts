// Report only, never fails: the steady-frame cost of a long chat, native Pi vs pi-galette, folded
// and open (Ctrl+O), on the bundled build. Each figure is the median of 15 batches of 10 frames.
// Run: node scripts/perf.ts [mixed|think|edit ...]
import { installProjection } from '../src/install.ts';
import { builds, fixtures } from '../test/fixtures.ts';

const build = builds.find(b => b.name === 'bundled CLI')!;
const f = fixtures(build);
const paragraphs = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} with some words to wrap across the line, and more words here.`).join('\n\n');

const scenarios: Record<string, () => unknown[]> = {
  // 100 exchanges: 600 tools and 300 agent texts.
  mixed: () => Array.from({ length: 100 }, (_, i) => [
    f.user(`question ${i}`),
    ...Array.from({ length: 6 }, (_, j) => j % 3 ? f.read(`src/f${i}_${j}.ts`) : f.bash('ls -la')),
    f.says(`Answer ${i}, part one.`), f.says(`Answer ${i}, part two.`), f.says(`Answer ${i}, part three.`),
  ]).flat(),
  // 300 exchanges: thinking, a read, and an answer of thinking and 30 paragraphs (B24).
  think: () => Array.from({ length: 300 }, (_, i) => [f.user(`q${i}`), f.thinking(), f.read('a.ts'), f.says(paragraphs, true)]).flat(),
  // 300 exchanges, 1200 tools, half of them edits (B26).
  edit: () => Array.from({ length: 300 }, (_, i) => [
    f.user(`q${i}`), f.thinking(),
    ...Array.from({ length: 4 }, (_, j) => j % 2 ? f.edit(`src/${i}_${j}.ts`) : f.read(`src/${i}_${j}.ts`)),
    f.says('done', true),
  ]).flat(),
};

type Mode = { toolOutputExpanded: boolean; setToolsExpanded?: never };
const setToolsExpanded = (mode: Mode, value: boolean) =>
  (build.Pi.InteractiveMode.prototype as unknown as { setToolsExpanded(value: boolean): void }).setToolsExpanded.call(mode, value);

function measure(name: string) {
  const chat = new build.Tui.Container();
  chat.children = scenarios[name]!() as never;
  const frame = () => {
    chat.render(120);
    const batches = Array.from({ length: 15 }, () => {
      const start = performance.now();
      for (let k = 0; k < 10; k++) chat.render(120);
      return (performance.now() - start) / 10;
    });
    return batches.sort((a, b) => a - b)[7]!;
  };
  const mode = { toolOutputExpanded: false, chatContainer: chat, loadedResourcesContainer: { children: [] }, pendingMessagesContainer: { children: [] }, showStatus() {} };
  const native = { folded: frame(), open: 0 };
  setToolsExpanded(mode as never, true);
  native.open = frame();
  setToolsExpanded(mode as never, false);
  const host = f.host({ toolsExpanded: () => mode.toolOutputExpanded });
  const dispose = installProjection(host)!;
  f.adopt(chat);
  const galette = { folded: frame(), open: 0 };
  setToolsExpanded(mode as never, true);
  galette.open = frame();
  setToolsExpanded(mode as never, false);
  dispose();
  for (const key of ['folded', 'open'] as const) {
    console.log(`${name.padEnd(5)} ${key.padEnd(6)} native ${native[key].toFixed(2)} ms, pi-galette ${galette[key].toFixed(2)} ms (${(galette[key] / native[key]).toFixed(1)}x)`);
  }
  if (host.notices.length) console.log(`${name}: ${host.notices.join('; ')}`);
}

const names = process.argv.slice(2);
for (const name of names.length ? names : Object.keys(scenarios)) measure(name);
