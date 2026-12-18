# Architecture

How Perch is put together. The user-facing documentation is Chinese (`README.md` and the other files of `docs/`); this file and the code are in English.

Where to look for details:

- **Plugin authors:** the authoring guide in the panel (`static/guide.html`, `/guide.html`; it is the one page that still comes from `static/`, with its style sheet `static/style.css`). It is the reference for `plugin.yaml`, `page:`, build.js and the speech service contract.
- **Interfaces in the browser:** the front end is in `web/`: the page generator and its parts in `web/src/lib/page/`, the runners in `web/src/lib/comfy/`, `web/src/lib/http/` and `web/src/lib/chat/`, the build box's parent side in `web/src/lib/buildbox/` and the Markdown renderer in `web/src/lib/markdown/`.
- **Rules the panel enforces:** `src/plugins.rs` (the package and `plugin.yaml`) and `src/page.rs` (`page:`), with their unit tests.

## 1. The pieces

The panel is one Rust binary (axum) that serves a single-page web app (React, built in `web/` and embedded in the binary) and an API. It drives the official Colab CLI to grab GPU machines and keep them alive. On a held machine it runs a small Python agent, which deploys plugins: ComfyUI with MOSS-Image, Basalt with Qwen4, llama.cpp, and later speech models.

| Where | What |
| --- | --- |
| `src/main.rs` | startup: config, built-in plugins, state, background loops, the HTTP server |
| `src/state.rs`, `src/state/runtime.rs` | `AppState` and `Acct` (one per account), validated startup snapshots, serialized `runtime.json` writes and bounded retries |
| `src/config.rs` | `config.json`: accounts, the shared task settings, MCP, probe, download tokens, plugins, API tokens |
| `src/auth.rs` | the panel login (one admin), sessions, hashing and token helpers |
| `src/colab.rs`, `src/colab/` | the Colab CLI process and environment; `output` (parsing and typed missing-record signals), `oauth` (in-page login), `usage` (compute-unit balance) |
| `src/adopt.py` | built into the binary, run beside the panel with the Python that has the CLI: puts back the CLI's record of a session |
| `src/grabber.rs`, `src/grabber/lifecycle.rs` | the grab and keep-alive loops, commands on held machines, assignment checks, recovery, release and replacement |
| `src/exec.rs` | running code on a held machine (the 终端 tab, MCP) |
| `src/expand.rs` | the 扩写 of the plugin pages: the outside model (OpenAI Chat Completions or Anthropic Messages) and the models its service lists (获取模型), the default instruction (`expand_system.txt`), the settings as a page sees them (no key) |
| `src/probe.rs` | machine probes (GPU, memory, disk); `probe::metrics` (the monitoring history on disk) |
| `src/warm.rs`, `src/gpu_warm.py` | keeping an idle GPU at work: `gpu_warm.py` (embedded) runs on the machine; `warm.rs` starts it, keeps it in step with the `gpu_warm` setting and turns what it reports into log lines |
| `src/mcp.rs` | the MCP server (`/mcp`), for AI assistants |
| `src/plugins.rs`, `src/plugins/` | installed plugin registry and views; manifest and validation, packages and archives, built-in updates, edits, settings, models and deployment plans |
| `src/page.rs` | the typed `page:` section and its checks |
| `src/agent.rs`, `src/agent/` | machine tokens and embedded scripts; deployment coordination, instances, views, syncs, static mirror and WebSocket transport (`service_request` and the `/p/…` proxy) |
| `src/agent.py`, `src/cg.py`, `src/comfy_setup.py` | the machine agent, plugin helper and shared ComfyUI installer (embedded in the binary) |
| `src/comfy_tabs.js` | embedded in the binary and added to the shared ComfyUI workspace page: it opens each deployment's default workflow as a tab (§4.6) |
| `src/library.rs` | the 素材库: generated files and uploads, thumbnails, sidecars, the keep/discard flow |
| `src/inference.rs` | shared SSE framing, per-instance request counts, model IDs and deployment-specific capability caches |
| `src/chat.rs` | the chat engine: conversations, presets, pictures, generation owned by the panel |
| `src/openai.rs` | the model API (`/v1`: OpenAI Chat Completions, Anthropic Messages, OpenAI Responses) and its tokens and usage |
| `src/web.rs`, `src/web/` | HTTP assembly and login middleware in the root; handlers and route declarations by feature; `assets.rs` owns the embedded page and its files, the page fingerprint (`ASSET_VERSION`), caching and build box CSP |
| `build.rs` | embeds every file of `web/dist` (the front end's build) in the binary at compile time |
| `web/` | the page: a React 19 app in TypeScript (Vite, Tailwind, zustand), built into `web/dist` (`index.html` and `ui/`, whose files are named by their content hash). It holds the shell and the tabs (状态, 终端, 抢机, 账号, MCP, API, 设置), the SSE events, the 创作 pages with their generator and runners, the 素材库, the 插件 page, the chat and the Markdown renderer |
| `static/buildbox.html`, `buildbox-prelude.js` | the sandbox that runs plugins' build.js |
| `static/guide.html`, `style.css` | the plugin authoring guide and its style sheet |
| `static/vendor/` | PhotoSwipe (the lightbox) and its license |
| `plugins/<id>/` | built-in plugins: `moss-image`, `llama-chat`, `tts` |

Comments in `web/src` and `e2e/web` that name `static/app.js`, `static/components.js` and other files of the old front end point to the front end as it was up to commit `4493bd1` (`git show 4493bd1:static/app.js`).

**Tabs:** 状态 (overview: each account's state and compute units, the held machines, monitoring), 创作 (one sub-page per enabled plugin, then 素材库 and 插件), 终端, 抢机 (the task settings all accounts share; each candidate row is one account's (a row from before rows had accounts is the default account's); 开始抢机 starts every account that has rows and is not grabbing, after a confirmation for those that would grab one more, and 停止抢机 stops them all; under the list each account's part: what it grabs, its state, compute units and progress; the live log), 账号, MCP, API and 设置 (panel-wide settings: `GET`/`PUT /api/settings`, results straight into the 素材库, and the 扩写 card: the outside model and the instruction; the stream's `hello` carries them, without the key, and a `settings` event follows every change).

**Events:** the browser holds one SSE stream (`/api/events`). It begins with `hello` (page version, boot ID and public settings); subsequent events are `status`, `log`, `config`, `plugins`, `instance`, `agent`, `library`, `chat`, `openai`, `settings`, `probe`, `usage` and the exec events. Pages reload what an event names; nothing polls.

## 2. Running it

- **Image:** a Docker image built by GitHub Actions (`.github/workflows`). It contains the binary, the Colab CLI (Python), fonts and the built-in plugins (`BUILTIN_PLUGINS_DIR=/app/plugins`).
- **Builds:** CI is the reference (local builds: `README.md`, 参与开发, and `AGENTS.md`). It runs clippy (a warning fails it), `cargo test` (both without the front end: without `REQUIRE_WEB_DIST`, `build.rs` builds the binary with no page), the checks of the Python that runs on the machines, the front end build (`npm ci`, `npm run build` in `web/`), the release binary (which embeds the built `web/dist`; with `REQUIRE_WEB_DIST` set, `build.rs` fails when `web/dist/index.html` is missing) and then the Docker build; the browser checks and the search for private strings (§10) run in workflows of their own.
- **The page:** the binary holds the build of `web/` (`web/dist`, embedded by `build.rs`); nothing is read from disk. `GET /` answers its `index.html` with `__ASSET_VERSION__` filled in (`<html data-version="…">`) and `Cache-Control: no-cache`. `GET /ui/<file>` answers a file of the build (the hash is in its name, so it is cached for good: `public, max-age=31536000, immutable`; a name that is no file gets 404); like the fonts, it needs no login, the page asks for it. The build box (`/buildbox.html`, `/buildbox-prelude.js`) and PhotoSwipe (`/vendor/`) are asked for with `?v=<version>` and kept for good under the current version, `no-cache` otherwise; `/guide.html` and its `/style.css` are always `no-cache`. `ASSET_VERSION` is a hash over the crate version, every file of the React build, PhotoSwipe and the build box's two files: the panel tells it in `GET /api/status` and in the `hello` event, and open tabs reload when it changes. Without a build in `web/dist` (clippy and tests build that way) `/` answers 503.
- **Data:** everything lives in the data folder (`/data` in the container, a volume).
- **Admin:** user and password come from the environment or a file in the data folder (`main.rs`).
- **Network:** the server listens on one port. Put it behind a reverse proxy with TLS. Plugin web UIs are served on the same origin under `/p/…` (see §4.6), so the panel's login covers them.

### Data folder

| Path | What |
| --- | --- |
| `config.json` | settings (see `config.rs`); written atomically, permissions restricted |
| `runtime.json` | held machines, pending grabs, keep-alives, probe and agent token hashes, instances; validated with the configuration before starting any task |
| `plugins/<id>/` | installed plugin packages (edited in the panel) |
| `plugin-data/<id>/<sync>/` | files of a plugin's `shared` syncs |
| `plugin-static/<id>/<version>/` | a plugin's published static web UI (the three newest versions) |
| `library/generated/<plugin>/…`, `library/uploads/…` | the 素材库; `<file>.json` next to a file is its sidecar |
| `library/.thumbs/` | thumbnails and view-size JPEGs, made on demand |
| `chat/` | conversations, presets and chat pictures |
| `openai-usage.json` | the API tokens' daily usage |
| `metrics/` | monitoring history |

## 3. Accounts and machines

- **Accounts.** An account is only a Colab login (OAuth in the page, or an uploaded ADC file). The task settings, plugins and 素材库 are shared by all accounts.
- **Grabbing.** The grab loop asks Colab for the candidates of the task settings in order, the stronger machine first: an account tries the rows given to it (`Candidate::applies_to`). A new machine's session is named after its model and the time, in the panel's time zone (`TZ_OFFSET_HOURS`): `l4-1213-1911`, with `-2`… while a held machine of any account, or an attempt that may have left a session behind, has that name (machines are found by session name whatever their account). A held machine is kept alive by a keep-alive command at an interval. A machine Colab takes away is reported and forgotten.
- **Shared task changes.** A successful task change (HTTP or MCP) sends a `config` invalidation. Clients reload `/api/config` on that event and on reconnect, deferring reloads during edits. The page includes the previous server snapshot as `expected` alongside a PUT's fields, and the plan seen at click time as `expected` in a start POST. A mismatch returns 409 without overwriting settings or starting that account. The first round uses the checked snapshot; later rounds read the latest settings. Older callers can omit `expected`.
- **A new machine has to answer.** `colab new` is done as soon as Colab has assigned a machine, which then may not be reachable yet, and which Colab now and then takes back within seconds. So the grab first asks the machine for a folder (`colab ls`, `grabber::arrival`, which unlike `colab exec` leaves the CLI's record alone when the machine answers 404): the machine is held, and gets its first command (the probe), once that works. While it does not, Colab's list (`colab sessions`) tells whether the machine is still assigned: missing there twice in a row, the attempt has failed after all and the grab goes on; still assigned and silent after 90 seconds, the machine is held all the same, and what its first command meets is dealt with as below.
- **The CLI's records.** The CLI can drop its local record after an `exec` gets 404 or 401, even for a machine that is still assigned. The adapter reports `colab::MissingRecord` on a failed command; it does not call the grab loop. The terminal and commands on held machines pass this signal to `grabber::observe`. The lifecycle module asks `colab sessions` and matches the session name or its endpoint (`colab::endpoint_of`). A keep-alive uses the same check after repeated failures and near the 24-hour limit. Unavailable or unrecognizable lists do not confirm a loss.
  - not on the list: the machine is gone and leaves the panel now, not after rounds of failed keep-alives during which a deployment could only fail; with `regrab_on_lost` a kept-alive machine is replaced;
  - on the list under no name (`[?]`): the machine is there and costs compute units, only the record is missing. `src/adopt.py` writes a new one with the CLI's own classes, as `colab new` would have, with the proxy token of the listed assignment; the next command starts a new kernel. Should that fail, the machine stays on the panel and the log says so; 释放 stops such a machine by its endpoint.
- **Concurrent operations.** An account has one claim per session being checked or released. Only the owner can remove that machine, clean up its deployment, probe and terminal, and decide whether to replace it. The loss and its replacement count are checkpointed together. A cancelled grab retains its slot until the last allocation check finishes. A conflicting release fails before touching the keep-alive; a failed remote stop restarts the previous loop unless the user explicitly stopped it in the meantime. HTTP task stop cancels only the grab, MCP `stop_task` also stops keep-alives. Both entry points share release and kernel restart; `force` only detaches the machine from the panel.
- **Restarts.** Invalid configuration or runtime data stops startup before plugin changes. A pending grab checks for unrecorded assignments before continuing. The snapshot writer retries the latest state after 1, 2 and 4 seconds, never the remote action.
- **Colab's limits:** a held machine lives at most 24 hours, and its compute units are polled (`colab::usage`).
- **Probes.** An agent on the machine (or an external probe) reports GPU, memory and disk samples. They feed the 状态 tab's live values and the history (`probe::metrics`).
- **GPU setup.** On first arrival of a responsive GPU, a detached, bounded `comfy_setup.py` prepares `/content/ComfyUI` and `/content/cg/comfy-venv` after the optional probe attempt. It needs no panel callback. CPU, TPU, silent arrivals and restored sessions do not trigger this job. An installation lock and dependency fingerprint let the first shared deployment wait, repair or reuse the result without fetching any models at arrival. The installer preserves the checkout, fills missing Git history/tags and never switches an existing revision.
- **GPU warm-up** (task setting `gpu_warm`, on by default). A responsive GPU arrival also starts `/content/cg/lib/gpu_warm.py` detached with Colab's own Python, which has torch and transformers. Its supervisor (standard library only) polls nvidia-smi every 2 s. While no other process uses the GPU (none in the compute apps, under 1 GiB used, utilization under 20 % in two polls), it runs a worker every 2–4 minutes that generates with Qwen3-0.6B (a pinned revision, downloaded once to `/content/cg/gpu-warm-model`) for about 15 s. Another process on the GPU stops the worker within seconds; a minute of idle GPU resumes. A deployed service keeps its memory, so the warm-up stays paused while one runs. Every keep-alive round appends `warm::control_code` to its command: it starts or stops the program as the setting says (`gpu-warm.off`), replaces a copy that differs from the embedded one, and prints the events the program appended to `gpu-warm.events` (`ready`, `paused`, `resumed`, `failed …`), which `warm::reports` turns into log lines. Machines without nvidia-smi are left alone.

## 4. Plugins

A plugin is a folder with a `plugin.yaml`, optional machine scripts and optionally a `page:` section with a `build.js` for its 创作 sub-page. Plugins may run a private service or opt into a machine-wide `machine.runtime: comfyui` with a default `machine.workflow`. The page runner alone does not opt in. Models and graphs are plugin-owned. Services writing under `gen/new/` use the keep/discard flow.

### 4.1 On the panel

The catalog reads and validates packages without calling into running agents. `plugins/planning.rs` takes a loaded plugin, a settings snapshot, the requested variant, machine details and a nonce. It produces a frozen plan without credentials. Only `wire` adds secrets and declared download tokens, immediately before `want` is sent.

- **Install:** from a zip or a URL. A new version overwrites the installed one; running machines keep what they deployed until they deploy again.
- **Edit:** in the panel. Saving `plugin.yaml` checks it first; problems name file, line, column and path.
- **Other operations:** enable, disable, delete, export. A disabled plugin has no 创作 sub-page and cannot be deployed. Delete and disable are refused while the plugin runs on a machine.
- **Settings:** typed (text with an optional `pattern`, number, bool, select, secret, models). Secrets are never sent back to the browser. `live` settings and model lists reach running instances at once; others apply at the next deployment.
- **Download tokens:** HuggingFace and Civitai tokens are shared by the plugins that declare them, and sent only to those hosts.
- **Built-ins.** `plugins/` of the image holds them. At start, a missing built-in is installed unless the user dismissed it (deleted it). An installed built-in that was never edited is replaced by the bundled version: its package signature still equals `builtin_sig`, recorded when the panel installed it (`plugins::update_unedited_builtins`). An edited one is left alone, and its page offers the update. The signature algorithm must not change, or recorded signatures stop matching.
- **Placeholder plugins** (`placeholder:`) show their page in a 「还没有接模型」 state and cannot be deployed.

### 4.2 Deployment and instances

The panel keeps one agent per held machine and one instance per deployed plugin. `agent/deployment.rs` coordinates catalog writes, deployment, stop, agent startup and `hello`/`want`. A successful package edit refreshes instance views, not the running plan. Live settings and models update that plan without replacing its nonce. `agent/instances.rs` owns phase transitions and persistence, while `agent/views.rs` projects that state into panel events and ready instances.

- **Instance fields:** plugin, variant, `nonce`, phase (`deploying`, `ready`, `failed`), step, progress, error, times, the last log lines, package signature and static version.
- **Deploy** (`POST /api/plugins/deploy`):
  - The panel checks the machine, the plugin, the required settings and the GPU; VRAM only warns.
  - It creates the instance with a new nonce. A deployment of the same plugin on that machine is replaced.
  - It starts the agent through `colab exec` if needed, then sends it `want`.
- **Stop:** removes the instance. Private services stop with the plugin. Shared deployments release a lease; the last one leaves the process running until the ComfyUI queue drains. Files stay on the machine.
- **Agent version.** The first 12 hex digits of sha256(agent.py + cg.py + comfy_setup.py). An outdated agent is restarted at the next deployment or on demand. Shared plans require `comfy_runtime: true` in `hello`; an old agent cannot mark a missing start command ready.
- **Adoption.** Services run in their own process group and survive an agent restart; a new agent adopts every live one from `state.json`. After a panel restart, instances are restored from `runtime.json` and wait for their agent to reconnect.
- **Changed since deployed.** `changed` compares a machine signature that leaves out what machines do not use: `page:` and `api:`, comments, the build file and the package's `README.md`, so an edit of the page or of the description needs no redeploy. A deployment recorded while `README.md` still counted carries the signature as it was computed then (`Installed::machine_sig_before`), so updating the panel does not mark running deployments. `settings_changed` compares the current non-live settings with the deployed ones. The machine bar and the 插件 page show both.

### 4.3 Agent ↔ panel protocol

- **Authentication:** every agent call and the WebSocket carry `Authorization: Bearer <machine token>`. The panel finds the machine by the token's hash. During agent replacement, a CLI timeout alone cannot revoke the new token: both hashes remain valid in memory until the replacement's `hello` retires the old one. The snapshot still stores one hash (the connected old agent's on fallback, otherwise the replacement's). A forgotten machine's token is dropped, and its agent stops.
- **HTTP endpoints for the agent:**

  | Endpoint | Purpose |
  | --- | --- |
  | `/api/agent/ws` | the WebSocket: tunnel and control |
  | `POST /api/agent/status` | progress lines, steps and phases of an instance (ignored for a stale nonce) |
  | `GET /api/agent/package` | the plugin package as .tgz |
  | `/api/agent/files`, `/api/agent/file` | sync file lists, downloads, chunked uploads, deletes (only declared syncs of deployed plugins) |
  | `/api/agent/static` | publishing a plugin's static web UI |

- **WebSocket frames:** binary, 1 byte type + 4 bytes stream id (big endian) + payload. HTTP and WebSocket streams are tunnelled to a plugin's service (target `t` = plugin id) or to the agent itself (`_agent`: logs, state). Control messages are JSON on stream 0 (`T_CTRL` 0x30, `R_CTRL` 0xB0).
- **Control:**
  - The agent opens with `hello`: its version and the services it runs.
  - The panel answers, and repeats after every change, with `want`: the full list of `DeployConfig`s.
  - The agent reconciles. Same plugin and nonce: keep the service, applying a changed live part. Otherwise: deploy anew. Not listed: stop.

  `agent/transport.rs` registers each stream before sending the request and owns cancellation even while waiting for headers. A closed tunnel rejects new requests. If the tunnel closes before the end frame, the reader gets an error, not a successful end of a partial answer.
- **`DeployConfig`:** everything resolved by the panel: env, settings, commands, health check, timeouts, downloads with headers, syncs, mirror and the live part. The agent knows nothing about `plugin.yaml`.

### 4.4 On the machine

| Path | What |
| --- | --- |
| `/content/cg/colab_grabber_agent.py` | the agent; `/content/cg/lib/cg.py` is on `PYTHONPATH` for plugin scripts |
| `/content/cg/state.json`, `agent.log` | the agent's services (for adoption) and log |
| `/content/cg/comfy-setup.log`, `/content/cg/comfy-service.log` | detached installation and shared server output |
| `/content/cg/plugins/<id>/pkg/` | `$CG_PKG`: the package, replaced at every deployment |
| `/content/cg/plugins/<id>/work/` | `$CG_WORK`: kept between deployments |
| `/content/cg/plugins/<id>/run/` | `$CG_RUN`: setup, service and background logs, `settings.json` |

- **Scripts:** a plugin's setup and start scripts get `CG_*` variables (port, folders, settings as `CG_SET_<ID>`) and the declared tokens.
- **Progress:** they report with `::step::` and `::progress::` lines, or the `cg` helpers (`step`, `progress`, `warn`, `run`, `download`, `settings`, `expand`). Downloads resume and are checked by size.

`SharedComfy` owns the single process group, health check, restart budget and port. Only its top-level `comfy` record in machine `state.json` contains its PID and start ticks. A shared worker has no private service PID; it keeps its own setup, background, model list and nonce. Server startup uses the shared interpreter and never a plugin's credential-bearing environment. Incompatible launch flags or a legacy exclusive deployment block attachment rather than restarting a running queue. Cold setup (including dependency and node changes) excludes startup. When joining an existing service, setup runs with `CG_COMFY_RUNNING=1` and cannot change dependencies or nodes, so the watchdog can restart a crashed service without waiting for that script. Lease changes do not wait on setup or health checks. Model writes serialize by destination under `models/`; the record holds a source hash and known constraints, not the URL or headers. A verified SHA-256 allows reuse across sources. Only the original source can resume a partial transfer; switching source discards the partial and its aria2 map under the destination lock.

### 4.5 Syncs

A sync is a folder on the machine kept in step with the panel.

| Mode | What it does |
| --- | --- |
| `shared` | files the panel keeps for every machine, e.g. a compiled llama-server per GPU type |
| `uploads` | the 素材库's uploads, filtered by kind (reference pictures and voices) |
| `outputs` | generated files: they reach the 素材库, files under `gen/new/` first wait for a keep or discard |

`agent/sync.rs` checks the deployment's declarations and transfer limits. `library.rs` isolates partial files by account, session, plugin, sync and deployment nonce. It serializes final name selection and placement across machines and remembers names per deployment, without holding the agent lock during file I/O. Metadata and keep/discard decisions, including ones made before a file arrives, stay in the library.

Every shared plan declares the same user/input/output syncs. The agent runs one workspace sync loop and reuses the historical MOSS ledgers. The initial deployment restores the workspace before setup writes templates. Background sync (including after adoption) retries each folder independently so a workflow outage cannot block output uploads. The panel checks the requesting instance before mapping `user` to `plugin-data/moss-image/user`. The page runner prefixes the basename with `cg_<plugin>_` under `gen/` or `gen/new/`; marked files wait for that plugin, and unmarked native outputs use one active instance (prefer MOSS). Plugin-private state stays separate.

### 4.6 Plugin web UIs and the proxy

- **The proxy:** `/p/<account>/<session>/<plugin>/…` reaches a plugin's service through the agent's tunnel (HTTP and WebSocket), behind the panel login, on the panel's origin. By design, plugin UIs are not isolated in a separate origin: the login covers them and no second address is needed.
- **Shared workspace:** `/p/<account>/<session>/_comfy/` resolves to a connected, ready shared deployment for both HTTP and WebSockets. The individual plugin endpoints still serve the runners. The alias page, mirrored or proxied, embeds `src/comfy_tabs.js`: reconcile the authenticated machine snapshot on readiness events, then use ComfyUI's native workflow store to append each deployment's default path in the background, without replacing the active graph. Missing paths or incompatible front ends fall back to a manual open.
- **The static mirror:** a plugin may publish its static web UI to the panel (`mirror`), so pages load from the panel instead of through the tunnel. Hashed assets are cached for good.
- **The tab label:** the UI's page itself (`/` or `/index.html`) gets a small script before `</head>` that keeps the machine's GPU and grab time in front of the title (`L4 12-13 19:11 · ComfyUI`), so the tabs of several machines tell apart. It goes into the mirror's copy as it is served, and into the service's own answer when that is plain HTML of a known small size (`agent::mirror::with_tab_label`).
- **`agent::service_request`:** the panel itself calls a service through the tunnel. The chat engine and the API use it.

### 4.7 The built-in plugins

- **`moss-image`:** MOSS-Image models, custom nodes and templates for shared ComfyUI. Only `MOSS-Image_T2I.json` is the default tab.
  - Variants: standard, quality, and lowmem for a T4 with little RAM (the official w4a8 text encoder, low-RAM ComfyUI flags; never picked automatically).
  - Its page has four modes (t2i, edit, control, img2img), sizes up to 4 MP, prompt enhancement with its own text encoder, LoRAs and models from Civitai or HuggingFace.
- **`basalt-chat`:** a pinned Linux x64 Basalt release on G4. Setup checks compute capability 12.0 and installs Python dependencies in a private venv before the agent downloads the chosen Qwen4 pack (MXFP8 or NVFP4). Basalt's single-model `/props` waits for loading and provides the same context and vision fields as llama-server. Context, concurrency, cache, drafter, vision and model alias are deployment settings. Its `web_ui` is Basalt's own status page: the page and its request monitor (`/api-monitor`) use relative addresses, so both work under `/p/…`; only the monitor's "Back to Basalt" link points at `/`, the panel.
- **`llama-chat`:** llama.cpp's llama-server at a pinned release.
  - It is compiled once per GPU type and kept in a `shared` sync (falls back to the official CUDA build).
  - The model is a GGUF link in the settings, with an optional mmproj for pictures.
  - It declares `api: {kind: openai-chat, caps: llamacpp}`.
- **`tts`:** the speech placeholder. Its page, the http runner and the 素材库 handling are ready, and its service contract is in `plugins/tts/README.md`. Wiring a model means writing that service and removing `placeholder`.

## 5. 素材库 (library)

- **Sections:** generated files (by plugin) and uploads (from the page or from machines' uploads syncs). Images, sounds and videos are shown.
- **Browsing:** The main grid keeps ten recently visited pages in memory and prefetches the two adjacent lists while the event stream is open. Each page holds up to 60 items. Scroll offsets are relative to the library card. Filter changes, relevant library events and logout discard cached lists. The panel shares a sorted file index per AppState. A library event retires the index before broadcast. Concurrent readers share one scan per generation, with sidecars and image facts read only for the requested page. Both caches expire on access after 60 seconds. The refresh button bypasses both with `GET /api/library?refresh=1`.
- **扩写 (prompt expansion).** A prompt input with `expand: true` (a mode's `override` may turn it off) gets a 扩写 row: the chosen model rewrites the prompt into the box, for the user to read and change before submitting; the generation itself never expands. 外部模型: `POST /api/expand {prompt}` — the panel calls the 设置 tab's outside model (OpenAI Chat Completions or Anthropic Messages, `src/expand.rs`; the key stays on the panel, a page sees only whether it is set and its last characters). The 设置 tab's 获取模型: `POST /api/expand/models {kind, base_url, api_key?}` returns `{models: [{id, name?}]}`, what the service lists (`GET <address>/models`, Anthropic's `/v1/models` in pages), asked with the card as it is, nothing saved; a key left out is the saved one. Picking a model only fills the box. 机器上的模型: build.js `expand(form, ctx)` returns `{prompt, text}`, a workflow that only writes with the text encoder, which the comfyui runner (`runText`) submits under another client id, outside the job list, and reads back from the history. Both follow the instruction of the 设置 tab (`settings.expand.system`; empty is the default, `src/expand_system.txt`, ComfyUI's official MOSS-Image template), passed to build.js as `ctx.expandSystem`.
- **Straight in, or keep or discard.** The 设置 tab's 「生成的图片和声音直接放入素材库」 (`settings.auto_keep` in config.json, on by default) decides where the pages tell the service to save: with it on, every page saves under `gen/` and new files are in the 素材库 at once. With it off, outputs declared `pending: true` save under `gen/new/` and wait on the page for 放入素材库 or 丢弃: kept files move into the generated folder, and discarded ones are deleted on the panel and the machine.
- **Serving:**
  - Originals are served with Range support.
  - Thumbnails, and a view-size JPEG (at most 2048 px) for the lightbox, are made on demand.
  - Answers carry ETag and Last-Modified (304, If-Range). Addresses with `v=<mtime>` are immutable.
- **Sidecars:** `<file>.json` holds `title`, `text` (a reference voice's 参考文本) and generation `params`. They are never listed, and move or go with their file. `PUT /api/library/meta` sets or clears title and text.
- **Page actions:** pictures and sounds offer the pages' actions, such as 复用参数, 拿去对话 and 用作参考音色. `pageItemActions` asks every page.

## 6. Generated pages

Every enabled plugin with a valid `page:` gets a 创作 sub-page, built by the page generator (`web/src/lib/page/`) from the spec. Plugins are ordered by kind: image, chat, speech, then the rest.

- **Layouts:** `studio` (form beside the results), `simple` (one column) and `chat` (`web/src/lib/chat/`).
- **Runners** (`web/src/lib/comfy/`, `http/` and `chat/`), each behind the same interface: lists, connect, prepareFile, submit, cancel, recover and fileUrl.
  - `comfyui`: ComfyUI's API and WebSocket.
  - `http`: JSON requests, then `parse` of the answers and polling. It is used by the speech plugin.
  - `openai-chat`: the chat engine's browser API.
  - `PendingFiles`: the waiting files and verdicts, shared by the file-producing runners.
- **Parts** (`web/src/lib/page/` and the components that draw them): machine bar (one picker; for a plugin with a `web_ui`, a row per held machine with a radio button that picks the page's machine and its own 打开 button, and above them, once per browser, the page's `web_ui_hint`), mode bar, form inputs (text, numbers, selects, seed, size, images, audio with recording to WAV, LoRAs), stage, strip, verdict box, text output, job list and the 素材库 picker.
- **build.js:** turns form values into the service's request (`build`), and optionally reads answers (`parse`), checks forms (`validate`), describes old items (`describe`) and restores their forms (`fromParams`).
  - **The build box:** it runs in a sandboxed iframe (`/buildbox.html`, its own CSP, no network) inside a Worker, with time and size limits. Only functions build.js declares can be called. Errors come back with line and column. A browser without Worker isolation refuses to run plugin code.
- **State in the browser:**
  - `cg-page:<plugin>`: forms per mode;
  - `cg-page:<plugin>:jobs`: the runner's jobs;
  - `cg-page-client`: the browser tab's client id. A shared runner derives a per-plugin id for both `/prompt` and `/ws` so progress sockets do not evict one another.

  A page with `migrate: moss-gen` takes over the old image page's browser state and gives old pictures' parameters a home.

  The ComfyUI runner keeps the resolved inputs of each open prompt in the tab. A complete list of held machines that no longer contains the job's account and session moves it to `lost` with `lostFrom` recording its previous state. The recovery list spans machines. Disconnects leave the jobs open for the queue and history check on reconnect. Only a user action rebuilds a retired prompt for the selected deployment, using the saved inputs (older jobs use the plugin's metadata decoder). A new prompt ID replaces the retired record in the same storage write.

## 7. Chat

Chat and the external API share one `InferenceState` in `AppState`. It counts in-flight work by account, session and plugin, releasing each attempt when its guard drops. Model and capability cache hits also require a matching deployment nonce. Both clients use `inference::SseParser` for framing; the chat engine interprets completion deltas, while `openai.rs` retains the protocol-specific event names, errors and accounting.

### 7.1 The engine (`src/chat.rs`)

- **Storage:** conversations are JSON files under `chat/`, written atomically, with message versions for regenerate. Presets have their own file. Pictures are stored by hash, resized for the model, and sent as data URLs.
- **The panel owns each generation.** It runs as a task on the panel, so an answer keeps going and is saved while no browser is open.
  - The browser follows it as SSE: `start`, `sync`, `delta`, `done` and `error`.
  - The browser can re-attach (`GET /api/chat/gens/<gen>`) and stop it.
- **Requests:** the system prompt, the history (old pictures as placeholders), thinking on or off (`reasoning_effort` and `chat_template_kwargs`), and parameters from the page's build.js or its inputs.
- **Caps per deployment:** context size, vision, and thinking levels, read from the backend's llama.cpp-compatible `/props` and cached per deployment.
- **Model id:** the model setting, else the service's own id, else the plugin id.
- **Limits:** 8 generations at once from pages; 600 s for the first byte; no read timeout while streaming.

### 7.2 The chat page (`web/src/lib/chat/` and its components)

- **List and header:** a conversation list with search, and a header with rename, export (Markdown, or a zip with pictures), system prompt and presets, parameters and delete.
- **Thread and composer:**
  - The thread renders Markdown as it streams (`Md.stream`, DOM only, no HTML from outside) and shows thinking with its time.
  - Messages have versions ‹1/3›, regenerate, edit-and-resend, copy and delete.
  - The composer takes pictures from files, paste, drop or the 素材库, and has the thinking control.
- **Phone:** the list becomes a drawer.
- **Each chat plugin's open conversation, last machine and drafts** are kept in the browser.

### 7.3 The model API (`src/openai.rs`)

- **Routes:** `GET /v1/models`, `GET /v1/models/<id>`, and three request shapes, each streaming or not:
  - OpenAI Chat Completions, `POST /v1/chat/completions`;
  - Anthropic Messages, `POST /v1/messages` (and `/v1/messages/count_tokens`);
  - OpenAI Responses, `POST /v1/responses` (and `/v1/responses/input_tokens`).

  Both llama-server and Basalt speak all three main protocols. Token-counting support varies by backend. Only a Chat stream gets `stream_options.include_usage`. Streams go on event by event with their `event:` names, and the answer names the model as the list does. Other `/v1` paths answer `unsupported_endpoint`.
- **Errors** have the request's shape: Anthropic's on `/v1/messages` (and on body-less requests carrying `anthropic-version`), OpenAI's elsewhere. llama-server's own errors are reshaped the same way. The model list carries OpenAI's fields and Anthropic's.
- **Tokens:**
  - Named `cgk-…` tokens are created in the API tab and shown once, and sent as `Authorization: Bearer` or `x-api-key`. Only a SHA-256 is kept, and comparison is in constant time.
  - Tokens can be revoked; deleting needs a revoked token.
- **Routing:** among the ready instances of plugins whose `api.expose` is on, the request's model resolves by model id, then plugin id, then the only running model. The least busy instance is chosen, including requests from chat pages. Only a failed connection or a 502/503 can move the request to one other instance. A header timeout is final; the body is never replayed after a successful response head. The chat page still uses the machine the user selected.
- **Usage:** requests and tokens per token per day, kept 90 days in `openai-usage.json`. The counts come from the service's usage in each shape: Chat's `usage` (requested for streams); Messages' `message_start` and `message_delta`, the cached part of the prompt included; Responses' `response.completed`. A stream cut short counts its content chunks. Token-counting calls are not counted.
- **Limits:** per token, 4 in flight and 120 a minute; 16 in flight overall; 2000 messages; a 32 MB body.
- **Other:** answers that take long get a heartbeat (SSE comments, or spaces before a JSON body) against proxy timeouts. CORS allows any origin, because the credential is an API token.

## 8. Speech (placeholder)

- **The page** (`layout: simple`, `runner: http`): text, a reference voice from the 素材库 or recorded in the browser, emotion and speed.
- **The request:** build.js sends text, voice, `voice_text` (the voice's 参考文本), emotion and the output prefix.
- **The service contract** (`plugins/tts/README.md`): submit, poll with progress, files written under `gen/new/` (kept or discarded on the page), cancel, and voice lists.
- **Sounds in the 素材库:** they have players, titles and 参考文本. A sound picked from the generated section for an input is first copied into uploads, so the machine receives it.

## 9. Security notes

- **The panel login:** one admin, with a session cookie. Every route except the login, the agent endpoints (machine token), `/v1` (API token) and the MCP endpoint (its own token) requires it.
- **Plugin code:** build.js runs isolated in the build box. Plugin web UIs share the panel's origin by design, and a plugin's scripts run on your machines: install only plugins you trust.
- **Secrets:**
  - The MCP token grants all tools. After both startup snapshots validate, the panel generates a missing token once and saves it in `config.json`. Only the active MCP tab fetches it through the login-protected `GET /api/mcp` (`no-store`). The tab drops the snippets on exit. An enabled, unrestricted token from a hash-only configuration remains valid by its hash. An explicit admin `POST /api/mcp/token` replaces the token and revokes the old hash too. The upgrade fixture is in `tests/smoke/data-2026-12-17`.
  - Download tokens and plugin secrets are never sent to the browser, and headers with tokens go only to the hosts that need them.
  - Machine and API tokens are stored as hashes.
- **No secrets in the repository.** Deployment details (domains, servers) belong in the environment, not in the code or docs.

## 10. Development

- **CI decides.** A push to `main` runs clippy with `-D warnings`, `cargo test` (the plugin and page checkers, the chat and API logic), the machine side's checks and the Docker build. The workflow publishes the image, tagged `sha-<short>` and `latest`, only when all of them passed.
- **Pinned versions.** A build takes nothing newer by itself: the dependencies are the ones of `Cargo.lock` (every cargo command runs with `--locked`; the workflow `lock.yml`, run by hand, can write a new lock file and hand it over as an artifact to commit, for a checkout without cargo), the compiler is the one in `rust-toolchain.toml` (the workflows read it, the release build's container image included), and the image's Colab CLI is the `COLAB_CLI_VERSION` of the `Dockerfile` (the panel reads the CLI's output). Each moves on purpose, in a commit of its own. The base images' patch releases and the runner's Chrome are left to float.
- **The machine side** (`tests/python`). `src/agent.py`, `src/cg.py`, `src/comfy_setup.py` and `src/gpu_warm.py` are built into the binary for use on the machines, and the plugins' scripts are sent there, so a mistake in them shows only on a machine. CI compiles them with the Python versions Colab had lately and the next one, searches them for undefined names (ruff, the error rules only) and runs the unit tests of what needs no machine: the markers scripts print, a deployment's settings, the plans of a synced folder (what is sent, taken, removed), what a new agent does with the services it finds, that a package cannot write outside its folder, and when the GPU warm-up runs, pauses and resumes (with nvidia-smi and the worker played by fakes). `src/adopt.py` runs beside the panel and uses classes of the Colab CLI that are no public interface: its tests (`tests/python/test_adopt.py`) run against the CLI the image has (the Dockerfile's `COLAB_CLI_VERSION`, installed for the image's Python), so a CLI that changed them is noticed when the version is moved, not on a machine.
- **Private strings** (`.github/workflows/guard.yml`). Host names, user names and addresses of a deployment stay out of the repository. The strings to keep out are the repository secret `PRIVATE_STRINGS` (one per line, never in the repository); every push is searched for them: the files, their names and the commit messages. A match is reported as a place only.
- **Browser checks** (`e2e/`, see its README). The browser side is checked in headless Chrome against a mock of the panel (`e2e/mock/mock.js`: the API, the event stream and a machine's services, answered from memory). The checks cover:
  - every page in light and dark, and on phone width;
  - the Markdown renderer, the build box's parent side, the chat runner, the page logic, the http runner and the comfyui runner, each compared with a recording of the old front end's module (`e2e/web/golden`, recorded at commit `4493bd1`; a wanted change renews it with `RECORD=1`, see `e2e/README.md`);
  - a golden test that the MOSS page builds the same ComfyUI graphs as the old hand-written page, with every deliberate change since listed as an expected difference.

  `.github/workflows/web.yml` runs them (after types, lint, unit tests and the build of `web/`) on a push that changes `web/`, `e2e/`, `plugins/`, `fonts/`, `static/` or `src/comfy_tabs.js`, beside the image build: a red run does not stop the image, it means the change is not ready to deploy. The mock answers like `src/web.rs` and `src/web/` by hand, and `e2e/mock/page_shape.js` lists the page keys `src/page.rs` accepts: an API or page-spec change needs the same change there (the comparison below says when it was forgotten).
- **The panel itself** (`tests/smoke/smoke.mjs`, the job 「the panel runs」). The release binary is started with a stand-in for the Colab CLI (`tests/smoke/colab`, through `COLAB_BIN`): it must start on an empty data folder, serve its page and files, say 401 without the login on every route the source declares (literal routes are scanned recursively under `src/` and compared against `tests/smoke/routes.json`; one that answers without the login has to be added to the script's short lists on purpose), answer every GET of the API, keep its settings over a restart without ever sending the outside model's key back, and read `config.json` and `runtime.json` as the first version with plugins wrote them (`data-2026-12-12`: a held machine with a deployment comes back). The stand-in keeps a small world of its own (the CLI's records, and the machines Colab has), so the script also plays what happens around a machine: a grab holds a machine once it answers, and does not when Colab took it back; a command to a machine that is gone takes it off the panel at once; a machine whose record the CLI dropped gets it back (`tests/smoke/cli-python` stands in for the CLI's Python, through `COLAB_PYTHON`), or is released by its endpoint. The image waits for this job. When the format of those two files changes, add the data folder of the version before.
- **Panel regressions.** The same smoke run checks the SSE handshake and events (`events.mjs`), damaged input, failed writes and restart recovery (`runtime.mjs`), and overlapping terminal, HTTP and MCP operations (`lifecycle.mjs`). The fake CLI can pause a session lookup or stop so that a second request arrives while the first is still in flight. `inference.mjs` attaches two local WebSocket agents (`fake-agent.mjs`) to the real panel, without a model or Colab account. It checks both response modes of all three protocols, shared load, retry accounting, interrupted streams and re-attaching to a saved chat generation.
- **The mock against the panel** (`tests/smoke/contract.mjs`, the job 「the mock answers like the panel」). The real panel and the mock are asked the same GETs and the shapes of their answers compared; the pages of the bundled plugins must be equal value by value. A difference that is meant is listed with its reason in `contract-known.json`. The image does not wait for it: a red job says the mock is behind, not that the panel is broken.
- **The page against the panel** (`tests/smoke/page.mjs`, the job 「the page opens in a browser」). The browser checks of `e2e/` run the React front end against the mock; this one opens it in Chrome against the release binary: it logs in through the form, visits the eight tabs and the pages of 创作 that exist without a machine, and fails on an error in the page, a request of the page the panel refused or did not answer, or an event stream that did not open. It finds what the mock cannot: an address the panel does not have, an answer of another shape, a file that is not served. The image does not wait for it until it has shown that it is steady.
- **ComfyUI drift** (`.github/workflows/comfyui.yml`, `e2e/comfy_drift.mjs`). Fresh GPU installations use the current upstream ComfyUI, so every day, and when the plugin changes, that newest ComfyUI is installed on a runner (CPU, no models) and checked: the API of the page's runner, the lists the page reads from nodes, every workflow `build.js` makes against ComfyUI's node definitions and then by ComfyUI's own check (which may miss only the model files), and the files and official workflows the plugin downloads. A red run is a warning to look before the next deployment.
