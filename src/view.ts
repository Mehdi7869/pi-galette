import type { Theme } from '@earendil-works/pi-coding-agent';
import type { Component, Container, TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui';
import type { Host } from './pi-private.ts';

/** What a folded row shows for one step. */
export type Step = {
  /** `unknown`: pi-galette could not read the step's state from Pi, so its run shows Pi's `lines`. */
  status: 'done' | 'failed' | 'running' | 'thinking' | 'unknown';
  title: string;
  meta?: string;
  /** Pi's zone markers (OSC 133) from the lines the row hides, in Pi's order; zero-width. */
  marks?: string;
  /** Pi's own lines for the member, at the run's inner width: drawn in place of a row when `unknown`. */
  lines?: readonly string[];
};

/** The OSC 133 zone markers (zero-width) a line of Pi's starts with. */
const LEADING_MARKS = /^(?:\x1b\]133;[^\x07\x1b]*(?:\x07|\x1b\\))+/;

/**
 * Which runs are open. A run is open when Pi's tools are expanded, unless the mouse flipped one of
 * its members. Every setToolsExpanded call that changes Pi's state (Ctrl+O, ctx.ui.setToolsExpanded)
 * sets `expanded` and clears the flips, so the key opens or folds every run. A thinking-only message
 * that gains text becomes parts, and its thinking parts keep its flip. Lifetime: one install;
 * a new session, /reload and dispose all start fresh.
 */
export class OpenState {
  private expanded: boolean;
  private flipped = new WeakSet<Component>();

  constructor(expanded: boolean) {
    this.expanded = expanded;
  }

  isOpen(members: readonly Component[]): boolean {
    return members.some(member => this.flipped.has(member)) !== this.expanded;
  }

  setOpen(members: readonly Component[], value: boolean): void {
    for (const member of members) {
      if (value !== this.expanded) this.flipped.add(member);
      else this.flipped.delete(member);
    }
  }

  /** `to` take over `from`'s flip: Pi showing one member as others (a message split into parts). */
  carry(from: Component, to: readonly Component[]): void {
    if (this.flipped.has(from)) for (const member of to) this.flipped.add(member);
  }

  onToolsExpanded(value: boolean): void {
    this.expanded = value;
    this.flipped = new WeakSet();
  }
}

/** Reads a member's folded step: undefined when it draws nothing. */
export type Describe = (member: Component, innerWidth: number) => Step | undefined;

/** Consecutive steps: folded, one row each, or open, Pi's own components behind a rail on the left. */
export class RunView implements Component {
  members: Component[] = [];
  // Pi's own components, rendered right of the rail. Never added to the chat container.
  private readonly inner: Container;
  private innerHeight = 0;
  private readonly host: Host;
  private readonly state: OpenState;
  private readonly describe: Describe;

  constructor(host: Host, state: OpenState, describe: Describe) {
    this.host = host;
    this.state = state;
    this.describe = describe;
    this.inner = new host.tui.Container();
  }

  render(width: number): readonly string[] {
    const theme = this.host.theme();
    const innerWidth = Math.max(1, width - 2);
    if (!this.state.isOpen(this.members)) return this.folded(this.members.flatMap(member => this.describe(member, innerWidth) ?? []), width, theme);
    this.state.setOpen(this.members, true);
    this.inner.children = this.members;
    return this.railed(this.inner.render(innerWidth), theme);
  }

  // The last open render, reused while Pi returns the same lines (its containers do while nothing
  // in them changed) and the rail's colors are the same. Lifetime: until Pi's lines or the theme change.
  private open?: { source: readonly string[]; fold: string; rail: string; lines: string[] };

  private railed(lines: readonly string[], theme: Theme): readonly string[] {
    this.innerHeight = lines.length;
    const fold = theme.fg('dim', '▾') + ' ';
    const rail = theme.fg('borderMuted', '│') + ' ';
    const last = this.open;
    if (last && last.source === lines && last.fold === fold && last.rail === rail) return last.lines;
    this.open = { source: lines, fold, rail, lines: lines.map((line, i) => railLine(line, i === 0 ? fold : rail)) };
    return this.open.lines;
  }

  // The last folded rows, reused while the steps (cached by the projection) and width are the same.
  private rows?: { steps: Step[]; width: number; theme: string; lines: string[] };

  private folded(steps: Step[], width: number, theme: Theme): readonly string[] {
    if (steps.length === 0) return [];
    const sample = theme.fg('dim', '▸');
    const last = this.rows;
    if (last && last.width === width && last.theme === sample && last.steps.length === steps.length && last.steps.every((step, i) => step === steps[i])) return last.lines;
    const lines = ['', ...steps.flatMap((step, index) => stepLines(this.host, theme, step, index === 0, width))];
    this.rows = { steps, width, theme: sample, lines };
    return lines;
  }

  /** Folded: a click opens. Open: the ▾ line folds, the rest right of the rail reaches Pi's components. */
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const click = event.type === 'click' && event.button === 'left';
    const open = this.state.isOpen(this.members);
    if (open ? event.y === 0 : event.y >= 1) {
      if (!click) return undefined;
      this.state.setOpen(this.members, !open);
      return { handled: true };
    }
    if (!open || event.y >= this.innerHeight || event.x < 2) return undefined;
    return this.inner.handleMouse({ ...event, x: event.x - 2, width: Math.max(1, event.width - 2), height: this.innerHeight });
  }

  invalidate(): void {
    for (const member of this.members) member.invalidate();
  }
}

/** One of Pi's lines behind the rail. Its zone markers stay at its start, where Pi's prompt jump looks. */
function railLine(line: string, prefix: string): string {
  const marks = LEADING_MARKS.exec(line)?.[0] ?? '';
  return marks + prefix + line.slice(marks.length);
}

/**
 * A step in a folded run: its row, or, when its state is unknown, Pi's own lines behind the rail as
 * an open run draws them. A row would claim a state, or hide a failure, that pi-galette never read.
 */
function stepLines(host: Host, theme: Theme, step: Step, first: boolean, width: number): readonly string[] {
  if (step.status !== 'unknown') return [row(host, theme, step, first, width)];
  const rail = theme.fg('borderMuted', '│') + ' ';
  return (step.lines ?? []).map(line => railLine(line, rail));
}

/** One folded row: expander, status glyph, Pi's title, and the meta right-aligned at width-1. */
export function row(host: Host, theme: Theme, step: Step, first: boolean, width: number): string {
  const { visibleWidth, truncateToWidth } = host.tui;
  const glyph = { done: theme.fg('success', '✓'), failed: theme.fg('error', '✗'), running: theme.fg('dim', '…'), thinking: theme.fg('dim', '∴'), unknown: ' ' }[step.status];
  const prefix = ` ${first ? theme.fg('dim', '▸') : ' '} ${glyph} `;
  const meta = step.meta ? theme.fg(step.status === 'failed' ? 'error' : 'dim', step.meta) : '';
  const metaWidth = step.meta ? visibleWidth(step.meta) : 0;
  // The meta sits two spaces after the title. The title gives way first: it is cut, then
  // dropped, before the meta is cut.
  const room = width - 1 - 5;
  const titleRoom = metaWidth ? room - metaWidth - 2 : room;
  let line = prefix + ' '.repeat(Math.max(0, room - metaWidth)) + meta;
  if (titleRoom >= 1) {
    const title = visibleWidth(step.title) > titleRoom ? truncateToWidth(step.title, titleRoom, '…') : step.title;
    line = metaWidth ? prefix + title + ' '.repeat(room - visibleWidth(title) - metaWidth) + meta : prefix + title;
  }
  return (step.marks ?? '') + (visibleWidth(line) > width ? truncateToWidth(line, width, '') : line);
}

/** The faint rule before a user message: a blank line, then a full-width line. */
export function ruleView(host: Host): Component {
  return { render: width => ['', host.theme().fg('borderMuted', '─'.repeat(width))], invalidate() {} };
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
