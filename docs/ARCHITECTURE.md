# Architecture

## Rules

1. **Keep Pi's order.** Thinking, agent text and tool calls interleave. Nothing
   is regrouped by type or moved.
2. **Agent text is always visible.** Progress notes and final answers are both
   ordinary assistant text, so both stay.
3. **Wrap, don't touch.** Pi's components render exactly as they do today.
   pi-galette only chooses between showing them and showing one-line rows, and
   draws a frame around them. It never restyles, strips or reformats their
   output, in either state.
4. **Keep the surface area small.** One guarded seam, with a native fallback.

## How Pi renders a transcript

Pi 1.8.0 adds components to its chat container in event order:

```text
UserMessageComponent
AssistantMessageComponent   text and thinking blocks, in content order
ToolExecutionComponent      one per tool call; its result updates the same row
ToolExecutionComponent
AssistantMessageComponent
...
```

- Each `ToolExecutionComponent` has its own click-to-expand and its own leading
  spacer line.
- Thinking is assistant content. Pi's `hideThinkingBlock` setting draws it as
  `Thinking...`, and clicking reveals that run of thinking.
- Pi has no separate "progress" type. A progress note is assistant text.

## Runs

A run is one or more consecutive step components:

- tool components, and
- assistant components that show nothing but folded thinking.

Any visible assistant text, user message or other component ends the run.

```text
chat container (Pi's, untouched)      what renders
ToolExecution  read           ─┐
ToolExecution  rg              ├─→  Run ─┬─ folded: one row per step
Assistant      thinking only   │         └─ open:   frame around the
ToolExecution  read           ─┘                    native components
Assistant      text           ──→  rendered as is
```

### Folded

One click target, one line per step:

```text
▸ ✓ read src/upload.ts                          0.1s
  ✓ $ rg -n "retry" src                         0.2s
  ∴ Thinking...
```

- **Expander:** first row only.
- **Status:** from the tool result: done, failed or still running.
- **Title:** the first line of Pi's native header (`renderCall`), with its
  colors, unchanged.
- **Meta:** the duration Pi reports, or `failed`.

### Open

A thin frame with a `▾` edge around the native components, verbatim. Status
backgrounds, `Took` lines, previews and Pi's own click-to-expand all stay. A
failure tints the frame red.

## Where it hooks in

A tool renderer sees one tool and can't see its neighbors, so
`registerToolRenderer` alone can't build runs. pi-galette needs one
transcript-level projection: at render time, consecutive step components are
presented through a run, and the chat container's own children are left as
they are.

The projection is guarded. At startup pi-galette checks the shapes and method
signatures it depends on. If any differ, it installs nothing and Pi renders
natively. Pi Minimal Display uses the same seam and the same kind of guard.

The projection lives in `src/projection.ts`. It replaces `Container.render` on
the prototype and only acts on a container that holds transcript components.
The guard hashes the Pi methods the projection reads, for both of Pi's builds:
`dist` for SDK users and the bundle the `pi` command runs. The tests render
real components from both builds.

## Not built yet

- Keyboard: Pi's expand-tools key doesn't open or fold runs, and runs only
  respond to the mouse in fullscreen mode.
- Cancellation, retries, approvals, Codemode's nested calls, images and
  branches, checked by hand.
