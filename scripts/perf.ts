// Report only, never fails: a full chat render with 600 tools and 300 agent texts, native vs projected,
// on the bundled build. Run: node scripts/perf.ts
import { installProjection } from '../src/install.ts';
import { builds, fixtures } from '../test/fixtures.ts';

const build = builds.find(b => b.name === 'bundled CLI')!;
const f = fixtures(build);
const children = [];
for (let i = 0; i < 100; i++) {
  children.push(f.user(`question ${i}`));
  for (let j = 0; j < 6; j++) children.push(j % 3 ? f.read(`src/f${i}_${j}.ts`) : f.bash('ls -la'));
  children.push(f.says(`Answer ${i}, part one.`), f.says(`Answer ${i}, part two.`), f.says(`Answer ${i}, part three.`));
}
const chat = new build.Tui.Container();
chat.children = children;
const frame = (width: number, n = 30) => {
  chat.render(width);
  const start = performance.now();
  for (let k = 0; k < n; k++) chat.render(width);
  return (performance.now() - start) / n;
};
const resize = () => {
  const start = performance.now();
  for (let k = 0; k < 10; k++) chat.render(100 + (k % 2) * 20);
  return (performance.now() - start) / 10;
};
const native = { frame: frame(120), resize: resize() };
const dispose = installProjection(f.host())!;
f.adopt(chat);
const projected = { frame: frame(120), resize: resize() };
dispose();
for (const key of ['frame', 'resize'] as const) console.log(`${key}: native ${native[key].toFixed(2)} ms, projected ${projected[key].toFixed(2)} ms (${(projected[key] / native[key]).toFixed(2)}x)`);
