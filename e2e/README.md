# Browser checks

The panel's page (the React front end of `web/`) and the bundled plugins, checked in a headless Chrome against a
mock of the panel: the 61 runs of `web/run_all.sh`, of 36 check scripts. Most are a page of the panel, on the
desktop and once more at phone width in the dark theme; the others are six modules of the page compared with their
recordings, the mock's own two checks, and the MOSS parity check. Nothing here is built into the image.

Paths in this file are relative to `e2e/`: `web/run_all.sh` is `e2e/web/run_all.sh`, not a file of the React app in
the repository's `web/`.

## In CI

`.github/workflows/web.yml` runs `web/run_all.sh` on ubuntu-latest (its Google Chrome, Node 24), after types, lint,
unit tests and the build of the React app, for a push or pull request that changes the repository's `web/`, `e2e/`,
`plugins/`, `fonts/`, `static/`, `src/comfy_tabs.js` or the workflow itself. It runs beside the image build and never holds it back: a red run means the
change is not ready to deploy. When something failed, the run keeps `e2e/out/` (the screenshots and every check's
whole output) as the artifact `web-results` for 7 days.

`comfy_drift.mjs` is not one of these checks: it needs a ComfyUI that runs, and `.github/workflows/comfyui.yml`
installs the newest one every day to run it (what the MOSS plugin needs from ComfyUI: its API, the nodes of
the workflows `build.js` makes, the files the plugin downloads). It needs the bundle of the page logic
(`out/page-dist/pagecore.js`), which the workflow builds first.

## Locally

```sh
cd web && npm ci && npm run build     # the page first: the mock serves web/dist
cd ../e2e
npm ci                   # js-yaml, for the mock and the parity check
bash fetch_fonts.sh      # MiSans into e2e/.fonts, as the Dockerfile fetches it (about 4.5 MB, once)
bash web/run_all.sh      # everything; exit 1 when anything failed
bash run_check.sh web/cdp_settings.mjs out/settings phone dark     # one check, on a fresh mock
MOCK_CHAT=1 bash run_check.sh web/cdp_chat.mjs out/chat            # one that needs a mock flag (see web/run_all.sh)
node golden/parity_graph.mjs --verbose                             # the parity check alone
```

The parity check needs the bundle of the page logic: `web/run_all.sh` builds it, or run
`cd web && npx vite build --config vite.page.config.ts`. `run_check.sh` stops with a sentence when
`web/dist/index.html` is missing.

It needs Node 24 (its own `fetch` and `WebSocket`), bash and curl. `web/run_all.sh` runs 2 to 4 checks at a time,
by the number of CPUs (`JOBS` overrides), each with its own mock on a port from 18080 to 18083. The browser is
`CG_BROWSER`, else Chrome for Testing from puppeteer's cache (`~/.cache/puppeteer/chrome`), else
`google-chrome` or `chromium` on Linux, else Edge on Windows. Edge signs every fresh profile in with the
Windows account and syncs its extensions, so prefer Chrome for Testing there. Every browser runs in Chinese
at UTC+8 (`cdplib.mjs` pins both): the checks were written that way, and the panel formats dates and numbers
in the browser's language.

A slow browser brings out the places where a check looks before an answer has arrived. `CHECK_SLOW` takes
`cpu=<rate>` (CPU throttling, 1 or more) and `latency=<ms>` (added to every request), each optional, comma
separated; an unreadable value stops the check before a browser starts. One check: `CHECK_SLOW=cpu=4 bash
run_check.sh web/cdp_settings.mjs out/x`; the whole set: `CHECK_SLOW=cpu=3,latency=80 bash web/run_all.sh`. Every
time limit of a check counts in real time, so a slowed run may need a larger `CHECK_TIMEOUT` (seconds a
check may take, 400 by default). For local runs, not CI.

`CHECK_TIMES=1` makes a check print a `TIME <seconds since the first result> <seconds since the previous one> <name>` line before each result, to find the waits that run out; `web/run_all.sh` ends every result line with the check's duration.

## Recordings

Six checks test a module of the page on its own: `web/cdp_markdown.mjs`, `cdp_buildbox.mjs`, `cdp_chatrunner.mjs`,
`cdp_pagecore.mjs`, `cdp_httprunner.mjs` and `cdp_comfyrunner.mjs`. Each compares the new module with a recording
in `web/golden/<name>.json` (`markdown`, `buildbox`, `chatrunner`, `pagecore`, `httprunner`, `comfyrunner`),
recorded from the old front end at commit `4493bd1`, the last one that had it. A wanted change of the module, or of
a check's cases, makes the check red until the recording is renewed. From `e2e/`:

```sh
RECORD=1 node web/cdp_markdown.mjs out/web-markdown     # writes the new module's results as the recording
```

This compares nothing: read `git diff` of the recording before committing it. Each check's header says which few
fields only the old page could give and are kept as they are.

The three runner checks work with the plugins as they are now (`page:` and build.js, through the mock), so a change of
one that alters what a runner sends asks for a renewal too. `cdp_pagecore.mjs` does not: the plugin pages, machines
and accounts it works on are kept in its recording.

## The README's screenshots

```sh
bash readme_shots.sh [samples-folder] [target-folder]    # retakes the seven pictures (default target ../docs/screenshots)
```

`readme_shots.mjs` is not a check and `web/run_all.sh` does not run it (that list is written out by hand): it
photographs the React page, so it needs `web/dist` built. It starts a fresh mock in its showcase mode
(`MOCK_SHOWCASE=1`, with `MOCK_CHAT=1 MOCK_MACHINES=1`) and
photographs the status page, 抢机, 创作 › MOSS 生图 (it generates the first sample), the 素材库, the enlarged view,
the chat and 插件, in the light theme at 1280 px wide. It prints each picture's size and ends with `ALL PASS`,
or `FAIL: …` lines when a page shows test data or an error, or a step did not happen. Look at the pictures
after a run: the script cannot tell a bad crop.

The samples are the pictures of the README. They are not in the repository: `samples-folder` (default
`e2e/.samples`, ignored by git) holds the files and a `samples.json` naming them:

```json
{ "pictures": [ { "file": "a.png", "prompt": "…", "aspect": "16:9" } ] }
```

The first picture is the one the 生成 step produces (its prompt goes into the form); the others are the
library's. Without a `samples.json` in the folder the mock draws colour gradients instead, and the script runs
all the same.

## What is where

- `mock/mock.js`: the panel's API, its event stream (`/api/events`) and a held machine's services (ComfyUI,
  llama-server, the speech service), answered from memory. It serves the page from `web/dist` (`MOCK_WEB_DIST`;
  `run_check.sh` sets it to `../web/dist` when the caller did not), and from `static/` only the build box, the
  guide and PhotoSwipe; the plugins are read from this checkout on every request. It mirrors `src/web.rs` by
  hand: an API change needs the same change here. Its head lists the flags (`MOCK_CHAT=1`, `MOCK_TTS=1`,
  `MOCK_EXTRA=1`, `MOCK_MACHINES=n`, …); `/mock/…` routes let a check push events or change the mock's state.
- `mock/page_shape.js`: a plugin's `page:` as `GET /api/plugins` gives it, with the keys `src/page.rs`
  accepts. A new key there belongs here too, or the mock drops it.
- `mock/samples.js`: the sample pictures, generated (no image files).
- `cdplib.mjs`: starts the browser and talks CDP to it.
- `web/`: the checks of the React page. Each `cdp_*.mjs` prints `PASS`/`FAIL` lines and a last line
  `ALL PASS` or `SOME FAILED (…)`; `web/run_all.sh` counts a check as passed only when its last such line
  contains `ALL PASS`. `web/checklib.mjs` holds the helpers they share (the results list, waiting for an
  expression, the common set-up of the page, the closing summary). `web/golden/` holds the recordings.
  `web/run_all.sh` lists the checks. `web/compare.sh` compares two builds of the page (the build in the folder
  `BASE_DIST`, e.g. the commit before built into `e2e/out/dist-base`, against `web/dist`) with `web/shoot.mjs` (one
  page photographed) and `web/pngdiff.mjs`.
- `golden/parity_graph.mjs`: `plugins/moss-image/build.js` against the image page as it was before the plugin
  pages (`golden/old-gen.js`), over about 480 forms. A deliberate change since is an expected difference,
  listed with its reason. `golden/pagegen_adapter.mjs` gives it (and `comfy_drift.mjs`) the page rules of the
  React page: the bundle `out/page-dist/pagecore.js`, built from `web/src/lib/page`.

Some comments carry section marks (§1.26, D16, T6, …) of the design notes the checks were first written against.
Those notes are not part of the repository; the assertions next to the marks say what is checked.
