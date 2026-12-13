# Chat and speech (plugin framework, stages 3 and 4)

Design for review, written 2026-12-13. §14 records what was built and where the code differs from the design.

It continues two documents:

- [plugin-framework.md](plugin-framework.md): the user's fixed decisions in §1, stage 1, and §15 "as built";
- [page-generator.md](page-generator.md): stage 2, and §13 "as built".

Where this document and page-generator.md §4.3–§4.4 (the reserved `http` and `openai-chat` runners) disagree, this document is right.

## 0. Summary

### 0.1 What gets built

**Stage 3: chat.**

- **The plugin `plugins/llama-chat/`** (built in, 「对话模型」).
  - It runs llama.cpp's `llama-server`, pinned to release b13171.
  - llama-server is compiled on the machine for its GPU, once per GPU type, and the result is kept on the panel (§1.1).
  - The model link is a required setting; the mmproj link is optional. The GGUF files are downloaded at deployment.
- **The panel's chat engine** (`src/chat.rs`, §2).
  - Conversations and presets are stored under `data/chat/`.
  - The engine has its own browser API.
  - The panel makes the request to the machine itself, through the agent's tunnel. So an answer is finished and saved even when the browser leaves.
  - Images are sent as data URLs.
  - It controls thinking and shows it.
- **The OpenAI-compatible API** (`src/openai.rs`, §3).
  - `/v1/models` and `/v1/chat/completions` are served on the panel's own domain.
  - Access is by named tokens: each is shown once, stored hashed, revocable on its own, and its usage is counted.
  - A new 「API」 tab manages them.
- **The chat page** (§4).
  - It is `layout: chat` of the page generator (`static/chat.js`).
  - Markdown and code are rendered by our own renderer (`static/markdown.js`), which builds DOM nodes only.
- **Schema** (§5).
  - `api:` in plugin.yaml becomes typed.
  - Text settings get `pattern`.
  - `page.rs` accepts what stages 3 and 4 need.

**Stage 4: speech.**

- **The `http` runner** (§6): a request, then polling and cancel. Outputs reach the 素材库 through the plugin's `outputs` sync.
- **The `audio` input** (§7): pick from the 素材库, upload, or record in the browser (saved as WAV).
- **Audio results** with a player, and **`layout: simple`** (§7).
- **素材库** (§8): sidecar files `<file>.json` for params, titles and transcripts. With them, audio uploads become named reference voices.
- **The built-in placeholder `plugins/tts/`** (「语音合成」, §9).
  - Its page already has the shape IndexTTS-2.5 needs: text, reference voice, emotion (clip, eight sliders or a sentence), speed.
  - A new plugin.yaml key `placeholder:` refuses deployment and shows 「还没有接模型」.

**Explicitly not built:**

- **Image generation and speech through `/v1`.** The user declined them.
- **MOSS-Image's prompt enhancement stays on its own text encoder.** The user does not want it switched to the LLM.
  - The relay of page-generator.md §8 stays a future idea.
- **The `boxes` input** (page-generator.md §8). It stays refused.
- **No agent change.** Nothing in stages 3 and 4 changes `src/agent.py`, so machines need no agent update.

### 0.2 Choices made here without asking

The user said 「直接全部做完」, so these are decided. §12 lists the few worth a second look.

| # | Choice | Why | Where |
| --- | --- | --- | --- |
| C1 | **How llama-server gets onto a machine.** Compile on the machine for its GPU, keep the result on the panel, and fall back to the official CUDA 12.8 build. | Native code on every GPU, nothing extra to download, and it compiles only once per GPU type. | §1.1 |
| C2 | **Who makes the request to the machine.** The panel, not the browser. | A reply survives the browser leaving, and the chat page and the API share one code path. | §2.6 |
| C3 | **Conversations are panel-wide**, not per plugin. Each answer records the model that wrote it. | Changing the model, or a second chat plugin, keeps the history. | §2.1 |
| C4 | **How images reach the model.** As data URLs built by the panel, at most 1536 px on the long side. | llama-server does not fetch private addresses, and the panel's files need a login. | §2.7 |
| C5 | **Thinking off** sends `reasoning_effort: "none"` plus `chat_template_kwargs.enable_thinking: false`. A plugin's build.js may override this. | Both are llama-server request fields; the template ignores what it does not use. | §2.7 |
| C6 | **Markdown renderer.** Our own, DOM-only. Images in model output are never loaded. | No HTML string from a model reaches the page, and no tracking or leak through image URLs. | §4.5 |
| C7 | **Non-streamed API answers** get a whitespace heartbeat after 20 s. | OpenResty's 60 s read timeout would otherwise cut long answers, and no server config needs to change. | §3.5 |
| C8 | **Several machines, one model.** The API sends each request to the instance with the fewest open requests. The chat page uses the machine picked in its machine bar. | The page never switches machines by itself (unified-panel decision). | §2.10, §3.4 |
| C9 | **Order of the 创作 sub-pages:** by kind, then name (生图, 对话, 语音, 其他). | Alphabetical order would put 「对话模型」 before MOSS and change the default page. | §5.4 |
| C10 | **Speech output goes to the 素材库 through the `outputs` sync**, not as a response body saved by the panel. | It reuses stage 1's sync, the waiting/verdict flow and recovery. | §6.4 |
| C11 | **Browser recordings are converted to 16-bit WAV in the browser.** | `.webm` counts as video in the 素材库. WAV is what TTS models read. | §7.3 |
| C12 | **Titles and transcripts of 素材库 files** live in a sidecar `<file>.json`. The file is not renamed. | Renaming would make every machine's sync delete and fetch the file again. | §8 |

### 0.3 Terms

| Term | Meaning |
| --- | --- |
| conversation | A chat stored on the panel: a title, a system prompt, parameters and messages (§2.2). |
| message | A user message (text and images), or an assistant message with one or more variants. |
| variant | One answer of an assistant message. Regenerating adds a variant; one of them is active. |
| gen | One generation: the panel's request for one variant, from start to end (§2.6). |
| caps | What the running model can do: context size, vision, how thinking is switched. They are read from llama-server's `/props` (§2.9). |
| API token | A bearer token for `/v1`: named, shown once, stored hashed (§3.2). |
| sidecar | `<file>.json` next to a 素材库 file, holding its params, title and transcript (§8). |

---

## 1. Stage 3: the chat plugin (`plugins/llama-chat/`)

### 1.1 How llama-server gets onto a machine

#### 1.1.1 What was found (2026-12-13; sources in §13)

| What | Finding |
| --- | --- |
| **Colab's GPU image** (googlecolab/backend-info, runtime 2026.10) | Ubuntu 24.04.5 (glibc 2.39), Python 3.13.18.<br>CUDA toolkit 13.0: nvcc 13.0.88, cudart 13.0.96, cuBLAS 13.1.1.3.<br>`cuda-compat-13-0` 580.196.11.<br>Also present: cmake 3.28.3, gcc 13.2, build-essential, libssl-dev, libcurl dev, ffmpeg 6.1.1. Not present: ninja.<br>The 2026.01–2026.07 runtimes were Ubuntu 22.04.5 with Python 3.12. The repository itself warns that it can lag the production image. |
| **llama.cpp releases** | Builds are tagged `bNNNN`, about ten a day, marked prerelease.<br>`releases/latest` is `v1.1.1` and holds only a text file, so a pin must name a `bNNNN` tag.<br>Newest at the time of writing: **b13171** (2026-12-11). |
| **Prebuilt Linux CUDA builds** | They exist: `llama-b13171-bin-ubuntu-cuda-12.8-x64.tar.gz` (231 MB) and `…-cuda-13.5-x64.tar.gz` (235 MB).<br>Both are built on Ubuntu 24.04. cudart and cuBLAS are in a separate `cudart-llama-b13171-bin-ubuntu-cuda-12.8-x64.tar.gz` (594 MB).<br>Real (native) code exists only for sm_86, sm_89 (L4) and sm_120a (G4). T4 (sm_75), A100 (sm_80) and H100 (sm_90) run from PTX, which the driver compiles at first use on every new machine.<br>The 13.5 build's PTX is probably too new for the image's CUDA 13.0 driver (cuda-compat 580), so only the 12.8 build is a candidate. |
| **llama-cpp-python** | PyPI 0.3.38 (2026-11-23) ships only an sdist, which compiles llama.cpp at install.<br>The CUDA wheel index stops at 0.3.19.<br>Its server is not llama-server: no mtmd vision for current models, and reasoning output is unverified. |
| **Building** | `cmake -B build -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=<list>`, target `llama-server`.<br>`LLAMA_CURL` is gone. HTTPS is `LLAMA_OPENSSL` (default on, needs libssl-dev). With `GGML_NATIVE=ON` the CPU code targets the build machine.<br>The docs give no build time. |

#### 1.1.2 Decision: compile on the machine, keep the result on the panel

The setup script looks in this order:

1. **The machine's own copy**, `$CG_WORK/llama/<key>/llama-server`. A redeploy on the same machine uses it.
2. **The panel's copy.** It sits in the plugin's `shared` sync `bin` (§1.2), restored before setup: `bin-cache/<key>.tar.gz`.
3. **Compile** for this GPU only (§1.3), then put the archive into `bin-cache/`. The sync sends it to the panel, so the next machine with this GPU type restores it in seconds.
4. **Fallback.** When the compile fails, use the official CUDA 12.8 build plus its cudart archive, with a warning (§1.3 step 5).

`<key>` = `<tag>-sm<cc>-cu<cuda>-glibc<ver>`, e.g. `b13171-sm89-cu13.0-glibc2.39`. A new llama.cpp version, CUDA toolkit or system library gives a new key, and so a new compile.

**Why.**

- **Native code on every GPU.** The official build would compile kernels from PTX at first use on T4, A100 and H100, on every new machine: stalls of probably minutes, never measured.
- **Nothing extra to download.**
  - The build links against the CUDA 13.0 libraries already on the image.
  - The official build needs 825 MB per deployment (binary + cudart).
- **No dependence on the image's glibc.** The official build needs Ubuntu 24.04's glibc, and the image was 22.04 until autumn 2026.
- **One compile per GPU type and version.** It costs 30–80 MB on the panel per GPU type.
- **llama-cpp-python** compiles anyway, lags llama.cpp, and is not llama-server.

**Cost.**

- **The first deployment per GPU type compiles.** Estimate: 5–15 minutes with 8–12 vCPUs, up to about 30 minutes on a plain T4 with 2 vCPUs. The model download runs at the same time.
- **The deploy hint says so** (`deploy_hint`, §1.2).

**The pin.**

- `LLAMA_CPP_TAG: b13171` lives in `machine.env`.
- **Updating llama.cpp** means editing that line and redeploying. Each GPU type then compiles once more, and its old archive is deleted.

### 1.2 `plugin.yaml` (complete)

```yaml
# 对话模型（内置插件）
# 在机器上用 llama.cpp 的 llama-server 运行一个 GGUF 格式的语言模型。
# 「创作」里的「对话」页和面板的 OpenAI 兼容接口（/v1/chat/completions）都用它。
# 先在「插件」页的设置里填「模型链接」，再部署。page 以外的部分改了要重新部署，page 和 build.js 改了刷新页面就用上。

id: llama-chat
name: 对话模型
version: 1.0.0
kind: chat
description: |
  用 llama.cpp（llama-server）运行 GGUF 语言模型：流式回答、看图（要配 mmproj 文件）、显示思考过程。
  每种显卡第一次部署时在机器上编译 llama.cpp，编好的程序留在面板上，以后同样显卡的机器直接用。
author: ""

gpu: required
vram_gb: 8               # 只用于部署时的显存提醒：按 8B 模型 Q4 量化加上下文估计。换了更大的模型请改这里
tokens: [huggingface]    # HuggingFace 上要登录才能下载的模型，用「插件」页设置的令牌

settings:
  - id: model_url
    type: text
    label: 模型链接
    help: GGUF 文件的链接：HuggingFace 的 …/resolve/main/xxx.gguf（…/blob/main/… 也行）或其他 https 链接。分成几个文件的（-00001-of-00003.gguf）填第一个
    required: true                                   # 没填不能部署
    pattern: '^https://\S+\.gguf(\?\S*)?$'
    pattern_message: 要填 https 开头、.gguf 结尾的链接
  - id: mmproj_url
    type: text
    label: 看图用的 mmproj 文件链接
    help: 能看图的模型要配一个 mmproj-xxx.gguf（和模型放在同一个仓库里）；不看图就空着
    pattern: '^https://\S+\.gguf(\?\S*)?$'
    pattern_message: 要填 https 开头、.gguf 结尾的链接
  - id: model_name
    type: text
    label: 模型名
    help: 对话页和 OpenAI 接口里显示的名字（接口里的 model），例如 qwen3-8b；空着就用模型文件名
    pattern: '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$'
    pattern_message: '只能用字母、数字和 . _ - : /，最多 64 个字符'
  - id: context
    type: number
    label: 上下文长度
    help: 0 = 按显存自动定（llama.cpp 的 --fit）；填了就固定，例如 32768
    default: 0
    min: 0
    max: 1048576
    step: 1
  - id: parallel
    type: number
    label: 同时回答几个请求
    help: 0 = 自动；对话页和接口同时用的请求多时可以调大，每个请求分到的上下文会变少
    default: 0
    min: 0
    max: 16
    step: 1
  - id: extra_args
    type: text
    label: llama-server 额外参数
    help: 例如 -ctk q8_0 -ctv q8_0（省显存）或 --chat-template-file x.jinja；按空格分开
    default: ""

machine:
  setup: python3 setup.py            # 准备 llama-server（编译或用面板上编好的）并下载模型
  start: python3 start.py            # 启动 llama-server，只监听 127.0.0.1:$CG_PORT
  health: /health                    # 模型加载完以前返回 503，好了返回 200
  ready_timeout: 1800
  restart: true
  stop_timeout: 20
  env:
    LLAMA_CPP_TAG: b13171            # 固定的 llama.cpp 版本。换成新的 bNNNN 后重新部署（每种显卡要重新编译一次）
    LLAMA_CPP_REPO: https://github.com/ggml-org/llama.cpp

syncs:
  - name: bin                        # 编好的 llama-server：按版本和显卡一个文件，面板留一份，同样显卡的机器直接用
    path: bin-cache
    mode: shared
    restore: setup
    max_file_mb: 1024
    exclude: ["*.tmp"]

api:                                 # 服务讲 OpenAI 的对话接口：「对话」页和面板的 /v1 接口都通过它回答
  kind: openai-chat
  path: /v1
  caps: llamacpp                     # 从 llama-server 的 /props 读上下文长度、能不能看图、怎么开关思考
  model_setting: model_name          # 接口里的 model 名来自这个设置
  image_max_px: 1536                 # 发给模型的图片最长边（像素）

page:
  runner: openai-chat
  layout: chat
  title: 对话
  build: build.js                    # 把「参数」变成请求字段；没有它时参数按 id 原样发
  deploy_hint: 每种显卡第一次部署要在机器上编译 llama.cpp，大约 10～30 分钟；以后加上下载模型一般一两分钟
  chat:
    placeholder: 输入消息：Enter 发送，Shift+Enter 换行
    max_images: 8
  inputs:
    - id: custom
      type: toggle
      label: 自己设定采样参数（不勾时用模型和 llama.cpp 的默认值）
    - {id: temperature, type: number, label: 温度, when: {custom: true}, min: 0, max: 2, step: 0.05, default: 0.7,
       display: slider, digits: 2, ends: [稳定, 多变]}
    - {id: top_p, type: number, label: Top-p, when: {custom: true}, min: 0, max: 1, step: 0.01, default: 0.95, group: samp}
    - {id: top_k, type: number, label: Top-k, when: {custom: true}, min: 0, max: 200, step: 1, default: 40, group: samp}
    - {id: min_p, type: number, label: Min-p, when: {custom: true}, min: 0, max: 1, step: 0.01, default: 0.05, group: samp}
    - {id: repeat_penalty, type: number, label: 重复惩罚, when: {custom: true}, min: 0.5, max: 2, step: 0.01, default: 1, group: samp}
    - {id: presence_penalty, type: number, label: 话题新鲜度, when: {custom: true}, min: -2, max: 2, step: 0.1, default: 0, group: samp}
    - {id: max_tokens, type: number, label: 最多生成多少 token, when: {custom: true}, min: 0, max: 262144, step: 1, default: 0,
       help: 0 = 不限：到模型自己停下或上下文用完}
  groups:
    samp: {columns: 2}
  reset:
    label: 恢复默认参数
  actions:
    - {do: send, label: 拿去对话}     # 素材库里的图片：放进对话的输入框
```

**`build.js`** (the whole file):

```js
// 对话模型：把「参数」里的值变成发给 llama-server 的请求字段（/v1/chat/completions）。
// 在面板的隔离环境里运行：不能联网，拿不到页面和登录状态。
function build(form, ctx) {
  const v = form.values;
  if (!v.custom) return { options: {} };           // 不自己设定：用模型和 llama-server 的默认值
  const o = {
    temperature: v.temperature, top_p: v.top_p, top_k: v.top_k, min_p: v.min_p,
    repeat_penalty: v.repeat_penalty, presence_penalty: v.presence_penalty,
  };
  if (v.max_tokens > 0) o.max_tokens = v.max_tokens;
  return { options: o };
}
```

### 1.3 `setup.py`

`setup.py` is Python 3 with the standard library and `cg`. It must be safe to run again. Its steps:

1. **Read the settings and check the links.** Step 「检查模型链接」.
   - Normalize a HuggingFace link:
     - `/blob/` becomes `/resolve/`;
     - `?download=true` is dropped.
   - A split model (`…-00001-of-0000N.gguf`) means N files in the same folder.
   - **For each file, check reachability and type** before any long work:
     - a `HEAD` request gives the size;
     - `Range: bytes=0-3` must give `GGUF`.
     - Requests to `huggingface.co` carry `Authorization: Bearer $HF_TOKEN` when the token is set. Redirects follow `cg`'s rule: credentials only to the same host (HuggingFace redirects to its CDN).
   - **Free disk.** It must be at least the total size plus 2 GB. Otherwise: 「机器的硬盘不够：模型要 x GB，只剩 y GB」.
   - **Errors stop the deployment at once:**
     - 「模型链接打不开（HTTP 404）：<url>」;
     - 「下载的不是 GGUF 文件：链接对吗？」;
     - 「这个模型要先在 HuggingFace 上同意使用条款，并在「插件」页填好 HuggingFace 令牌」 (HTTP 401/403 from huggingface.co).
2. **Find the GPU and the toolkit.**
   - `nvidia-smi --query-gpu=compute_cap --format=csv,noheader` gives e.g. `8.9`, so `cc = 89`. With several GPUs, the first one.
   - `nvcc --version` gives the CUDA release (`/usr/local/cuda/bin/nvcc` if it is not on PATH).
   - `ldd --version` gives glibc.
   - Together they make `<key>` (§1.1.2).
   - No nvcc at all: go to the fallback (step 5).
3. **Install llama-server.** Step 「准备 llama.cpp <tag>」.
   1. `$CG_WORK/llama/<key>/llama-server --version` exits 0 → done.
   2. `bin-cache/<key>.tar.gz` exists → unpack into `$CG_WORK/llama/<key>/`, run `--version` → done (log 「用面板上编好的 llama-server（<key>）」).
   3. **Otherwise compile.**
      - Step: 「编译 llama.cpp（这种显卡第一次部署，大约 10～30 分钟；同时下载模型）」.
      - **Source:** `https://github.com/ggml-org/llama.cpp/archive/refs/tags/<tag>.tar.gz`, unpacked to `$CG_WORK/src/llama.cpp-<tag>/`. A tarball is faster than git.
      - **Configure:**
        ```
        cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON
              -DCMAKE_CUDA_ARCHITECTURES=<arch> -DGGML_NATIVE=OFF -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON
              -DBUILD_SHARED_LIBS=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_SERVER=ON
        ```
      - **`<arch>`** is `<cc>-real`. For cc 120 it is `120a-real` when nvcc is 12.8 or newer.
      - **Arch nvcc rejects.** When nvcc refuses the arch (the configure step fails with "Unsupported gpu architecture"), retry once with the highest arch nvcc lists (`nvcc --list-gpu-arch`) as `<that>-virtual`. The driver then compiles it.
      - **`GGML_NATIVE=OFF` with an AVX2 baseline.** The archive runs on any machine of that GPU type, whatever its CPU.
      - **Build:** `cmake --build build --config Release -j <nproc> --target llama-server`.
        - Make's `[ 45%]` lines become `::progress::45`.
        - Other output goes to setup.log only.
      - **Pack.**
        - `build/bin/llama-server` is checked with `--version`, then packed to `$CG_WORK/tmp/<key>.tar.gz`.
        - It is then moved into `bin-cache/` with `os.replace`. The sync never sees a half-written file.
        - The archives of other tags for the same `sm<cc>` are deleted from `bin-cache/`.
      - **Install** into `$CG_WORK/llama/<key>/`. The source tree is deleted (it is about 1 GB).
4. **Download the model and mmproj.**
   - **Where:** `$CG_WORK/models/<file name>`, through `cg.fetch_file`: resumable, with the HF header for huggingface.co only.
   - **While compiling** (step 3.3) the download runs in a thread. It reports by log lines every 10 % (「模型已下载 40%（3.2 / 8.0 GB）」), because the step's progress bar belongs to the compile.
   - **Otherwise** it is its own step, 「下载模型（8.0 GB）」, with `::progress::`.
   - **Check:** the first bytes must be `GGUF`.
   - **Clean up:** `.gguf` files in `models/` that the current settings do not name are deleted, with a log line.
   - **Record:** `$CG_RUN/model.json` = `{"model": "<abs path of the first part>", "mmproj": "<abs path>"|null, "alias": "<model_name or the file name without .gguf and -00001-of-0000N>"}`.
5. **Fallback** (the compile failed, or there is no nvcc).
   - **Warning:** 「编译失败，改用 llama.cpp 官方编译好的版本（T4、A100、H100 第一次回答会慢几分钟）」.
   - **Download** to `$CG_WORK/llama/release-<tag>/`:
     - `https://github.com/ggml-org/llama.cpp/releases/download/<tag>/llama-<tag>-bin-ubuntu-cuda-12.8-x64.tar.gz`;
     - `…/cudart-llama-<tag>-bin-ubuntu-cuda-12.8-x64.tar.gz`.
   - **Check:** `LD_LIBRARY_PATH=<dir> ./llama-server --list-devices` must list a CUDA device. Otherwise the deployment fails with the compile error's tail.
6. **Write** `$CG_RUN/llama.json` = `{"bin": "<abs path of llama-server>", "lib": "<dir for LD_LIBRARY_PATH>"|null, "key": "<key>"}`.

### 1.4 `start.py`: the command line

`start.py` reads `llama.json`, `model.json` and `cg.settings()`. It sets the environment and then `os.execvpe`s llama-server, so the agent's signals reach it directly:

- `LD_LIBRARY_PATH` when `lib` is set;
- `CUDA_CACHE_MAXSIZE=4294967296` (the JIT cache of the fallback).

| Flag | Value | Why |
| --- | --- | --- |
| `-m` | `model.json` `model` | The first part of a split model is enough. |
| `--mmproj` | `model.json` `mmproj`, when set | Vision. |
| `--host` / `--port` | `127.0.0.1` / `$CG_PORT` | Reachable only through the agent. No API key: llama-server cannot be reached from outside, and the only way in is the tunnel, behind the panel's login or API tokens. |
| `--alias` | `model.json` `alias` | The id in llama-server's own `/v1/models`. |
| `-c` | `context`, only when > 0 | Otherwise `--fit` (default on) picks the context for the free VRAM. Its defaults: margin 1024 MiB, at least 4096. |
| `-np` | `parallel`, only when > 0 | Otherwise auto. |
| `--jinja` | (always) | It is the default now. Written anyway, so the behaviour does not depend on it. |
| `--no-webui` | (always) | One chat UI: the panel's. llama-server's own page behind `/p/…` was never checked. |
| (not written) | `-ngl auto`, `-fa auto`, `--reasoning-format auto`, `--reasoning auto` | The defaults are what we want. `auto` splits thinking into `reasoning_content`. |
| `extra_args` | split with `shlex.split` and appended last | The user's own flags win. |

**Not used:** `--api-key`, `--metrics`, `--props` (POST), `--media-path`. `/slots` stays at its default (on); it is reachable only through the tunnel.

### 1.5 Health, VRAM, several machines

- **Readiness.**
  - The agent polls `/health`: 503 `{"error":{"code":503,"message":"Loading model",…}}` while loading, 200 `{"status":"ok"}` when ready.
  - `ready_timeout: 1800` covers a JIT warm-up in the fallback. The compile happens in setup, which has no time limit.
- **VRAM.**
  - `vram_gb: 8` is only for the deploy warning.
  - `--fit` sizes the context to what is free when llama-server starts. Next to MOSS on an L4, that means a smaller context, or layers on the CPU.
  - **Deploy order on a shared GPU.** A plugin started after llama-server finds less memory. The README says: deploy the image plugin first.
- **Several machines.** Each runs its own llama-server with its own copy of the model, downloaded from the link.
  - The compiled program comes from the panel after the first compile per GPU type.
  - **Who answers:** the chat page uses the machine picked in its machine bar; the API uses the least busy instance (§2.10, §3.4).
- **A changed setting.** A new model link, model name or context applies at the next deployment.
  - The deployment shows 「设置改过了，重新部署后生效」 (`settings_changed`, §5.3) on the chat page's machine bar and on the 插件 page.

### 1.6 Files of the package

| File | What |
| --- | --- |
| `plugin.yaml` | §1.2 |
| `build.js` | §1.2 |
| `setup.py` | §1.3, about 300 lines |
| `start.py` | §1.4, about 60 lines |
| `README.md` | In Chinese:<br>• what the plugin does, and choosing a model (GGUF, quantization, mmproj for vision);<br>• the settings;<br>• the first compile per GPU type and the cache on the panel;<br>• updating llama.cpp (the tag);<br>• VRAM and deploy order next to MOSS;<br>• thinking models;<br>• how the API names the model;<br>• the test models of §10.5 as examples. |

---

## 2. Stage 3: the chat engine on the panel (`src/chat.rs`)

### 2.1 Storage

```
data/chat/
  conversations/<id>.json      one file per conversation (§2.2)
  files/<sha32>.<ext>          images sent in conversations, named by content (§2.4)
  .thumbs/                     their thumbnails and "view" sizes, made on demand
  presets.json                 system-prompt presets (§2.3)
```

- **Panel-wide.**
  - Conversations belong to the panel, not to a plugin. Every chat page lists all of them.
  - A conversation records the plugin it was last used with; every answer records the plugin, model and machine that wrote it. Changing the model, or a second chat plugin, keeps the history.
- **Writes are atomic** (temporary file + rename), under a per-conversation lock (`tokio::sync::Mutex` per id). A write is always read, change, write.
- **Index.**
  - At startup the panel reads every conversation file into an in-memory index: id, title, times, plugin, model, message count, the start of the last message.
  - There is no index file to get out of step. 1000 conversations of 50 KB parse in well under a second.
- **After a restart.** A variant whose status is still `streaming` (the panel stopped mid-answer) becomes `interrupted`, with the error 「面板重启过，回答没有完成」, and is saved.

### 2.2 Conversation JSON

```json
{
  "v": 1,
  "id": "c_k3f9a2b7x1q0",
  "title": "猫为什么喜欢纸箱",
  "created": 1765612800000,
  "updated": 1765613100000,
  "plugin": "llama-chat",
  "system": "你是一个耐心的助手，回答用中文。",
  "params": { "custom": true, "temperature": 0.6, "top_p": 0.95, "top_k": 20, "min_p": 0, "repeat_penalty": 1,
              "presence_penalty": 0, "max_tokens": 0 },
  "thinking": true,
  "messages": [
    { "id": "m_a1b2c3d4e5", "role": "user", "at": 1765612800000, "text": "这张图里是什么？",
      "images": [ { "file": "3f2a9c01d4e5b6a7c8d9e0f1a2b3c4d5.png", "name": "cat.png", "lib": "uploads/cat.png",
                    "w": 1024, "h": 768, "size": 183402 } ],
      "edited": null },
    { "id": "m_f6g7h8i9j0", "role": "assistant", "at": 1765612801000, "active": 0,
      "variants": [
        { "content": "图里是一只橘猫……", "reasoning": "用户发了一张图……", "status": "done", "gen": null,
          "plugin": "llama-chat", "model": "qwen3-8b", "machine": "default/grab-1765341021",
          "started": 1765612801000, "ended": 1765612810000, "first_token_ms": 820, "reasoning_ms": 4200,
          "finish": "stop", "usage": { "prompt_tokens": 1280, "completion_tokens": 300 },
          "speed": { "prompt": 1200.5, "predicted": 45.2 },
          "options": { "reasoning_effort": "none", "temperature": 0.6 }, "thinking": true, "error": null }
      ] }
  ]
}
```

| Field | Notes |
| --- | --- |
| `id` | `c_` + 12 random letters and digits (`auth::random_token`). Also the file name. |
| `title` | **Automatic:** the first line of the first user message, cut at 30 characters (「新对话」 when it has no text). Renaming sets it; at most 80 characters. |
| `params` | The chat page's parameter form (input id → value, as `PageGen.persistForm` stores it). A new conversation copies the `params` and `thinking` of the conversation used last. |
| `thinking` | `true` (on: the template's default), `false` (off), or a level from the caps (e.g. `"high"`, §2.9). |
| user `images[].file` | The stored copy (§2.4). `lib` is the 素材库 item it came from, for 「在素材库里看」; it may be gone later. |
| assistant `active` | The index of the variant shown and sent as context. |
| variant `status` | `streaming`, `done`, `stopped` (the user stopped it; the partial text is kept), `error` (with `error`), `interrupted` (panel restart). |
| variant `gen` | The gen id while `streaming`; null afterwards. |
| variant `machine` | `account/session`. |
| variant `options` | The request fields that were sent, minus `messages` (§2.7). |
| variant `speed` | From llama-server's `timings`: `prompt_per_second` and `predicted_per_second`. |
| variant `finish` | `stop`, `length` (cut by `max_tokens` or the context), or null. |

**Limits.** Over them, the change is refused with a message.

| What | Limit |
| --- | --- |
| A user message | 100 000 characters, at most `chat.max_images` images (default 8) |
| An image | 20 MB (`chat.max_image_mb`) |
| The system prompt | 20 000 characters |
| An answer | 400 000 characters. The stream is stopped there with `finish: "length"` and the note 「回答太长，面板截断了」. |
| Variants per message | 10; the oldest goes first |
| Messages per conversation | 500 |
| A conversation file | 8 MB: 「这个对话太长了：新开一个对话吧」 |
| Conversations | no limit |

### 2.3 Presets

`presets.json` = `{"v": 1, "items": [{"id": "p_8k2m4n6q", "name": "翻译成英文", "system": "把用户发来的内容翻译成地道的英文，只输出译文。", "created": 1765612800000}]}`.

- **A preset is a named system prompt.** Applying it is one click: the page copies its text into the conversation's system prompt.
- **Limits:** at most 200 presets; name at most 40 characters, unique; system prompt at most 20 000 characters.

### 2.4 Attachments

**How an image gets into a message.**

- **Local images.** Picked from disk, pasted or dropped. The page uploads them at once with the existing `POST /api/library/upload?name=` (§2.5 has no own upload route).
  - So they become 素材库 uploads that can be used again, as on the MOSS page.
  - The message refers to them by library path.
- **From the 素材库.** Picked in the 「从素材库选」 picker, or sent with 「拿去对话」. Referred to by library path too: uploads, and generated pictures.

**What the panel does when the message is stored:**

- It copies each picture into `data/chat/files/<first 32 hex of its sha256>.<ext>`. It hard-links when it can, and falls back to a copy.
- The conversation keeps its pictures even when they are deleted from the 素材库.
- The extension comes from the content: png, jpg, webp or gif. Anything else is refused: 「只能发 PNG、JPG、WebP、GIF 图片」.

**Thumbnails and clean-up.**

- **`GET /api/chat/files/:name?size=thumb|view`** serves a stored picture: its 480 px thumbnail or its 2048 px view, made by `library::make_thumb` (made `pub(crate)`) and kept in `data/chat/.thumbs/`. Without `size`, the original.
  - Caching: `private, max-age=31536000, immutable`; the name is the content.
- **Clean-up.** Files no conversation names are deleted, at startup and 10 minutes after a conversation is deleted.

### 2.5 Browser API (behind the login)

Errors use the panel's usual `{"error": "…"}` with 400, 404, 409 or 413.

**Conversations.**

| Route | Body / query | Answer |
| --- | --- | --- |
| `GET /api/chat/conversations` | `?q=&offset=0&limit=100` (`q` matches the title, case-insensitive) | `{total, items: [Summary]}`, last updated first |
| `GET /api/chat/conversations/:id` | | the conversation (§2.2) |
| `PATCH /api/chat/conversations/:id` | `{title?, system?, params?, thinking?}` | `Summary` |
| `DELETE /api/chat/conversations/:id` | | `{ok}`. A running gen of it is stopped first. |
| `GET /api/chat/conversations/:id/export` | | the Markdown file, or a zip with its pictures (§4.3.6) |
| `PATCH /api/chat/conversations/:id/messages/:mid` | `{active: n}` | the message |
| `DELETE /api/chat/conversations/:id/messages/:mid` | | `{ok}`. A user message takes its answer with it; an answer goes alone. Not while a gen of this conversation runs. |

**Answers.**

| Route | Body / query | Answer |
| --- | --- | --- |
| `POST /api/chat/send` | `Send` (below) | an SSE stream (§2.6) |
| `POST /api/chat/regenerate` | `{conversation, message, plugin, machine, options, thinking}` | SSE. Messages after `message` are deleted (the page confirms first); a new variant becomes active. |
| `POST /api/chat/edit` | `{conversation, message, text, images, plugin, machine, options, thinking}` | SSE. The user message `message` gets the new text and pictures (`edited` set); messages after it are deleted; a new answer is generated. |
| `GET /api/chat/gens/:gen` | | SSE: `sync` with everything so far, then the rest (§2.6). 404 once the gen ended more than 60 s ago. |
| `POST /api/chat/gens/:gen/stop` | | `{message}`: the variant, `stopped` |

**Caps, presets, files.**

| Route | Body / query | Answer |
| --- | --- | --- |
| `GET /api/chat/caps` | `?plugin=&machine=account/session` | `Caps` (§2.9), or 409 with the not-ready text |
| `GET /api/chat/presets` | | `{items}` |
| `POST /api/chat/presets` | `{name, system}` | the item |
| `PATCH /api/chat/presets/:id` | `{name?, system?}` | the item |
| `DELETE /api/chat/presets/:id` | | `{ok}` |
| `GET /api/chat/files/:name` | `?size=thumb\|view` | the picture (§2.4) |

`Send`:

```json
{
  "conversation": "c_k3f9a2b7x1q0",
  "plugin": "llama-chat",
  "machine": "default/grab-1765341021",
  "text": "那它为什么总钻纸箱？",
  "images": [ { "lib": "uploads/cat2.png" } ],
  "options": { "temperature": 0.6 },
  "thinking": false,
  "system": "你是一个耐心的助手。",
  "params": { "custom": true, "temperature": 0.6 }
}
```

- **A new conversation.** With `conversation: null` the panel creates one, using `system` and `params` from the request.
- **An existing one.** `system` and `params` are ignored; the page saves them with `PATCH`.
- **`options`.** The request fields from build.js, or straight from the form (§4.4).
  - **Allowed:** a JSON object of at most 16 KB.
  - **Refused:** the keys `model`, `messages`, `stream`, `stream_options` (400 「参数里不能有 model、messages、stream」).

`Summary` = `{id, title, created, updated, plugin, model, count, preview, gen}`. `gen` is the running gen's id or null; `preview` is the start of the last message (60 characters).

**Refusals before anything is stored:**

| Code | Text |
| --- | --- |
| 409 | 「这个对话正在回答：先停止，或者等它答完」 |
| 409 | The machine is not ready. The text of `agent::not_ready_text`, e.g. 「「对话模型」正在部署：编译 llama.cpp…」. |
| 400 | 「这个模型不能看图：去掉图片再发；要看图，换一个能看图的模型（llama.cpp 还要配 mmproj 文件）后重新部署」 (§2.7) |
| 400 | 「先写点什么」: neither text nor pictures |

### 2.6 Streaming: browser ↔ panel ↔ tunnel ↔ llama-server

```
browser                      panel (chat.rs)                        agent (machine)            llama-server
POST /api/chat/send ───────► store user msg + empty variant
                             start gen task ──── service_request ──► T_HTTP_REQ ──────────────► POST /v1/chat/completions
                                                 (agent.rs §5.3)                                 stream: true
◄── event: start            ◄─ broadcast ◄────── parse SSE lines ◄── R_BODY chunks ◄─────────── data: {...}\n\n
◄── event: delta (×n)       ◄─ broadcast ◄──────
◄── event: done             ◄─ save variant ◄─── data: [DONE]
```

**The gen task belongs to the panel.**

- **`send` / `regenerate` / `edit`** first store the user message and an empty variant (`status: "streaming"`, `gen: "g_<12>"`). Then they start a tokio task and answer with an SSE response that subscribes to the gen.
- **The task:**
  - builds the request (§2.7);
  - calls `agent::service_request` with a head timeout of 600 s;
  - reads the body line by line (§2.8) and adds to `content` and `reasoning`;
  - sends `delta` events to every subscriber (a `tokio::sync::broadcast` per gen);
  - writes the variant to the file at most every 2 s, and at the end.
- **When the browser leaves**, only its subscription ends. The task reads on to `[DONE]` and saves the full answer.
  - The next time any browser opens the conversation, it is there.
  - While the task still runs, the page sees `gen` in the conversation and follows it with `GET /api/chat/gens/:gen`.
- **Stop.**
  1. `POST /api/chat/gens/:gen/stop` sets a cancel flag; the task drops the response body.
  2. `BodyStream`'s drop sends `T_CANCEL`.
  3. The agent cancels its aiohttp request and closes the connection to llama-server.
  4. llama-server sees the closed connection and stops generating, which frees the slot.
  5. The variant keeps its text, with `stopped`.
- **The machine goes away** (tunnel closed, `R_ERR`, a body that ends without `[DONE]`): status `error`, 「和机器的连接断开了，回答不完整」, and the text so far is kept.
- **A finished gen** stays in memory for 60 s for late subscribers, then is dropped.
- **One gen at a time per conversation.** Several conversations can answer at once; llama-server queues what exceeds its slots.

**SSE events** (`text/event-stream`, `X-Accel-Buffering: no`, `Cache-Control: no-cache`, a `: keep-alive` comment every 15 s):

| Event | Data |
| --- | --- |
| `start` | `{conversation: Summary, user: UserMessage \| null, message: AssistantMessage, variant: n, gen}`. `user` is null for regenerate. |
| `sync` | `{gen, content, reasoning}`: the full text so far, sent first on `GET /api/chat/gens/:gen` |
| `delta` | `{gen, c?: "text", r?: "reasoning text"}` |
| `done` | `{gen, message: AssistantMessage}`, with the final variant (`done` or `stopped`) |
| `error` | `{gen, message: AssistantMessage, error: "…"}` |

The `chat` event on `/api/events` is in §2.12.

**Resuming.**

- A page that loses its stream, or reloads, calls `GET /api/chat/gens/:gen`. It gets `sync`, then the deltas from that point.
- No offsets are kept: the full text is at most 400 000 characters, and resuming is rare.

### 2.7 Building the request

`POST <api.path>/chat/completions` on the selected machine's service. The body:

```json
{
  "model": "qwen3-8b",
  "messages": [ … ],
  "stream": true,
  "stream_options": { "include_usage": true },
  "reasoning_effort": "none",
  "chat_template_kwargs": { "enable_thinking": false },
  "temperature": 0.6
}
```

**Messages, in this order:**

1. **The system prompt**, when it is not empty: `{"role": "system", "content": "…"}`.
2. **Every message up to the new one.**
   - **Each assistant message:** its active variant's `content`.
     - Variants with status `error`, or with empty content, are left out.
     - **Thinking is never sent back.** That is the usual practice, and Qwen-style templates drop it anyway.
     - A `<think>…</think>` block at the start of `content` is cut off (models whose thinking llama-server did not split, §4.3.3).
   - **User messages with pictures**, when the model can see: `"content": [{"type": "text", "text": "…"}, {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,…"}}, …]`.
3. **Merging.** Messages in a row with the same role are joined: texts with a blank line, pictures in order.
   - This happens after a delete or an error, so the roles alternate, as many templates require.

**Pictures.**

- **Size.** The stored file, scaled to at most `api.image_max_px` on the long side (default 1536, range 256–4096).
  - **Sent as they are:** JPEG and PNG within the limit.
  - **Otherwise:** a JPEG at quality 90. Transparency goes on white, as `make_thumb` does.
- **Only the newest 16 pictures** of the conversation are sent. Older ones become `[图片：cat.png]` in their message's text, to keep requests small.
- **A model without vision** (`caps.vision` false, §2.9):
  - **a new message with pictures** is refused (§2.5);
  - **pictures of earlier messages** become `[图片：name]`.
- **Encoding:** base64, with the `base64` crate (a new dependency, §11).

**Thinking**, from the request's `thinking`:

| `thinking` | Fields added |
| --- | --- |
| `false` | `reasoning_effort: "none"` and `chat_template_kwargs: {enable_thinking: false}`. llama-server documents both: "If `none`, reasoning/thinking is disabled"; the kwargs reach the Jinja template, as Qwen3-style templates expect. |
| `true` | Nothing: the template's default. |
| a level (`"low"`, `"high"`, …) | `reasoning_effort: <level>`, only when the caps list it. |

- **Order.** `options` are added after these. A build.js that sets `reasoning_effort` or `chat_template_kwargs` itself wins.
  - The objects are merged key by key, the build.js keys last.
- **This is how a plugin handles a model whose template uses another switch** (e.g. `chat_template_kwargs: {thinking: false}`): build.js gets `ctx.chat.thinking` (§4.4) and returns the fields that model needs.
- **No system-prompt switch.** Qwen3's `/no_think` in the prompt is not used: it works only for some models, and llama-server's own fields cover every template that can switch.

**`model`** is the model id (§2.10). llama-server ignores it; it is set for other OpenAI-compatible services.

### 2.8 Reading the stream

A line parser in `chat.rs`, `pub mod sse`, is shared with `openai.rs`:

- **Splitting.** It accepts chunks split anywhere, and both `\n` and `\r\n`.
  - Lines starting with `:` are comments.
  - An event ends at a blank line. Several `data:` lines of one event are joined with `\n`, per the SSE spec.
- **Each `data:` payload:**

  | Payload | What happens |
  | --- | --- |
  | `[DONE]` | End. |
  | `{"error": {…}}` | Error: `error.message`, else the JSON text. |
  | `choices[0].delta.reasoning_content` | Added to `reasoning`. |
  | `choices[0].delta.content` | Added to `content`. |
  | `choices[0].finish_reason` | Recorded. |
  | `usage` (any chunk, including the extra `"choices": []` one) | Recorded. |
  | `timings` (any chunk) | Recorded: `prompt_per_second`, `predicted_per_second`. |
  | Other JSON, or a line that is not JSON | Ignored. |
- **The response head.** A non-2xx head is read whole (at most 1 MB). Its `error.message` becomes the variant's error.
  - **Context overflow.** `error.type == "exceed_context_size_error"` (or the message mentions the context size) becomes 「对话超出了模型的上下文长度（这次要 {n_prompt_tokens}，模型最多 {n_ctx}）：删掉前面的一些消息，或者新开一个对话」. The numbers are filled in when llama-server sends them.
- **Timing.** `first_token_ms` is the time to the first delta of either kind. `reasoning_ms` runs from the first reasoning delta to the first content delta, or to the end.

### 2.9 Caps

`GET /api/chat/caps` and the API (§3) read what a running model can do. With `api.caps: llamacpp`, the panel calls the service's `GET /props` and `GET <api.path>/models` (10 s each), caching the answer per deployment nonce:

```json
{ "ok": true, "model": "qwen3-8b", "n_ctx": 32768, "vision": true,
  "thinking": "switch", "levels": ["none", "default"], "plugin": "llama-chat", "machine": "default/grab-1765341021" }
```

| Field | From |
| --- | --- |
| `model` | §2.10 |
| `n_ctx` | `/props` `default_generation_settings.n_ctx`, else a top-level `n_ctx`, else null |
| `vision` | `/props` `modalities.vision` (bool). Missing: `null` (unknown). Pictures may then be attached, and llama-server's own refusal is shown as the answer's error if the model cannot see. |
| `levels` | `/props` `reasoning_effort_levels` when it is an array of strings ("the reasoning_effort values the template renders distinctly, from lowest to highest") |
| `thinking` | `"none"` when `levels` is an empty array (the template has no thinking); `"levels"` when `levels` has more than two entries; `"switch"` otherwise, also when the field is missing. A missing field shows the switch: sending `none` to a template without thinking does no harm. |

- **With `api.caps: none`:** `vision` is `api.vision` (default false), `thinking` is `"switch"`, and `n_ctx` is null.
- **The exact `/props` fields** of b13171 are checked on the real machine (§10.5). The defaults above keep the page usable if they differ.

### 2.10 Which machine and which plugin answer

**Model id of a deployment.**

1. The deployed value of the setting named by `api.model_setting`, from the instance's stored config `settings`, so it matches what runs. Used when not empty.
2. Else the service's own id: `data[0].id` of `<api.path>/models`. For llama-chat that is the `--alias`: the file name.
3. Else the plugin id.

**The chat page.**

- It sends `plugin` and `machine`: the machine picked in its machine bar (default: the one used last). It never switches machines by itself.
- If that deployment is not ready, the send is refused (§2.5) and the page says why.
- **Several chat plugins** each have their own page. Every page lists all conversations. The next answer comes from the page's own plugin, and the footer of each answer names its model.

**The API**, §3.4: the requested model id, then the least busy ready instance.

**Open requests per instance.** `chat::inflight(account, session, plugin)` counts the page's and the API's open requests for each instance. It returns an RAII guard. §3.4 uses the counts.

### 2.11 Limits of the engine

- Gens running at once from chat pages: at most 8 (409 「同时进行的回答太多了」). The API has its own limits (§3.7).
- Head timeout to the service: 600 s. A long prompt on a slow GPU can take minutes before the first byte.
- No read timeout while the body streams; a thinking model may pause long.

### 2.12 Events

- **`chat`** on `/api/events`: `{id, deleted?: true}`.
  - **When:** a conversation was created, changed, or deleted, or a gen of it started or ended.
  - **Not** for every delta.
  - **At most one per conversation every 500 ms.**
  - Open pages (other tabs and devices) reload their list, and the conversation if it is open.
- **`openai`** (§3.3): tokens or usage changed. At most one every 5 s.

---

## 3. Stage 3: the OpenAI-compatible API (`src/openai.rs`)

Chat only, as the user decided: no images, no speech, no embeddings.

### 3.1 Routes

| Method | Path | Answer |
| --- | --- | --- |
| `GET` | `/v1/models` | the models that run now (§3.4) |
| `GET` | `/v1/models/:id` | one of them, or 404 `model_not_found` |
| `POST` | `/v1/chat/completions` | a completion, or an SSE stream (§3.5) |
| `OPTIONS` | `/v1/*` | the CORS preflight (§3.8), without a token |
| any | other `/v1/*` | 404 `unsupported_endpoint` 「这个接口只提供对话：/v1/chat/completions 和 /v1/models」 |

**Authentication.**

- **Where the routes live.** Outside the panel's login, at the top level of the router. They read only `Authorization: Bearer <token>`. The login cookie is never accepted there, so no page in a browser can use the API on the user's behalf.
- **Same address.** They are reached through the panel's own domain and the existing OpenResty site: `https://<panel-domain>/v1`. No new port, no server change.

### 3.2 Tokens

**Stored in `config.json`:**

```json
"openai": {
  "tokens": [
    { "id": "t_ab12cd34", "name": "Cherry Studio", "hash": "<sha256 hex of the token>", "prefix": "cgk-Xa81Qz9P",
      "created": 1765612800000, "revoked_at": null }
  ]
}
```

- **The token.** `cgk-` + 40 random letters and digits (`auth::random_token(40)`).
  - **Shown once**, in the creation answer.
  - **Stored** only as its SHA-256 and its first 12 characters (`prefix`, for the list: 「cgk-Xa81Qz9P…」).
- **Lookup.** The bearer's hash is compared with each live token's hash with `auth::ct_eq`.
- **Revoking.** It sets `revoked_at`, and the token stops working at once.
  - The record stays, so its usage stays visible.
  - 「删除记录」 removes a revoked token and its usage.
- **Names.** 1–40 characters, unique among the tokens listed.
- **At most 50 tokens.**
- **Panel log** on create, revoke and delete: 「新建了 API 令牌「Cherry Studio」」, 「吊销了 API 令牌「…」」, 「删除了 API 令牌「…」的记录」.
- **Never logged:** a token, or a request body.

**Browser API** (behind the login):

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/openai` | | `{base_path: "/v1", tokens: [TokenView], models: [ModelView]}` |
| `POST /api/openai/tokens` | `{name}` | `{token: "cgk-…", item: TokenView}`; the only time the token is sent |
| `PATCH /api/openai/tokens/:id` | `{name}` | `TokenView` |
| `POST /api/openai/tokens/:id/revoke` | | `TokenView` |
| `DELETE /api/openai/tokens/:id` | | `{ok}`, only for revoked tokens (409 「先吊销这个令牌」) |
| `GET /api/openai/tokens/:id/usage` | `?days=30` (1–90) | `{days: [{day: "2026-12-13", requests, errors, prompt_tokens, completion_tokens}]}`, newest first |

- **`TokenView`** = `{id, name, prefix, created, revoked_at, last_used, usage: {requests, errors, prompt_tokens, completion_tokens, today: {...}, last30: {...}}}`.
- **`ModelView`** = `{id, plugin, plugin_name, instances: [{account, session, label, inflight}], n_ctx, vision}`.

### 3.3 Usage

**File `data/openai-usage.json`:**

```json
{ "v": 1,
  "tokens": {
    "t_ab12cd34": { "requests": 120, "errors": 3, "prompt_tokens": 51200, "completion_tokens": 30210,
                    "last_used": 1765613100000,
                    "days": { "2026-12-13": { "requests": 10, "errors": 0, "prompt_tokens": 5120, "completion_tokens": 3021 } } } } }
```

- **When it is written.**
  - At most every 30 s while something changed (a dirty flag and a timer task), and at once on revoke and delete.
  - A crash loses at most 30 s of counts.
- **Days.**
  - In `TZ_OFFSET_HOURS` (default +8), the offset notifications use.
  - Kept for 90 days.
- **What counts.**
  - **requests**: every authenticated `POST /v1/chat/completions`.
  - **errors**: those answered with a status of 400 or more, or a stream that ended with an error.
  - **Tokens**: from the answer's `usage`.
  - **A stream the client left early** has no `usage`. Then completion tokens = the number of chunks with content or reasoning (llama-server sends about one token per chunk), and prompt tokens = 0.
  - `GET /v1/models` does not count.

### 3.4 Model ids and routing

- **Candidates.** The deployments that are ready, with the agent connected, of enabled plugins with `api.kind: openai-chat` and `api.expose` true (the default). The function is `agent::ready_instances`.
- **`/v1/models`** lists each model id once.
  - An id comes from §2.10; the caps are fetched in parallel, at most 5 s.
  - No model running: `{"object":"list","data":[]}` with 200.
  ```json
  { "object": "list",
    "data": [ { "id": "qwen3-8b", "object": "model", "created": 1765612800, "owned_by": "colab-grabber",
                "meta": { "plugin": "llama-chat", "instances": 2, "n_ctx": 32768, "vision": true } } ] }
  ```
  `created` is when the oldest of those deployments became ready, in seconds.
- **The request's `model`:**
  1. a model id;
  2. else a plugin id;
  3. else, when exactly one model id runs, that one (clients often send a fixed name such as `gpt-4o-mini`);
  4. else 404 `model_not_found`.
- **Picking an instance.**
  - The fewest open requests (`chat::inflight`, which counts the chat pages too). On a tie, take turns.
  - **Retry once** on another candidate when the first fails before a response head arrives: tunnel gone, 「插件没有运行」, 502/503 from the service.
- **The answer's `model`** is the id the request resolved to.

### 3.5 Streaming passthrough

**The request body** is passed through unchanged (tools, `response_format`, sampling, `chat_template_kwargs`, `reasoning_effort` included), with one exception.

- **`stream_options.include_usage`.** When `stream` is true and the client did not ask for usage, the panel adds it so usage can be counted. It then drops the extra usage chunk before the client sees it.
- **Images** in the body are passed through: data URLs, or public `https` URLs that llama-server fetches itself.

**`stream: true`.**

1. The panel opens the upstream with `service_request` (head timeout 600 s).
   - **Head 2xx in under 20 s:** the panel answers 200 `text/event-stream` (`X-Accel-Buffering: no`, `Cache-Control: no-cache`).
   - **Head 4xx/5xx in under 20 s:** the upstream status and body pass through, reworded into the OpenAI error format when they are not JSON.
   - **Still waiting at 20 s:** the panel commits 200 and sends `: keep-alive\n\n` every 15 s. An error after that becomes `data: {"error": {…}}` then `data: [DONE]`, as OpenAI does mid-stream.
2. **Each upstream event:**
   - `data: {json}`: `model` is set to the resolved id, then forwarded. The usage-only chunk (`"choices": []` with `usage`) is dropped unless the client asked for it.
   - `data: [DONE]`: forwarded.
   - comments: dropped.
3. **Idle stream.** `: keep-alive` after 15 s without data. OpenResty's 60 s read timeout never fires.
4. **The client leaves.** The body is dropped, which sends `T_CANCEL`, and llama-server stops generating.

**`stream: false`.**

- **Waiting.** The panel waits for the upstream head and the whole body (at most 64 MB).
  - **Complete in under 20 s:** the answer keeps the upstream status, with `model` rewritten.
  - **Otherwise:** the panel commits 200 `application/json` and sends a space every 15 s, then the JSON. Leading whitespace is valid JSON, and the OpenAI SDKs, `requests` and browsers parse it.
- **Limit of that trick.** An upstream error after the commit arrives as `{"error": {…}}` with status 200. The documentation in the API tab recommends `stream: true` for long answers.
- **Alternative, not chosen:** `proxy_read_timeout 600s` for `/v1/` in OpenResty. It needs a change of the user's server, and this one does not.

### 3.6 Errors

Format: `{"error": {"message": "…", "type": "…", "param": null, "code": "…"}}`. Messages are in Chinese; `code` is stable.

| Status | `type` | `code` | Message |
| --- | --- | --- | --- |
| 401 | `invalid_request_error` | `invalid_api_key` | 「API 令牌无效或已吊销」 (no token: 「请求要带上 Authorization: Bearer <令牌>」) |
| 400 | `invalid_request_error` | `invalid_request` | 「请求体要是 JSON 对象，并带上 messages 列表」 |
| 413 | `invalid_request_error` | `request_too_large` | 「请求体太大了（最多 32 MB）」 |
| 404 | `invalid_request_error` | `model_not_found` | 「没有模型「x」。现在可用：qwen3-8b、…」 |
| 503 | `server_error` | `no_model_running` | 「现在没有机器在运行对话模型：先在面板「创作 › 插件」里部署」 |
| 429 | `rate_limit_error` | `rate_limit_exceeded` | 「这个令牌同时进行的请求太多了（最多 4 个）」 or 「请求太频繁了（每分钟最多 120 次）」, with `Retry-After` |
| 429 | `rate_limit_error` | `server_busy` | 「面板同时处理的接口请求太多了，稍后再试」 |
| 502 | `server_error` | `upstream_error` | 「机器上的模型服务出错了：<detail>」 |
| 504 | `server_error` | `upstream_timeout` | 「模型 600 秒内没有开始回答」 |
| 4xx from llama-server | as llama-server sent it | as sent | passed through (llama-server already uses this format) |

### 3.7 Limits

- **Request body:** at most 32 MB (base64 pictures), via `DefaultBodyLimit` on the `/v1` routes. At most 2000 `messages`.
- **Per token:**
  - at most 4 requests in flight;
  - at most 120 a minute (a sliding window).
- **All tokens together:** at most 16 in flight.
- **Where the numbers live.** They are constants in `openai.rs`, named, so a later setting can replace them.

### 3.8 CORS

Browser-based clients (NextChat, LobeChat in a browser…) call from other origins. A bearer token, not a cookie, is the credential, so allowing any origin is safe.

- **Every `/v1` answer** carries `Access-Control-Allow-Origin: *`.
- **`OPTIONS /v1/*`** answers 204 with:
  - `Access-Control-Allow-Methods: GET, POST, OPTIONS`;
  - `Access-Control-Allow-Headers` echoing `Access-Control-Request-Headers` (default `authorization, content-type`);
  - `Access-Control-Max-Age: 86400`.
- **No new dependency.** A small `middleware::from_fn` does this.

### 3.9 The 「API」 tab

**Where.**

- A new top-level tab 「API」, right after 「MCP」: `data-tab="api"`, section `#tab-api`, code in `static/apitab.js`.
- Both tabs are about access for outside programs.
- **Also linked** from the chat page's header (「API」).

**Content: one card 「OpenAI 兼容接口」.**

- **Intro:** 「其他程序（Cherry Studio、ChatBox、沉浸式翻译、脚本……）可以用这个地址和令牌和「对话模型」聊天。只提供对话。」
- **接口地址:** `${location.origin}/v1` in a read-only field, with 「复制」.
- **现在可用的模型:**
  - with models: the model ids with their machines (「qwen3-8b · 2 台机器 · 上下文 32k · 能看图」);
  - with none: 「现在没有机器在运行对话模型：去「创作 › 插件」部署「对话模型」」.
- **令牌** (a table):
  - 名称, 令牌 (`cgk-Xa81Qz9P…`), 创建, 最近使用, 今天 (请求 / 输入 / 输出 token), 30 天, 状态 (使用中 / 已吊销).
  - Actions: 改名, 吊销 (confirm 「吊销后用这个令牌的程序马上不能再用。确定？」), 删除记录 (revoked tokens only).
  - A click on a row opens 「用量」: one line per day for 30 days.
- **新建令牌:**
  - It asks for a name (`memPrompt`, 「令牌名称，例如 Cherry Studio」).
  - Then a dialog shows the token with 「复制」 and 「这个令牌只显示这一次：关掉以后就看不到了，丢了可以再建一个」.
- **怎么用** (a `<details>`):
  - a curl example;
  - a Python `openai` example (`base_url`, `api_key`, `stream=True`);
  - 「客户端里：API 地址填上面的接口地址，密钥填令牌，模型选上面列出的名字」;
  - 「长回答请用流式（stream）」.

---

## 4. Stage 3: the chat page

### 4.1 Decision: `layout: chat` of the page generator

The chat page is the generated page of a plugin whose spec says `runner: openai-chat` (`layout` defaults to `chat` for it). `pagegen.js` hands the whole page to `PageLayouts.chat` in `static/chat.js`.

**What stays from stage 2:**

- one 创作 sub-page per enabled plugin;
- the machine bar and its notes (`PageParts.machineBar`);
- the parameter form built from `page.inputs` (`PageParts.form`) and saved with the same rules;
- build.js in the build box, which turns the form into request fields;
- the library hooks (`send` actions: 「拿去对话」);
- `window.PAGES` for the checks.

**What is new:** the chat UI itself. It is generic: nothing in it knows llama.cpp or a model.

**Why not a separate page.**

- A dedicated page would duplicate how plugins map to sub-pages, the machine bar, deployment notes and parameter forms.
- It would also not follow plugin.yaml: a second chat plugin would need panel code.
- With the layout, a plugin's spec still decides its parameters, texts and limits, and the panel draws the rest the same way for every chat plugin.

**What changes against page-generator.md §4.4.**

- The browser no longer posts to the machine's `/v1/chat/completions` through `/p/…`.
- The `openai-chat` runner talks to the panel's chat API (§2.5), and the panel makes the request (§2.6). That is what lets an answer outlive the browser, and what the API shares.

### 4.2 What it looks like

**Desktop**, 760 px and wider:

```
┌ 对话 ───────────────────────────── [机器 GPU L4 · grab-1765341021 ▾] [运行中] ┐
│ (note: deploy / not running / settings changed)                               │
├───────────────┬───────────────────────────────────────────────────────────────┤
│ [+ 新对话]     │ 猫为什么喜欢纸箱 ✎     qwen3-8b · 上下文 1.6k / 32k              │
│ [搜索对话…]    │                        [系统提示词] [参数] [导出] [API]          │
│ 今天           │ ───────────────────────────────────────────────────────────── │
│ ▌猫为什么…  ⋯  │                                  ┌───────────────────────┐    │
│  翻译那封邮件   │                                  │ 这张图里是什么？ [img] │    │
│ 昨天           │                                  └───────────────────────┘    │
│  …             │ ▸ 思考了 4 秒                                                 │
│                │ 图里是一只**橘猫**……（Markdown）                               │
│                │ ‹ 2 / 3 ›  复制  重新生成          qwen3-8b · 45 tok/s · 300 字 │
│                │ ┌───────────────────────────────────────────────────────────┐ │
│                │ │ [img ×]                                                    │ │
│                │ │ 输入消息：Enter 发送，Shift+Enter 换行                        │ │
│                │ │ [图片] [从素材库选]  思考 [●]                       [发送]   │ │
│                │ └───────────────────────────────────────────────────────────┘ │
└────────────────┴───────────────────────────────────────────────────────────────┘
```

- **List and thread.** The list is 260 px wide. The thread scrolls by itself.
- **Composer.** It stays at the bottom of the card (sticky); the card is as tall as the viewport minus the panel's header.
- **Side panels.** 系统提示词 and 参数 open as a drawer from the right (360 px), over the thread.

**Phone**, under 760 px:

- **List.** It becomes a drawer from the left, opened by 「对话」 in the conversation header. The header shows the title and a 「⋯」 menu (系统提示词, 参数, 导出, 改名, 删除, API).
- **Composer.** Fixed at the bottom, with `env(safe-area-inset-bottom)` padding.
  - Enter adds a line on touch devices (`matchMedia('(pointer: coarse)')`); the button sends.
- **Side panels** open as full-screen sheets.
- **Wide content.** Code blocks and tables scroll sideways inside their own box, never the page.
- **Machine bar.** It folds into one line (machine and state chip); its note stays.

### 4.3 Parts (`static/chat.js`)

Every element is built with DOM calls; text goes through `textContent`. Classes start with `chat-`; elements carry `data-part` and `data-act` for the checks.

#### 4.3.1 Conversation list (`data-part="list"`)

- **Top:** 「新对话」 clears the thread and the composer. The conversation is created by its first message.
- **「搜索对话…」** filters by title on the server (`?q=`, 300 ms after typing).
- **Groups:** 今天, 昨天, 7 天内, 更早 (by `updated`).
- **Each row:** the title; while a gen runs, a pulsing dot; the model of the last answer in `title`.
- **The row's 「⋯」 menu:** 改名 (inline field; Enter saves, Esc cancels), 导出, 删除 (`memConfirm` 「删除对话「标题」？删除后无法恢复。」).
- **Paging:** 100 rows at first, then 「加载更多」.
- **Live.** A `chat` event reloads the list and, when it names the conversation shown, that conversation too, unless this tab is streaming it.

#### 4.3.2 Conversation header (`data-part="head"`)

- **Title** with ✎ (rename).
- **Model line:** the selected machine's `caps.model`.
- **Context meter.**
  - Text: `上下文 ${used} / ${n_ctx}`, where `used` is the last answer's `prompt_tokens + completion_tokens`, shown as 1.6k.
  - Orange above 85 %; title 「上一轮用掉的上下文」.
  - Hidden while either number is unknown.
- **Buttons:** 系统提示词 (marked when one is set), 参数 (marked when a value differs from its default), 导出, API (to `#api`).

#### 4.3.3 Messages (`data-part="thread"`)

**User message** (a bubble on the right).

- **Content:** the text as plain text (`pre-wrap`, not Markdown), and the pictures as 96 px thumbnails (`/api/chat/files/<f>?size=thumb`). A click opens them in the panel's PhotoSwipe view (`libOpenLightbox` with `?size=view` sources).
- **Actions** (on hover; always shown on touch):
  - 复制;
  - 编辑;
  - 删除 (with its answer).
- **编辑:**
  - The bubble turns into a text box plus its pictures (each with ×), with 「保存并重新发送」 and 「取消」.
  - **With later messages:** a confirm, 「编辑后会删掉这条后面的 N 条消息，重新回答。继续吗？」, then `POST /api/chat/edit`.

**Assistant message** (full width).

- **Thinking.**
  - **While it thinks:** a `<details class="chat-think">`, closed, with the summary 「正在思考…（5 秒）」 and the last line of the reasoning shown muted beside it.
  - **Afterwards:** 「思考了 4 秒」.
  - **Opened:** the reasoning rendered as Markdown, muted.
  - **Content that starts with `<think>`** (a model whose thinking llama-server did not split): the part up to `</think>` is shown the same way. The stored text is not changed.
- **Content:** Markdown (§4.5). While streaming, a blinking caret sits after the last character.
- **Status notes:**
  - `stopped`: 「已停止」;
  - `error`: 「出错了：<error>」 in the error colour, with 「重试」 (= regenerate);
  - `interrupted`: 「面板重启过，回答没有完成」;
  - `finish: "length"`: 「到了长度上限，回答被截断了」.
- **Footer:**
  - **Variants:** ‹ 2 / 3 › (`PATCH active`).
  - **Actions:** 复制 (the Markdown), 重新生成.
    - With later messages, regenerating asks: 「重新生成会删掉这条回答后面的 N 条消息。继续吗？」.
  - **Facts:** model · speed (`45 tok/s`) · length (`300 字`).
  - **The footer's `title`:** machine, prompt speed, tokens, finish reason, time.
- **Scrolling.** It follows the newest text while the user is at the bottom. When the user has scrolled up, it stays put and shows 「↓ 最新」.

**Empty state:** 「开始一个新对话」 (`chat.empty`), and below it the presets as chips. A click sets the system prompt.

#### 4.3.4 Composer (`data-part="composer"`)

- **Text box.**
  - Grows with its text up to 40 % of the viewport. Placeholder `chat.placeholder`.
  - Enter sends, Shift+Enter is a new line (touch: see §4.2). IME composition (`isComposing`) never sends.
- **Draft.** Kept in `localStorage cg-chat:draft:<conversation id or new>` 400 ms after typing, and cleared on send. Reloading loses nothing.
- **Pictures.**
  - **Ways in:** 「图片」 (file picker: png, jpeg, webp, gif), 「从素材库选」 (the 素材库 picker of `PageParts`, kind image, uploads and generated pictures), paste (Ctrl+V), dropping on the thread or the composer.
  - **Display:** thumbnails with ×.
  - **Local files** are uploaded to the 素材库 at once (`POST /api/library/upload`), showing a spinner; send waits for them.
  - **Limits:** `chat.max_images` and `chat.max_image_mb`.
  - **Without vision** (`caps.vision` false; unknown counts as yes): the picture buttons are disabled, with the title 「这个模型不能看图」. A pasted picture gets that text as a toast.
- **Thinking control**, from the caps:
  - `"switch"`: a switch 「思考」;
  - `"levels"`: a small select 「思考」 with 关 / 低 / 中 / 高 (none, low, medium, high; other level names shown as they are; `minimal` → 最少, `default` → 默认);
  - `"none"`: nothing.
  - The value is the conversation's `thinking`, saved with `PATCH`.
- **Send / Stop.**
  - The button reads 「发送」, and 「停止」 while this conversation streams.
  - **Disabled** while the service is not ready: the hint line under the composer says why (§4.3.7).
  - **The text stays** in the box until the panel accepted the message (`start` event).

#### 4.3.5 System prompt and presets (`data-part="system"`)

- **System prompt:** a text box (8 rows). It is saved to the conversation 800 ms after typing (`PATCH system`); for a new conversation, it is sent with the first message.
- **Presets:** a list of chips.
  - A click applies one (replaces the system prompt; toast 「已用预设「翻译成英文」」).
  - Each chip's 「⋯」: 改名, 用现在的内容覆盖, 删除.
  - 「存为预设」 asks for a name.
- **Note:** 「系统提示词只对这个对话有效；改了以后，下一条消息就用新的。」

#### 4.3.6 Parameters and export

- **参数** (`data-part="params"`).
  - **What it is:** `PageParts.form(page, mode)` for the page's single mode: the plugin's `inputs`, its 「高级设置」 and its `reset` button.
  - **Saving:** values go to the conversation's `params` (`PATCH`, 800 ms debounce). The send carries `options` from build.js (§4.4).
  - **A plugin without inputs** has no 参数 button.
- **导出** (`GET …/export`).
  - **Without pictures:** `text/markdown; charset=utf-8`, file `<title>.md`.
  - **With pictures:** a zip `<title>.zip` with `<title>.md` and `images/<n>-<name>`.
  - **File names:** the title with `/\:*?"<>|` and control characters replaced by `_`, at most 60 characters, 「对话」 when empty. Sent as `filename*=UTF-8''…`.
  - **Content:**

```markdown
# 猫为什么喜欢纸箱

- 导出时间：2026-12-13 14:30
- 模型：qwen3-8b（对话模型）

## 系统提示词

> 你是一个耐心的助手，回答用中文。

## 我 · 2026-12-13 14:02

这张图里是什么？

![cat.png](images/1-cat.png)

## qwen3-8b · 2026-12-13 14:02

<details><summary>思考过程（4 秒）</summary>

用户发了一张图……

</details>

图里是一只橘猫……
```

  - **Rules:**
    - only the active variant of each answer;
    - a `stopped` or `error` answer carries a note line (「（回答被停止了）」 / 「（出错了：…）」).

#### 4.3.7 Machine bar and notes

- **The bar.** `PageParts.machineBar(page)`, unchanged, with one generic addition (§5.4): when the selected ready deployment has `settings_changed`, the note reads 「「${name}」的设置改过了，重新部署后才用上（现在用的还是部署时的设置）。」 with the button 「重新部署」.
- **The composer's hint line:**

| State | Hint |
| --- | --- |
| No machine runs the plugin | the bar's note, plus 「「${name}」没有运行：以前的对话照样能看，发不了新消息。」 |
| Deploying | 「「${name}」正在部署：${step}（${pct}%）」 |
| Ready, caps not read yet | 「正在读取模型信息…」 (send allowed; the panel checks again) |
| Caps failed | 「读不到模型信息：${error}」 (send allowed) |

#### 4.3.8 Library hooks

- **`actions: [{do: send, label: 拿去对话}]`** gives 素材库 pictures, and pictures of other pages, a button 「拿去对话」 in the enlarged view.
- **What it does:**
  - it shows the chat page;
  - it adds the picture to the composer of the conversation shown (a new one if none);
  - it focuses the text box.
- **The chat page's own pictures** (in user messages) are not 素材库 items and get no page actions.

### 4.4 The `openai-chat` runner and the page object

`PageRunners['openai-chat'](page)` in `static/runners.js` is the chat page's client of §2.5:

```js
PageRunners['openai-chat'](page) → {
  kind: 'openai-chat',
  caps(machineKey) → Promise<Caps>,                         // GET /api/chat/caps, cached per machine and deployment nonce
  list({q, offset}) → Promise<{total, items}>,
  load(id) → Promise<Conversation>,
  patch(id, fields) → Promise<Summary>,
  remove(id) → Promise<void>,
  send(body, handlers) → Promise<void>,                     // POST /api/chat/send, the SSE read with fetch()
  regenerate(body, handlers), edit(body, handlers),
  follow(gen, handlers) → Promise<void>,                    // GET /api/chat/gens/:gen
  stop(gen) → Promise<AssistantMessage>,
  setActive(id, mid, n), removeMessage(id, mid),
  presets: { list(), add(name, system), patch(id, fields), remove(id) },
  exportUrl(id) → string,
  fileUrl(name, size?) → string,                            // /api/chat/files/<name>[?size=]
  dispose(),
}
// handlers: { start(d), sync(d), delta(d), done(d), error(d) }
```

- **Reading streams.** `fetch` + `ReadableStream` + `TextDecoder` + the same line rules as §2.8.
- **A stream that breaks** without `done` or `error` (network) is followed again with `follow(gen)` after 1 s, doubling up to 15 s, as long as the gen runs.
- **A 401** shows the login view (`showLogin()`), as `api()` does.

**Options** (what `send` carries in `options`):

- **With a build file:** `BuildBox.call(key, 'build', [{mode, values}, ctx])`.
  - `ctx` = `{plugin, page, machine, settings, chat: {thinking, vision, model}}`.
  - It must return `{options: {...}}`.
  - Errors are shown as for other pages (§3.5 of page-generator.md); a user error (`cg.error`) refuses the send.
- **Without a build file:** every input of the mode except notes is sent under its id, with its resolved value (`PageParts.resolve`).

**The page object.**

- **`PageLayouts.chat(plugin)`** returns what `pagegen.js` keeps in `PAGES` and calls.
- **Hooks pagegen.js calls:** `plugin`, `spec`, `el`, `pluginName()`, `webUiTitle()`, `mode()`, `setShown(on)`, `pick()`, `activate()`, `pluginChanged(p)`, `machinesChanged()`, `libraryChanged(change)`, `chatChanged(event)`, `saveNow()`, `dispose()`.
- **What the parts need** (`PageParts.machineBar` and `PageParts.form`, as in components.js's header): `machine()`, `machineKey()`, `machines()`, `selectMachine(key)`, `ready()`, `deploy(key, again)`, `gotoPlugins()`, `queue()` (null), `defaultOf(id)`, `onChange(id)`, `setting(id)`, `list()` (null), `url` (`libThumb`, `libFile`).
- **For the library hooks:** `canReuse()` false, `canSend(item, action)` (images only), `send(item, action)`, `paramsView()` [], `fromParams()` null.
- **For the checks:** `conversation()` (the one shown), `caps()`, `runner`.

### 4.5 Markdown and code (`static/markdown.js`)

**Decision: our own renderer**, not a vendored library.

- **Model output is untrusted text.**
  - A library such as markdown-it or marked produces an HTML string, which needs a sanitizer (DOMPurify) and `innerHTML`.
  - The panel's rule since stage 2 is: no `innerHTML` with outside text.
- **A renderer that builds DOM nodes cannot inject HTML at all**, so its safety does not depend on a sanitizer's completeness.
- **Streaming.** It also re-renders only the last block during a stream.
- **The cost** is a subset of Markdown. That is enough for model output.

**Interface:**

```js
Md.render(text) → DocumentFragment                 // the whole text, class "md" on its blocks
Md.stream(container) → { update(text), done() }   // streaming: blocks whose source did not change keep their nodes
Md.highlight(code, lang) → DocumentFragment
Md.languages → ['js', 'ts', 'json', 'python', 'bash', 'rust', 'go', 'c', 'cpp', 'java', 'csharp', 'kotlin', 'swift',
                'php', 'ruby', 'html', 'xml', 'css', 'sql', 'yaml', 'toml', 'ini', 'diff', 'markdown']
```

**What it understands.**

- **Blocks:**
  - ATX headings (`#` to `######`);
  - paragraphs;
  - fenced code (backticks or tildes, with a language). An unclosed fence during streaming runs to the end;
  - block quotes, nested;
  - lists: bullets and numbers, nested by indentation, with task items `[ ]` / `[x]` as disabled checkboxes;
  - GFM tables with alignment;
  - thematic breaks (`---`, `***`).
  - Raw HTML lines are shown as text.
- **Inline:**
  - code spans;
  - `*em*` / `_em_`, `**strong**` / `__strong__`, `~~del~~`;
  - links `[text](url "title")`, autolinks `<https://…>`, bare `http(s)://` URLs;
  - backslash escapes;
  - the entities `&amp; &lt; &gt; &quot; &#39; &nbsp;` and numeric ones (decoded, then set as text).
  - A single newline inside a paragraph is a line break, which suits Chinese text.
- **Math:** `$…$`, `$$…$$`, `\(…\)`, `\[…\]` are shown as their source in `code.md-math`. No TeX rendering.
- **Markdown images** `![alt](url)` are **never loaded**. They become a link 「图片：alt」 (to the checked URL), so a model cannot make the page fetch an address (a tracking pixel, or a leak of the conversation through a prompt-injected URL).

**Safety rules** (normative; the checks hold the renderer to them):

1. **No HTML strings.** It never uses `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `DOMParser` or `srcdoc`.
2. **Elements it creates:** `div p span strong em del code pre h1–h6 ul ol li blockquote hr table thead tbody tr th td a br button`. Also `input` of `type=checkbox` with `disabled`, for task items.
3. **Attributes:**
   - `class` (fixed values);
   - `start` on `ol` (a number);
   - `data-lang` on `pre`;
   - on `a`: `href`, `title`, `target="_blank"`, `rel="noopener noreferrer nofollow"`.
4. **`href`.** Set only when `new URL(raw)` parses without a base and its protocol is `http:`, `https:` or `mailto:`. Otherwise the text shows without a link.
5. **Size.** A text over 400 000 characters is shown as plain text (`pre-wrap`), without parsing.

**Code blocks.**

- **Look:** `pre.md-pre[data-lang]`, with a head showing the language and 「复制」 (copies the raw code). Long lines scroll sideways.
- **The highlighter** is table-driven per language: line comments, block comments, strings (escapes, Python triple quotes, JS template strings), keywords, built-in types and literals, numbers.
  - Function names are detected by `name(`.
  - Token classes: `t-k` keyword, `t-s` string, `t-c` comment, `t-n` number, `t-f` function, `t-t` type or built-in, `t-a` attribute or key (JSON, YAML, HTML).
  - **Aliases:** `js` covers javascript, jsx and mjs; `ts` covers typescript and tsx; `bash` covers sh, shell, zsh and console.
  - An unknown language stays plain text.
  - Colours come from the panel's CSS variables, in light and dark (in `chat.css`).
- **Size:** about 250 lines.

**Streaming.**

- `update(text)` runs at most once per animation frame.
- The text is split into top-level blocks; blocks whose source text equals the last render keep their nodes.
- Only the changed tail is rebuilt. A selection in an earlier block survives, and long answers stay cheap.

### 4.6 State in the browser

| Key | Storage | What |
| --- | --- | --- |
| `cg-page:<plugin>:machine` | localStorage | the machine picked, as on studio pages |
| `cg-chat:open` | sessionStorage | the conversation shown in this tab |
| `cg-chat:last` | localStorage | the conversation shown last, opened when a tab has none |
| `cg-chat:draft:<id>` | localStorage | an unsent text (`new` for a new conversation), at most 50 drafts |

Everything else (conversations, parameters, system prompts, presets) is on the panel, so another browser or computer sees the same.

### 4.7 Texts of the page

| Where | Text |
| --- | --- |
| list | 「新对话」, 「搜索对话…」, 「今天」, 「昨天」, 「7 天内」, 「更早」, 「加载更多」, 「改名」, 「导出」, 「删除」 |
| empty | 「开始一个新对话」, 「还没有对话」 |
| head | 「系统提示词」, 「参数」, 「导出」, 「API」, `上下文 ${used} / ${n}` |
| messages | 「复制」, 「编辑」, 「删除」, 「重新生成」, 「重试」, 「保存并重新发送」, 「取消」, 「正在思考…」, `思考了 ${s} 秒`, 「已停止」, 「到了长度上限，回答被截断了」, 「↓ 最新」 |
| composer | 「图片」, 「从素材库选」, 「思考」, 「发送」, 「停止」 |
| toasts | 「已复制」, 「已删除」, `已用预设「${name}」`, 「最多 ${n} 张图片」, `图片太大了（超过 ${mb} MB）`, 「只支持 PNG、JPG、WebP、GIF 图片」 |

---

## 5. Stage 3: the plugin schema and existing code

### 5.1 `plugin.yaml`

**`api:` is typed now** (`plugins::Api`, `deny_unknown_fields`). Stage 1 kept it as written.

`api: {}` and an empty `api:` mean no api (stage 1's placeholder; MOSS has it). An `api` with keys but no `kind` is refused: 「缺少必填的键「kind」」.

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `kind` | `openai-chat` | required | The service speaks OpenAI's chat completions. |
| `path` | path | `/v1` | Base path on the service. It starts with `/`, with no `..`, `?` or `#`. |
| `caps` | `llamacpp` \| `none` | `none` | Where the caps come from (§2.9). |
| `model_setting` | setting id | none | A `text` setting whose deployed value is the model id (§2.10). |
| `expose` | bool | `true` | Offered through the panel's `/v1` (§3.4). |
| `vision` | bool | `false` | With `caps: none`: whether pictures may be sent. |
| `image_max_px` | 256–4096 | 1536 | Long side of the pictures sent (§2.7). |

**Checks** (Chinese, naming the line, as in plugin-framework.md §3.2):

- 「api.kind 只能是 openai-chat」.
- 「api.path 要以 / 开头，不能有 ..、? 或 #」.
- 「api.caps 只能是 llamacpp 或 none」.
- 「api.model_setting 要是一个 text 类型的设置」.
- 「image_max_px 要在 256～4096 之间」.
- 「有 api 就要有 machine.start（接口由服务提供）」.
- 「vision 只用于 caps: none」.

**`settings[].pattern` and `pattern_message`.**

- **Where:** `text` settings only. Elsewhere: 「pattern 只用于 text 类型」.
- **The pattern** compiles with the `regex` crate (same rule as page patterns: 「请用简单一点的写法」).
- **`PUT /api/plugins/:id/settings`** refuses a non-empty value that does not match. The answer is 400 with `pattern_message`, else 「「${label}」的格式不对」.
- **The settings dialog** checks the same in the browser before saving: `settings_schema` carries `pattern` and `pattern_message`. The server's check is the one that counts.

**`placeholder:`** (top level, text, at most 300 characters, one line).

- It is built in stage 4 (§9.1), but the check lands with this schema work.
- **While it is present:**
  - deploying is refused with 「「${name}」还不能部署：${placeholder}」 (`plugins::plan` and `plugBlocker`);
  - `GET /api/plugins` returns it (`"placeholder": "…"|null`).

**Machine signature.** `machine_manifest` leaves out `api` as well as `page`. An `api` edit asks for no redeploy, like a page edit (decision D3 of stage 2).

**`plugin_json`** returns `api` with its defaults filled (`{kind, path, caps, model_setting, expose, vision, image_max_px}`) or null, and `placeholder`.

**New public helpers in `plugins.rs`** for the other modules:

- `pub fn settings_now(app, id) -> Option<Map<String, Value>>`: the current effective values of the non-live, non-secret, non-`models` settings, for `settings_changed`;
- `pub fn api_of(inst) -> Option<&Api>`.

### 5.2 `src/page.rs`: what it accepts

#### 5.2.1 New in the spec

| Key | Where | Stage | Meaning |
| --- | --- | --- | --- |
| `chat` | top level, `layout: chat` only | 3 | `{placeholder (≤ 300), empty (≤ 300), max_images (1–16, default 8), max_image_mb (1–50, default 20)}` |
| `http` | top level, `runner: http` only | 4 | `{view}`: a path template with `{file}`, e.g. `/files/{file}`, where a file can be fetched from the service before the panel has it. Optional. |
| `record` | `audio` inputs | 4 | bool: a 「录音」 button |
| `max_seconds` | `audio` inputs | 4 | 1–600, default 30: the longest recording |

#### 5.2.2 Stage 3 rules

| Rule | Message |
| --- | --- |
| `runner: openai-chat` is accepted. Its `layout` is `chat` (default) and nothing else. | 「runner: openai-chat 只能用 layout: chat」 |
| `layout: chat` needs `runner: openai-chat`. | 「layout: chat 要和 runner: openai-chat 一起用」 |
| `runner: openai-chat` needs `api.kind: openai-chat` in the same plugin.yaml. | 「runner: openai-chat 要和 api: {kind: openai-chat} 一起写」 |
| With `layout: chat`, `modes` is optional, and at most one is allowed. Absent, it is `[{id: chat, label: 对话}]` (filled in by `normalizePage`). | 「对话页只能有一个方式」 |
| With `layout: chat`, `inputs` is optional, and only these types are allowed: `text`, `textarea`, `number`, `toggle`, `select`, `note`. | 「对话页的参数只能用 text、textarea、number、toggle、select 和 note」 |
| `prompt: true` is refused with `layout: chat`: the composer is the prompt. | 「对话页的输入框是自带的，参数里不能写 prompt: true」 |
| `outputs` is optional with `layout: chat`; if present, exactly one `text` output. | 「对话页的输出只能是一个 text」 |
| `lists`, `paste_mode`, `progress`, `migrate`, `submit` are refused with `layout: chat`. | 「对话页不用 <key>」 |
| `build` is optional with `layout: chat`. Without the key, no build file is required (`page::build_file` returns None). With the key, the file must exist as before. | (existing) |
| `actions` with `layout: chat`: only `send`, without `mode` and `input` (the composer is the target). | 「对话页的 send 不写 mode 和 input：图片放进输入框」 |
| `chat` without `layout: chat`. | 「chat 只用于 layout: chat」 |

#### 5.2.3 Stage 4 rules (implemented together with stage 3, §11)

| Rule | Message |
| --- | --- |
| `runner: http` is accepted, with `layout: studio` (default) or `simple`. | 「runner: http 只能用 layout: studio 或 simple」 |
| `layout: simple` is accepted with `runner: comfyui` or `http`. | 「layout: simple 不能和 runner: openai-chat 一起用」 |
| With `runner: http`, `build` is required (it must exist as before) and must define `parse`. This is checked in the browser at load; the server cannot run JavaScript. | (page note, §6.6) |
| `runner: http` needs `machine.start`: the page talks to the plugin's service. | 「runner: http 要有 machine.start（页面要和服务说话）」 |
| `http` without `runner: http`. | 「http 只用于 runner: http」 |
| `http.view` starts with `/`, contains `{file}` once, and no `..`. | 「http.view 要以 / 开头，并且有一个 {file}」 |
| The `audio` input type is accepted. Keys: `accept` (`wav`, `mp3`, `flac`, `ogg`, `m4a`, `opus`, `aac`), `max` (1–8, default 1), `max_mb` (1–200, default 50), `slots`, `library`, `record`, `max_seconds`. Value `[{name}]`, like `images`. | the `images` messages, with 声音 for 图片 |
| `when` on an input may not refer to an `audio` input (as for `images`). | (existing) |
| `maxlength` of a `text` or `textarea` input is 1–100000 (was 10000 in stage 2). | 「maxlength 要在 1～100000 之间」 |
| The list sources `{get, pick}` are accepted with `runner: http` only. `get` is a service path (starts with `/`, no `..`, no scheme or host); `pick` is optional, `[A-Za-z_][A-Za-z0-9_]{0,39}`. | 「列表 {get, pick} 只用于 runner: http」, 「get 要是服务上的路径，以 / 开头」 |
| `send` actions may target an `audio` input. The kind of the 素材库 item decides where the button shows. | (existing check, `is_file`) |
| `boxes` stays refused. | 「boxes 类型要到以后的阶段才支持」 |

`type_keys("audio")` = `["accept", "max", "max_mb", "slots", "library", "record", "max_seconds"]`. `ACCEPT` becomes per type.

**Tests** (`cargo test`):

- one passing page per layout;
- a `BAD` case for every rule above;
- `the_builtin_chat_plugin_passes` (`include_str!("../plugins/llama-chat/plugin.yaml")`);
- `the_builtin_tts_plugin_passes` (stage 4).

### 5.3 `src/agent.rs`

**`service_request`** is factored out of `proxy_http`. It is a request to a plugin's service made by the panel itself:

```rust
pub struct ServiceResponse { pub status: u16, pub headers: Vec<[String; 2]>, pub body: BodyStream }
pub enum ServiceError { NotReady(String), Failed(String), Timeout }

/// `BodyStream` (now `pub`) yields the body as it arrives and sends T_CANCEL when dropped early.
pub async fn service_request(acct: &Acct, session: &str, plugin: &str, method: Method, path: &str,
                             headers: Vec<[String; 2]>, body: Bytes, head_timeout: Duration)
    -> Result<ServiceResponse, ServiceError>;
```

- **`proxy_http`** keeps its 55 s head timeout, its mirror and its not-ready page, on top of it.
- **`NotReady`** carries the text of `not_ready` (§11.5 of plugin-framework.md).
- **`pub fn not_ready_text(acct, session, plugin) -> String`** returns the same words for JSON answers.

**`ready_instances`** lists the deployments the API and the chat engine may use:

```rust
pub struct ReadyInstance { pub account: String, pub session: String, pub label: String, pub plugin: String,
                           pub nonce: String, pub ready_at: i64, pub settings: Map<String, Value> }
/// Ready deployments whose agent is connected; `settings` = the deployed config's `settings` (no secrets).
pub fn ready_instances(app: &AppState, plugin: Option<&str>) -> Vec<ReadyInstance>;
```

**`InstanceView.settings_changed: bool`.** For a deployment of a plugin that is still installed: for each setting in `plugins::settings_now`, whether the deployed `settings` value differs.

- Live settings are left out: they are sent at once.
- Secrets and models are left out.

### 5.4 Small changes elsewhere

- **`pagegen.js`.**
  - `RUNNERS` gets `openai-chat` (and `http` in stage 4).
  - `makePage` hands a `chat` layout to `PageLayouts.chat`.
  - `normalizePage` fills in the chat defaults (one mode `chat`, `outputs: []`, `build` only when written).
  - New global `pageOnChat(event)` forwards `chat` events.
- **`components.js`.**
  - The machine bar gets the `settings_changed` note (§4.3.7).
  - `PageParts.libraryPicker({kind, room, sections, onPick})` is exported (today's internal `openLibraryPicker`, generalized). It is used by the chat page now and by audio inputs in stage 4.
- **`app.js`.**
  - `enabledPlugins()` orders by kind (`image`, `chat`, `speech`, `other`), then name, so MOSS stays the first 创作 sub-page (C9).
  - The `chat` and `openai` SSE events go to `pageHook('pageOnChat', d)` and `pageHook('apiOnEvent', d)`.
  - `activateTab('api')` calls `pageHook('apiOnTab')`.
- **`plugins.js`.**
  - The 插件 page's deployments show 「设置改过了，重新部署后生效」 like 「插件已修改…」.
  - A plugin with `api` shows a line 「OpenAI 接口：<model setting or plugin id>」 in its card.
  - `plugBlocker` refuses `placeholder` plugins (stage 4).
- **`index.html`.** The 「API」 tab and its section; `<link rel="stylesheet" href="/chat.css?v=…">`; the scripts `markdown.js`, `chat.js` (after `runners.js`, before `pagegen.js`) and `apitab.js`.
- **`web.rs`.**
  - Routes for `/chat.js`, `/markdown.js`, `/chat.css` and `/apitab.js`, all in `ASSET_VERSION`.
  - `chat::routes()` and `openai::admin_routes()` merged into the protected router.
  - `openai::public_routes()` merged at the top level, with the CORS middleware and a 32 MB body limit.
- **`main.rs`.** `mod chat; mod openai;`. At startup: `chat::load(&app)` (index, interrupted gens, file clean-up) and `openai::load(&app)` (usage, flush task).
- **`state.rs`.** `AppState` gets `chat: chat::ChatState` and `openai: openai::ApiState`; each has its own mutexes inside.
- **`config.rs`.** `AppConfig.openai: OpenAiConfig { tokens: Vec<ApiToken> }` (`#[serde(default)]`).
- **`Cargo.toml`.** `base64 = "0.22"`.

---

## 6. Stage 4: the `http` runner

`PageRunners.http(page)` in `static/runners.js` is for a plugin service that answers plain HTTP (JSON). It has the interface of page-generator.md §4.1: `lists`, `connect`/`close` (nothing to do), `prepareFile`, `submit`, `cancel`, `recover`, `fileUrl`. It uses the same job list, waiting files and verdicts as the comfyui runner (§6.8).

### 6.1 What build.js returns

```js
build(form, ctx) → {
  request: { method: 'POST', path: '/jobs', json: { … } },   // or form: { field: value | {input: 'voice', index: 0} }
  meta: { v: 1, plugin, mode, prompt, … },                     // kept with the job; the service writes it into the sidecar
  missing: [], missing_note: '',                               // optional, as for comfyui (dry runs)
}
```

| Field | Rule |
| --- | --- |
| `method` | `GET`, `POST`, `PUT` or `DELETE`; default `POST`. |
| `path` | Resolved as `new URL(page.base() + path, location.origin)`. It must stay same-origin and under `page.base() + '/'`, else it is a bug of build.js (page-generator.md §4.3). |
| `json` | Sent as `application/json`. |
| `form` | Sent as `multipart/form-data`. Values: text, numbers and booleans become fields; `{input, index}` becomes the bytes of that file input's item. The runner fetches them from `/api/library/file`, or uses the local `File`. |
| `headers` | Optional. Only `Accept` and names starting with `X-`; at most 10. |
| Body size | At most 50 MB. |

**What build.js gets in `ctx`:**

- **`ctx.job`** = `{index, count, stamp, prefix}`, as for comfyui. `prefix` is `gen/new/<mode>_<stamp>`, or `gen/<mode>_<stamp>` when the file output is not `pending`.
- **The service saves its files under `prefix`** in its `outputs` sync folder. It adds the extension.

**`meta` is written by the service.** The runner only keeps it with the job. build.js includes it in the request where its service expects it (the TTS contract has a `meta` field, §9.4).

### 6.2 What `parse` returns

`parse(response, ctx)` is required with `runner: http`.

- **`response`** = `{status, headers: {<lower-case name>: value}, json | text}`.
  - `json` when the content type is JSON (at most 4 MB);
  - else `text` (at most 1 MB).
- **`ctx`** = the build ctx, plus `poll` (the poll that gave this answer, or null) and `elapsed_ms`.

It returns one of:

```js
{ done: false, poll: { method: 'GET', path: '/jobs/j_1', after_ms: 1000, state: { job: 'j_1' } },
  cancel: { method: 'POST', path: '/jobs/j_1/cancel' }, progress: { label: '合成第 2/5 段', value: 40, max: 100 }, queue: 0 }
{ done: true, files: [ { kind: 'audio', file: 'gen/new/speak_20261213-153000-k3f.wav' } ], texts: { id: '…' } }
{ done: true, error: '合成失败：…' }
{ done: true, cancelled: true }
```

- **`poll.after_ms`** is clamped to 250–10 000 (default 1000).
- **`poll.state`** is any JSON (at most 4 KB) and comes back as `ctx.poll.state`.
- **Paths** in `poll` and `cancel` follow the rule of `request.path`.
- **`cg.error(msg)`** thrown in `parse` is the job's error. Any other exception is a bug, shown as page-generator.md §3.5 says.

### 6.3 Long jobs

- **Submit.** It sends the request and calls `parse` on the answer. A `done: false` answer starts polling.
- **The 55 s head timeout** of the proxy applies to each request. A long job must use the polling form, as page-generator.md §4.3 fixed.
- **Polling network errors** retry after 1 s, doubling up to 30 s, while the service is ready.
- **A poll answering 404** makes the job `lost`: 「任务找不到了（服务可能重启过）」.
- **Job records.** Jobs live in `sessionStorage cg-page:<plugin>:jobs`, with the last `poll` and `cancel`. After a reload, `recover()` polls the open jobs again.
- **Progress shows** in the stage bar, the job row and the strip:
  - `progress.label value/max` and the percentage;
  - 「排队中（前面还有 ${queue} 个）」 while `queue > 0`.

### 6.4 How outputs reach the 素材库

Through the plugin's `outputs` sync, the stage-1 machinery, not as a response body saved by the panel (C10).

1. **The service writes the file** under `prefix` in its outputs folder, and a sidecar `<file>.json` with `{"v": 1, "params": meta}` (§8.1).
2. **The agent sends both** to `library/generated/<plugin>/<rel>`.
   - Under `gen/new/` they wait for 「放入素材库」 or 「丢弃」 (`pending: true`), with the waiting list and verdicts of page-generator.md §4.2.7.
   - A verdict given before arrival is carried out on arrival, the sidecar included (§8.1).
3. **Before the panel has the file**, the stage plays it from the service.
   - **Address:** `page.base()` + `http.view` with `{file}` replaced by the path, each segment `encodeURIComponent`-ed. Example: `/p/default/grab-1/tts/files/gen/new/speak_….wav`.
   - **Without `http.view`**, the stage shows 「声音还在传回面板…」 until the panel lists the file.

**Why not a response body saved by the panel.**

- That needs a new panel endpoint that proxies, saves and names files.
- It loses the waiting/verdict flow and recovery.
- For audio of a few MB the sync takes a few seconds, while playback from the service needs none.

### 6.5 Cancel

- **With a `cancel` request** from the last `parse`, 「取消」 sends it, and the next poll reports `cancelled`.
- **Without one**, the job is marked 「已取消」 on the page only, with the toast 「这个插件不支持取消：任务会在机器上做完」.

### 6.6 Errors

- **The proxy's 503 JSON** (the service is not ready) is the job's error, as with comfyui (Y2).
- **A build.js without `parse`** shows the page note 「「${name}」的 build.js 没有 parse()：runner: http 要用它读服务的回复」, and submit stays off.
- **401** shows the login view.

### 6.7 Lists `{get, pick}`

`GET page.base() + get`, read with the machine-list rules (M2: at activation if older than 60 s, before a submit if older than 15 s):

| The JSON | The list |
| --- | --- |
| an array of strings | that array |
| an array of objects | `obj[pick]` of each, strings only |
| an object with an array under `data` or `items` | that array, by the rules above |
| anything else, or a failed request | unknown (`null`) |

### 6.8 Shared code for waiting files

The comfyui runner's waiting-file code is moved into one helper, `PendingFiles(page, runner)` in `runners.js`, used by both runners:

- the pending list;
- `waiting()`;
- verdicts;
- the stage's choice;
- the `library` event handling;
- `fileUrl` for stored files.

**Nothing visible changes for MOSS.** Every stage-2 check must pass unchanged.

---

## 7. Stage 4: audio in, audio out, `layout: simple`

### 7.1 The `audio` input (`PageParts.audio`)

**Value:** `[{name, lib?, mtime?, title?}]`.

- **`name`** is how the service knows the file. For a plugin with an `uploads` sync, that is the upload's path under `uploads/`, e.g. `小明.wav`.
- **`lib`** is the 素材库 path.

**Rows** (no thumbnails), one per item:

- ▶ / ❚❚, playing a hidden `<audio preload="metadata">` (from `/api/library/file`);
- the title (the sidecar's `title`, else the file name);
- the duration (from the metadata);
- the slot tag (`slots`);
- 「换一个」 and ×.

**Ways to add a file:**

| Way | How |
| --- | --- |
| 「上传」 | A file picker with the `accept` types. The file is uploaded to the 素材库 at once (`POST /api/library/upload`), with a spinner on its row. That way the machine's `uploads` sync has it by the time the job is sent. |
| Drop on the card | Audio files go to the first `audio` input of the mode, pictures to the first `images` input. |
| 「从素材库选」 | `PageParts.libraryPicker({kind: 'audio', sections: ['uploads', 'generated']})`. Tabs 「上传的」 and 「生成的」. Each row: ▶, title, length, date. A click picks it. |
| 「录音」 | With `record: true` and `navigator.mediaDevices.getUserMedia` (§7.3). |

**Messages:**

- 「只支持 WAV、MP3、FLAC、OGG、M4A、OPUS、AAC 音频」;
- `音频太大了（超过 ${max_mb} MB）`;
- `required` failed: `请选择「${label}」`, or the spec's message.

**`prepareFile`** of the http runner, per item:

- a 素材库 upload → `name` = its path under `uploads/`;
- a generated file → copied into 「上传的」 first (its bytes through `POST /api/library/upload`), because only uploads reach the machine's `uploads` sync;
- a local file left over → it is uploaded too.

### 7.2 Reference voices on the page

- **The picker and the rows show titles**, so a voice reads 「小明（温柔）」, not `录音-20261213-140233.wav`.
- **Naming.** The title is set in the 素材库 (§8.3), or when recording.

### 7.3 Recording in the browser

**The dialog 「录音」:**

- a level meter (an `AnalyserNode` RMS bar);
- a timer `00:07 / 00:30` (`max_seconds`);
- 「开始录音」 → 「停止」;
- then a player, 「重录」 and 「用这段」;
- an optional name field 「名字（可选）」, default `录音 12-13 14:02`.

**Steps:**

1. **Record.** `MediaRecorder` with the browser's default type: webm/opus in Chrome and Edge, mp4/aac in Safari.
2. **Stop.** At 「停止」 or at `max_seconds`, the microphone tracks are stopped.
3. **Convert to WAV in the browser** (C11).
   - The `Blob` goes through `AudioContext.decodeAudioData` and is mixed to mono.
   - It is written as 16-bit PCM WAV at the context's rate (usually 48 kHz): about 1.4 MB for 15 s. A WAV header writer of about 30 lines.
4. **Store it in the 素材库.** `录音-20261213-140233.wav` goes to `POST /api/library/upload`, then `PUT /api/library/meta {path, title}` when a name was given.
   - The new item goes into the input.

**Errors:**

- **Permission refused:** 「没有拿到麦克风权限：在浏览器的网站设置里允许这个网站使用麦克风」.
- **No `getUserMedia`** (an http page or an old browser): the button is hidden, and the input's help says 「录音要在 https 页面上用」.

### 7.4 Audio results

**Spec:** `outputs: [{id: audio, type: audio, pending: true}]`. The stage already plays `<audio controls>` for a non-image output (components.js `stage`).

**What changes:**

| Part | Audio |
| --- | --- |
| stage | Plays the selected waiting file, else the newest finished one. No enlarged view; the stage's player is the view. A 「下载」 link sits next to it. |
| review | As for pictures (放入素材库 / 丢弃 / `${n} 个全部放入素材库`), with 「声音」 in its texts (U4–U6). |
| strip | Waiting files are small tiles with ▶ and `待确认 ${i} / ${n}`. |
| jobs | A ▶ button replaces the thumbnail; 「声音找不到了」 replaces 「图片找不到了」. |

**The noun per kind** comes from one table, `{image: '图片', audio: '声音', video: '视频'}` (it exists in `stage`), used by every part.

### 7.5 `layout: simple`

- **One column**, at most 860 px wide, centred. Head and machine bar → note → modes (when more than one) → the form (basic, then 高级设置) → submit and hint → stage → strip → review → text outputs → jobs.
- **Phones:** the same column.
- **Code:** `pagegen.js` `buildDom` puts the same parts in this order when `layout` is `simple`. CSS `.gen-layout.simple`.

---

## 8. Stage 4: 素材库 changes (`src/library.rs`, `static/library.js`)

### 8.1 Sidecar files

**Which files are sidecars.**

- A sidecar is a file `<name>.<ext>.json`, where `<ext>` is a known image, audio or video extension: `cat.wav.json` belongs to `cat.wav`.
- Sidecars are never listed as items, whether or not their file exists yet, in `list`, `pending` and the picker alike.
- **Format** (at most 64 KB; unknown keys kept):

```json
{ "v": 1, "params": { "v": 1, "plugin": "tts", "mode": "speak", "prompt": "…" }, "title": "小明（温柔）", "text": "大家好，我是小明。" }
```

**What reads them.**

- **`params`** become the item's `params`, as the PNG chunk does for pictures. For a PNG, the chunk wins.
  - So 复用参数, the mode tag and the params table work for audio.
- **`title`** and **`text`** are new item fields.

**Who writes them.**

- **Outputs:** the service (§6.4).
- **Uploads:** the panel (§8.2).

**Moves and deletes.**

- **Deleting** an item deletes its sidecar.
- **A verdict** (`carry_out`) moves or deletes the sidecar with its file. The kept name follows when `free_name` picks another, `x-2.wav` → `x-2.wav.json`.
- **`output_arrived`** for a sidecar applies the verdict given to its file. A sidecar that arrives after its file was kept under another name is renamed the same way.
- **Name clashes.** A service must name its files uniquely, which the runner's prefix does. `place_output`'s free-name rule for clashing outputs cannot keep a sidecar paired.

**Syncs.**

- An `uploads` sync with `kinds: [audio]` does not carry `.json` sidecars to the machine, since their kind is text. The page passes a voice's title and text in its request when the model needs them.
- Outputs syncs carry sidecars like any file.

### 8.2 API

| Route | Body | Answer |
| --- | --- | --- |
| `PUT /api/library/meta` | `{path, title?, text?}`. An empty string clears; a key not sent stays. `title` is at most 80 characters, one line; `text` at most 2000 characters. | the item |
| `GET /api/library` | (as before) | items now carry `title` and `text` when set, and `params` from sidecars |

**Kinds.**

- `aac` and `weba` count as audio; their content types are `audio/aac` and `audio/webm`.
- `webm` stays video, which is why recordings are converted to WAV (C11).

### 8.3 The 素材库 page (`library.js`)

**Audio cards** (the player exists today).

- They show the title (else the file name), the facts line, and the duration once the metadata has loaded.
- **Actions:**
  - 下载, 删除;
  - 改名: `memPrompt`, which sets `title`;
  - 参考文本 (uploads only): a dialog with a text box, which sets `text`. Its help: 「这段声音里说的话。有的语音模型克隆音色时要用到」.
  - **The pages' actions** for the item: 复用参数, 复制文字, 用作参考音色. `pageImageActions(item, ctx)` serves cards too. It is renamed `pageItemActions`, and the old name stays as an alias.
- **A mode tag** on audio made by a page, from its sidecar params (`pageModeTag`).
- **A send action** targets an `audio` input of a mode. Where its button shows is decided by the item's kind (`canSend`, which exists).

**Reference voices** are simply audio uploads with a title.

- No separate store and no 「voice」 flag: every audio upload can be a reference voice. The title makes it recognisable.
- **To make one:** upload in the 素材库 (「上传文件」) or on the page, or record. Then name it.

---

## 9. Stage 4: the speech placeholder plugin (`plugins/tts/`)

### 9.1 How 「还没有接模型」 shows

It comes from the new top-level key `placeholder:` (§5.1).

| Where | What |
| --- | --- |
| deploy | Refused by the panel (`plugins::plan`) and by the deploy dialog (`plugBlocker`): 「「语音合成」还不能部署：还没有接模型：…」 |
| 插件 page | The card shows a tag 「占位」 and the text; there is no deploy button. |
| 创作 › 语音合成 | The generated page is drawn: the form shows the shape of what is coming. The machine bar's note shows the `placeholder` text in place of the deploy text, with the button 「去「插件」页」. Submit stays off. |

### 9.2 `plugin.yaml` (complete)

```yaml
# 语音合成（内置插件，占位）
# 还没有接语音模型：现在不能部署，页面先把样子摆出来（文字、参考音色、情感、语速）。
# 接模型（打算先接 IndexTTS-2.5）时：加上 setup.py 和 server.py、按 README 写好 downloads，删掉 placeholder 一行。

id: tts
name: 语音合成
version: 0.1.0
kind: speech
description: |
  把文字读成声音：用一段参考录音克隆音色，可以控制情感和语速，很长的文字自动分段。
  生成的声音和上传的参考音色都在「素材库」里。现在还没有接模型。
author: ""
placeholder: 还没有接模型：选好语音模型（打算先接 IndexTTS-2.5）后更新这个插件才能部署

gpu: required
vram_gb: 8                 # IndexTTS-2.5 的模型卡写的是大约 6 GB；接好后按实测改

machine:
  start: python3 server.py # 接模型时写 server.py：只监听 127.0.0.1:$CG_PORT，接口见 README（和 §9.4 一样）
  health: /health
  ready_timeout: 1800

syncs:
  - name: voices           # 素材库里上传的声音（参考音色、情感参考）同步到机器的 voices/ 下
    path: voices
    mode: uploads
    kinds: [audio]
    max_file_mb: 200
  - name: output           # 服务把生成的声音写在 output/gen/new/ 下，传回素材库等「放入素材库」
    path: output
    mode: outputs
    max_file_mb: 1024

page:
  runner: http
  layout: simple
  build: build.js
  title: 语音合成
  http:
    view: /files/{file}    # 声音传回面板以前，从机器上的服务直接播放
  modes:
    - id: speak
      label: 配音
  inputs:
    - id: text
      type: textarea
      label: 要读的文字
      prompt: true
      rows: 8
      maxlength: 20000
      placeholder: 输入要读出来的文字；很长的文字会自动分段，连起来读
      required: 先写要读的文字
    - id: voice
      type: audio
      label: 参考音色
      max: 1
      max_mb: 50
      accept: [wav, mp3, flac, ogg, m4a, opus, aac]
      library: true
      record: true
      max_seconds: 30
      help: 一段 3～15 秒、只有一个人说话的清楚录音：从素材库选、上传或者现场录
      required: 先选一个参考音色
    - id: emotion
      type: select
      label: 情感
      default: none
      options:
        - {value: none, label: 跟参考音色一样}
        - {value: audio, label: 照一段录音的情绪, help: 另选一段带情绪的录音，只学它的情绪，不学它的音色}
        - {value: vector, label: 手动调八种情绪, help: 喜、怒、哀、惧、厌恶、低落、惊喜、平静，可以混合}
        - {value: text, label: 用一句话描述, help: 例如「委屈地小声说」}
    - {id: emo_audio, type: audio, label: 情感参考录音, when: {emotion: audio}, max: 1, max_mb: 50, library: true, record: true, max_seconds: 30}
    - {id: happy, type: number, label: 喜, when: {emotion: vector}, group: emo, display: slider, min: 0, max: 1, step: 0.05, digits: 2, default: 0}
    - {id: angry, type: number, label: 怒, when: {emotion: vector}, group: emo, display: slider, min: 0, max: 1, step: 0.05, digits: 2, default: 0}
    - {id: sad, type: number, label: 哀, when: {emotion: vector}, group: emo, display: slider, min: 0, max: 1, step: 0.05, digits: 2, default: 0}
    - {id: afraid, type: number, label: 惧, when: {emotion: vector}, group: emo, display: slider, min: 0, max: 1, step: 0.05, digits: 2, default: 0}
    - {id: disgusted, type: number, label: 厌恶, when: {emotion: vector}, group: emo, display: slider, min: 0, max: 1, step: 0.05, digits: 2, default: 0}
    - {id: melancholic, type: number, label: 低落, when: {emotion: vector}, group: emo, display: slider, min: 0, max: 1, step: 0.05, digits: 2, default: 0}
    - {id: surprised, type: number, label: 惊喜, when: {emotion: vector}, group: emo, display: slider, min: 0, max: 1, step: 0.05, digits: 2, default: 0}
    - {id: calm, type: number, label: 平静, when: {emotion: vector}, group: emo, display: slider, min: 0, max: 1, step: 0.05, digits: 2, default: 0}
    - {id: emo_text, type: text, label: 情绪描述, when: {emotion: text}, maxlength: 200, placeholder: 例如：委屈地小声说}
    - {id: emo_alpha, type: number, label: 情绪强度, when: {emotion: [audio, vector, text]}, display: slider,
       min: 0, max: 1, step: 0.05, digits: 2, default: 0.8, ends: [淡, 浓]}
    - {id: speed, type: number, label: 语速, display: slider, min: 0.5, max: 2, step: 0.05, digits: 2, default: 1, ends: [慢, 快]}
    - id: lang
      type: select
      label: 语言
      section: advanced
      default: zh
      options:
        - {value: zh, label: 中文}
        - {value: en, label: 英文}
        - {value: ja, label: 日文}
        - {value: es, label: 西班牙文}
    - {id: segment_tokens, type: number, label: 每段最长（token）, section: advanced, min: 40, max: 400, step: 10, default: 120,
       help: 长文本按这个长度自动分段：小一点更稳，大一点段内更连贯}
    - {id: interval_ms, type: number, label: 段间停顿（毫秒）, section: advanced, min: 0, max: 2000, step: 50, default: 200}
    - {id: random, type: toggle, label: 随机采样（变化更多，音色会没那么像）, section: advanced}
  groups:
    emo: {columns: 4}
  outputs:
    - {id: audio, type: audio, label: 声音, pending: true}
  actions:
    - {do: reuse, label: 复用参数}
    - {do: copy, label: 复制文字}
    - {do: send, label: 用作参考音色, mode: speak, input: voice}
  submit:
    label: 生成
  reset:
    label: 恢复默认参数
    keep: [text, voice]
```

### 9.3 `build.js` (complete)

```js
// 语音合成（占位）：把表单变成语音服务的请求（POST /jobs），再读服务的回复。
// 接模型时只要服务照 README 的接口实现，这个文件可以不改。
// 在面板的隔离环境里运行：不能联网，拿不到页面和登录状态。
const EMOTIONS = ['happy', 'angry', 'sad', 'afraid', 'disgusted', 'melancholic', 'surprised', 'calm'];
const EMO_LABELS = ['喜', '怒', '哀', '惧', '厌恶', '低落', '惊喜', '平静'];

const nameOf = (x) => (typeof x === 'string' ? x : (x && x.name) || '');
const textOf = (x) => (x && typeof x === 'object' && typeof x.text === 'string' ? x.text : '');

function validate(form) {
  const v = form.values;
  if (v.emotion === 'audio' && !(v.emo_audio && v.emo_audio.length && nameOf(v.emo_audio[0]))) return [{ input: 'emo_audio', message: '先选一段情感参考录音' }];
  if (v.emotion === 'vector' && EMOTIONS.every((k) => !v[k])) return [{ input: 'happy', message: '至少调一种情绪' }];
  if (v.emotion === 'text' && !String(v.emo_text || '').trim()) return [{ input: 'emo_text', message: '先写一句情绪描述' }];
  return [];
}

function emotionOf(v) {
  if (v.emotion === 'audio') return { mode: 'audio', audio: nameOf(v.emo_audio[0]), alpha: v.emo_alpha };
  if (v.emotion === 'vector') return { mode: 'vector', vector: EMOTIONS.map((k) => v[k]), alpha: v.emo_alpha };
  if (v.emotion === 'text') return { mode: 'text', text: String(v.emo_text).trim(), alpha: v.emo_alpha };
  return { mode: 'none' };
}

function build(form, ctx) {
  const v = form.values;
  const meta = {
    v: 1, plugin: ctx.plugin, mode: form.mode, prompt: String(v.text).trim(), voice: nameOf(v.voice && v.voice[0]),
    voice_text: textOf(v.voice && v.voice[0]),
    emotion: emotionOf(v), speed: v.speed, lang: v.lang, segment_tokens: v.segment_tokens, interval_ms: v.interval_ms,
    random: !!v.random,
  };
  const body = { text: meta.prompt, voice: meta.voice, voice_text: meta.voice_text, emotion: meta.emotion, speed: meta.speed, lang: meta.lang,
                 segment_tokens: meta.segment_tokens, interval_ms: meta.interval_ms, random: meta.random,
                 out: ctx.job.prefix, meta };
  return { request: { method: 'POST', path: '/jobs', json: body }, meta };
}

function parse(res, ctx) {
  const j = res.json || {};
  if (res.status >= 400) throw cg.error(j.error || `语音服务返回 HTTP ${res.status}`);
  if (j.status === 'done') return { done: true, files: (j.files || []).map((f) => ({ kind: 'audio', file: f })) };
  if (j.status === 'error') return { done: true, error: j.error || '合成失败' };
  if (j.status === 'cancelled') return { done: true, cancelled: true };
  const id = j.job || (ctx.poll && ctx.poll.state && ctx.poll.state.job);
  return {
    done: false,
    poll: { method: 'GET', path: `/jobs/${encodeURIComponent(id)}`, after_ms: 1000, state: { job: id } },
    cancel: { method: 'POST', path: `/jobs/${encodeURIComponent(id)}/cancel` },
    progress: { label: j.stage || (j.status === 'queued' ? '排队中' : '合成中'), value: Math.round((j.progress || 0) * 100), max: 100 },
    queue: j.position || 0,
  };
}

function fromParams(p) {
  if (!p || p.v !== 1 || p.mode !== 'speak') return null;
  const e = p.emotion || { mode: 'none' };
  const values = { text: p.prompt || '', voice: p.voice ? [{ name: p.voice, ...(p.voice_text ? { text: p.voice_text } : {}) }] : [], emotion: e.mode || 'none',
                   speed: p.speed, lang: p.lang, segment_tokens: p.segment_tokens, interval_ms: p.interval_ms, random: !!p.random };
  if (e.mode === 'audio') values.emo_audio = e.audio ? [{ name: e.audio }] : [];
  if (e.mode === 'vector') EMOTIONS.forEach((k, i) => { values[k] = (e.vector || [])[i] || 0; });
  if (e.mode === 'text') values.emo_text = e.text || '';
  if (e.alpha != null) values.emo_alpha = e.alpha;
  return { mode: 'speak', values };
}

function describe(p) {
  const e = p.emotion || { mode: 'none' };
  const emo = e.mode === 'vector'
    ? EMOTIONS.map((k, i) => ((e.vector || [])[i] ? `${EMO_LABELS[i]} ${e.vector[i]}` : '')).filter(Boolean).join('、')
    : { none: '跟参考音色一样', audio: `照「${e.audio}」的情绪`, text: `「${e.text}」` }[e.mode] || e.mode;
  return [['文字', p.prompt || ''], ['参考音色', p.voice || ''], ['情感', e.alpha != null && e.mode !== 'none' ? `${emo}（强度 ${e.alpha}）` : emo],
          ['语速', String(p.speed)], ['语言', p.lang || '']];
}
```

### 9.4 The service contract

What a real wiring implements. The mock implements it too (§10.2).

| Endpoint | What |
| --- | --- |
| `GET /health` | 200 `{"ok": true}` once the model is loaded; 503 while loading. |
| `POST /jobs` | The body from build.js: `text`, `voice`, `voice_text` (optional: the 参考文本 of the voice, `""` when unknown), `emotion` `{mode, audio?, vector?, text?, alpha?}`, `speed`, `lang`, `segment_tokens`, `interval_ms`, `random`, `out`, `meta`. Answers 202 `{"job": "j_…", "status": "queued", "position": 0}`. |
| `GET /jobs/:id` | `{"job", "status": "queued"\|"running"\|"done"\|"error"\|"cancelled", "position", "progress": 0..1, "stage": "合成第 2/5 段", "files": ["gen/new/speak_….wav"], "seconds": 12.4, "error": null}`. 404 for an unknown job. |
| `POST /jobs/:id/cancel` | 200 `{"ok": true}`. A running job stops between two segments. |
| `GET /files/<path>` | A file of the outputs folder (`audio/wav`), for playing before the panel has it. |

**Rules:**

- **Files.** `voice` and `emotion.audio` are paths in the `voices` folder. A missing one is waited for up to 60 s (the uploads sync), then the job fails: 「参考音频还没传到机器上：过一会儿再试」.
- **One job at a time.** The queue lives in memory; a restart loses it, and the page then shows `lost`.
- **Output.** `<out>.wav`, 16-bit PCM, plus `<out>.wav.json` = `{"v": 1, "params": meta}`.
- **Long text** is split by the service. The model's own splitting is used when it has one (IndexTTS: `max_text_tokens_per_segment`).

### 9.5 Wiring IndexTTS-2.5 later (sketch)

**Facts** (research of 2026-12-13, §13):

| What | Finding |
| --- | --- |
| Release | IndexTTS-2.5, 2026-08-10; paper arXiv 2601.03888. Against IndexTTS2: zh, en, ja, es (ar announced), 2.28× faster RTF, speed via `duration_factor` (0.5–2.0, above 1 is slower), pinyin/CMU/kana control `<文字\|发音>`, BF16. |
| Weights | `IndexTeam/IndexTTS-2.5`, not gated:<br>• `gpt.pth` 3.26 GB<br>• `s2mel.pth` 415 MB<br>• `codec.pth` 607 MB<br>• `feat1.pt`, `feat2.pt`, `wav2vec2bert_stats.pt`, `config.yaml`, the tiktoken file<br>• `qwen0.6bemo4-merge/` (1.19 GB, only for emotion text)<br>About 5.5 GB. At first run it also fetches w2v-bert-2.0, MaskGCT's semantic codec, CAMPPlus and BigVGAN into `checkpoints/hf_cache/` (sizes unknown). |
| Install | `uv sync`, Python `>=3.10,<3.12`, torch 2.8 (cu128), transformers 4.52.1. Colab's image has Python 3.13, so uv makes its own 3.11 environment. cu128 wheels run on the image's 580 driver. |
| API | `from indextts.infer_v2_5 import IndexTTS2`.<br>`IndexTTS2(cfg_path, model_dir, use_bf16=False, device=None, use_cuda_kernel=None, use_deepspeed=False, use_accel=False, use_torch_compile=False, use_qwen_emo=False)`.<br>`infer(spk_audio_prompt, text, output_path, lang, emo_audio_prompt=None, emo_alpha=1.0, emo_vector=None, use_emo_text=False, emo_text=None, use_random=False, interval_silence=200, verbose=False, max_text_tokens_per_segment=120, …, duration_factor=1.0, text_normalization=True, **generation_kwargs)`. |
| Emotion | Vector order: happy, angry, sad, afraid, disgusted, melancholic, surprised, calm (web UI: 喜, 怒, 哀, 惧, 厌恶, 低落, 惊喜, 平静). Emotion text needs `use_qwen_emo=True` (the 1.2 GB Qwen). A reference clip is cut to 15 s. |
| Output | 22.05 kHz WAV. |
| VRAM | "roughly 6 GB" (model card). |
| Server | None in the repository: only a Gradio `webui.py`. The vLLM-Omni recipe was validated on 8×H200 only. So a small wrapper of our own is planned. |
| Licence | bilibili Model Use License Agreement:<br>• commercial use allowed below 100 M monthly users or RMB 1 billion revenue;<br>• keep the notices;<br>• no use for improving other models, except non-commercial ones;<br>• Chinese law, Shanghai arbitration.<br>Not a legal reading. |

**What wiring takes.**

1. **`plugin.yaml`:**
   - delete `placeholder`; set `version: 1.0.0`;
   - `tokens: [huggingface]`;
   - `downloads`: the files above with their sizes, to `${CG_WORK}/checkpoints/…` (`qwen0.6bemo4-merge` too);
   - `machine.setup: python3 setup.py`; `machine.env`: `INDEXTTS_COMMIT` (a pinned commit). `HF_HOME` is set by the scripts to `$CG_WORK/hf`, because `machine.env` values are not expanded;
   - **variants:**
     - `bf16` with `when: {gpu: "L4|A100|H100|G4"}` and `env: {TTS_BF16: "1"}`;
     - `fp32` for T4, which has no BF16; its VRAM is to be measured.
2. **`setup.py`.**
   - `pip install uv`; fetch the repository tarball at `INDEXTTS_COMMIT`; `uv sync` (base extras only).
   - A warm-up run that loads the model once, so the auxiliary downloads happen during the deployment, not at the first request.
3. **`server.py`** (in the uv environment, aiohttp; about 300 lines) implements §9.4.
   - **Loading:** the model once at start, `use_qwen_emo=True`.
   - **Mapping:**
     - `lang` → `lang`;
     - `voice` → `spk_audio_prompt=<voices>/<file>`;
     - emotion `none` → nothing;
     - emotion `audio` → `emo_audio_prompt` and `emo_alpha=alpha`;
     - emotion `vector` → `emo_vector=[v×alpha …]` (whether `emo_alpha` also applies to vectors is to be checked);
     - emotion `text` → `use_emo_text=True`, `emo_text`, `emo_alpha`;
     - `speed` → `duration_factor = clamp(1/speed, 0.5, 2)`;
     - `segment_tokens` → `max_text_tokens_per_segment`;
     - `interval_ms` → `interval_silence`;
     - `random` → `use_random`.
   - **Progress:** from the number of segments, or 「合成中」 alone if the library gives no hook.
4. **The page and build.js** need no change. Maybe a note about `<字|拼音>`, and Arabic in `lang` once it works.
   - **Installed copies.** The new version ships as the built-in `tts`.
     - **An unedited copy** updates itself at startup, once the automatic built-in update (`builtin_sig`, in progress on 2026-12-13) is committed.
     - **Otherwise**, the 插件 page offers 「更新到内置版本」.
5. **Real-machine questions:** VRAM in fp32 on T4; speed on T4 and L4; the size of the first-run downloads; whether `emo_alpha` affects vectors.

**The other candidates, for comparison.** Each would be the same plugin with another `server.py`.

| Model | Fits the page? | Differences |
| --- | --- | --- |
| Fun-CosyVoice 3 (`FunAudioLLM/Fun-CosyVoice3-0.5B-2512`, Apache-2.0, about 8.8 GB of files) | Text, voice and speed fit. Emotion only as an instruction text (the `text` mode); no sliders, no emotion clip. | Zero-shot cloning wants the clip's transcript: the voice's `text` (§8.1) goes in the request. |
| MOSS-TTS v1.5 (`OpenMOSS-Team/MOSS-TTS-v1.5`, Apache-2.0, 8B, about 17 GB BF16) | Text and voice fit. No emotion, no speed. | The page would hide those inputs. 23–27 GB VRAM measured elsewhere: not a T4 or L4 model. |

---

## 10. Mock and checks

The mock and the checks live in the scratchpad (`shots/mock.js`, `cdp_*.mjs`), outside the repository. Each check runs against a fresh mock with `run_suite.sh`, as in stage 2. The panel itself is never built or run locally.

### 10.1 Mock changes, stage 3

1. **The plugin `llama-chat` from the repository.**
   - `plugin.yaml` is parsed with js-yaml (already in the scratchpad), and `build.js` is served as stage 2 does.
   - **A deployment on the default account's first machine:** ready, `env: {LLAMA_CPP_TAG: 'b13171', LLAMA_CPP_REPO: …}`.
   - **The second machine:** a deploying instance (`step: 编译 llama.cpp…`).
   - Hook `/mock/llm?settings_changed=1` sets `settings_changed` on the ready one.
2. **A fake llama-server** under `/p/<a>/<s>/llama-chat/`. The mock's own chat engine and `/v1` call it in-process.
   - **`GET /health`:** 200, or 503 while `/mock/llm?loading=1`.
   - **`GET /props`:** `{default_generation_settings: {n_ctx: 32768}, modalities: {vision: true}, reasoning_effort_levels: ["none", "default"]}`. The hooks `vision=0` and `levels=none,low,medium,high` change it.
   - **`GET /v1/models`:** `{data: [{id: "qwen3-0.6b"}]}`.
   - **`POST /v1/chat/completions`**, `stream: true`, 30 ms per chunk:
     1. 20 `reasoning_content` deltas («嗯，用户问的是…»), unless `reasoning_effort` is `none` or `chat_template_kwargs.enable_thinking` is false;
     2. a canned Markdown answer in content deltas: a heading, a list, a table, a `js` fenced block, a link, a `$x^2$`, and a `<script>` line that must show as text;
     3. the final chunk with `finish_reason: "stop"` and `timings`;
     4. the usage chunk when asked;
     5. `[DONE]`.
     - **Vision acknowledgement:** with `image_url` parts, the answer starts 「我看到了 N 张图片（data URL，x KB）」.
     - **The request body** is kept for the checks: `GET /mock/llm/last` returns it, to check `reasoning_effort`, options and data URLs.
     - **`stream: false`** gives the same text as one JSON.
   - **Hooks `/mock/llm?…`:**
     - `fail=start` → 500 JSON;
     - `fail=mid` → an `error` chunk after 10 deltas;
     - `fail=ctx` → 400 `{error: {type: "exceed_context_size_error", n_prompt_tokens: 40000, n_ctx: 32768, …}}`;
     - `slow=ms`;
     - `long=1` → 2000 deltas, for scrolling and stop.
3. **The panel's chat API in JavaScript** (§2.5), in memory.
   - It covers conversations, presets, gens with subscribers, `sync`/`delta`/`done` SSE, stop, regenerate (variants), edit (truncation), message delete, caps, files (served from the uploads), and export as Markdown (zip only in the Rust tests).
   - **It sends `chat` events.**
   - **A gen keeps running** when the browser's request closes, as on the panel.
4. **`/v1/*` and `/api/openai/*`** (§3) in memory: tokens (hash, shown once, revoke), usage counting, model resolution, 401/404/429/503 answers, the CORS preflight, and `openai` events.
5. **The 「API」 tab's data:** `GET /api/openai` with the fake model on one machine.

### 10.2 Mock changes, stage 4

1. **A test copy of the real TTS plugin.** `tts` from the repository is served as it is: a placeholder that cannot deploy.
   - A second plugin `tts-test` is the same `plugin.yaml` minus `placeholder`, plus a ready deployment, so the page can run. Hook `MOCK_EXTRA=1`, as `hello-comfy`.
2. **A fake TTS service** under `/p/<a>/<s>/tts-test/`, implementing §9.4.
   - **Jobs.** A job runs about 3 s, reporting `stage` 「合成第 i/n 段」 with n = ceil(characters / 50).
   - **Its WAV** is a sine tone, 0.1 s per character, at most 20 s. The mock writes it with its sidecar into its pending list 1.5 s after `done` and pushes `library {section: generated, plugin}`.
   - **`/files/…`** serves the WAV before that.
   - **Hooks `/mock/tts?…`:** `fail=1`, `slow=ms`, `restart=1` (jobs forgotten: `lost`), `nocancel=1` (no `cancel` in the answers).
   - **`GET /mock/tts/last`** returns the last request body.
3. **Library.** Audio uploads, `PUT /api/library/meta`, sidecars (`title`, `text`, `params`) in list items, and `kind=audio` filtering for the picker.

### 10.3 Rust tests (`cargo test` in CI)

| Module | Tests |
| --- | --- |
| `page.rs` | §5.2: one passing chat page and one passing http/simple page; a `BAD` case per new rule; the built-in `llama-chat` and `tts` manifests pass. |
| `plugins.rs` | `api` checks and defaults in `plugin_json`; `pattern` on settings (save refused, message); `placeholder` refuses `plan`; `machine_manifest` ignores `api`. |
| `agent.rs` | `settings_changed`: same values → false; a changed deploy setting → true; a live or secret setting → false. |
| `chat.rs` | **SSE parser:** chunks split at every byte position of a sample stream; `\r\n`; comments; multi-line `data`; `[DONE]`; error chunk; the usage-only chunk; timings.<br>**Request building:** system prompt; image parts and data URLs; the image budget (17 pictures → oldest as text); no vision → refused or text; thinking off/on/level; options merge and reserved keys; same-role merge; `<think>` stripped.<br>**Store:** create, append, edit truncation, variant cap 10, atomic write, the index after a restart, `streaming` → `interrupted`.<br>**Export:** a golden Markdown string; a zip with pictures (entry names). |
| `openai.rs` | Token create, hash, lookup, revoke; model resolution (id, plugin id, the only model, none); least busy with ties; usage with and without `include_usage`; chunk counting when cut; `model` rewritten and the usage chunk dropped; 401/404/413/429/503 bodies; the CORS preflight. |
| `library.rs` | Sidecar rule (hidden, `params`/`title`/`text`); `PUT meta`; delete takes the sidecar; `carry_out` moves it under the kept name; `output_arrived` for a late sidecar; `aac`/`weba` kinds. |

### 10.4 Headless checks (Edge over CDP)

Every script sends `Emulation.setFocusEmulationEnabled` and `Page.bringToFront` after `Page.enable` (the hidden-page lesson), and writes its log line by line.

**Stage 3:**

| Check | What it proves |
| --- | --- |
| `cdp_chat.mjs` | **Conversation basics:** a new conversation from the first message (title from it); streaming with thinking folded (「正在思考…」 → 「思考了 N 秒」); Markdown in the answer.<br>**Stop:** 「已停止」, and the partial text kept.<br>**Regenerate:** with the confirm, then ‹ 1/2 › switching.<br>**Edit and resend:** with the truncation confirm.<br>**Copy:** of an answer and of a code block.<br>**Thinking switch:** off → the mock's last request has `reasoning_effort: "none"`; levels → a select.<br>**Pictures:** upload, 「从素材库选」, paste; data URLs arrive (the mock's ack); no vision → buttons disabled and the send refused with the message.<br>**System prompt, presets, params:** the system prompt saved; presets applied and saved; params with `custom` → options in the request.<br>**Export:** the download URL.<br>**List:** rename, delete, search.<br>**Survival:** a reload mid-stream resumes with `sync`; closing the page mid-stream and opening it again shows the full answer; a second tab sees the list change (`chat` event).<br>**Errors:** context overflow; a mid-stream error with 「重试」.<br>**Machine bar:** the `settings_changed` note.<br>**Screenshots:** 1200 and 390 wide, light and dark. |
| `cdp_markdown.mjs` | `/markdown.js` in a blank page, about 80 cases: structure snapshots (headings, nested lists, tables with alignment, fences with and without language, unclosed fence while streaming, quotes, task items, soft breaks, entities, math as code). Injection cases: `<script>`, `<img onerror>`, `javascript:` / `data:` / `vbscript:` links, `![x](https://tracker/…)`. The check asserts no element outside the allowed list, no `on*` attribute, no href other than http(s)/mailto, and that `performance.getEntriesByType('resource')` is unchanged (nothing fetched). Streaming: earlier blocks keep their node identity. A 400 001-character text renders as plain text. |
| `cdp_api.mjs` | The 「API」 tab: the address; create a token (shown once, then only its prefix); rename; requests with Node `fetch` and the token to `/v1/models`, a streamed and a non-streamed `/v1/chat/completions` (`model` rewritten); usage numbers on the tab after the `openai` event; revoke → 401; a 5th parallel request → 429; the CORS preflight. |
| ports | `cdp_overview.mjs`: the sub-page order (MOSS first) and the chat page in pane `page`. `cdp_plugins.mjs`: the API line on the card, `settings_changed` on the deployment. All stage-2 checks pass unchanged. |

**Stage 4:**

| Check | What it proves |
| --- | --- |
| `cdp_tts.mjs` | **Layout and placeholder:** the simple layout of `tts-test`; the real `tts` page with its placeholder note and submit off; deploying `tts` refused in the dialog.<br>**Inputs:** an upload through `DOM.setFileInputFiles` (a WAV); 「从素材库选」 with titles; recording with Edge's fake microphone (`--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`): 2 s, then a WAV upload with a title.<br>**Emotion:** each mode shows its inputs; `validate` messages.<br>**Jobs:** submit → queued → progress → done → the stage plays (`audio.duration > 0`) from `/files/…`, then from the 素材库; keep and discard (sidecar along).<br>**Cancel, failure, restart:** cancel, and the no-cancel toast; `fail=1`; a reload mid-job resumes polling; `restart=1` → lost.<br>**Reuse:** 复用参数 from the 素材库 card; 「用作参考音色」 fills the voice input.<br>**Screenshots:** 1200 and 390 wide, light and dark. |
| `cdp_library_audio.mjs` | Audio cards: title, 改名, 参考文本, page actions, mode tag; sidecars never listed; `kind=audio` filter. |
| `cdp_http_lists.mjs` | `{get, pick}` lists in a small `MOCK_EXTRA` http plugin: array, objects and `data`; unknown on failure. |
| ports | MOSS checks (`cdp_flow`, `cdp_progress`, `cdp_library`, `cdp_sampler`, `cdp_models`, `cdp_paste`) pass after the shared pending refactor (§6.8). |

### 10.5 Only on a real machine (once, at the end, with the user's approval)

**Test models** (sizes from the HuggingFace API; Apache-2.0; not gated):

| Use | Settings |
| --- | --- |
| Text and thinking | 模型链接 `https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q8_0.gguf` (639 446 688 bytes; Qwen3 switches thinking with `enable_thinking`). |
| Vision | 模型链接 `https://huggingface.co/ggml-org/SmolVLM-256M-Instruct-GGUF/resolve/main/SmolVLM-256M-Instruct-Q8_0.gguf` (175 054 528 bytes); mmproj `https://huggingface.co/ggml-org/SmolVLM-256M-Instruct-GGUF/resolve/main/mmproj-SmolVLM-256M-Instruct-Q8_0.gguf` (103 769 856 bytes). |
| Both in one (optional, 1.55 GB) | `https://huggingface.co/Qwen/Qwen3-VL-2B-Thinking-GGUF/resolve/main/Qwen3VL-2B-Thinking-Q4_K_M.gguf` (1 107 409 888 bytes) and `…/mmproj-Qwen3VL-2B-Thinking-Q8_0.gguf` (445 053 216 bytes). |

**The run.** On one machine, preferably an L4, well before its 24 h limit; released afterwards.

1. **Deploy `llama-chat`** with Qwen3-0.6B. Note:
   - the compile time and how many vCPUs;
   - that `bin-cache/<key>.tar.gz` reached the panel (`data/plugin-data/llama-chat/bin/`);
   - `--fit`'s context in service.log.
2. **Chat page:**
   - first-token time;
   - streaming through OpenResty without buffering (deltas arrive one by one);
   - stop: the next request starts at once, so the slot is free;
   - regenerate, edit, export;
   - the real Markdown of the model.
3. **Thinking off** really has no `reasoning_content` with Qwen3.
   - Record what `/props` reports (`reasoning_effort_levels`, `modalities`, `n_ctx`), and adjust §2.9's mapping if needed.
4. **Leaving mid-answer.** Close the tab mid-answer; the answer is complete after reopening.
   - Restart the panel container mid-answer (with the user's OK): the answer becomes 「面板重启过…」.
5. **A context overflow** (上下文长度 set to 2048, then a long paste): the error's shape and text.
6. **API:**
   - curl `/v1/models`;
   - Python `openai` streamed and non-streamed, including a non-streamed answer over 60 s (the whitespace heartbeat through OpenResty);
   - one chat client (Cherry Studio, or what the user uses);
   - a browser client from another origin (CORS);
   - usage numbers;
   - revoke → 401;
   - closing a streamed request stops generation (watch llama-server's log).
7. **Redeploy** with the SmolVLM settings:
   - the `settings_changed` note before;
   - the cache hit after: no compile;
   - a picture's answer describes it.
8. **The phone:** the chat page (drawer, keyboard, sending) and recording a voice (stage 4) on the user's phone.
9. **`tts`** cannot be deployed, with its message, on the live panel.

---

## 11. Implementation plan

Rules from the memory notes:

- **Sub-agents write the code.** The main agent reviews, commits and pushes straight to `main`, then waits for the CI run whose head SHA is the commit.
- **No local cargo or docker.** JavaScript is checked with `node --check` and the mock checks.
- **UI text in Chinese, CSS variables only, no commit, push or deploy by a sub-agent.**
- **Models by difficulty.** Opus for Rust that only CI compiles, for parts that must fit exactly, and for risky refactors; Sonnet for bounded tasks with clear checks.

### 11.1 Tasks and file ownership

No two tasks that run at the same time touch the same file.

| Task | Stage | What | Owns | Model | Needs |
| --- | --- | --- | --- | --- | --- |
| A0 | 3 | **Plumbing that compiles on its own.**<br>• `Cargo.toml`: `base64`.<br>• `main.rs`: `mod chat; mod openai;`, startup calls.<br>• `state.rs`: `chat`, `openai` fields.<br>• `config.rs`: `OpenAiConfig`.<br>• `web.rs`: route merges, CORS middleware hook-up, the four new static routes in `ASSET_VERSION`.<br>• **Stubs** with the public signatures of §2–§3: `src/chat.rs` (`routes`, `load`, `ChatState`, `caps`, `inflight`, `InflightGuard`, `model_id`, `sse`) and `src/openai.rs` (`public_routes`, `admin_routes`, `load`, `ApiState`), with `todo!()`-free bodies that answer 501.<br>• Empty `static/chat.js`, `markdown.js`, `chat.css`, `apitab.js`. | `Cargo.toml`, `src/main.rs`, `src/state.rs`, `src/config.rs`, `src/web.rs`, the stubs | sonnet | this document |
| A1 | 3+4 | **Schema.**<br>• `page.rs`: §5.2 (stage 3 and 4 rules).<br>• `plugins.rs`: `Api`, `pattern`, `placeholder`, `plan`, `plugin_json`, `machine_manifest`, `settings_now`, `api_of`.<br>• Unit tests, incl. the built-in `llama-chat` manifest (§1.2). A stage-4 page is tested from an inline YAML; the real `tts` manifest test comes with B1, because `plugins/tts/` is not committed before stage 4. | `src/page.rs`, `src/plugins.rs` | opus | — |
| A2 | 3 | **`agent.rs`:** `service_request` (and `proxy_http` on it), `ready_instances`, `not_ready_text`, `settings_changed`; tests. | `src/agent.rs` | opus | A1's `settings_now` signature (§5.1) |
| A3 | 3 | **`chat.rs`:** store, presets, files, engine, SSE, caps, inflight, export, routes, tests. | `src/chat.rs`, `library.rs` (only `make_thumb` → `pub(crate)`) | opus | A0, A2 signatures (§5.3) |
| A4 | 3 | **`openai.rs`:** tokens, usage, `/v1`, CORS, admin routes, tests. | `src/openai.rs` | opus | A0; A2 and A3 signatures |
| P1 | 3 | **`plugins/llama-chat/`:** `plugin.yaml` (§1.2), `build.js`, `setup.py`, `start.py`, `README.md`. A `--dry-run` mode of `setup.py` that prints the plan (key, cmake line, URLs) without GPU, run locally on sample inputs. | `plugins/llama-chat/` | sonnet | — |
| F1 | 3 | **Runner and generator glue.**<br>• `runners.js`: `openai-chat` (§4.4).<br>• `pagegen.js`: dispatch, `RUNNERS`, `pageOnChat`, chat defaults in `normalizePage`.<br>• `components.js`: `settings_changed` note, `PageParts.libraryPicker`. | `static/runners.js`, `static/pagegen.js`, `static/components.js` | sonnet | — |
| F2 | 3 | **`static/markdown.js`** (§4.5), and the case list of `cdp_markdown.mjs` it must pass. | `static/markdown.js` | sonnet | — |
| F3 | 3 | **`static/chat.js` and `static/chat.css`** (§4.1–§4.3, §4.6–§4.7; token colours for `markdown.js`'s classes). | `static/chat.js`, `static/chat.css` | opus | F1's runner, F2's API (both fixed here) |
| F4 | 3 | **The 「API」 tab and glue.**<br>• `apitab.js`.<br>• `index.html`: tab, section, script and link tags.<br>• `style.css`: tab styles.<br>• `app.js`: plugin order, events, tab hook.<br>• `plugins.js`: `settings_changed`, the API line, the `pattern` check in the settings dialog. | `static/apitab.js`, `static/index.html`, `static/style.css`, `static/app.js`, `static/plugins.js` | sonnet | — |
| T1 | 3 | **Mock and checks** (§10.1, §10.4 stage 3). The fake llama-server can start at once. | scratchpad | sonnet | F-tasks for the checks |
| D1 | 3 | **Docs.** `static/guide.html`: 「对话插件」 sections (api, layout chat, build.js options). README: 「对话」 and 「API」. | `static/guide.html`, `README.md` | sonnet | F3, F4 done |
| B1 | 4 | **`library.rs`:** sidecars, `meta`, kinds; `web.rs`: `PUT /api/library/meta`; tests. Also the test `the_builtin_tts_plugin_passes` in `page.rs`. | `src/library.rs`, `src/web.rs`, `src/page.rs` (that test only) | opus | stage 3 committed; P2's `plugin.yaml` |
| F5 | 4 | **`runners.js`:** `PendingFiles` refactor + `http` runner (§6). | `static/runners.js` | opus | stage 3 committed |
| F6 | 4 | **Audio and layout.**<br>• `components.js`: `audio` part, recorder and WAV, audio in stage/strip/review/jobs, picker tabs.<br>• `pagegen.js`: `simple`, `http` in `RUNNERS`.<br>• `app.js`: placeholder pane text.<br>• `plugins.js`: placeholder tag and blocker.<br>• `style.css`. | `static/components.js`, `static/pagegen.js`, `static/app.js`, `static/plugins.js`, `static/style.css` | opus | F5's interface (§6) |
| F7 | 4 | **`library.js`:** audio cards, 改名, 参考文本, page actions on cards, `pageItemActions`. | `static/library.js` (and `style.css` after F6) | sonnet | B1's API, F6 done |
| P2 | 4 | **`plugins/tts/`:** `plugin.yaml` (§9.2), `build.js` (§9.3), `README.md` (§9.4 contract, §9.5 sketch). | `plugins/tts/` | sonnet | — |
| T2 | 4 | **Mock and checks** (§10.2, §10.4 stage 4). | scratchpad | sonnet | F5–F7 |
| D2 | 4 | **Docs and as-built.** Guide sections (runner http, audio, layout simple, placeholder, sidecars); README 「语音」; an "as built" §14 in this document. | `static/guide.html`, `README.md`, `docs/chat-speech.md` | sonnet | all |

### 11.2 Order and commits

0. **First, the work in progress is committed.** On 2026-12-13 the working tree holds uncommitted changes from other work:
   - built-in plugins updated by `builtin_sig`;
   - MOSS 1.2.0 with 4 MP and 「低内存（实验）」.

   They touch `main.rs`, `config.rs`, `plugins.rs`, `migrate.rs`, `app.js`, `components.js`, `pagegen.js`, `plugins.js` and `style.css`. A0, A1, F1 and F4 own several of those files, so they start from that commit.
1. **In parallel:** A0, A1, P1, F2, F4, and the fake llama-server part of T1.
2. **After A0:** A2, A3, A4 (against the signatures of §5.3 and the stubs), F1, then F3 once F1's runner exists.
3. **Commit S3-a:** A0–A4 and P1 (Rust + plugin).
   - **Safe alone:** new routes and checks. The chat plugin shows the placeholder pane, because the browser does not know `openai-chat` yet.
   - **CI:** wait for the run with this SHA; fix through the owning task.
   - **Not deployed yet.**
4. **T1 checks green, then commit S3-b:** F1–F4, D1. CI, then deploy (S3-a and S3-b together).
5. **Stage 4:** B1, F5, P2 and T2's mock in parallel; then F6; then F7; then T2's checks.
6. **Commits S4-a** (B1, P2) and **S4-b** (F5–F7, D2). CI, then deploy.
7. **The real-machine run** of §10.5, once, with the user's approval, then the as-built notes.

### 11.3 What every brief carries

- the sections of this document the task implements, and the exact signatures it codes against (§2.5, §3.2, §4.4, §5.3, §6);
- the rules of §11's head;
- for Rust: "you cannot compile; read your code for borrow and lifetime errors twice, keep functions small, add unit tests";
- for JavaScript: "`node --check` every file; build DOM with `el()`/`textContent`; no `innerHTML` with outside text";
- the report: what was done, deviations from this document, open questions.

### 11.4 Risks

| Risk | Mitigation |
| --- | --- |
| Rust only compiles in CI: many rounds | A0's stubs compile first; small modules; fixed signatures; `cargo test` in CI. |
| The llama.cpp compile fails on Colab's CUDA 13 or takes too long on a 2-vCPU T4 | Official 12.8 build as fallback; compile once per GPU type, cached on the panel; the real run measures it. |
| `/props` fields differ from what §2.9 expects | Defensive defaults (the switch shows, vision from the mmproj setting); checked in the real run. |
| SSE buffered by OpenResty | `X-Accel-Buffering: no`, as `/api/events` already does; checked in the real run. |
| A long prompt delays the first byte beyond timeouts | Panel-owned requests with 600 s; keep-alives to clients; the non-stream heartbeat. |
| A conversation file broken by a crash | Atomic writes under a per-conversation lock; the startup scan skips unreadable files with a log line, and keeps them aside as `<id>.json.broken`. |
| Markdown edge cases look wrong | The case list; plain text for huge outputs; DOM-only by construction, so a wrong render is never unsafe. |
| Model output steering the page (prompt injection) | Pictures in model output are never loaded; links need a click and open with `noopener`; no HTML. |
| A leaked API token | Hashed, shown once, revocable on its own; usage visible per token; never logged. |
| API abuse or load | Per-token concurrency and rate limits; a global limit; nothing but chat behind `/v1`. |
| Usage numbers off | `include_usage` injected; chunk counting when cut; documented as approximate then. |
| Safari and phones record differently | WAV conversion in the browser; phone check in the real run. |
| IndexTTS needs Python < 3.12, Colab has 3.13 | uv's own 3.11 environment (§9.5); not part of this build. |
| The panel-side binary cache grows | One file per GPU type; archives of other tags deleted by setup. |
| The same conversation list on two chat pages confuses | Each answer names its model; the page title names the plugin. |
| The shared pending refactor breaks MOSS | Every stage-2 check reruns; F5 is opus. |

---

## 12. Decisions to confirm

The user asked to build everything without stopping. These are the only points worth a look. Each has a default that is built unless the user says otherwise.

| # | Question | Default |
| --- | --- | --- |
| Q1 | **llama.cpp: compile, or the official build?** | **Compile** on the machine (C1). The first deployment on each GPU type waits about 10–30 minutes; afterwards it is seconds, from the panel's copy. The alternative is llama.cpp's own build: fast every time, but the first answers on T4, A100 and H100 are slower, and each deployment downloads 825 MB. |
| Q2 | **Editing and regenerating.** | A conversation stays one line. A regenerated answer keeps the earlier ones as versions (‹ 1/3 ›). Editing a question, or regenerating an earlier answer, deletes the messages after it, after a confirm. No branching tree as in ChatGPT. |
| Q3 | **Where pictures uploaded in a chat go.** | Into the 素材库 「上传的」, reusable like any upload. The conversation keeps its own copy even if they are deleted there. |
| Q4 | **New speech.** | It waits for 「放入素材库」 or 「丢弃」, like new pictures. |
| Q5 | **Where the API tokens live.** | A new top-level tab 「API」 next to 「MCP」, also linked from the chat page. |

---

## 13. Sources

Fetched 2026-12-13. Some pages were read through a summarizing fetch tool; the values quoted were cross-checked where they matter (sizes from the HuggingFace API, asset names from the GitHub API).

**Colab**

- Colab runtime contents: https://github.com/googlecolab/backend-info:
  - https://raw.githubusercontent.com/googlecolab/backend-info/main/os-info-gpu.txt
  - https://raw.githubusercontent.com/googlecolab/backend-info/main/apt-list-gpu.txt

**llama.cpp**

- Releases (asset list of b13171):
  - https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/b13171
  - https://github.com/ggml-org/llama.cpp/releases/tag/b13171
- Release workflow (CUDA 12.8 container, default architectures, cudart packing): https://raw.githubusercontent.com/ggml-org/llama.cpp/master/.github/workflows/release.yml
- CUDA architecture defaults: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/ggml/src/ggml-cuda/CMakeLists.txt
- Build docs: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/docs/build.md
- `LLAMA_OPENSSL`: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/CMakeLists.txt
- llama-server options, endpoints, `/props`, `reasoning_effort`, image input: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/tools/server/README.md
- Option defaults (`--fit`, `-ngl auto`, `--jinja`, port): https://raw.githubusercontent.com/ggml-org/llama.cpp/master/common/arg.cpp
- Streaming and request fields: `tools/server/server-task.cpp`, `server-common.cpp`, `server-context.cpp` in the same repository.

**llama-cpp-python**

- https://pypi.org/pypi/llama-cpp-python/json
- https://abetlen.github.io/llama-cpp-python/whl/cu124/llama-cpp-python/
- https://raw.githubusercontent.com/abetlen/llama-cpp-python/main/README.md

**Test models**

- https://huggingface.co/api/models/Qwen/Qwen3-0.6B-GGUF/tree/main
- https://huggingface.co/api/models/ggml-org/SmolVLM-256M-Instruct-GGUF/tree/main
- https://huggingface.co/api/models/Qwen/Qwen3-VL-2B-Thinking-GGUF/tree/main
- https://huggingface.co/api/models/Qwen/Qwen3-VL-2B-Instruct-GGUF/tree/main

**IndexTTS**

- https://github.com/index-tts/index-tts
- https://raw.githubusercontent.com/index-tts/index-tts/main/indextts/infer_v2_5.py
- https://raw.githubusercontent.com/index-tts/index-tts/main/webui.py
- https://raw.githubusercontent.com/index-tts/index-tts/main/pyproject.toml
- https://huggingface.co/IndexTeam/IndexTTS-2.5
- https://huggingface.co/api/models/IndexTeam/IndexTTS-2.5/tree/main
- Licence: https://huggingface.co/IndexTeam/IndexTTS-2.5/raw/main/LICENSE
- https://arxiv.org/abs/2601.03888
- https://recipes.vllm.ai/IndexTeam/IndexTTS-2.5

**CosyVoice**

- https://github.com/FunAudioLLM/CosyVoice
- https://huggingface.co/FunAudioLLM/Fun-CosyVoice3-0.5B-2512
- https://raw.githubusercontent.com/FunAudioLLM/CosyVoice/main/cosyvoice/cli/cosyvoice.py

**MOSS-TTS**

- https://github.com/OpenMOSS/MOSS-TTS
- https://huggingface.co/OpenMOSS-Team/MOSS-TTS-v1.5
- https://sgl-project.github.io/sglang-omni/cookbook/moss_tts.html

---

## 14. As built (2026-12-13)

What the code does where it differs from §1–§13. The code is right where the two disagree. Items were checked against the code of 2026-12-13; behaviour that matches the design is not listed.

### 14.1 Stage 3: backend

**`src/plugins.rs`**

- **`api: {}` and `api:`** mean no api (the stage-1 placeholder; MOSS has it). An `api` with keys but no `kind` is refused: 「缺少必填的键「kind」」.
- **`pattern_message` without `pattern`** is refused: 「pattern_message 要和 pattern 一起写」.
- **A setting's `default` is not checked against its `pattern`.**
- **`vision`** is an error only when it is `true` and `caps` is not `none`: 「vision 只用于 caps: none」. `vision: false` with `caps: llamacpp` passes.

**`src/page.rs`**

- **Texts of the runner and layout checks:**
  - 「缺少必填的键「runner」（comfyui、http 或 openai-chat）」;
  - 「layout「x」不认识：只能是 studio、chat 或 simple」;
  - one message per bad layout/runner pair, all on `page.layout`:
    - 「runner: openai-chat 只能用 layout: chat」;
    - 「layout: simple 不能和 runner: openai-chat 一起用」;
    - 「runner: http 只能用 layout: studio 或 simple」;
    - 「layout: chat 要和 runner: openai-chat 一起用」.
- **A chat page's actions** can only be `send`: 「对话页的按钮只能是 send」.
- **`page.chat` ranges:** 「max_images 要在 1～16 之间」, 「max_image_mb 要在 1～50 之间」.
- **Text `maxlength`** goes up to 100000 (was 10000): 「maxlength 要在 1～100000 之间」. The speech page's long text needs it.

**`src/agent.rs`**

- `InstanceView` has `settings_changed` but no `nonce`. The browser keys its caps cache on `ready_at` / `deploy` (`started_at:ready_at`) instead. The panel's own caches in `chat.rs` use the instance's `nonce`.

**`src/chat.rs`**

- **Picture limits** are constants: 8 pictures per message, 20 MB each (`MAX_IMAGES`, `MAX_IMAGE_BYTES`). The engine does not read `page.chat.max_images` / `max_image_mb`. They have the same values as llama-chat's page; for a plugin that sets other values the page and the engine disagree.
- **An answer over 400000 characters** is saved as `done` with the error text 「回答太长，面板截断了」.
- **A stream that ends without `[DONE]`** gives 「和机器的连接断开了，回答不完整」.
- **Stop** ends the generation with a `done` event whose variant has status `stopped`.
- **`thinking: null`** in a request means the conversation's own value.
- **`edited`** on a user message is a millisecond timestamp (§2.2 shows `null`).
- **Export:** timestamps are UTC+8. A conversation with pictures is exported as a zip (the Markdown and its images).

**`src/openai.rs`**

- **Unknown `/v1/<1–4 segments>`** paths get 404 `unsupported_endpoint` from the routes `/v1/:p1` … `/v1/:p1/:p2/:p3/:p4`. There is no catch-all, so a longer path gets axum's plain 404.
- **Admin errors:** 400 for a bad or duplicate name (「已经有叫这个名字的令牌了」), 404, and 409 for the 50-token limit and for deleting an active token (「先吊销这个令牌」).
- **Usage `days`** are zero-filled for the asked range (`days`, clamped to 1–90).
- **A candidate** whose model id does not answer within 5 s (`CAPS_TIMEOUT`) is listed under its plugin id.
- **Tokens** are cached in `ApiState`, filled from `AppState::openai_config()` at start and refreshed after each change.

### 14.2 Stage 3: frontend

**`static/runners.js` (`openai-chat`)**

- It has `options(form, ctx)`, which §4.4's list does not, and it fills `plugin` and `machine` into the bodies it sends unless the body names them.
- A stream that broke and then gets a 404 for its gen calls `handlers.error({gone: true})`, and the page reloads the conversation. Following retries up to 40 times (`FOLLOW_TRIES`). `list` defaults to `limit` 50.

**`static/pagegen.js`**

- `machineList(pluginId)` is shared by the generated pages and the chat page. It reads `nonce` and `settings_changed` from the machine list.
- `chatStub` is drawn for a missing layout or runner. For `runner: http` on a panel without the runner it shows the plugin's `placeholder`, else 「这个页面要用「http」运行，这个面板版本还没有它」.

**`static/components.js`**

- `PageParts.libraryPicker({kind, room, sections, onPick})` takes `kind: 'audio'` as well as `'image'`.

**`static/chat.js`**

- The context meter shows one decimal below 10k (1580 → `1.6k`) and whole k above (32768 → `32k`).
- The build ctx of a chat page always has `lists: {}`.

**`static/apitab.js`**

- `last_used` shows 「从未」 when it is 0. There is no limits text in the tab; the README states the limits.

**`static/markdown.js`**

- There are no setext headings (`Title` over `====`).
- Block math `$$…$$` and `\[…\]` over several lines is supported.
- Diff colours: `t-s` added lines, `t-k` removed lines, `t-t` the `@@` lines, `t-c` the headers.
- Limits: text over 400000 characters is shown as plain text; nesting is cut at 14.

### 14.3 Stage 4: backend

**`src/library.rs`**

- **Item fields.** `title`, `text` and `params` are top-level fields of an item. There is no `meta` object.
- **Uploads create no sidecar.** Only `PUT /api/library/meta` creates one for an upload. It writes `{"v": 1, …}` plus the keys given, and removes the file again when only `v` is left.
- **`PUT /api/library/meta`** refuses a file that is not an image, a sound or a video. Limits: title 80 characters on one line (「名称最多 80 个字」, 「名称只能写一行」), text 2000 (「文字最多 2000 个字」).
- **An audio thumbnail** stays a 400 「不是图片」: `thumbnail` only makes pictures.
- **Audio kinds** add `aac` (`audio/aac`) and `weba` (`audio/webm`).
- **A late sidecar** (it arrives after its file was kept) is paired with the kept file by name: the first kept `<name>`, `<name>-2`, … that has no sidecar yet. In a rare name clash it can be paired with the wrong file, which §8.1 warns of for services that do not use unique names.

**`src/page.rs`** (stage-4 rules)

- **Audio inputs:** `accept` is checked against the audio list `wav, mp3, flac, ogg, m4a, opus, aac` (「accept 只能是 …」), `max` is 1–8, `max_mb` 1–200, `max_seconds` 1–600; `record` is refused on any other type (「record 只用于 audio 类型」). `send` actions may point at an `audio` input.
- **`http`:** `page.http` only with `runner: http` (「http 只用于 runner: http」); `http.view` must start with `/`, hold exactly one `{file}`, no `..`, no whitespace (「http.view 要以 / 开头，并且有一个 {file}」).
- **`runner: http`** needs `machine.start` (「runner: http 要有 machine.start（页面要和服务说话）」).
- **Lists:** `{get, pick}` is refused for other runners (「列表 {get, pick} 只用于 runner: http」).
- **`layout: simple` still needs `modes`** (at least one). `pagegen.js` has a fallback that makes a mode when a simple page has none, but a spec with no modes does not pass the check.
- **`boxes`** is still refused: 「boxes 类型要到以后的阶段才支持」.

**`plugins/tts/`**

- `build.js` reads audio values through `nameOf`, so it takes `{name}` objects and plain strings. §9.3 shows this.

### 14.4 Stage 4: frontend

**`static/runners.js` (`http`)**

- **`PendingFiles`** is shared with the comfyui runner and also exported as `PageRunners.PendingFiles`. The http host passes `kindKey: 'audio'`, `unit: '个'`, `thing: '文件'`.
- **`submit`** records the job after the first answer. A bug of build.js in the first answer refuses the submit; a user error or what the service says becomes the job's error.
- **`close()`** stops polling for every machine's jobs. `connect()` resumes it for the selected machine, once its service is ready.
- **A 503 or a network error** while the selected machine's service is not ready pauses polling until `connect()`, without marking an error. Otherwise polling retries after 1 s, doubling up to 30 s.
- **Without a `cancel` request** a job is marked cancelled on the page only, with the toast 「这个插件不支持取消：任务会在机器上做完」. A failed cancel request shows 「取消没有成功（HTTP n）」.

**`static/components.js` (`audio`)**

- **Format and size messages** are built from the input's `accept` and `max_mb`: `只支持 ${types} 音频` (for the default `accept`: WAV、MP3、FLAC、OGG、M4A、OPUS、AAC) and `音频太大了（超过 ${max_mb} MB）`. §7.1 gave one fixed list.
- **`max_seconds`** limits recordings only (also the conversion to WAV cuts at it); an uploaded file is not cut.
- **While a file uploads**, a submit is refused with 「声音还在上传，稍等一下」.
- **A recording's title** goes through `PUT /api/library/meta` after the upload. If that fails the sound is kept and a toast says 「声音存好了，名字没存上」.
- **Titles of restored rows** (a form restored from the browser has only paths) are looked up in `/api/library?section=uploads&kind=audio` and cached for 15 s.
- **A generated sound picked for an input** is copied into 「上传的」 at pick time (`addLibrary` fetches it and uploads the copy), so that the machine's `uploads` sync can bring it over. The row shows a spinner until then.
- **The value** of an `audio` input is passed to build.js as it is held: `{name, lib?, mtime?, title?, text?}`. A voice's 参考文本 (`text`) is passed on to the service as `voice_text` (`""` for a recording or when unknown).
- **The jobs list** plays a sound in place (▶ instead of the thumbnail), from the panel's copy, else from the service.

**`static/pagegen.js`**

- **Placeholder note.** It is drawn by `pagegen.js` for any layout, not in the machine bar (the bar's own deploy note gets the class `ph-off`): 「还没有接模型：…」 (a leading 「还没有接模型：」 in the plugin's text is not repeated) and the button 「去「插件」页」. Submit stays off, hint 「还没有接模型，现在不能生成。」.
- **A `build.js` without `parse()`** (runner http) is shown as a page note and keeps submit off.
- **The build ctx** is passed to `runner.submit` as `job.ctx`, so `parse` gets it (plus `poll` and `elapsed_ms`).
- **Paste and drop:** pasted audio is accepted like pasted pictures; dropped sounds go to the first `audio` input.
- **The stage** shows the waiting file the user picked; when nothing runs, the oldest waiting one (as for pictures), else the running job. §7.4 said the newest finished one.
- **`layout: simple`** is `gen-layout simple` in `style.css` (a block, at most 860 px, the side column below the form).

**`static/library.js`**

- **Rename and 参考文本** have their own dialog (`libEditMeta`) with inline errors and a character counter, not `memPrompt`. 参考文本 is offered on uploads only; its button reads 「参考文本」, or 「改参考文本」 once one is set.
- **No params table** for sounds: 复用参数 and the mode tag cover it.
- **A small copy of the audio player helpers** (▶ button, one sound at a time) lives in `library.js`, since those in `components.js` are private.
