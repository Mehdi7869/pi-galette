# pi-galette

Fold [Pi](https://pi.dev)'s thinking and tool calls into one-line rows, so the
transcript reads like a conversation again. Agent messages stay visible.
Everything else is one click away, exactly as Pi drew it.

> **Pre-release.** pi-galette isn't published yet, so the commands below won't
> work until the first release. Screenshots come with it.

## Install

```sh
pi install git:github.com/campfireshuffle/pi-galette
```

To try it for one session without changing your settings:

```sh
pi -e git:github.com/campfireshuffle/pi-galette
```

pi-galette folds thinking through Pi's own setting. Turn it on in
`~/.pi/agent/settings.json`:

```json
{ "hideThinkingBlock": true }
```

## Use

Consecutive steps fold into one run. Agent text always ends a run, so nothing
moves out of order.

- **Click a run** to open it.
- **Click the `▾` edge** to fold it again.
- **Press Ctrl+O** (Pi's expand-tools key) to open or fold every run.
- **Inside a run**, Pi works as usual: click a tool to see its full output, or
  click `Thinking...` to read it.

Each row shows Pi's own header for that step, with a status mark and how long
it took:

| Mark | Meaning |
|---|---|
| `✓` | Done |
| `✗` | Failed. The frame turns red when the run is open. |
| `…` | Running |
| `∴` | Thinking |

## Uninstall

```sh
pi remove git:github.com/campfireshuffle/pi-galette
```

## Compatibility

Works with Pi 1.6.0 and later; each change is tested on 1.6.0 and the three
newest releases. When a session starts, pi-galette checks the few Pi
internals it relies on. If they've changed, it steps aside and Pi displays
everything as usual. If drawing a run fails later, it steps aside the same
way. The check covers the shape of those internals, not every detail, so a
smaller change can slip past.

## License

[MIT](LICENSE)
