# Design

## Rules

1. **Keep Pi's order.** Thinking, agent text and tool calls interleave. Nothing
   is regrouped by type or moved.
2. **Agent text is always visible.** Progress notes and final answers are both
   ordinary assistant text.
3. **Wrap, don't touch.** Pi's components render exactly as they do today.
   pi-galette only chooses between showing them and showing a one-line row,
   and draws a frame around them. It never restyles, strips or reformats
   their output.
4. **Keep the surface area small.** One guarded seam, falling back to native
   display when Pi's internals change.

## Shapes

A run is one or more consecutive thinking and tool steps. Agent text ends a run.

Collapsed: one click target, one line per step.

```text
▸ ✓ edit src/main.tsx                       0.1s
  ✓ $ npm run check && npm run build        3.4s
```

- Expander: only on the first row.
- Status: `✓` done, `✗` failed, `…` running, `∴` thinking.
- Title: Pi's native call header, with its colors, unchanged.
- Meta: duration, or `failed`.

Expanded: a thin frame around Pi's native components, verbatim. The status
background, `Took` line, preview and native click-to-expand all stay.

```text
╭ ▾ ─────────────────────────────────────────╮
│ [Pi's edit component, unchanged]           │
│                                            │
│ [Pi's bash component, unchanged]           │
╰────────────────────────────────────────────╯
```

Failures tint the frame. Exchanges are divided by one faint rule.

## Where it hooks in

Pi 1.8.0 renders each tool as its own `ToolExecutionComponent` with its own
click handler and leading spacer. A renderer cannot see its neighbors, so runs
cannot be built with `registerToolRenderer` alone. pi-galette needs one
transcript-level projection: at render time, consecutive step components are
presented through a run wrapper, and the transcript's own children are left
as they are. Pi Minimal Display uses the same seam with signature checks and a
native fallback.

Thinking uses Pi's own `hideThinkingBlock` setting and its click-to-reveal.

## Not done

- The transcript projection, tested against a real Pi 1.8.0 session.
- Streaming, cancellation, retries, approvals, Codemode nested calls, images,
  resumed sessions and branches.
