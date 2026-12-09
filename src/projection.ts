import type * as Pi from '@earendil-works/pi-coding-agent';
import type * as Tui from '@earendil-works/pi-tui';
import type { Component, Container, TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui';
import { HEADER_LINE_WIDTH, type Header, renderCapturing } from './headers.ts';

/**
 * Two guarded patches: the chat container's render, where consecutive step components are
 * presented through a run and the container's own children are restored afterwards, and
 * InteractiveMode's setToolsExpanded, which opens or folds every run.
 */

type Theme = Pi.Theme;

export type Host = {
  pi: Pick<typeof Pi, 'ToolExecutionComponent' | 'AssistantMessageComponent' | 'UserMessageComponent' | 'SkillInvocationMessageComponent' | 'InteractiveMode'>;
  tui: Pick<typeof Tui, 'Container' | 'Spacer' | 'MouseRegion' | 'visibleWidth' | 'truncateToWidth' | 'stripTerminalSequences'>;
  theme: () => Theme;
  /** Pi's expand-tools state (Ctrl+O), read once at install. */
  toolsExpanded: () => boolean;
  notify: (message: string) => void;
};

// Private Pi state read by the projection. shapeMismatch checks it before install.
type ModeProto = { setToolsExpanded(expanded: boolean): void; chatContainer: Container };
type AssistantState = { hideThinkingBlock: boolean; contentContainer: Container };

const ownerKey = Symbol.for('pi-galette/owner');

/**
 * Shape checks: every private Pi member the projection uses exists with the type it expects.
 * Returns what differs, or undefined. Instance fields are checked on a fresh component.
 */
export function shapeMismatch(host: Host): string | undefined {
  const { AssistantMessageComponent, InteractiveMode } = host.pi;
  const { Container, MouseRegion } = host.tui;
  // pi-private: patch:InteractiveMode.setToolsExpanded
  const mode = Object.getOwnPropertyDescriptor(InteractiveMode.prototype, 'setToolsExpanded');
  if (typeof mode?.value !== 'function' || !mode.writable) return 'InteractiveMode.setToolsExpanded';
  if (typeof Container.prototype.render !== 'function') return 'Container.render';
  const thinking = new AssistantMessageComponent({ role: 'assistant', content: [{ type: 'thinking', thinking: 'x' }], stopReason: 'stop' } as never, true);
  // pi-private: read:AssistantMessageComponent.hideThinkingBlock, read:AssistantMessageComponent.contentContainer
  const state = thinking as unknown as Partial<AssistantState>;
  if (typeof state.hideThinkingBlock !== 'boolean') return 'AssistantMessageComponent.hideThinkingBlock';
  const children = state.contentContainer instanceof Container ? state.contentContainer.children : undefined;
  if (!Array.isArray(children) || !children.some(child => child instanceof MouseRegion)) return 'AssistantMessageComponent.contentContainer';
  return undefined;
}

/** Install the projection. Returns a dispose function, or undefined when Pi's shapes differ. */
export function installProjection(host: Host): (() => void) | undefined {
  const { ToolExecutionComponent, AssistantMessageComponent, UserMessageComponent, SkillInvocationMessageComponent, InteractiveMode } = host.pi;
  const { Container, Spacer, MouseRegion, visibleWidth, truncateToWidth, stripTerminalSequences } = host.tui;
  if ([InteractiveMode, ToolExecutionComponent, AssistantMessageComponent, UserMessageComponent, SkillInvocationMessageComponent, Container, Spacer, MouseRegion, visibleWidth, truncateToWidth, stripTerminalSequences].some(value => typeof value !== 'function')) {
    host.notify('Pi exports differ from 1.8.0; Pi renders natively');
    return undefined;
  }
  // pi-private: patch:InteractiveMode.setToolsExpanded
  const modeProto = InteractiveMode.prototype as unknown as ModeProto & { [ownerKey]?: unknown };
  // pi-private: patch:InteractiveMode.setToolsExpanded
  const modeDescriptor = Object.getOwnPropertyDescriptor(modeProto, 'setToolsExpanded');
  const mismatch = shapeMismatch(host);
  if (modeProto[ownerKey] || mismatch) {
    host.notify(modeProto[ownerKey] ? 'another copy is already active' : `Pi's ${mismatch} differs; Pi renders natively`);
    return undefined;
  }

  const originalRender = Container.prototype.render;
  const originalMouse = Container.prototype.handleMouse;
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
  // Pi's state before and after its own call, read through ctx.ui.getToolsExpanded. A disposed
  // install left in another wrapper's chain only calls Pi: its ctx may be stale.
  function setToolsExpanded(this: ModeProto, value: boolean): void {
    if (!active) return originalSetToolsExpanded.call(this, value);
    // pi-private: read:InteractiveMode.chatContainer
    adopt(this.chatContainer);
    const before = host.toolsExpanded();
    originalSetToolsExpanded.call(this, value);
    const after = host.toolsExpanded();
    if (!active || after === before) return;
    expanded = after;
    flipped = new WeakSet();
  }
  const runs = new WeakMap<Component, RunView>();
  const rules = new WeakMap<Component, Component>();

  const isUser = (child: Component | undefined) => child instanceof UserMessageComponent || child instanceof SkillInvocationMessageComponent;

  /**
   * Pi's content blocks of an assistant message, in order, each with the spacer Pi draws before it:
   * thinking runs Pi folds (a MouseRegion around the hidden-thinking label) and everything else.
   * Undefined unless Pi folds thinking for this message.
   */
  function blocksOf(assistant: Component): Array<{ thinking: boolean; children: Component[] }> | undefined {
    // pi-private: read:AssistantMessageComponent.hideThinkingBlock, read:AssistantMessageComponent.contentContainer
    const state = assistant as unknown as AssistantState;
    if (!state.hideThinkingBlock) return undefined;
    const blocks: Array<{ thinking: boolean; children: Component[] }> = [];
    let spacers: Component[] = [];
    for (const child of state.contentContainer.children) {
      if (child instanceof Spacer) spacers.push(child);
      else blocks.push({ thinking: child instanceof MouseRegion, children: [...spacers, child] });
      if (!(child instanceof Spacer)) spacers = [];
    }
    if (spacers.length) blocks.at(-1)?.children.push(...spacers);
    return blocks;
  }

  /** An assistant component that shows nothing but folded thinking. */
  function isThinkingStep(child: Component): boolean {
    if (!(child instanceof AssistantMessageComponent)) return false;
    const blocks = blocksOf(child);
    return !!blocks?.length && blocks.every(block => block.thinking);
  }

  /**
   * One part of an assistant message that has both folded thinking and other content: a thinking
   * run, which is a step, or the text around it, which stays visible. Its lines are a slice of
   * Pi's own render of the whole message. Parts live as long as their message component.
   */
  class Part implements Component {
    /** The chat's width this frame: a folded part reads its title at it, so Pi renders the message at one width. */
    chatWidth = 80;
    readonly message: Component;
    readonly index: number;
    readonly thinking: boolean;
    constructor(message: Component, index: number, thinking: boolean) {
      this.message = message;
      this.index = index;
      this.thinking = thinking;
    }
    private slice(width: number): { lines: string[]; start: number; height: number } {
      const lines = this.message.render(width);
      const range = layout(this.message, width)[this.index];
      if (!range) return { lines: [], start: 0, height: lines.length };
      return { lines: lines.slice(range.start, range.end), start: range.start, height: lines.length };
    }
    render(width: number): readonly string[] {
      return this.slice(width).lines;
    }
    handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
      const { start, height } = this.slice(event.width);
      return this.message.handleMouse?.({ ...event, y: event.y + start, height });
    }
    invalidate(): void {
      this.message.invalidate();
    }
  }

  /** The line ranges of a mixed message's parts: consecutive blocks of one kind form a part. */
  function layout(message: Component, width: number): Array<{ thinking: boolean; start: number; end: number }> {
    const ranges: Array<{ thinking: boolean; start: number; end: number }> = [];
    let at = 0;
    for (const block of blocksOf(message) ?? []) {
      const height = block.children.reduce((sum, child) => sum + child.render(width).length, 0);
      const last = ranges.at(-1);
      if (last?.thinking === block.thinking) last.end += height;
      else ranges.push({ thinking: block.thinking, start: at, end: at + height });
      at += height;
    }
    if (at !== message.render(width).length) throw new Error('assistant message layout differs from its render');
    return ranges;
  }

  const parts = new WeakMap<Component, Part[]>();
  /** A mixed message's parts, kept per message so a run's open state survives Pi updating it. */
  function partsOf(message: Component, width: number): Part[] | undefined {
    if (!(message instanceof AssistantMessageComponent)) return undefined;
    const blocks = blocksOf(message);
    if (!blocks?.some(block => block.thinking) || blocks.every(block => block.thinking)) return undefined;
    const ranges = layout(message, width);
    let list = parts.get(message) ?? [];
    list = ranges.map((range, i) => list[i]?.thinking === range.thinking ? list[i]! : new Part(message, i, range.thinking));
    parts.set(message, list);
    for (const part of list) part.chatWidth = width;
    return list;
  }

  /** First line Pi draws with visible text, without the plain padding spaces around it. */
  function firstLine(lines: readonly string[], unfill = (line: string) => line): string {
    const line = lines.find(candidate => stripTerminalSequences(candidate).trim() !== '') ?? '';
    return unfill(line).replace(/^ +/, '').replace(/ +$/, '');
  }

  /** A box line without its fill: the background Pi paints behind a header, and its padding. */
  const unfill = (line: string) => line.replace(/^\x1b\[[\d;]*m/, '').replace(/\x1b\[49m$/, '');

  /** Pi's call header on one line: rendered wide enough not to wrap, and cut to the row later. */
  const owner = {};
  function oneLine(header: Header): string {
    const render = (inner: Component) => firstLine(inner.render(HEADER_LINE_WIDTH), header.selfRender ? unfill : undefined);
    return header.oneLine(owner, host.theme().fg('toolTitle', 'x'), render);
  }


  type Step = { status: 'done' | 'failed' | 'running' | 'thinking'; title: string; meta?: string };
  type Member = { lines: readonly string[]; header?: Header };

  /** The background Pi paints behind a tool's row in each state, if the theme tells them apart. */
  function background(line: string): 'running' | 'failed' | undefined {
    const theme = host.theme();
    const open = (name: 'toolPendingBg' | 'toolSuccessBg' | 'toolErrorBg') => theme.bg(name, '').replace(/\x1b\[49m$/, '');
    const [pending, success, error] = [open('toolPendingBg'), open('toolSuccessBg'), open('toolErrorBg')];
    if (error && error !== pending && error !== success && line.startsWith(error)) return 'failed';
    if (pending && pending !== success && line.startsWith(pending)) return 'running';
    return undefined;
  }

  function stepOf(child: Component, member: Member, width: number): Step {
    if (!(child instanceof ToolExecutionComponent)) return { status: 'thinking', title: firstLine(member.lines) };
    const { lines, header } = member;
    // Failure first: Pi's own row shows it, e.g. a nested Codemode call it draws as a red ✗, even while running.
    const drawnFailed = lines.some(line => line.includes(host.theme().fg('error', '✗')));
    if (!header) {
      // No renderCall reached the wrapper: read the header line and status from Pi's own render.
      const line = lines.find(candidate => stripTerminalSequences(candidate).trim() !== '') ?? '';
      const title = firstLine([unfill(line)]);
      const status = drawnFailed ? 'failed' : background(line) ?? 'done';
      return status === 'failed' ? { status, title, meta: 'failed' } : { status, title };
    }
    const title = oneLine(header);
    const { isPartial, isError, durationMs } = header.context;
    if (isError || drawnFailed) return { status: 'failed', title, meta: 'failed' };
    if (isPartial) return { status: 'running', title };
    return { status: 'done', title, meta: durationMs === undefined ? undefined : formatDuration(durationMs) };
  }

  const capture = (member: Component, width: number): Member =>
    member instanceof ToolExecutionComponent ? renderCapturing(member, width) : { lines: member.render(width) };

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
      const open = this.isOpen();
      const steps = this.members.flatMap(member => {
        // A folded part reads its title at the chat's width, where Pi renders the rest of its message.
        const captured = capture(member, !open && member instanceof Part ? member.chatWidth : innerWidth);
        return captured.lines.length > 0 ? [stepOf(member, captured, innerWidth)] : [];
      });
      if (open) {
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
      const meta = step.meta ? theme.fg(step.status === 'failed' ? 'error' : 'dim', step.meta) : '';
      const metaWidth = step.meta ? visibleWidth(step.meta) : 0;
      // The row ends one column short of the width, the meta right-aligned there with two spaces
      // before it. The title gives way first: it is cut, then dropped, before the meta is cut.
      const room = width - 1 - 5;
      const titleRoom = metaWidth ? room - metaWidth - 2 : room;
      let row: string;
      if (titleRoom >= 1) {
        const title = visibleWidth(step.title) > titleRoom ? truncateToWidth(step.title, titleRoom, '…') : step.title;
        row = metaWidth ? prefix + title + ' '.repeat(room - visibleWidth(title) - metaWidth) + meta : prefix + title;
      } else {
        row = prefix + ' '.repeat(Math.max(0, room - metaWidth)) + meta;
      }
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
    let previous: Component | undefined;
    for (const child of source.flatMap(child => partsOf(child, width) ?? [child])) {
      const part = child instanceof Part;
      const step = child instanceof ToolExecutionComponent || isThinkingStep(child) || (part && child.thinking);
      // Components that draw nothing never end a run, e.g. a tool-call-only assistant message.
      const empty = !step && (child instanceof AssistantMessageComponent) && child.render(width).length === 0;
      if (step || empty) {
        pending.push(child);
        previous = child;
        if (step && child.render(part ? width : innerWidth).length > 0) hasStep = true;
        continue;
      }
      flush();
      if (isUser(child)) {
        const afterSkill = child instanceof UserMessageComponent && previous instanceof SkillInvocationMessageComponent;
        if (seenUser && !afterSkill) {
          const at = projected.at(-1) instanceof Spacer ? projected.length - 1 : projected.length;
          projected.splice(at, 0, ruleFor(child));
        }
        seenUser = true;
      }
      projected.push(child);
      if (!(child instanceof Spacer)) previous = child;
    }
    flush();
    return projected;
  }

  /** Project `container`'s render: an own property on that one object, removed on dispose. */
  function adopt(container: Container): void {
    if (container === chat) return;
    release();
    if (!(container instanceof Container) || Object.hasOwn(container, 'render')) return;
    chat = container;
    // pi-private: patch:chat.render
    Object.defineProperty(container, 'render', { value: render, configurable: true, writable: true });
  }

  function release(): void {
    // pi-private: patch:chat.render
    if (chat && Object.getOwnPropertyDescriptor(chat, 'render')?.value === render) delete (chat as Partial<Container>).render;
    chat = undefined;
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
    release();
    // pi-private: patch:InteractiveMode.setToolsExpanded
    if (modeProto.setToolsExpanded === setToolsExpanded) Object.defineProperty(modeProto, 'setToolsExpanded', modeDescriptor!);
    if (modeProto[ownerKey] === dispose) delete modeProto[ownerKey];
  }

  // pi-private: patch:InteractiveMode.setToolsExpanded
  Object.defineProperty(modeProto, ownerKey, { value: dispose, configurable: true });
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
