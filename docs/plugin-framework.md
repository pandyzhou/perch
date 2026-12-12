# Plugin framework

Design of the panel's plugin system, decided with the user on 2026-12-12. It is built in four stages:

1. **Framework**: plugin packages, the generic machine agent, deployment per plugin, 素材库 (library), migration, and the 「插件」 page. This document covers this stage.
2. **Page generator**: the 创作 sub-pages are generated from the plugin's description. A sandboxed `build.js` turns form values into the service's request. The MOSS-Image page is rebuilt from its description, and an authoring guide is added to the panel.
3. **Chat**: a language-model placeholder plugin (llama.cpp, model link left empty), the chat page, and an OpenAI-compatible chat API with named tokens.
4. **Speech**: a text-to-speech placeholder plugin, audio in the 素材库, and reference voices.

## 1. What changes and why

Today the panel has one hard-wired ComfyUI integration:

- `src/comfy.rs` holds the MOSS-Image weights, deployment, tunnel, proxy, frontend mirror, file store and gallery.
- `src/comfy_agent.py` installs ComfyUI and the weights, and syncs files.
- `static/gen.js` built MOSS-Image workflows (removed in stage 2; the plugin's `build.js` does it now).

Every new model meant rewriting large parts of all three. After stage 1:

- **Plugins.** A plugin is a folder installed on the panel (`data/plugins/<id>/`). It decides what is installed on a machine, how its service starts and is checked, which folders are kept on the panel, and (from stage 2) what its page looks like. ComfyUI is only what the MOSS-Image plugin installs.
- **One agent per machine.** One generic machine agent (`src/agent.py`) per held machine runs any number of plugins. Each plugin is its own service on its own port, deployed and stopped on its own: deploying one never restarts another.
- **素材库.** `data/library/` holds every plugin's generated files and the user's uploads. It replaces the gallery.
- **Nothing model-specific in the core.** The Rust code and the agent contain nothing specific to ComfyUI or MOSS-Image, with one exception:
  - the keep/discard flow for files under `gen/new/`, which is generic by path (§10.4).

(Stage 1 had a second exception, the legacy image page `static/gen.js`; stage 2's generated page replaced it.)

### User decisions (fixed; ask the user before changing any)

- **Scope.** A plugin is the whole runtime: what to install, how to start it, how the panel calls it.
- **Installing.** Plugins are installed in the panel, from an uploaded .zip or a URL. They can be enabled, disabled, deleted and exported. Swapping a model needs no panel code change and no rebuild.
- **New versions.** A new version **overwrites** the installed one; no older version is kept. Instances already running keep running what they were deployed with until they are deployed again.
- **Editing.** Plugin files are **edited in the panel** and checked on save, with errors that name the line. The user writes and edits plugins too, so the format must be readable and commented.
- **Deploying.** Several plugins can run on one machine, chosen at deploy time. A warning comes from each plugin's declared VRAM. Each plugin is deployed and stopped on its own, with its own state and log.
- **Pages.** From stage 2, pages are generated from the description. A plugin may carry a small JavaScript assembly script that runs isolated: no login state, no page access.
- **MOSS-Image.** It is the first plugin and loses no feature. Its prompt enhancement keeps using its own text encoder.
- **素材库.** It replaces 画廊. It holds generated works (images, audio, …) and uploads (reference images, reference voices) in two sections. Uploads can be reused.
- **Navigation.** One 「创作」 tab replaces 「生图」. It has a sub-page per plugin, plus 「素材库」 and 「插件」.
- **Chat.** The chat page and the OpenAI-compatible API (chat only, named tokens) come in stage 3.
- **Speech.** Speech is a placeholder (stage 4).
- **Standalone scripts.** The standalone ComfyUI scripts outside the repository are no longer maintained.

## 2. Plugin package

A plugin is a folder. It is installed from a .zip whose root holds `plugin.yaml`; a zip with a single top-level folder holding `plugin.yaml` works too (GitHub archive links). Contents:

- `plugin.yaml`: required, the description (§3).
- Any other files:
  - scripts run on the machine (setup, start, background);
  - data files;
  - `README.md`;
  - from stage 2, `build.js`.

Limits:

- At most 2000 files and 50 MB unpacked.
- Relative paths only. No `..`, no absolute paths, no links, no NUL or control characters, at most 200 bytes per path.
- Text files can be edited in the panel up to 2 MB each.

The folder name on the panel is the plugin's `id`.

## 3. `plugin.yaml`

YAML, so it can carry comments.

- Unknown keys are errors (they are usually typos), except below `page` and `api`, which are kept as they are for later stages.
- Every error names the file, line and column.

```yaml
id: moss-image            # required. [a-z0-9][a-z0-9-]{1,39}; the folder name on the panel and on the machine; cannot change
name: MOSS 生图            # required, at most 40 characters
version: 1.0.0            # required, at most 20 characters; shown, and compared with a built-in copy (§5.2)
kind: image               # required: image | chat | speech | other (which shared page parts apply, stage 2+)
description: |            # optional
  用 ComfyUI 运行 MOSS-Image 生图。
author: ""                # optional

gpu: required             # required (default) | optional | none. "required": deploying on a machine without a GPU is refused.
vram_gb: 0                # GPU memory this plugin needs, for the deploy warning; used when there are no variants

variants:                 # optional. Picked automatically per machine (first whose `when` matches; no `when` = always matches),
  - id: standard          # and the deploy dialog can choose another. [a-z0-9][a-z0-9_-]{0,31}
    name: 标准            # shown
    vram_gb: 14
    when: { gpu: "T4" }   # all optional: gpu = regex on the machine label ("GPU T4"), min_vram_gb, max_vram_gb
    env: { MOSS_PROFILE: standard }
    downloads: []         # extra downloads for this variant (same form as `downloads`)
  - id: quality
    name: 高画质
    vram_gb: 20
    env: { MOSS_PROFILE: quality }

tokens: [huggingface, civitai]   # panel-wide download tokens this plugin may use (§5.6). Scripts get them as HF_TOKEN /
                                 # CIVITAI_TOKEN; downloads to huggingface.co / civitai.com get them as Authorization headers.

downloads:                # files the agent downloads (resumable, aria2 when present, progress shown)
  - url: https://huggingface.co/x/y/resolve/main/vae/flux2-vae.safetensors   # https only
    path: ${COMFY_DIR}/models/vae/flux2-vae.safetensors   # §3.1
    size: 336211292       # optional: progress, and "already complete" when the file has this size
    sha256: ""            # optional: checked after downloading
    when: start           # start (default: after setup, before the service starts) | background (after it is ready)
    name: VAE             # optional label in the progress

settings:                 # values edited on the 插件 page; one set shared by every machine
  - id: extra_models      # [a-z][a-z0-9_]{0,39}
    type: models          # text | textarea | number | bool | select | secret | models
    label: 额外模型
    help: 从 Civitai 或 HuggingFace 粘贴链接添加，部署的机器会自动下载
    folders:              # models only: folder choice -> where its files go on the machine (§3.1)
      loras: ${COMFY_DIR}/models/loras
      checkpoints: ${COMFY_DIR}/models/checkpoints
    default_folder: loras
  - id: model_url
    type: text
    label: 模型链接
    default: ""
    required: true        # deploying is refused while it is empty; the message names the setting
    # select: options: [{value: a, label: 甲}] or plain strings; number: min, max, step
    # applies: deploy (default: used at the next deployment) | live (sent to running machines at once).
    #          `models` settings are always live: added models are downloaded on running machines at once.

machine:                  # how the plugin runs on a machine
  setup: python3 setup.py # optional shell command (bash -lc), run in the package folder; must be safe to run again
  start: bash start.sh    # the service, started detached; must listen on 127.0.0.1:$CG_PORT. Omit for a plugin
                          # without a service (then health, web_ui and the proxy do not apply)
  health: /system_stats   # optional HTTP path on the port, polled until it answers with a status below 500;
                          # without it, "ready" = the port accepts connections
  ready_timeout: 600      # seconds from start until ready (default 600)
  background: python3 background.py   # optional, started detached once ready (more downloads, watchers...)
  restart: true           # restart the service when it exits (default true; at most 5 times in 10 minutes)
  stop_timeout: 15        # seconds between SIGTERM and SIGKILL (default 15)
  env: { COMFY_DIR: /content/ComfyUI }   # extra environment for setup, start and background

syncs:                    # folders kept on the panel and on every machine running the plugin (§9)
  - name: user            # [a-z0-9][a-z0-9_-]{0,31}
    path: ${COMFY_DIR}/user/default
    mode: shared          # shared | uploads | outputs
    restore: start        # setup (before setup runs) | start (default: after setup, before the service starts)
    max_file_mb: 50       # larger files are skipped (default 200)
    exclude: ["*.db-journal"]   # optional glob patterns on the relative path
  - name: input
    path: ${COMFY_DIR}/input
    mode: uploads
    kinds: [image]        # uploads only: which 素材库 uploads appear here (image | audio | video | text | other)
  - name: output
    path: ${COMFY_DIR}/output
    mode: outputs
    max_file_mb: 1024

web_ui:                   # optional: the service has its own page, served behind the panel login (§11.5)
  title: ComfyUI
  path: /                 # where the page starts
  mirror: true            # the service may publish its static files to the panel (§9.4)
  mirror_skip: ["/api/", "/internal/"]   # paths never served from the mirror (default ["/api/"])

page:                     # how the 创作 sub-page looks (stage 2: docs/page-generator.md)
  runner: comfyui         # `legacy: moss-gen` of stage 1 is refused now
api: {}                   # stage 3 (e.g. an OpenAI-compatible chat service). Kept as written in stage 1.
```

### 3.1 Paths and variables

`downloads[].path`, `syncs[].path` and the values of `settings[].folders` may contain `${NAME}`. NAME is one of:

- the `CG_*` variables (§8.1);
- names from `machine.env`;
- names from the chosen variant's `env`.

After expansion, a relative path is relative to `$CG_WORK`.

### 3.2 Checks on install and on save

- **YAML and types**: from the parser, with line and column.
- **Values**:
  - `id`, `name`, `version` and `kind` are present and valid.
  - Ids are unique within each list (variants, settings, syncs).
  - Every `url` is https.
  - Paths contain no `..`.
  - Each `when`, `mode` and `restore` is one of the allowed values.
  - `tokens` only names known tokens.
  - A select setting has options.
  - A models setting has folders, and its `default_folder` is one of them.
  - `web_ui` needs `machine.start`.
  - On save: the id cannot change.
- **Line numbers**: value errors name the line by finding the offending key in the text. An approximate line is fine.
- **Messages**: in Chinese, with the file name, line, column and the YAML path (e.g. `variants[1].id`).

## 4. Where things live

### Panel (`DATA_DIR`, `/data` in the container)

| Path | What |
| --- | --- |
| `plugins/<id>/` | installed plugin files (edited in the panel) |
| `plugin-data/<id>/<sync>/` | files of a `shared` sync |
| `plugin-static/<id>/<version>/` | a published static mirror (§9.4); the three newest versions per plugin are kept |
| `library/generated/<plugin>/<rel>` | generated files (`outputs` syncs) |
| `library/uploads/<rel>` | uploads (from the 素材库 page or from machines' `uploads` syncs) |
| `library/.thumbs/` | thumbnails, made on demand |
| `config.json` | plus:<br>• `plugins: { <id>: { enabled: bool, settings: {..} } }`<br>• `plugins_dismissed: [ids]` (built-ins the user deleted)<br>• `tokens: { huggingface, civitai }` (was `comfy_tokens`) |
| `runtime.json` | plus `agents: [{ account, session, token_hash, instances: [{ plugin, variant, nonce, ready, started_at, static_version }] }]` |

Built-in plugins ship in the image:

- In the repository they live under `plugins/<id>/`.
- The Dockerfile copies them with `COPY plugins/ /app/plugins/` and sets `ENV BUILTIN_PLUGINS_DIR=/app/plugins`.

### Machine

| Path | What |
| --- | --- |
| `/content/cg/colab_grabber_agent.py` | the agent |
| `/content/cg/lib/cg.py` | helper module for plugin scripts (§8.3), on `PYTHONPATH` |
| `/content/cg/agent.log` | the agent's own log |
| `/content/cg/state.json` | services the agent runs (for adoption after an agent restart, §6.5) |
| `/content/cg/plugins/<id>/pkg/` | `$CG_PKG`: the package, replaced at every deployment |
| `/content/cg/plugins/<id>/work/` | `$CG_WORK`: kept between deployments on the same machine |
| `/content/cg/plugins/<id>/run/` | `$CG_RUN`:<br>• `setup.log`, `service.log`, `background.log`<br>• `settings.json`<br>• `mirror.json` (§9.4) |

## 5. Plugins on the panel

### 5.1 Install, overwrite, export

- **Install.** `POST /api/plugins/install` takes a zip body or `{url}` (https, at most 50 MB, 60 s).
  - The package is unpacked into a temporary folder and checked (§3.2).
  - If a plugin with that id is installed, the answer is 409 `{error, installed_version, new_version}`, unless `?overwrite=1`. The page asks the user, then repeats with `overwrite=1`.
  - The swap is atomic: the old folder is renamed aside, the new one is renamed in, and the old one is deleted.
  - Machines running the plugin keep running their deployment. Their instance shows 「插件已修改，重新部署后生效」 when the package signature differs from the one deployed.
- **Export.** `GET /api/plugins/<id>/export` returns a zip with a top-level `<id>/` folder.

### 5.2 Built-in plugins

At startup, every built-in plugin is installed if it is not installed and not in `plugins_dismissed`. A built-in plugin is never overwritten automatically, because the user may have edited it:

- When the bundled version differs from the installed one, the 插件 page offers 「更新到内置版本 x」, which goes through `POST /api/plugins/builtin/<id>`.
- Deleting a built-in plugin adds it to `plugins_dismissed`. The 插件 page lists dismissed built-ins with 「安装」.

### 5.3 Editing

The page edits files through these calls:

- `GET /api/plugins/<id>/files` returns `[{path, size, text}]`.
- `GET /api/plugins/<id>/file?path=` returns the raw text.
- `PUT /api/plugins/<id>/file?path=` saves a text body, creating folders as needed.
  - Saving `plugin.yaml` checks it first; an invalid one is **not saved**: 400 `{error, problems: [{file, line, column, path, message}]}`.
  - Other files are saved as they are (the page syntax-checks `.js` before saving).
- `DELETE /api/plugins/<id>/file?path=` deletes a file; `plugin.yaml` cannot be deleted.

### 5.4 Enable, disable, delete

- `PATCH /api/plugins/<id>` with `{enabled}`.
- `DELETE /api/plugins/<id>`.

Both refuse with 409 while the plugin runs on any machine (「先在机器上停止它」). A disabled plugin has no 创作 sub-page and cannot be deployed.

### 5.5 Settings

- `PUT /api/plugins/<id>/settings` with `{values: {...}}`, checked against the setting types.
- `secret` values are never sent back: a view shows `{set: true|false}`. In a PUT, an omitted secret keeps its value and an empty string clears it.
- A change to a `live` setting, or to a `models` setting, is sent to every running instance at once (§7.4). Other changes apply at the next deployment.

### 5.6 Download tokens and extra models

- `GET /api/tokens` returns `{huggingface: bool, civitai: bool}` (whether each is set).
- `PUT /api/tokens` with `{huggingface?, civitai?}`; an empty string clears.
- These replace `/api/comfy/tokens`. They are shared by every plugin that declares them.
- `POST /api/plugins/<id>/models` with `{setting, url, folder}` resolves a Civitai, HuggingFace or plain https link into an entry, as today's `resolve_model` does:
  - name, file name, size, base model, page;
  - trigger words from Civitai.
- `DELETE /api/plugins/<id>/models/<mid>?setting=` removes an entry.
- The trigger-word backfill keeps working for entries without them.

## 6. Deployment

### 6.1 States

The panel keeps, per held machine (account + session):

- **Agent state**:
  - the token hash;
  - `installing` (the `colab exec` that starts the agent is running);
  - the tunnel;
  - the reported agent version.
- **Instances**, one per deployed plugin, each with:
  - `plugin`, `variant`, `nonce`;
  - `phase`: `deploying`, `ready` or `failed`;
  - `step`, `progress`, `error`;
  - `started_at`, `ready_at`;
  - the last 200 log lines;
  - the package signature;
  - the static version.

A stopped instance is removed.

### 6.2 Deploy: `POST /api/plugins/deploy {account, session, plugin, variant?}`

1. **Checks.**
   - The account holds the machine.
   - The plugin is installed and enabled.
   - Required settings are set.
   - The GPU requirement is met.
   - The variant exists (default: auto, §3).

   VRAM is not a reason to refuse: the page warns before calling.
2. **New instance.** Create the instance with a new random `nonce`, phase `deploying`, step 「等待代理程序」 and the log line 「开始部署「<name>」（<variant name>）」. An instance of the same plugin on that machine is replaced, which is a redeploy.
3. **Reach the agent.**
   - If the agent is connected and up to date, send it `want` (§7.4).
   - Otherwise, unless `installing`, start the agent (§6.4).

   The agent gets `want` once it connects.

### 6.3 Stop: `POST /api/plugins/stop {account, session, plugin}`

Remove the instance and send `want` without it. The agent stops the service; its files stay on the machine, so a later deployment is fast. The agent keeps running when no instance is left: idle, it costs nothing.

### 6.4 Starting the agent

The panel runs Python through `colab exec`, as today's `install_code`. That code:

- kills older processes whose command line contains `colab_grabber_agent.py` or `colab_grabber_comfy_agent.py` (agents of the old layout);
- writes the agent and `cg.py`;
- starts the agent detached, with env `CG_AGENT` = `{url, token, session, version}`;
- prints `AGENT_STARTED <pid>`.

The machine token:

- is per machine, created at the first deployment and reused when the agent is restarted;
- is dropped when the machine is forgotten (released, lost, removed). The agent then gets 401/410 and stops everything.

### 6.5 Agent version, adoption

- **Version.** `AGENT_VERSION` = the first 12 hex digits of sha256(agent.py + cg.py), computed by the panel. The agent sends its version in `hello`.
- **Outdated agent.** When the version differs, the machine shows 「代理程序有新版本」. The next deployment on that machine, or the button 「更新代理程序」 (`POST /api/plugins/agent/restart {account, session}`), restarts the agent through §6.4.
- **Adoption.** Services run in their own session and survive the agent; the agent kills them only when told to stop. A new agent reads `state.json`:
  - it adopts every service whose process is alive and whose port answers;
  - records of failed deployments are kept, so the same nonce is not retried;
  - other records are dropped, and `want` redeploys those instances.
- **Setup in progress.** A running setup is recorded with its process group. A new agent kills it before deploying again.

### 6.6 Machines going away

When a machine is forgotten, its agent state and instances are dropped, and the tunnel is shut down.

When a panel restart restores instances from `runtime.json`:

- Instances that were ready show 「等待代理程序重新连上面板」.
- Instances that were deploying show 「部署中（面板重启过，等待代理程序上报）」.

## 7. Agent ↔ panel protocol

### 7.1 Authentication

`Authorization: Bearer <machine token>` on every agent call and on the WebSocket. The panel finds the machine by the token's hash.

The old endpoints `/api/comfy/agent/*` answer **410 Gone**, so agents of the old layout stop ComfyUI and exit.

### 7.2 HTTP endpoints (agent only)

| Endpoint | Purpose |
| --- | --- |
| `GET /api/agent/ws` | WebSocket: tunnel and control (§7.3) |
| `POST /api/agent/status` | `{plugin, nonce, step?, progress?, line?, phase?, error?}`<br>• phase: `deploying` \| `ready` \| `failed` \| `stopped`<br>• a nonce that is not the instance's current one is ignored |
| `GET /api/agent/package?plugin=&sig=` | the plugin package as .tgz (the current files; the response header `X-Package-Sig` says which) |
| `GET /api/agent/files?plugin=&sync=` | `{files: [{path, size, mtime}]}` for `shared` and `uploads` syncs; the form is today's `FileInfo`, and the agent's signature stays `[size, int(mtime)]` |
| `GET /api/agent/file?plugin=&sync=&path=` | one file |
| `PUT /api/agent/file?plugin=&sync=&path=&offset=&total=&mtime=` | chunked upload, as today's `put_chunk`; any mode (outputs go to the library) |
| `DELETE /api/agent/file?plugin=&sync=&path=` | `shared` and `uploads` only |
| `GET`/`PUT`/`POST /api/agent/static?plugin=&version=[&offset=&total=]` | static mirror: have? / upload chunks / activate (§9.4) |

File calls are refused unless:

- the plugin declares that sync;
- the machine has an instance of the plugin.

### 7.3 WebSocket frames

Binary frames, as today: 1 byte type + 4 byte stream id (big endian) + payload. Every existing type stays, with these changes:

- **`T_HTTP_REQ` head.** It is `{"t": "<plugin id>|_agent", "m", "p", "h"}`. `t` is the target: a plugin's service, or `_agent` for the agent's own answers. `_agent` serves:
  - `GET /log?plugin=<id>&file=setup|service|background&lines=N`: the tail of a log;
  - `GET /state`: its services.
- **`T_WS_OPEN` payload.** It is `{"t": "<plugin id>", "p": "<path>"}`.
- **New `T_CTRL = 0x30`.** Panel → agent; stream id 0; payload is a JSON control message.
- **New `R_CTRL = 0xB0`.** Agent → panel; stream id 0; payload is JSON.
- **`T_STOP`.** It stops every service, and the agent exits.

A request for a plugin that is not running gets `R_ERR` 「插件没有运行」.

### 7.4 Control messages

Agent → panel, first message after connecting:

```json
{"op": "hello", "agent_version": "0123456789ab",
 "services": [{"plugin": "moss-image", "nonce": "…", "phase": "ready"}]}
```

Panel → agent, after every `hello` and whenever the machine's instances or a live setting change:

```json
{"op": "want", "instances": [DeployConfig, ...]}
```

The agent reconciles:

- **Same plugin and nonce as a service it has** (in any phase): keep that service. If `live.sig` differs from the one applied, apply the live part: download newly added models, and write the new settings to `settings.json`.
- **Otherwise**: stop the plugin's old service if there is one, then deploy this one.
- **Services not in the list**: stop them and forget them.

Each plugin has its own worker. A new `want` for a plugin waits for that plugin's worker to finish the current step, or cancels it.

From `hello`, the panel updates the instances: a reported `ready` service with the current nonce marks the instance ready.

### 7.5 `DeployConfig` (resolved by the panel; the agent knows nothing about `plugin.yaml`)

```json
{
  "plugin": "moss-image", "name": "MOSS 生图", "version": "1.0.0",
  "nonce": "a1b2c3d4e5f6",
  "package": "<sha256 of the package>",
  "variant": "quality",
  "env": {"COMFY_DIR": "/content/ComfyUI", "MOSS_PROFILE": "quality", "HF_TOKEN": "…", "CG_SET_MODEL_URL": "…"},
  "settings": {"extra_models": [...], "model_url": "…"},
  "setup": "python3 setup.py", "start": "bash start.sh", "health": "/system_stats",
  "ready_timeout": 600, "background": null, "restart": true, "stop_timeout": 15,
  "downloads": [{"url": "…", "path": "${COMFY_DIR}/models/vae/x.safetensors", "size": 1, "sha256": "",
                 "when": "start", "name": "VAE", "headers": {"Authorization": "Bearer …"}}],
  "syncs": [{"name": "user", "path": "${COMFY_DIR}/user/default", "mode": "shared", "restore": "start",
             "max_file": 52428800, "kinds": [], "exclude": []}],
  "mirror": true,
  "live": {"sig": "<hash>", "models": [{"id": "…", "name": "…", "url": "…", "path": "${COMFY_DIR}/models/loras/x.safetensors",
                                       "size": 0, "headers": {}}]}
}
```

The fields are filled in as follows:

- **`env`** merges, in order:
  1. `machine.env`;
  2. the variant's `env`;
  3. the declared tokens (`HF_TOKEN`, `CIVITAI_TOKEN`);
  4. `CG_SET_<ID>` for the text, number, bool and select settings.
- **Headers**: only for hosts whose token the plugin declares.
- **Paths**: still carry `${…}`; the agent expands them (§3.1).

## 8. Plugin scripts on the machine

### 8.1 Environment

Setup, start and background get the machine's environment plus the following:

- `CG_PLUGIN`, `CG_VERSION`, `CG_VARIANT`, `CG_NONCE`;
- `CG_PORT`: a free port picked by the agent, kept for the service's life;
- `CG_PKG`, `CG_WORK`, `CG_RUN`;
- `CG_SETTINGS`: the path to `settings.json`, holding the settings values and the resolved extra models;
- `CG_GPU`: the label, e.g. `GPU L4`;
- `CG_VRAM_GB`: empty when unknown;
- `CG_SESSION`;
- `PYTHONPATH`, with `/content/cg/lib` prepended;
- every entry of `DeployConfig.env`.

Scripts get no panel address or token: they never talk to the panel themselves.

### 8.2 Output markers

Lines a script prints on stdout or stderr:

| Line | Effect |
| --- | --- |
| `::step::<text>` | new step (shown, and logged as 「▶ text」) |
| `::progress::<0-100>` | progress of the current step |
| `::warn::<text>` | log line with ⚠️ |
| `::error::<text>` | the error shown if the script fails |
| anything else | log line |

- Log lines are cut at 500 characters and throttled to about 20 per second.
- A non-zero exit fails the deployment, with the `::error::` text or the output's tail.

### 8.3 Helper module `cg` (Python)

The agent's downloader and markers, for scripts:

- `step(text)`, `progress(pct)`, `warn(text)`, `log(text)`;
- `run(cmd, what, timeout=1800)`: raises with the output's tail on failure;
- `download(url, dst, size=None, sha256=None, headers=None, name=None)`, as today's `fetch` / `fetch_auth`:
  - installs aria2 when missing;
  - resumes;
  - reports progress;
  - never sends credentials to a host they were not meant for, when following redirects;
- `settings()`: the parsed `settings.json`;
- `expand(path)`: `${…}` and relative-to-`CG_WORK`.

### 8.4 Order of a deployment (the agent)

1. Report `deploying` and the step 「下载插件文件」. Fetch the package if `pkg/` lacks this signature, then unpack it.
2. Restore the syncs with `restore: setup` (§9.2).
3. Run `setup`.
4. Restore the syncs with `restore: start`.
5. Download the `when: start` downloads, then the extra models.
6. Start `start` detached (its own session), with output to `service.log`. Record it in `state.json`.
7. Poll `health` (or the port) until ready or `ready_timeout`. If the process exits meanwhile, the deployment fails with the log's tail. When ready, report `ready`.
8. Start, for this plugin:
   - the syncs' live loops;
   - the mirror (when `mirror.json` appears, within 10 minutes);
   - the `when: background` downloads;
   - `background`;
   - the watchdog (`restart`).

Stopping a plugin:

1. End its loops.
2. Send SIGTERM to the service's process group, then SIGKILL after `stop_timeout`.
3. End `background` the same way.
4. Update `state.json`.
5. Report `stopped`.

## 9. Syncs

### 9.1 Modes

- **`shared`**. One copy on the panel, in `plugin-data/<id>/<sync>/`. The machine folder is restored from it, and edits flow both ways within seconds:
  - the machine sends new, changed and deleted files;
  - every 5 s it pulls files whose signature changed on the panel, skips local edits not yet sent, and removes files deleted on the panel if they are unchanged locally.

  This is today's `Sync` behaviour.
- **`uploads`**. The same two-way behaviour, on `library/uploads/`, limited to the declared `kinds`. A file created in the machine folder becomes an upload.
- **`outputs`**. One way, machine → panel. New or changed files (except temporary or partial ones) are uploaded to `library/generated/<plugin>/<rel>`:
  - They are never pulled back.
  - A file deleted on the panel is not deleted on the machine and is not sent again. The agent remembers what it sent; the panel keeps today's per-deployment `sent` map.

### 9.2 Restore

The machine folder gets every panel file that is missing or different. Local files the panel lacks stay; they are new, and the live loop sends them.

### 9.3 Events

- A shared change pushes `plugin_files {plugin, sync}`.
- An uploads or outputs change pushes `library {section, plugin?}`.

### 9.4 Static mirror

When `web_ui.mirror` is true, the service (or setup) may write `$CG_RUN/mirror.json` = `{"dir": "<absolute folder>", "version": "<text>"}`. The agent then:

1. asks `GET /api/agent/static?plugin&version`;
2. uploads the folder as a .tgz in chunks if the panel lacks it;
3. activates it with `POST`.

The panel:

- serves GET/HEAD requests for that instance's web UI from the mirror, except paths starting with a `mirror_skip` prefix;
- caches hashed build files (`/assets/<name>-<hash>.<ext>`) as immutable.

This generalizes today's ComfyUI frontend mirror (`data/comfy-static/` → `data/plugin-static/<id>/`).

## 10. 素材库 (library)

### 10.1 Items

An item's id is its path from the library root:

- `generated/<plugin>/<rel>`
- `uploads/<rel>`

Its kind follows the extension:

| Kind | Extensions |
| --- | --- |
| image | png, jpg, jpeg, webp, gif |
| audio | wav, mp3, flac, ogg, m4a, opus |
| video | mp4, webm, mov |
| text | txt, md, json |
| other | everything else |

An image's params come from the PNG text chunk `colab_grabber`, as in today's gallery. Other kinds may later carry a sidecar `<file>.json`.

### 10.2 Browser API

- **List.** `GET /api/library?section=generated|uploads&plugin=&kind=&mine=1&offset=0&limit=60` returns `{total, items: [{path, section, plugin, kind, name, size, mtime, width?, height?, params?}]}`, newest first.
  - `mine=1`: only files the panel's own page made (under `gen/`), as today's gallery `mine`.
  - Files waiting for a verdict (§10.4) are not listed.
- **File.** `GET /api/library/file?path=` returns the bytes with the content type. Range requests are supported, so audio and video can seek.
- **Thumbnail.** `GET /api/library/thumb?path=`: a JPEG for images, as today's `thumbnail`. Thumbnails are kept in `library/.thumbs/`.
- **Delete.** `POST /api/library/delete` with `{paths: [...]}`. The machine is not touched (§9.1).
- **Upload.** `POST /api/library/upload?name=` with the bytes in the body (at most 200 MB). The file is stored in `uploads/`, under a free name if taken, and the item is returned. Machines with a matching `uploads` sync pull it within seconds.

### 10.3 Old gallery features

The old gallery features stay available on top of this API:

- the lightbox;
- delete;
- 「复用参数」 (reuse params);
- upscale (from the legacy page).

### 10.4 Keep or discard (generic by path)

New files under `generated/<plugin>/gen/new/` wait for the user's verdict:

- a kept file moves to `generated/<plugin>/gen/`;
- a discarded file is deleted.

A verdict given before the file arrives is carried out when it arrives (today's `VERDICTS` / `output_arrived`).

- `GET /api/library/pending?plugin=` returns `{items, decided}`.
- `POST /api/library/pending` with `{plugin, names, keep}` returns `{kept, discarded, waiting}`.

## 11. Browser API: plugins and machines

### 11.1 Plugins

`GET /api/plugins` returns:

```json
{
  "agent_version": "…",
  "plugins": [{
    "id": "…", "name": "…", "version": "…", "kind": "image", "description": "…", "author": "…",
    "enabled": true, "builtin": {"version": "1.0.1"} | null,
    "gpu": "required", "vram_gb": 0, "variants": [{"id": "…", "name": "…", "vram_gb": 20, "when": {...}}],
    "settings_schema": [...], "settings": {...},
    "tokens": ["huggingface"],
    "web_ui": {...} | null, "page": {...} | null, "api": {...} | null,
    "package": "<sig>", "problems": []
  }],
  "dismissed": [{"id": "…", "name": "…", "version": "…"}],
  "tokens": {"huggingface": true, "civitai": false}
}
```

- Secret values appear as `{set: bool}`.
- `problems`: an installed plugin whose files became invalid shows them, and cannot be deployed.

### 11.2 Machines

`GET /api/plugins/machines` returns `{machines: [MachineView]}`, one entry per held machine of every account:

```json
{
  "account": "…", "session": "…", "label": "GPU L4",
  "vram_gb": 22.5, "vram_source": "probe|table|null",
  "agent": {"connected": true, "installing": false, "version": "…", "outdated": false},
  "instances": [InstanceView]
}
```

`InstanceView`:

```json
{
  "plugin": "…", "name": "…", "variant": "…", "variant_name": "…", "vram_gb": 20,
  "phase": "deploying|ready|failed", "step": "…", "progress": null, "error": null,
  "started_at": 0, "ready_at": 0, "connected": true, "changed": false,
  "url": "/p/<account>/<session>/<plugin>/" | null, "log": [[ms, "line"], ...]
}
```

- `log` holds the last 40 lines.
- `changed`: the plugin's files differ from the deployed package.

Where the machine's VRAM comes from:

1. the probe's reported GPU memory, when the probe runs;
2. otherwise a table by label: T4 15, L4 22.5, V100 16, A100 40, H100 80;
3. otherwise null: no warning, and the page says 「显存未知」.

### 11.3 Deploy, stop, log

These calls are described in §6:

- `POST /api/plugins/deploy`;
- `POST /api/plugins/stop`;
- `POST /api/plugins/agent/restart`.

`GET /api/plugins/log?account=&session=&plugin=` returns:

```json
{"panel": [[ms, "line"]], "machine": {"setup": "…", "service": "…", "background": "…"} | null}
```

- `panel`: the full kept log (200 lines).
- `machine`: the tails fetched from the agent through `_agent`, when connected.

### 11.4 Events (SSE `/api/events`)

- `plugins`: installed plugins, settings or tokens changed; the page refetches `/api/plugins`.
- `instance` `{account, session, plugin, state: InstanceView|null}`.
- `agent` `{account, session, agent: {...}|null}`.
- `library` `{section, plugin?}`.
- `plugin_files` `{plugin, sync}`.

The `comfy`, `comfy_settings` and `comfy_files` events are removed.

Notifications: `comfy_ready` / `comfy_failed` become `plugin_ready` / `plugin_failed`. Their messages name the plugin and the machine, and add the page address for a plugin with `web_ui`.

### 11.5 Proxy

- **Plugin pages.** `/p/<account>/<session>/<plugin>/<rest>` takes any method and WebSocket upgrades, and goes through the tunnel to that plugin's service. It is behind the same login and origin checks as today's `/comfy/` (`comfy_page_reject`).
- **Not running.** When the service does not answer, the not-ready page or JSON names the plugin:
  - 「这台机器上还没有部署「<name>」：在「创作」页的「插件」里部署」;
  - 「「<name>」正在部署：<step>」;
  - 「…部署失败：…」;
  - 「…与面板的连接断开了，正在等待重连」.
- **Root assets.** `/assets/*` and `/favicon.ico` are routed by the Referer's `/p/<account>/<session>/<plugin>/`.
- **Old addresses.**
  - `/comfy/<account>/<session>/<rest>` → 308 to `/p/<account>/<session>/moss-image/<rest>`;
  - other `/comfy/…` → `/#plugins`.

The old browser API `/api/comfy/*` is removed. The page moves to the API above.

## 12. Migration (once, at startup)

Migration runs before anything else uses the data. A marker `data/.plugins-v1-migrated` makes it run once. Each step is logged; a failing step logs an error, leaves its source in place, and does not stop the panel.

1. Back up `config.json` to `config.json.before-plugins` (only if that file does not exist).
2. Install the built-in plugins (§5.2).
3. `comfy/default/output/**` → `library/generated/moss-image/**`: rename, merging into existing folders.
4. `comfy/default/input/**` → `library/uploads/**`.
5. `comfy/default/user/**` → `plugin-data/moss-image/user/**`.
6. The custom-nodes list kept by today's `save_nodes` → `plugin-data/moss-image/state/custom_nodes.json`, in the same JSON form. The MOSS-Image scripts read and write that form.
7. `comfy/default/thumbs` → deleted; thumbnails are remade on demand.
8. `comfy-static/*` → `plugin-static/moss-image/*`.
9. `config.json` changes:
   - `comfy.extra_models` → `plugins.moss-image.settings.extra_models`;
   - `comfy_tokens` → `tokens`.

   Read the old names with serde aliases or defaults, and write only the new ones.
10. `runtime.json` `comfys` / `comfy` entries are dropped. Each one logs 「<session> 上用旧版本部署的 ComfyUI 需要在「插件」页重新部署」.
11. Delete empty leftovers of `comfy/default/`. Log anything unexpected that is left, and keep it.

## 13. The MOSS-Image plugin (`plugins/moss-image/`)

### 13.1 What it ports

It ports everything today's `comfy_agent.py` and `comfy.rs` do for ComfyUI and MOSS-Image. Nothing may be lost.

1. **ComfyUI install.**
   - Install ComfyUI at `${COMFY_DIR}` = `/content/ComfyUI`, the same place as before, so a machine prepared by the old agent is reused.
   - Install method: `git clone --depth 1 https://github.com/Comfy-Org/ComfyUI.git` unless `main.py` exists, then `pip install -r requirements.txt`, then `manager_requirements.txt` if present.
   - First stop stray ComfyUI processes of the old layout, so their GPU memory is freed (today's `stop_old_comfy`).
2. **Custom nodes.**
   - Install those listed in `state/custom_nodes.json` (today's `install_nodes`).
   - While running, record nodes installed through ComfyUI-Manager back into that file (today's `sync_nodes`).
   - The file sits in a `shared` sync with `restore: setup`.
3. **Weights per variant.** `standard` and `quality` with today's files, URLs and sizes, including the pinned Heretic text encoder, as `downloads` with `when: start`.
4. **Templates.**
   - The three official MOSS-Image workflows are seeded into the saved workflows once each.
   - They get today's remap of the template files to the chosen ones. This depends on the variant: `TEMPLATE_SET`, `TEMPLATE_INT8_ENCODER`.
5. **Renames.** Saved workflows naming the old text encoder get the chosen one (`rename_weights`).
6. **Catalog.** Files of `CATALOG` named by saved workflows are downloaded before the start (`referenced_catalog`).
7. **Background files.** `GEN_FILES` (the edit LoRA, the control LoRA, MoGe) are `downloads` with `when: background`.
8. **Start.** The command is `python main.py --listen 127.0.0.1 --port $CG_PORT --enable-compress-response-body`, plus `--enable-manager` when `manager_requirements.txt` exists.
   - Environment: `CUDA_CACHE_MAXSIZE=4294967296`.
   - Health check: `/system_stats`.
9. **Frontend mirror.** Write `mirror.json` with the `comfyui-frontend-package` static folder and version.
10. **Syncs.**

    | name | path | mode | details |
    | --- | --- | --- | --- |
    | `user` | `${COMFY_DIR}/user/default` | shared | 50 MB |
    | `input` | `${COMFY_DIR}/input` | uploads | `[image]`, 200 MB |
    | `output` | `${COMFY_DIR}/output` | outputs | 1 GB |
    | `state` | `state` | shared | `restore: setup` |
11. **Settings.** `extra_models`, type models, folders = today's `MODEL_FOLDERS` → `${COMFY_DIR}/models/<folder>`, default `loras`.
12. **Other manifest fields.**
    - `tokens: [huggingface, civitai]`;
    - `web_ui: {title: ComfyUI, mirror: true, mirror_skip: ["/api/", "/internal/"]}`;
    - `page: {legacy: moss-gen}`;
    - `kind: image`;
    - `gpu: required`.
13. **Variants.**
    - `standard`: `when: {gpu: "T4"}`, `vram_gb: 14`;
    - `quality`: no `when`, `vram_gb: 20`.

### 13.2 What stays in the panel

- Civitai/HuggingFace link resolution and trigger words: a generic `models` setting.
- The keep/discard flow: generic by path, §10.4.

## 14. Not in stage 1

- The page generator, the `build.js` sandbox and the in-panel authoring guide (stage 2).
- Chat and speech plugins, the OpenAI-compatible API and its tokens (stages 3–4).
- MCP: no change.

## 15. As built in stage 1 (where the code differs from or adds to the text above)

Where this section and the text above disagree, this section is right.

### Panel

- **runtime.json** keeps `agents: [{session, token_hash, instances}]` inside each account's entry, not as a top-level list.
  - Persisted instances also keep `name, variant_name, vram_gb, package, ready_at, failed, web_path, mirror, mirror_skip, config, tokens, secrets`.
  - `config` is the DeployConfig without tokens, headers or secrets: no secret is written to runtime.json.
- **The machine token** is reused only while the panel remembers it; on disk it keeps only the hash.
  - After a panel restart, restarting the agent creates a new token.
  - The previous token stays valid until the new agent's `hello`. If the old agent says `hello` first, its token is restored.
- **GPU facts.** `CG_GPU` and `CG_VRAM_GB` are sent inside `DeployConfig.env`.
- **Variants.** When no variant's `when` matches, the first variant is used. `MachineView.auto_variants` = `{plugin: variant}` gives the deploy dialog its default.
- **Access to agent endpoints.**
  - The package endpoint needs a deployment of the plugin on that machine.
  - The static endpoints also need `web_ui.mirror`.
- **Checks stricter than §3.2:**
  - Reserved ids: `install`, `machines`, `deploy`, `stop`, `log`, `agent`, `builtin`.
  - A secret or models setting cannot have a default.
  - `CG_` names are refused in `env`.
  - Keys of another setting type are refused.
  - `max_file_mb` must be 1–1024, `ready_timeout` 10–86400, `stop_timeout` 1–600.
- **Uploads.**
  - An upload of a kind the sync does not declare gets 400.
  - An `uploads` sync without `kinds` takes every kind.
- **Deleting a plugin** keeps its settings in config.json, so a reinstall finds them.
- **Response details.**
  - The install 409 also returns `id`.
  - The `library` event may carry `path`.
  - `PUT /api/plugins/:id/settings` returns `{plugin}`.
- **Agent status.** `stopped` with the current nonce marks the instance failed: 「服务已停止」.
- **Old configuration.** `comfy` / `comfy_tokens` in config.json are taken over at every load, not only in the migration:
  - extra models go to `plugins.moss-image.settings.extra_models` if absent;
  - the tokens fill empty `tokens`.

### Agent

- **Service output.** A service's output reaches the panel only until it is first ready; after that only its markers do. The rest stays in `service.log`.
- **`::error::` lines.**
  - While setup runs or the service starts, they are kept as the failure message.
  - From background scripts and running services, they are logged as 「❌ …」.
- **Script environment.** Scripts also get `PYTHONUNBUFFERED=1` and `PYTHONIOENCODING=utf-8`; a plugin can override both. `CG_AGENT` is removed before any child starts.
- **Adoption.**
  - A `deploying` record whose service answers is adopted, then checked for readiness again.
  - Dropped records have their leftover processes killed.
  - `failed` records are kept, without processes.
  - When the main process of a setup or background script exits, its process group is killed.
- **SIGTERM** (a newer agent replacing this one): only the agent's own downloads end. Services keep running for the new agent to adopt.
- **Watchdog.** It checks every 5 s and restarts on the same port. After 5 exits in 10 minutes the instance is `failed`; its syncs and background downloads keep running until it is stopped or redeployed.
- **Opening a WebSocket** to a plugin that is not running gets `R_WS_OPENED {"ok":false,"e":"插件没有运行"}`.
- **Sync memory.** Each sync remembers what is in step in `$CG_RUN/sync-<name>.json`.
  - At restore, a file deleted on the panel since this machine last had it in step is deleted locally.
  - A missing sync folder is skipped.
  - In `exclude`, a pattern without `/` matches any path part; a pattern with `/` matches the relative path or a parent folder.
- **Packages.**
  - Files with a shebang, and `.sh` files, are made executable.
  - A package whose `X-Package-Sig` differs from the config is used anyway, with a log line.
- **Downloads.**
  - Downloads are https only.
  - A redirect to the same host keeps the credentials; any other host gets none.
  - Only one download at a time per destination (flock).
  - An extra model counts as complete when its file is non-empty, because Civitai sizes are approximate.
  - Failed background and extra downloads back off: 30 s × 2ⁿ, at most 1 h.
- **`settings.json`** holds the setting values at the top level, plus `"_models": [{id, name, url, path, size}]` with expanded paths and no headers.
- **`cg` also has** `error()`, `complete()`, `expand_with()`, `fetch_file()`, `kill_children()`, and the exceptions `Cancelled` and `Busy`.

### MOSS-Image plugin

- **Catalog files** named by saved workflows are downloaded by `background.py`, every 30 s, as before, not before the start.
- **`prepare.py`**, run by `start.sh` before every start, does three things: it seeds the templates, renames old files in saved workflows, and writes `mirror.json`. All three need the `user` folder, which is restored at `start`.
- **Sync exclusions.** The `user` sync excludes `ComfyUI-Manager/cache`; the `output` sync excludes ComfyUI's placeholder file.
- **Custom nodes.** `background.py` merges this machine's new custom nodes into `state/custom_nodes.json`; the entries of other machines stay.
- **Extra launch options.** `machine.env.COMFY_ARGS` holds additional ComfyUI launch options.
- **Data file.** The user-editable data (catalog, templates, remaps) is in `moss_data.py`.
