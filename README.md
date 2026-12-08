# pi-galette

A galette folds its crust over the filling and leaves the middle open.
pi-galette does the same to the Pi transcript: it folds thinking and tool steps
into quiet rows and leaves the agent's messages visible.

```text
add a retry to the upload client

▸ ∴ Thinking...
I'll look at how uploads are sent today.
▸ ✓ read src/upload.ts                                  0.1s
  ✓ $ rg -n "fetch\(" src                               0.2s
  ∴ Thinking...
Uploads go through one fetch call, so the retry belongs there.
```

Status: design only. There is no extension code yet. See
[docs/DESIGN.md](docs/DESIGN.md).
