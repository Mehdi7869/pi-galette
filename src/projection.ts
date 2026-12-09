import { createHash } from 'node:crypto';
import type * as Pi from '@earendil-works/pi-coding-agent';
import type * as Tui from '@earendil-works/pi-tui';
import type { Component, Container, TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui';

/**
 * Two guarded patches: the chat container's render, where consecutive step components are
 * presented through a run and the container's own children are restored afterwards, and
 * InteractiveMode's setToolsExpanded, which opens or folds every run.
 */

type Theme = Pi.Theme;

export type Host = {
  pi: Pick<typeof Pi, 'ToolExecutionComponent' | 'AssistantMessageComponent' | 'UserMessageComponent' | 'SkillInvocationMessageComponent' | 'InteractiveMode'>;
  tui: Pick<typeof Tui, 'Container' | 'Spacer' | 'visibleWidth' | 'truncateToWidth' | 'stripTerminalSequences'>;
  theme: () => Theme;
  /** Pi's expand-tools state (Ctrl+O), read once at install. */
  toolsExpanded: () => boolean;
  notify: (message: string) => void;
};

// Private Pi 1.8.0 state read by the projection. The guard below pins the code that shapes it.
type ToolState = {
  isPartial: boolean;
  result?: { isError?: boolean; durationMs?: number };
  toolDefinition?: { renderShell?: 'default' | 'self' };
  contentBox: Container;
  selfRenderContainer: Container;
  contentText: { text: string };
};
type AssistantState = {
  hideThinkingBlock: boolean;
  contentContainer: Container;
  lastMessage?: {
    content: Array<{ type: string; text?: string }>;
    stopReason?: string;
  };
};

// sha256 of the Pi 1.8.0 methods the projection depends on, in `dependencies()` order.
export const KNOWN_SIGNATURES = new Set([
  [
    'f7a85113ad48084d674354c5b23375cb6f268a1359aac5e095aa67985e3d5868',
    '8c793e064910757b385d3d5b2251ea8b2cc9652917e2d2fc862ed121849a4432',
    '70ff16e7e5985b4f0e7f7481e082430bd09e491f3aff90d194236c21a8ecc649',
    '8574673e7c3420175838e00bffa63865073722d0310153850a47c2d007ebc920',
    '569f936dbb06a10f27cc4f8ca79a20e1f02d35cfc1af3ef46575d8324654797a',
    '459e35194d5d6a0c57f2014f286adf578e3c846b63472bf3b2f394c89d8817fb',
    'e8f44ff247c4643aac2b92c0c75cec5d95eaec7593925821bedd28a527511525',
  ].join(':'), // Pi 1.8.0 (dist)
  [
    '74e886d040f347cec37d163695cfb7d087c1e8bc3a5a36f2246b9191f66bb83f',
    '2240e3f3a011a1c033596bfbbae78a0ef08aa6579e6071cf84778a85078858c3',
    '305da4605e07f97454530fd8eafdd22544e60cee63f2f94ba4fa64528823ea3f',
    '6e6127c6fbe81dc818a1858dec595a761df5544a6fa80723b7120a96ed1ac578',
    'c3e31d850eea73c065af849aa09137013b94437d66cc4ac85e687063379199e4',
    '1360563a5ebd3ce35aa4c13b83ede21eb80b8ce0bde448e31e22c55824223a2c',
    '90657218f5fe0c5f73c81b5925d3f5690b4084dcb25439614b71ae822a8db6ed',
  ].join(':'), // Pi 1.8.0 (bundled CLI)
]);

type ModeProto = { setToolsExpanded(expanded: boolean): void; toolOutputExpanded: boolean; chatContainer: Container };

function dependencies(host: Host): unknown[] {
  const { ToolExecutionComponent, AssistantMessageComponent, InteractiveMode } = host.pi;
  return [
    host.tui.Container.prototype.render,
    host.tui.Container.prototype.handleMouse,
    ToolExecutionComponent.prototype.render,
    // pi-private: read:method-source-hashes
    (ToolExecutionComponent.prototype as unknown as { updateDisplay: unknown }).updateDisplay,
    AssistantMessageComponent.prototype.render,
    AssistantMessageComponent.prototype.updateContent,
    // pi-private: read:method-source-hashes
    (InteractiveMode?.prototype as unknown as ModeProto | undefined)?.setToolsExpanded,
  ];
}

export function signature(host: Host): string | undefined {
  const methods = dependencies(host);
  if (methods.some(method => typeof method !== 'function')) return undefined;
  return methods.map(method => createHash('sha256').update(Function.prototype.toString.call(method)).digest('hex')).join(':');
}

const ownerKey = Symbol.for('pi-galette/owner');
// Wider than any row, so Pi's header renders on one line before it is cut to the row.
const ONE_LINE = 1000;

/** Install the projection. Returns a dispose function, or undefined when Pi's shapes differ. */
export function installProjection(host: Host): (() => void) | undefined {
  const { ToolExecutionComponent, AssistantMessageComponent, UserMessageComponent, SkillInvocationMessageComponent, InteractiveMode } = host.pi;
  const { Container, Spacer, visibleWidth, truncateToWidth, stripTerminalSequences } = host.tui;
  if ([InteractiveMode, ToolExecutionComponent, AssistantMessageComponent, UserMessageComponent, SkillInvocationMessageComponent, Container, Spacer, visibleWidth, truncateToWidth, stripTerminalSequences].some(value => typeof value !== 'function')) {
    host.notify('Pi exports differ from 1.8.0; Pi renders natively');
    return undefined;
  }
  const proto = Container.prototype as Container & { [ownerKey]?: unknown };
  // pi-private: patch:chat.render
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'render');
  // pi-private: patch:InteractiveMode.setToolsExpanded
  const modeProto = InteractiveMode.prototype as unknown as ModeProto;
  // pi-private: patch:InteractiveMode.setToolsExpanded
  const modeDescriptor = Object.getOwnPropertyDescriptor(modeProto, 'setToolsExpanded');
  const sig = signature(host);
  if (proto[ownerKey] || !descriptor?.writable || !modeDescriptor?.writable || !sig || !KNOWN_SIGNATURES.has(sig)) {
    host.notify(proto[ownerKey] ? 'another copy is already active' : 'Pi internals differ from 1.8.0; Pi renders natively');
    return undefined;
  }

  const originalRender = proto.render;
  const originalMouse = proto.handleMouse;
  const originalSetToolsExpanded = modeProto.setToolsExpanded;
  let active = true;
  // A run is open when Pi's tools are expanded, unless the mouse flipped one of its members.
  // Every setToolsExpanded call that changes Pi's state (Ctrl+O, ctx.ui.setToolsExpanded) sets
  // `expanded` and clears the flips, so the key opens or folds every run. Both live as long as
  // this install: a new session, /reload and dispose all start fresh.
  let expanded = host.toolsExpanded();
  let flipped = new WeakSet<Component>();
  // Pi's main chat container, the only one projected. The extension makes a no-op
  // setToolsExpanded call at install so Pi's mode hands it over; it lives as long as this install.
  let chat: Container | undefined;
  // Pi's own setToolsExpanded writes `toolOutputExpanded` (pinned by the guard), so reading it
  // here can't throw around Pi's call. A disposed install left in another wrapper's chain only calls Pi.
  function setToolsExpanded(this: ModeProto, value: boolean): void {
    if (!active) return originalSetToolsExpanded.call(this, value);
    // pi-private: read:InteractiveMode.chatContainer, read:InteractiveMode.toolOutputExpanded
    chat = this.chatContainer;
    const before = this.toolOutputExpanded;
    originalSetToolsExpanded.call(this, value);
    if (!active || this.toolOutputExpanded === before) return;
    expanded = this.toolOutputExpanded;
    flipped = new WeakSet();
  }
  const runs = new WeakMap<Component, RunView>();
  const rules = new WeakMap<Component, Component>();

  const isUser = (child: Component | undefined) => child instanceof UserMessageComponent || child instanceof SkillInvocationMessageComponent;

  /** An assistant component that shows nothing but folded thinking. */
  function isThinkingStep(child: Component): boolean {
    if (!(child instanceof AssistantMessageComponent)) return false;
    // pi-private: read:AssistantMessageComponent.hideThinkingBlock, read:AssistantMessageComponent.lastMessage
    const state = child as unknown as AssistantState;
    const message = state.lastMessage;
    if (!state.hideThinkingBlock || !message) return false;
    if (message.content.some(block => block.type === 'text' && block.text?.trim())) return false;
    if (message.stopReason === 'length') return false;
    const hasToolCalls = message.content.some(block => block.type === 'toolCall');
    return hasToolCalls || (message.stopReason !== 'aborted' && message.stopReason !== 'error');
  }

  /** First line Pi draws with visible text, without the plain padding spaces around it. */
  function firstLine(lines: readonly string[], unfill = (line: string) => line): string {
    const line = lines.find(candidate => stripTerminalSequences(candidate).trim() !== '') ?? '';
    return unfill(line).replace(/^ +/, '').replace(/ +$/, '');
  }

  /** Pi's call header on one line: rendered wide enough not to wrap, and cut to the row later. */
  function toolTitle(tool: Component): string {
    // pi-private: read:ToolExecutionComponent.toolDefinition, read:ToolExecutionComponent.contentText, read:ToolExecutionComponent.selfRenderContainer, read:ToolExecutionComponent.contentBox
    const state = tool as unknown as ToolState;
    if (!state.toolDefinition) return state.contentText.text.split('\n')[0] ?? '';
    if (state.toolDefinition.renderShell === 'self') {
      // The tool draws its own box: keep the text and its colors, drop the box's fill.
      const header = state.selfRenderContainer.children[0];
      return header ? firstLine(header.render(ONE_LINE), line => line.replace(/^\x1b\[[\d;]*m/, '').replace(/\x1b\[49m$/, '')) : '';
    }
    const header = state.contentBox.children[0];
    return header ? firstLine(header.render(ONE_LINE)) : '';
  }

  function thinkingTitle(assistant: Component, width: number): string {
    // pi-private: read:AssistantMessageComponent.contentContainer
    const region = (assistant as unknown as AssistantState).contentContainer.children.find(child => !(child instanceof Spacer));
    return region ? firstLine(region.render(width)) : '';
  }

  type Step = { status: 'done' | 'failed' | 'running' | 'thinking'; title: string; meta?: string };

  function stepOf(child: Component, width: number): Step {
    if (child instanceof AssistantMessageComponent) return { status: 'thinking', title: thinkingTitle(child, width) };
    // pi-private: read:ToolExecutionComponent.isPartial, read:ToolExecutionComponent.result
    const state = child as unknown as ToolState;
    const title = toolTitle(child);
    if (state.isPartial) return { status: 'running', title };
    // Pi's row shows a failure, e.g. a nested Codemode call it draws as a red ✗.
    const failure = host.theme().fg('error', '✗');
    if (state.result?.isError || child.render(width).some(line => line.includes(failure))) return { status: 'failed', title, meta: 'failed' };
    const ms = state.result?.durationMs;
    return { status: 'done', title, meta: ms === undefined ? undefined : formatDuration(ms) };
  }

  class RunView implements Component {
    members: Component[] = [];
    // Pi's own components, rendered inside the frame. Never added to the chat container.
    private readonly inner = new Container();
    private innerHeight = 0;

    isOpen(): boolean {
      return this.members.some(member => flipped.has(member)) !== expanded;
    }

    setOpen(value: boolean): void {
      for (const member of this.members) {
        if (value !== expanded) flipped.add(member);
        else flipped.delete(member);
      }
    }

    render(width: number): readonly string[] {
      const theme = host.theme();
      const innerWidth = Math.max(1, width - 2);
      const steps = this.members.filter(member => member.render(innerWidth).length > 0).map(member => stepOf(member, innerWidth));
      if (this.isOpen()) {
        this.setOpen(true);
        this.inner.children = this.members;
        const lines = originalRender.call(this.inner, innerWidth);
        this.innerHeight = lines.length;
        const color = steps.some(step => step.status === 'failed') ? 'error' : 'borderMuted';
        const edge = (text: string) => theme.fg(color, text);
        const rule = '─'.repeat(Math.max(0, width - 5));
        return [
          '',
          edge('╭─') + theme.fg('dim', '▾') + edge(`${rule}─╮`),
          ...lines.map(line => edge('│') + line + ' '.repeat(Math.max(0, innerWidth - visibleWidth(line))) + edge('│')),
          edge(`╰${'─'.repeat(innerWidth)}╯`),
        ];
      }
      return ['', ...steps.map((step, index) => this.row(theme, step, index === 0, width))];
    }

    private row(theme: Theme, step: Step, first: boolean, width: number): string {
      const glyph = { done: theme.fg('success', '✓'), failed: theme.fg('error', '✗'), running: theme.fg('dim', '…'), thinking: theme.fg('dim', '∴') }[step.status];
      const prefix = ` ${first ? theme.fg('dim', '▸') : ' '} ${glyph} `;
      const metaWidth = step.meta ? visibleWidth(step.meta) + 2 : 0;
      const room = Math.max(1, width - 5 - metaWidth - 1);
      const title = visibleWidth(step.title) > room ? truncateToWidth(step.title, room, '…') : step.title;
      const gap = ' '.repeat(Math.max(2, width - 5 - visibleWidth(title) - visibleWidth(step.meta ?? '') - 1));
      const row = step.meta ? prefix + title + gap + theme.fg(step.status === 'failed' ? 'error' : 'dim', step.meta) : prefix + title;
      return visibleWidth(row) > width ? truncateToWidth(row, width, '') : row;
    }

    handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
      if (event.y < 1) return undefined;
      const click = event.type === 'click' && event.button === 'left';
      if (!this.isOpen()) {
        if (!click) return undefined;
        this.setOpen(true);
        return { handled: true };
      }
      if (event.y === 1) {
        if (!click) return undefined;
        this.setOpen(false);
        return { handled: true };
      }
      const y = event.y - 2;
      if (y >= this.innerHeight || event.x < 1 || event.x > event.width - 2) return undefined;
      return originalMouse.call(this.inner, { ...event, x: event.x - 1, y, width: Math.max(1, event.width - 2), height: this.innerHeight });
    }

    invalidate(): void {
      for (const member of this.members) member.invalidate();
    }
  }

  function ruleFor(user: Component): Component {
    let rule = rules.get(user);
    if (!rule) {
      rule = {
        render: width => ['', host.theme().fg('borderMuted', '─'.repeat(width))],
        invalidate() {},
      };
      rules.set(user, rule);
    }
    return rule;
  }

  function project(source: readonly Component[], width: number): Component[] {
    const projected: Component[] = [];
    const innerWidth = Math.max(1, width - 2);
    let pending: Component[] = [];
    let hasStep = false;
    let seenUser = false;
    const flush = () => {
      if (hasStep) {
        let run = runs.get(pending[0]!);
        if (!run) {
          run = new RunView();
          runs.set(pending[0]!, run);
        }
        run.members = pending;
        projected.push(run);
      } else {
        projected.push(...pending);
      }
      pending = [];
      hasStep = false;
    };
    for (const child of source) {
      const step = child instanceof ToolExecutionComponent || isThinkingStep(child);
      // Components that draw nothing never end a run, e.g. a tool-call-only assistant message.
      const empty = !step && (child instanceof AssistantMessageComponent) && child.render(innerWidth).length === 0;
      if (step || empty) {
        pending.push(child);
        if (step && child.render(innerWidth).length > 0) hasStep = true;
        continue;
      }
      flush();
      if (isUser(child)) {
        const previous = [...projected].reverse().find(item => !(item instanceof Spacer));
        const afterSkill = child instanceof UserMessageComponent && previous instanceof SkillInvocationMessageComponent;
        if (seenUser && !afterSkill) {
          const at = projected.at(-1) instanceof Spacer ? projected.length - 1 : projected.length;
          projected.splice(at, 0, ruleFor(child));
        }
        seenUser = true;
      }
      projected.push(child);
    }
    flush();
    return projected;
  }

  function render(this: Container, width: number): ReturnType<Container['render']> {
    if (!active || this !== chat) return originalRender.call(this, width);
    const source = this.children;
    try {
      this.children = project(source, width);
      return originalRender.call(this, width);
    } catch (error) {
      dispose();
      host.notify(`projection failed (${String(error)}); Pi renders natively`);
      this.children = source;
      return originalRender.call(this, width);
    } finally {
      this.children = source;
    }
  }

  function dispose(): void {
    active = false;
    // pi-private: patch:chat.render
    if (proto.render === render) Object.defineProperty(proto, 'render', descriptor!);
    // pi-private: patch:InteractiveMode.setToolsExpanded
    if (modeProto.setToolsExpanded === setToolsExpanded) Object.defineProperty(modeProto, 'setToolsExpanded', modeDescriptor!);
    if (proto[ownerKey] === dispose) delete proto[ownerKey];
  }

  // pi-private: patch:chat.render
  Object.defineProperty(proto, ownerKey, { value: dispose, configurable: true });
  proto.render = render;
  modeProto.setToolsExpanded = setToolsExpanded;
  return dispose;
}

/** Pi's duration format: `4.2s` below a minute, then `1m 30s` and `2h 3m 4s`. */
export function formatDuration(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m ${total % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m ${total % 60}s`;
}
