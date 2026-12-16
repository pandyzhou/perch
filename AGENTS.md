# AGENTS.md

Perch: one Rust binary (axum) that serves the panel's page (a React app in `web/`, built into the binary) and an API.
It drives the official Colab CLI to hold GPU machines, then runs a Python agent on each machine to deploy plugin
services (ComfyUI with MOSS-Image, llama.cpp, and a speech placeholder).

Read `docs/architecture.md` before changing anything structural: module map, data folder, the agent ↔ panel protocol,
chat and `/v1` behaviour. `README.md` is the user-facing (Chinese) deployment guide. `static/guide.html` is the plugin
authoring reference (`plugin.yaml`, `page:`, build.js, the speech service contract), served by the panel as
`/guide.html`.

## Building and verifying

**CI is the reference.** `.github/workflows/docker.yml` runs, on every push to `main` and every pull request (changes
of only documentation or `e2e/` excepted): `cargo clippy --release --locked -- -D warnings` and `cargo test --locked`;
the checks of the Python that runs on the machines (`tests/python`); the build of the page; `cargo build --release
--locked` in the pinned `rust:<version>-slim-bookworm`; a start of that binary with a fake Colab CLI
(`tests/smoke/smoke.mjs`); and, only when all of these passed, the image, which packs the binary from
`dist/colab-grabber`.

- **Locally**, run what your machine can (the toolchain is pinned in `rust-toolchain.toml`; `web/` and `e2e/` need
  Node 24). Say which checks you ran and which you leave to CI; never claim that a check passed when you did not run
  it.
- **Pinned versions.** `Cargo.lock` is committed and every cargo command runs `--locked`: after a change of
  `Cargo.toml`'s dependencies, update the lock file (`cargo update -p <crate>`, or the workflow `lock.yml` run by hand:
  `gh workflow run lock.yml`, input `update` empty / `all` / a crate name, then commit the lock file from its
  artifact). The compiler is the `channel` of `rust-toolchain.toml` (the workflows read it); the image's Colab CLI is
  the `COLAB_CLI_VERSION` of the `Dockerfile`. Move each on purpose, in a commit of its own.
- **A clippy warning fails CI**, and there is no `rustfmt.toml` and no `cargo fmt` step, with lots of lines past 100
  columns: match the surrounding style, do not reformat files.
- **The machine side.** `src/agent.py`, `src/cg.py`, `src/comfy_setup.py`, `src/gpu_warm.py` and `plugins/*/*.py` are
  compiled with three Python versions, searched for undefined names (ruff, error rules) and unit-tested (`tests/python`,
  standard library only: logic that needs no machine). New logic there wants a test there.
- **Beside the panel.** `src/adopt.py` (embedded too) is run by the panel with the Python that has the Colab CLI
  (`COLAB_PYTHON`, default `python3`), and uses classes of the CLI that are no public interface.
  `tests/python/test_adopt.py` checks it against the CLI the image has: CI installs the Dockerfile's
  `COLAB_CLI_VERSION` for Python 3.12 and sets `NEED_COLAB_CLI`; elsewhere those checks are skipped. After moving the
  CLI's version, that job is what tells whether the script still fits.
- **The panel itself** is started in CI (`tests/smoke`): every route the source declares must say 401 without the
  login (a route that may answer without it goes into `smoke.mjs`'s short lists on purpose), every GET must answer,
  and the data folder of an older version (`tests/smoke/data-2026-12-12`) must still read. A change of what
  `config.json` or `runtime.json` hold wants the data folder of the version before added there. The stand-in CLI
  (`tests/smoke/colab`, with `tests/smoke/cli-python` for the CLI's Python) keeps the CLI's records and Colab's
  machines apart (`FAKE_COLAB_SESSIONS`, `FAKE_COLAB_ORPHANS`, `FAKE_COLAB_NEW`), so the script also plays a grab, a
  machine that is gone and a record the CLI dropped: a change of how the panel talks to the CLI (`src/colab.rs`,
  `src/grabber.rs`) wants its case there, as nothing else runs that code.
- **Running the panel** needs the `colab` CLI (Linux/macOS only), and `DATA_DIR` defaults to `/data`. Build the page
  first (`cd web && npm ci && npm run build`), then `REQUIRE_WEB_DIST=1 cargo run`.
- **The page** is checked three ways. In `web/`: `npm run typecheck`, `npm run lint` and `npm test` (Vitest). In
  `e2e/`: browser checks against a mock of the panel (`e2e/README.md`; with `web/` built,
  `cd e2e && npm ci && bash fetch_fonts.sh && bash web/run_all.sh`); `.github/workflows/web.yml` runs them on pushes
  that touch `web/`, `e2e/`, `plugins/`, `fonts/`, `static/` or `src/comfy_tabs.js`; a red run does not block the
  image, but the change is not ready to deploy. And in CI, `tests/smoke/page.mjs` opens the page against the real
  binary.
- An API change in `src/web.rs` or `src/web/`, or a new page key in `src/page.rs`, needs the same change in
  `e2e/mock/`: the job 「the mock answers like the panel」 (`tests/smoke/contract.mjs`) compares the two and goes red
  when it was forgotten (it does not block the image; a difference that is meant goes into
  `tests/smoke/contract-known.json` with its reason).
- `guard.yml` searches every push (files, file names, commit messages) for the strings of the repository secret
  `PRIVATE_STRINGS`; without the secret (a fork) it searches nothing and passes with a warning. `comfyui.yml` installs
  the newest ComfyUI every day and checks what the MOSS plugin needs from it (`e2e/comfy_drift.mjs`); it also runs
  when the plugin changes.
- Cheap checks: `python -m py_compile src/agent.py src/cg.py src/comfy_setup.py src/adopt.py src/gpu_warm.py
  plugins/*/*.py` and `node --check static/*.js src/comfy_tabs.js plugins/*/build.js`. Remove the `__pycache__`
  directories that `py_compile` leaves behind (they are untracked and pollute `git status`).
- `cargo test` needs no network and no data folder: it is pure logic plus the bundled plugin checks.

## The page is compiled into the binary

- The page is the React 19 app of `web/` (TypeScript, Vite, Tailwind, zustand). `npm run build` writes `web/dist`:
  `index.html` and `ui/`, whose files are named by their content hash. `build.rs` embeds every file of `web/dist`;
  nothing is read from disk at run time. **An edit under `web/` reaches the panel only when the page and then the
  binary are rebuilt.** For a quicker loop, `npm run dev` in `web/` serves the page against the mock of `e2e/`.
- Without `web/dist` the binary still builds (clippy and `cargo test` build that way) but has no page (`/` answers
  503); with `REQUIRE_WEB_DIST=1`, `build.rs` fails when `web/dist/index.html` is missing.
- `GET /` answers `index.html` with `__ASSET_VERSION__` filled in; `/ui/<file>` is cached for good. `ASSET_VERSION`
  (`src/web/assets.rs`) is a sha256 over the crate version, every file of the page's build, PhotoSwipe and the build
  box's two files: the panel tells it to open tabs, which reload when it changes.
- What is left in `static/` is not the page: the build box (`buildbox.html`, `buildbox-prelude.js`: the sandbox that
  runs plugins' build.js), the guide (`guide.html` and its `style.css`) and PhotoSwipe (`vendor/`), each
  `include_str!`-ed in `src/web/assets.rs` with its route. `static/guide.html` and the PhotoSwipe license are left
  out of `ASSET_VERSION`, so doc edits don't invalidate the page cache — keep it that way.

## Agent Python is embedded too

`src/agent.py`, `src/cg.py` and `src/comfy_setup.py` are `include_str!`-embedded into the binary and written to
machines. `AGENT_VERSION` is the first 12 hex digits of `sha256(agent.py + cg.py + comfy_setup.py)`, so **any edit to
them makes the agent on every held machine outdated** and it restarts at the next deployment. (`src/adopt.py` is
embedded as well, but runs beside the panel and is no part of that version; `src/comfy_tabs.js` is embedded into the
shared ComfyUI workspace page. `src/gpu_warm.py`, which keeps an idle GPU at work, is no part of it either: the
keep-alive round of `src/warm.rs` replaces a running copy that differs from the embedded one.)

## The Colab CLI drops sessions

`colab exec` drops the CLI's record of a session when the machine answers 404 or 401, also when the machine is still
assigned (it then costs compute units under no name). Never send a machine its first command with `exec`:
`grabber::arrival` asks for a folder first (`colab ls`, which leaves the record alone). Every command's failure is
searched for the CLI's two sentences (`colab::says_session_gone`, in `colab::run` and for the terminal in `exec.rs`);
`grabber::session_gone` then asks `colab sessions` and removes the machine, or puts the record back (`src/adopt.py`).
A new place that runs the CLI with `-s` should go through `colab::run`, or call `session_gone` itself.

## Invariants pinned by tests

- `src/page.rs` tests `include_str!` the real `plugins/*/plugin.yaml`, so a broken bundled manifest or `page:` spec
  fails `cargo test`. The `plugins/` tree is also copied verbatim into the image (`BUILTIN_PLUGINS_DIR=/app/plugins`).
- `src/web/assets.rs::the_buildbox_policy_is_not_loosened` pins the build box's CSP string verbatim. Loosening it (or
  adding `unsafe-eval` / `allow-same-origin`) means editing that test on purpose.
- `src/plugins/packages.rs::package_hashing_is_unchanged` pins the per-file hashing behind `builtin_sig`. Changing
  that algorithm makes every deployed install look edited, which silently stops bundled plugins from being updated.

## Conventions

- **Language:** Rust and TypeScript comments and `docs/architecture.md` in English. User-facing text — UI labels, API
  error messages, `plugin.yaml` comments, `README.md` and the other files of `docs/` — in Chinese. Chinese tab names
  (素材库, 设置, 创作, 放入素材库 / 丢弃) appear verbatim inside English comments; keep them as they are.
- **Handlers:** return `Json<Value>` built with `json!`, and fail with `ApiError(StatusCode, String)` (Chinese message).
  Routes are declared by feature in `src/web/` and assembled in `src/web.rs`. New `/api/…` routes belong in the
  `protected` router, which applies the login middleware; `agent_routes` (`/api/agent/*`, `/p/…`, `/assets/…`) and
  the public routes (`/v1`, `/mcp`, `/api/probe`, login) authenticate inside their handlers by their own token. Don't
  move a route between routers casually.
- **Events:** one SSE stream (`/api/events`) drives the whole panel; pages reload what an event names. Don't add
  polling.
- **Secrets:** deployment details, hostnames and personal strings stay out of the repository — they belong in the
  environment. The `/data` volume holds credentials that can reach a real Google account; never commit it.
- **Names:** the project is called Perch. The binary and Cargo package (`colab-grabber`), the MCP server key
  `colab-grabber` and the PNG metadata key `colab_grabber` keep the old name on purpose; renaming the last one would
  cut off the parameters of every stored picture.
- **Commits:** lowercase English subject with an area prefix (`chat.rs:`, `web.rs:`, `CI:`, `设置 tab:`), stating the
  effect and the why. History on `main` is linear — no merge commits.
- **License:** GPL-3.0 (`LICENSE`); contributions are made under the same license.
