import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as DistPi from '@earendil-works/pi-coding-agent';
import * as DistTui from '@earendil-works/pi-tui';
import type { Component, Container, TuiMouseEvent } from '@earendil-works/pi-tui';
import { installProjection, type Host } from '../src/projection.ts';

type PiModule = typeof DistPi;
type TuiModule = typeof DistTui;
export type Build = { name: string; Pi: PiModule; Tui: TuiModule };

// Pi ships twice: `dist` for SDK users, and a minified bundle the `pi` CLI runs. The CLI hands
// extensions the bundle's own modules, so both are tested.
async function bundled(): Promise<Build> {
  const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  const chunks = join(dist, 'bundle/chunks');
  const file = readdirSync(chunks).find(name => name.startsWith('virtual-modules-'))!;
  const { VIRTUAL_MODULES } = await import(pathToFileURL(join(chunks, file)).href) as { VIRTUAL_MODULES: Record<string, unknown> };
  return { name: 'bundled CLI', Pi: VIRTUAL_MODULES['@earendil-works/pi-coding-agent'] as PiModule, Tui: VIRTUAL_MODULES['@earendil-works/pi-tui'] as TuiModule };
}

export const builds: Build[] = [{ name: 'dist', Pi: DistPi, Tui: DistTui }, await bundled()];

DistPi.initTheme('dark');
export const theme = (globalThis as Record<symbol, DistPi.Theme>)[Symbol.for('@earendil-works/pi-coding-agent:theme')]!;

const ui = { requestRender() {} } as never;
const cwd = '/work';
type Outcome = { durationMs?: number; isError?: boolean; output?: string } | 'running';

export function fixtures({ Pi, Tui }: Build) {
  const assistant = (content: unknown[], stopReason: string) =>
    new Pi.AssistantMessageComponent({ role: 'assistant', content, stopReason } as never, true);

  const tool = (name: string, args: Record<string, unknown>, definition: unknown, outcome: Outcome) => {
    const component = new Pi.ToolExecutionComponent(name, `${name}-${Math.random()}`, args, {}, definition as never, ui, cwd);
    component.markExecutionStarted();
    component.setArgsComplete();
    if (outcome !== 'running') {
      component.updateResult({
        content: [{ type: 'text', text: outcome.output ?? 'ok' }],
        isError: outcome.isError ?? false,
        durationMs: outcome.durationMs,
      } as never);
    }
    return component;
  };

  const host = (overrides: Partial<Host> = {}): Host & { notices: string[] } => {
    const notices: string[] = [];
    return { pi: Pi, tui: Tui, theme: () => theme, toolsExpanded: () => false, notify: message => notices.push(message), ...overrides, notices };
  };

  return {
    Pi,
    Tui,
    host,
    assistant,
    user: (text: string) => new Pi.UserMessageComponent(text),
    thinking: (text = 'Find where uploads are sent.') =>
      assistant([{ type: 'thinking', thinking: text }, { type: 'toolCall', id: 'x', name: 'read', arguments: {} }], 'toolUse'),
    says: (text: string, withThinking = false) =>
      assistant(withThinking ? [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text }] : [{ type: 'text', text }], 'stop'),
    read: (path: string, outcome: Outcome = { durationMs: 120 }) => tool('read', { path }, Pi.createReadToolDefinition(cwd), outcome),
    bash: (command: string, outcome: Outcome = { durationMs: 210 }) => tool('bash', { command }, Pi.createBashToolDefinition(cwd), outcome),
    chat(...children: Component[]): Container {
      const container = new Tui.Container();
      container.children = children;
      return container;
    },
    /** Install for the duration of one test. */
    install(t: { after(fn: () => void): void }, options: Partial<Host> = {}) {
      const h = host(options);
      const dispose = installProjection(h);
      t.after(() => dispose?.());
      return { dispose, notices: h.notices };
    },
    plain: (line: string) => Tui.stripTerminalSequences(line),
    /** First line Pi draws for a tool's call header, exactly as its renderer produced it. */
    nativeHeader(component: Component, width: number): string {
      const box = (component as unknown as { contentBox: Container }).contentBox;
      const line = box.children[0]!.render(width - 2).find(candidate => candidate.trim() !== '')!;
      return line.replace(/ +$/, '');
    },
  };
}

export function click(y: number, x = 3, width = 80): TuiMouseEvent {
  return { type: 'click', button: 'left', x, y, screenX: x, screenY: y, width, height: 10_000, shift: false, alt: false, ctrl: false };
}
