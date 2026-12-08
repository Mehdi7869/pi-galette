import * as Pi from '@earendil-works/pi-coding-agent';
import * as Tui from '@earendil-works/pi-tui';
import { installProjection } from './projection.ts';

export default function galette(pi: Pi.ExtensionAPI): void {
  let dispose: (() => void) | undefined;
  const stop = () => {
    dispose?.();
    dispose = undefined;
  };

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
  });

  pi.on('session_shutdown', stop);
}
