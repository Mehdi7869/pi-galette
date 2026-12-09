import type * as Pi from '@earendil-works/pi-coding-agent';
import type * as Tui from '@earendil-works/pi-tui';
import type { Component, Container } from '@earendil-works/pi-tui';

/**
 * The only file that touches Pi's private state. Every use is tagged and listed in
 * private-allowlist.json (check:private), and shapeMismatch checks each one before install.
 */

/** The Pi modules the extension was handed: dist for SDK users, the bundle for the `pi` command. */
export type Host = {
  pi: Pick<typeof Pi, 'ToolExecutionComponent' | 'AssistantMessageComponent' | 'UserMessageComponent' | 'SkillInvocationMessageComponent' | 'InteractiveMode'>;
  tui: Pick<typeof Tui, 'Container' | 'Spacer' | 'MouseRegion' | 'visibleWidth' | 'truncateToWidth' | 'stripTerminalSequences'>;
  theme: () => Pi.Theme;
  /** Pi's expand-tools state (Ctrl+O): ctx.ui.getToolsExpanded. */
  toolsExpanded: () => boolean;
  /** Pi's expand-tools action: ctx.ui.setToolsExpanded, which calls InteractiveMode.setToolsExpanded. */
  setToolsExpanded: (expanded: boolean) => void;
  notify: (message: string) => void;
};

type Mode = { setToolsExpanded(expanded: boolean): void; chatContainer?: unknown };
type AssistantState = { hideThinkingBlock?: unknown; contentContainer?: unknown };

/** A message's content components in Pi's order, if Pi folds its thinking; undefined otherwise. */
export function foldedThinkingChildren(assistant: Component): readonly Component[] | undefined {
  // pi-private: read:AssistantMessageComponent.hideThinkingBlock, read:AssistantMessageComponent.contentContainer
  const state = assistant as unknown as AssistantState;
  return state.hideThinkingBlock === true ? (state.contentContainer as Container).children : undefined;
}

/** Shape checks: the private members used here exist with the types expected. Returns what differs. */
export function shapeMismatch(host: Host): string | undefined {
  const { AssistantMessageComponent, InteractiveMode } = host.pi;
  const { Container, MouseRegion } = host.tui;
  // pi-private: patch:InteractiveMode.setToolsExpanded
  const mode = Object.getOwnPropertyDescriptor(InteractiveMode.prototype, 'setToolsExpanded');
  if (typeof mode?.value !== 'function' || !mode.writable) return 'InteractiveMode.setToolsExpanded';
  if (typeof Container.prototype.render !== 'function') return 'Container.render';
  const thinking = new AssistantMessageComponent({ role: 'assistant', content: [{ type: 'thinking', thinking: 'x' }], stopReason: 'stop' } as never, true);
  // pi-private: read:AssistantMessageComponent.hideThinkingBlock, read:AssistantMessageComponent.contentContainer
  const state = thinking as unknown as AssistantState;
  if (typeof state.hideThinkingBlock !== 'boolean') return 'AssistantMessageComponent.hideThinkingBlock';
  const content = state.contentContainer;
  if (!(content instanceof Container) || !content.children.some(child => child instanceof MouseRegion)) return 'AssistantMessageComponent.contentContainer';
  return undefined;
}

const ownerKey = Symbol.for('pi-galette/owner');

/**
 * Wrap InteractiveMode's setToolsExpanded (Ctrl+O and ctx.ui.setToolsExpanded). `around` gets Pi's
 * call and the mode's chat container. Returns undefined when another copy owns it, else a restore
 * that puts back Pi's exact descriptor.
 */
export function patchToolsExpanded(host: Host, around: (call: () => void, chat: unknown) => void): (() => void) | undefined {
  // pi-private: patch:InteractiveMode.setToolsExpanded
  const proto = host.pi.InteractiveMode.prototype as unknown as Mode & { [ownerKey]?: unknown };
  if (proto[ownerKey]) return undefined;
  // pi-private: patch:InteractiveMode.setToolsExpanded
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'setToolsExpanded')!;
  const original = descriptor.value as Mode['setToolsExpanded'];
  let active = true;
  function setToolsExpanded(this: Mode, value: boolean): void {
    // A restored patch left in another wrapper's chain only calls Pi.
    if (!active) return original.call(this, value);
    // pi-private: read:InteractiveMode.chatContainer
    around(() => original.call(this, value), this.chatContainer);
  }
  const restore = () => {
    active = false;
    // pi-private: patch:InteractiveMode.setToolsExpanded
    if (proto.setToolsExpanded === setToolsExpanded) Object.defineProperty(proto, 'setToolsExpanded', descriptor);
    if (proto[ownerKey] === restore) delete proto[ownerKey];
  };
  // pi-private: patch:InteractiveMode.setToolsExpanded
  Object.defineProperty(proto, ownerKey, { value: restore, configurable: true });
  proto.setToolsExpanded = setToolsExpanded;
  return restore;
}

/** Put `render` on one container as an own property. Returns the restore, or undefined if it has one. */
export function patchChatRender(chat: Container, render: Container['render']): (() => void) | undefined {
  if (Object.hasOwn(chat, 'render')) return undefined;
  // pi-private: patch:chat.render
  Object.defineProperty(chat, 'render', { value: render, configurable: true, writable: true });
  return () => {
    // pi-private: patch:chat.render
    if (Object.getOwnPropertyDescriptor(chat, 'render')?.value === render) delete (chat as Partial<Container>).render;
  };
}
