# Architecture

## Rules

1. **Keep Pi's order.** Thinking, agent text and tool calls interleave. Nothing
   is regrouped by type or moved.
2. **Agent text is always visible.** Progress notes and final answers are both
   ordinary assistant text, so both stay.
3. **Wrap, don't touch.** Pi's components render exactly as they do today.
   pi-galette only chooses between showing them and showing one-line rows, and
   draws a frame around them. It never restyles, strips or reformats their
   output, in either state. The one exception is a folded title: it is cut to
   the row, and a self-render tool's box fill is left out.
4. **Keep the surface area small.** Two guarded patches. Rendering falls back to
   native Pi; mouse handling doesn't (see below).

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
- **Status:** from the tool result: done, failed or still running. A step
  whose row Pi draws with a red `✗`, such as a Codemode script with a failed
  nested call, is failed too.
- **Title:** the first line of Pi's native header (`renderCall`) that has
  visible text, rendered on one line, with its colors. Pi's `truncateToWidth`
  cuts it at the row with an ellipsis. A tool that draws its own box (`edit`)
  keeps its text colors but not the box's background fill.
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

The projection lives in `src/projection.ts`. It patches two prototype methods:

- `Container.prototype.render`, which builds runs and only acts on Pi's chat
  container, and
- `InteractiveMode.prototype.setToolsExpanded`, which calls Pi's own method and
  then opens or folds every run, so Pi's expand-tools key (Ctrl+O) works in
  fullscreen and regular mode. It also learns which container is Pi's chat:
  at install pi-galette calls `setToolsExpanded` with Pi's current state, a
  no-op for Pi.

Both are hashed by the guard on both builds and restored on dispose.

### The guard

When a TUI session starts, pi-galette checks Pi before it installs anything.
If a check fails, it installs nothing and Pi renders natively.

It checks that:

- the Pi classes and helpers it uses are exported,
- `Container.prototype.render` and `InteractiveMode.prototype.setToolsExpanded`
  are writable and no other copy is active, and
- seven Pi methods hash to known values.

The seven methods are `Container.render`, `Container.handleMouse`,
`ToolExecutionComponent.render`, `ToolExecutionComponent.updateDisplay`,
`AssistantMessageComponent.render`,
`AssistantMessageComponent.updateContent` and
`InteractiveMode.setToolsExpanded`. `KNOWN_SIGNATURES` holds their
hashes for both of Pi's builds: `dist` for SDK users and the bundle the `pi`
command runs. The tests render real components from both builds.

The guard doesn't pin everything the projection reads:

- private fields Pi assigns in constructors and in `updateResult`, such as
  `isPartial`, `result`, `toolDefinition`, `hideThinkingBlock` and
  `chatContainer`,
- the tool header renderers (`renderCall`), and
- `Box` and `Text`, among others.

It checks no object shapes. A change there passes the guard.

### After the guard

A `try`/`catch` around the projected render covers the rest. If projecting or
rendering the transcript throws, pi-galette uninstalls itself, warns, and
renders that frame with Pi's own render. Pi then renders natively until the
next session starts (a new session, a resume or `/reload`), when pi-galette
installs again. A change that doesn't throw,
such as a renamed field, isn't caught and can show a wrong row.

Mouse handling has no fallback. Pi sends clicks to the runs it last drew. If a
run's `handleMouse` throws, the error reaches Pi.

## Not built yet

- Cancellation, retries, approvals, Codemode's nested calls, images and
  branches, checked by hand.
