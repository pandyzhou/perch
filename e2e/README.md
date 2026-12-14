# Browser checks

The panel's pages and the bundled plugins, checked in a headless Chrome against a mock of the panel: about
59 runs of 32 check scripts (desktop, and phone width in the dark theme), the Markdown renderer's case list,
and the MOSS parity check. Nothing here is built into the image.

## In CI

`.github/workflows/e2e.yml` runs `run_all.sh` on ubuntu-latest (its Google Chrome, Node 24) for a push or pull
request that changes `static/`, `plugins/`, `fonts/`, `e2e/` or the workflow itself. It runs beside the image
build and never holds it back: a red run means the change is not ready to deploy. When something failed, the
run keeps `e2e/out/` (the screenshots and every check's whole output) as the artifact `e2e-results` for 7 days.

`comfy_drift.mjs` is not one of these checks: it needs a ComfyUI that runs, and `.github/workflows/comfyui.yml`
installs the newest one every day to run it (what the MOSS plugin needs from ComfyUI: its API, the nodes of
the workflows `build.js` makes, the files the plugin downloads).

## Locally

```sh
cd e2e
npm ci                   # js-yaml, for the mock and the parity check
bash fetch_fonts.sh      # MiSans into e2e/.fonts, as the Dockerfile fetches it (about 4.5 MB, once)
bash run_all.sh          # everything; exit 1 when anything failed
bash run_check.sh cdp_expand.mjs out/expand phone dark     # one check, on a fresh mock
MOCK_CHAT=1 bash run_check.sh cdp_chat_a.mjs out/chat-a    # one that needs a mock flag (see run_all.sh)
node golden/parity_graph.mjs --verbose                     # the parity check alone
```

It needs Node 24 (its own `fetch` and `WebSocket`), bash and curl. `run_all.sh` runs 2 to 4 checks at a time,
by the number of CPUs (`JOBS` overrides), each with its own mock on a port from 18080 to 18083. The browser is
`CG_BROWSER`, else Chrome for Testing from puppeteer's cache (`~/.cache/puppeteer/chrome`), else
`google-chrome` or `chromium` on Linux, else Edge on Windows. Edge signs every fresh profile in with the
Windows account and syncs its extensions, so prefer Chrome for Testing there. Every browser runs in Chinese
at UTC+8 (`cdplib.mjs` pins both): the checks were written that way, and the panel formats dates and numbers
in the browser's language.

## What is where

- `mock/mock.js`: the panel's API, its event stream (`/api/events`) and a held machine's services (ComfyUI,
  llama-server, the speech service), answered from memory. `static/` and the plugins are read from this
  checkout on every request. It mirrors `src/web.rs` by hand: an API change needs the same change here. Its
  head lists the flags (`MOCK_CHAT=1`, `MOCK_TTS=1`, `MOCK_EXTRA=1`, `MOCK_MACHINES=n`, …); `/mock/…`
  routes let a check push events or change the mock's state.
- `mock/page_shape.js`: a plugin's `page:` as `GET /api/plugins` gives it, with the keys `src/page.rs`
  accepts. A new key there belongs here too, or the mock drops it.
- `mock/samples.js`: the sample pictures, generated (no image files).
- `cdplib.mjs`: starts the browser and talks CDP to it. Each `cdp_*.mjs` prints `PASS`/`FAIL` lines and a
  last line `ALL PASS (n/n)` or `SOME FAILED (…)`; `run_all.sh` counts a check as passed only on `ALL PASS`.
- `runtest/`: the comfyui runner (`static/runners.js`) against the mock's ComfyUI.
- `golden/parity_graph.mjs`: `plugins/moss-image/build.js` against the image page as it was before the plugin
  pages (`golden/old-gen.js`), over about 480 forms. A deliberate change since is an expected difference,
  listed with its reason.

Section marks in the comments (§1.26, D16, T6, …) point to design notes that are not in the repository.
