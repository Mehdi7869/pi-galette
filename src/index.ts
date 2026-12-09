import * as Pi from '@earendil-works/pi-coding-agent';
import * as Tui from '@earendil-works/pi-tui';
import { installProjection } from './install.ts';
import { wrapRenderers } from './project.ts';

export default function galette(pi: Pi.ExtensionAPI): void {
  let dispose: (() => void) | undefined;
  const stop = () => {
    dispose?.();
    dispose = undefined;
  };

  // Pass-through: every call header Pi draws goes through a delegate that keeps its context, from
  // load on. Pi builds a resumed session's history before session_start, so this never waits for it.
  // The delegate draws the renderer's own bytes, so an inactive pi-galette still renders natively.
  pi.registerToolRenderer((_toolName, next) => wrapRenderers(next()));

  pi.on('session_start', (_event, ctx) => {
    stop();
    if (ctx.mode !== 'tui' || !ctx.hasUI) return;
    dispose = installProjection({
      pi: Pi,
      tui: Tui,
      theme: () => ctx.ui.theme,
      toolsExpanded: () => ctx.ui.getToolsExpanded(),
      notify: message => ctx.ui.notify(`pi-galette: ${message}`, 'warning'),
    });
    // A no-op for Pi; it lets the projection learn which container is Pi's chat.
    if (dispose) ctx.ui.setToolsExpanded(ctx.ui.getToolsExpanded());
  });

  pi.on('session_shutdown', stop);
}
