import type { ToolRenderers } from '@earendil-works/pi-coding-agent';
import type { Component, TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui';

/**
 * Pi's call header, passed through. `registerToolRenderer` wraps each tool's `renderCall` so the
 * component it returns is drawn by this delegate: the bytes are the renderer's own, and the
 * delegate keeps the context Pi rendered it with (running, failed, duration). Pi calls `renderCall`
 * again whenever the tool's state changes, so the context is always the latest.
 */
export type CallContext = { isPartial: boolean; isError: boolean; durationMs?: number };

type RenderCall = NonNullable<ToolRenderers['renderCall']>;

/**
 * How wide a header is rendered to get it on one line. Wider than any folded row; a header longer
 * than this is cut at it, as it would be at the row anyway.
 */
export const HEADER_LINE_WIDTH = 512;

/** A header's one-line render, and what it was rendered under. */
type OneLine = { text: string; owner: object; theme: string };

export class Header implements Component {
  /**
   * Pi's header on one line, rendered once per change. Lifetime: until Pi gives this delegate a new
   * call component (renderCall runs again), invalidates it, or the theme or the install changes.
   */
  private line?: OneLine;

  inner: Component;
  context: CallContext;
  /** The tool draws its own box (`renderShell: 'self'`, e.g. edit). */
  readonly selfRender: boolean;

  constructor(inner: Component, context: CallContext, selfRender: boolean) {
    this.inner = inner;
    this.context = context;
    this.selfRender = selfRender;
  }

  render(width: number): readonly string[] {
    capturing?.push(this);
    return this.inner.render(width);
  }

  /** The one-line header for `owner` (one install) under `theme` (a sample of its colors). */
  oneLine(owner: object, theme: string, render: (inner: Component) => string): string {
    const line = this.line;
    if (line && line.owner === owner && line.theme === theme) return line.text;
    this.line = { text: render(this.inner), owner, theme };
    return this.line.text;
  }

  /** Pi changed the call component or its state. */
  update(inner: Component, context: CallContext): void {
    this.inner = inner;
    this.context = context;
    this.line = undefined;
  }

  invalidate(): void {
    this.line = undefined;
    this.inner.invalidate();
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    return this.inner.handleMouse?.(event);
  }
}

/** The same renderers, with `renderCall`'s component drawn through a `Header`. */
export function wrapRenderers<T extends ToolRenderers>(renderers: T | undefined): T | undefined {
  const renderCall = renderers?.renderCall;
  if (!renderers || !renderCall) return renderers;
  const selfRender = renderers.renderShell === 'self';
  const wrapped: RenderCall = (args, theme, context) => {
    const last = context.lastComponent instanceof Header ? context.lastComponent : undefined;
    const inner = renderCall(args, theme, last ? { ...context, lastComponent: last.inner } : context);
    const state = { isPartial: context.isPartial, isError: context.isError, durationMs: context.durationMs };
    if (!last) return new Header(inner, state, selfRender);
    last.update(inner, state);
    return last;
  };
  return { ...renderers, renderCall: wrapped };
}

let capturing: Header[] | undefined;

/** Render a tool component as Pi does, and return the header it drew, if it drew one through a `Header`. */
export function renderCapturing(tool: Component, width: number): { lines: readonly string[]; header?: Header } {
  const outer = capturing;
  const seen: Header[] = [];
  capturing = seen;
  try {
    return { lines: tool.render(width), header: seen[0] };
  } finally {
    capturing = outer;
  }
}
