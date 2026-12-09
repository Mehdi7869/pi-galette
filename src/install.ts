import type { Container } from '@earendil-works/pi-tui';
import { type Host, patchChatRender, patchToolsExpanded, shapeMismatch } from './pi-private.ts';
import { Projection } from './project.ts';
import { OpenState } from './view.ts';

export type { Host } from './pi-private.ts';

const EXPORTS = {
  pi: ['InteractiveMode', 'ToolExecutionComponent', 'AssistantMessageComponent', 'UserMessageComponent', 'SkillInvocationMessageComponent'],
  tui: ['Container', 'Spacer', 'MouseRegion', 'visibleWidth', 'truncateToWidth', 'stripTerminalSequences'],
} as const;

/** Why pi-galette can't install on this Pi, or undefined. */
function guard(host: Host): string | undefined {
  const missing = [...EXPORTS.pi.filter(name => typeof host.pi[name] !== 'function'), ...EXPORTS.tui.filter(name => typeof host.tui[name] !== 'function')];
  if (missing.length) return `Pi's exports differ (${missing.join(', ')}); Pi renders natively`;
  const mismatch = shapeMismatch(host);
  return mismatch ? `Pi's ${mismatch} differs; Pi renders natively` : undefined;
}

/**
 * One install: shape checks, then two patches. setToolsExpanded opens or folds every run and hands
 * over Pi's chat container, whose render alone is projected. The install ends with a no-op
 * setToolsExpanded call, the shape check of chatContainer: without a Container there, it uninstalls.
 * Any error while projecting uninstalls and renders natively. Returns dispose, or undefined when
 * nothing is installed.
 */
export function installProjection(host: Host): (() => void) | undefined {
  const problem = guard(host);
  if (problem) return void host.notify(problem);
  const state = new OpenState(host.toolsExpanded());
  const projection = new Projection(host, state);
  const original = host.tui.Container.prototype.render;
  let active = true;

  function render(this: Container, width: number): ReturnType<Container['render']> {
    if (!active || this !== chat.current) return original.call(this, width);
    const source = this.children;
    try {
      this.children = projection.project(source, width);
      return original.call(this, width);
    } catch (error) {
      dispose();
      host.notify(`projection failed (${String(error)}); Pi renders natively`);
      this.children = source;
      return original.call(this, width);
    } finally {
      this.children = source;
    }
  }

  const chat = new ChatSlot(host, render);

  // Pi's state before and after its own call, read through ctx.ui.getToolsExpanded.
  const restore = patchToolsExpanded(host, (call, container) => {
    chat.adopt(container);
    const before = host.toolsExpanded();
    call();
    const after = host.toolsExpanded();
    if (active && after !== before) state.onToolsExpanded(after);
  });
  if (!restore) return void host.notify('another copy is already active');

  function dispose(): void {
    active = false;
    chat.release();
    restore!();
  }
  return handshake(host, dispose, chat);
}

/** Pi's main chat container, the only one projected, with its render patch. Lives as long as one install. */
class ChatSlot {
  current: Container | undefined;
  private releaseRender: (() => void) | undefined;
  private readonly host: Host;
  private readonly render: Container['render'];

  constructor(host: Host, render: Container['render']) {
    this.host = host;
    this.render = render;
  }

  adopt(container: unknown): void {
    if (container === this.current || !(container instanceof this.host.tui.Container)) return;
    this.release();
    this.releaseRender = patchChatRender(container, this.render);
    this.current = this.releaseRender ? container : undefined;
  }

  release(): void {
    this.releaseRender?.();
    this.releaseRender = undefined;
    this.current = undefined;
  }
}

/** The shape check of chatContainer: a no-op setToolsExpanded call for Pi, which hands it over. */
function handshake(host: Host, dispose: () => void, chat: ChatSlot): (() => void) | undefined {
  host.setToolsExpanded(host.toolsExpanded());
  if (chat.current) return dispose;
  dispose();
  return void host.notify("Pi's InteractiveMode.chatContainer differs; Pi renders natively");
}
