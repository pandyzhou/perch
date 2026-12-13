# Page generator (plugin framework, stage 2)

Design for review, written 2026-12-12. Nothing in this document is built yet. It continues [plugin-framework.md](plugin-framework.md): the user's fixed decisions in its §1 still hold, and its §15 ("as built in stage 1") is the starting point.

## 0. Summary

Stage 2 replaces the legacy image page (`static/gen.js`, about 2260 lines, plus its HTML in `static/index.html`) with pages generated from each plugin's description. Nothing of today's page may be lost.

The pieces:

- **Page spec.** The `page:` section of `plugin.yaml` (§2). It declares:
  - modes and their defaults;
  - inputs and their options;
  - lists read from the machine;
  - outputs, actions and progress labels.
- **build.js.** A small script in the plugin that turns form values into the service's request (§3). It runs in a sandbox: a hidden, sandboxed iframe with no network, and a Worker inside it.
- **Runners.** They talk to the plugin's service through `/p/<account>/<session>/<plugin>/…` (§4). Stage 2 builds the `comfyui` runner. Stages 3 and 4 add `openai-chat` and `http` behind the same interface.
- **Components.** The parts of today's page, made generic (§5): machine bar, mode bar, form inputs, stage, strip, verdict box, text output, job list, enlarged-view actions. They reuse today's CSS classes, so the page looks the same.
- **Generator.** `static/pagegen.js` builds one page per enabled plugin that has a `page:` section. It keeps each page's state, wires the parts, the runner and the sandbox together, and migrates today's `cg-gen*` browser keys (§6).
- **MOSS-Image.** The plugin gets a full `page:` section and a `build.js` (§7). The page then follows the weights named in `plugin.yaml` instead of the names written into `gen.js`.

### Terms

| Term | Meaning |
| --- | --- |
| page spec | the `page:` section of a plugin's `plugin.yaml` |
| generated page | the 创作 sub-page the generator builds from a page spec |
| build.js | the plugin's assembly script (the file named by `page.build`) |
| runner | the panel code that submits requests to one kind of service and follows them |
| part | a shared component of the generated page (`static/components.js`) |
| build box | the sandbox that runs build.js (`/buildbox.html` plus a Worker) |
| G / P | in §1: generic (panel code) / plugin-specific (page spec or build.js) |

---

## 1. Inventory of today's MOSS page (the parity checklist)

Sources, all read in full or in the parts the page uses:

- `static/gen.js` (all of it);
- `static/index.html` lines 133–278;
- `static/style.css`: `gen-*`, `mem-select*`, `meter`, `mon-state`, `lib-*`;
- `static/app.js`: helpers, 创作 navigation, events;
- `static/library.js`: the enlarged view, the 素材库 actions;
- `static/plugins.js`: the deploy dialog and the editor.

How to read the tables:

- **G/P.** G = generic; it goes into panel code: `gen` (pagegen.js), `part:<name>` (components.js), `run` (comfyui runner), `box` (sandbox), `app`/`lib`/`plug` (app.js/library.js/plugins.js). P = plugin-specific; it goes into `spec.<key>` (page spec) or `build.<fn>` (build.js).
- **Strings.** Text in 「」 or in quotes is the exact UI string today. The new page must show the same strings, except where a row says otherwise.
- **IDs.** Every row has an ID (A1, B2, …). The parity run in §10.5 ticks them off one by one.

### 1.1 Frame, navigation, visibility (A)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| A1 | The page is the 创作 sub-page `#create/<plugin>` of the first enabled plugin whose `page.legacy` is `moss-gen` (`legacyPlugin()` in app.js). The heading `#gen-title` is the plugin's name, falling back to 「MOSS 生图」. | G | `gen`: every enabled plugin with a valid `page` gets `#create/<id>`. Heading: `page.title`, else the plugin's name. |
| A2 | Card head row: 「机器」 picker, queue text, state chip, 「打开 ComfyUI」 button. | G | `part:machine-bar` |
| A3 | Note bar `#gen-note` with one button (deploy / redeploy / go to 插件). | G | `part:machine-bar` |
| A4 | `GEN.visible`: the 创作 tab is shown, on any of its sub-pages. While true, jobs keep updating (WebSocket, verdict list). `GEN.shown`: this sub-page is the one shown; only then does Ctrl+V go to it. | G | `gen`, per page |
| A5 | Layout: two columns (form 1.08fr, side .92fr, gap 32px). The side column is sticky at top 92px. Narrow screens get one column, and the stage gets min-height 280px. | G | `gen` (CSS reused) |
| A6 | Files dragged over the card get a dashed coral outline (`.gen-card.drag-over`). | G | `gen` |
| A7 | Every 30 s while visible: the verdict list is marked dirty, the WebSocket reconnects if needed, the machine lists reload if older than 60 s. | G | `gen` |
| A8 | app.js calls these hooks: `genOnTab`, `genOnSub`, `genOnPlugins`, `genOnMachines`, `genOnLibrary`. | G | `pageOnTab`, `pageOnSub`, `pageOnPlugins`, `pageOnMachines`, `pageOnLibrary` |
| A8a | `genOnPlugins` (the plugin changed): close the WebSocket, reset lists, queue and verdict state, redraw everything. | G | as in A8 |
| A8b | `genOnMachines`: update picker and status, watch the log for 「已下载」 lines, close the WebSocket when the service is not ready. | G | as in A8 |
| A8c | `genOnLibrary`: a change in this plugin's `generated` section reloads the verdict list after 1.2 s. | G | as in A8 |

### 1.2 Machine picker and status (B)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| B1 | The options are the machines where the plugin's instance is `ready` and its agent connected. Label: `${label} · ${session}`, plus ` · ${account name}` when there is more than one account. | G | `part:machine-bar` |
| B2 | The first time, the page takes the machine used last (`localStorage cg-gen-machine`), else the first one. Afterwards it never switches by itself. | G | `gen` (key in §6) |
| B3 | A selected machine that stops qualifying stays on top as `${session}（${why}）`. `why` is one of: `${name}已停止或机器已释放`, 「部署中」, 「部署失败」, 「连接中断」. | G | `part:machine-bar` |
| B4 | With no qualifying machine, a single option: `没有运行「${name}」的机器`. | G | same |
| B5 | Switching machines closes the WebSocket and clears the lists, the live preview, the stage selection, the queue count and the log watermark. Then the page redraws and remembers the choice. | G | `gen` |
| B6 | State chip `#gen-state`, `mon-state` classes. No instance: 「-」. Otherwise `${web_ui title or name} ${label}`: deploying → `running` 「部署中」; ready → `ok` 「运行中」; ready but disconnected → `err` 「连接中断」; failed → `err` 「部署失败」. | G | same |
| B7 | Note texts. No instance, machine selected: `选中的机器 ${session} 上「${name}」已停止或机器已释放：请在右上角换一台机器。` | G | same |
| B8 | No held machine: `没有持有的机器：先抢到机器，再在「插件」页部署「${name}」。` | G | same |
| B9 | Deploying on another machine: `「${name}」正在 ${session} 上部署：${step}（${pct}%）`. | G | same |
| B10 | Nothing deployed: `还没有机器运行「${name}」：在「插件」页部署好就能在这里生图（第一次大约两三分钟）。` The button reads `部署「${name}」` with one held machine (opens `plugDeployDialog` for it), or 「去「插件」页部署」 with several (goes to `#plugins`). | G+P | `part:machine-bar`. 「生图」 and 「第一次大约两三分钟」 are plugin words. New text: `还没有机器运行「${name}」：在「插件」页部署好就能在这里使用（${deploy_hint}）。`, with the parentheses left out when `spec.deploy_hint` (§2.2) is empty. The one-word change (生图 → 使用) is intended. |
| B11 | Selected instance deploying: `「${name}」正在部署：${step}（${pct}%）`. Failed: `「${name}」部署失败：${last line of the error}`, the note turns `error`, button 「重新部署」 (`plugRedeploy`). Ready but disconnected: `「${name}」和面板的连接断开了，正在等它重新连上。` | G | same |
| B12 | The deploy button is disabled while that machine's agent is installing. | G | same |
| B13 | 「打开 ComfyUI」: shown when the service is ready and the instance has a `url`. Text: `打开 ${web_ui.title}`, else 「打开界面」. Opens a new tab (`noopener`). | G | same |
| B14 | Queue text `ComfyUI 队列里还有 ${n} 个`, from WebSocket `status` messages, shown only while ready. | G | `run` + `part:machine-bar` |
| B15 | A new instance log line starting with 「已下载」 (written by the agent and by background.py) makes the next activation re-read the machine's lists. | G | `gen` |

### 1.3 Modes (C)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| C1 | Four modes (table below), shown as a tab bar `#gen-modes`. Each button holds the label and a small sub-line; `role=tab`, `aria-selected`. The active one is rotated −1.5° and coloured per mode: t2i coral, edit mint, control blue, img2img grape. | G+P | `part:modes`. Labels, sub-lines and colours: `spec.modes[]`. |
| C2 | Switching modes saves the choice and redraws the form. Each mode keeps its own full set of values, its own prompt included. | G | `gen` |
| C3 | Mode hint paragraph above the form. | P | `spec.modes[].hint` |
| C4 | Per-mode defaults `GEN_DEFAULTS` (table below) on top of the common defaults `GEN_COMMON`: prompt `''`, negative `GEN_NEG`, aspect `1:1`, mp 1, width 1024, height 1024, seed 0, seedRandom true, count 1, preview true, unet/clip/vae `''`, loras `[]`. | P | `spec.modes[].defaults`, `spec.inputs[].default` |
| C5 | Which fields a mode shows (`data-modes` in the HTML):<br>• images: edit, control, img2img;<br>• aspect chips: t2i;<br>• denoise: img2img;<br>• 改图 LoRA 强度: edit;<br>• 参考强度, 参考作用到, shift: control;<br>• 提示词增强: t2i, control, img2img. | P | `spec.inputs[].modes`, `spec.modes[].override` |

The modes (C1, C3):

| mode | label | sub | images | prompt label | placeholder | hint |
| --- | --- | --- | --- | --- | --- | --- |
| t2i | 文生图 | 用文字描述画面 | 0 | 提示词 | 描述画面：主体、动作、场景、光线、风格……中文也可以 | 用文字描述想要的画面。开着「提示词增强」（高级设置里）时，一句话也会被扩写成详细的描述。 |
| edit | 一句话改图 | 说要改哪里 | 3 | 怎么改 | 例如：把她的外套换成黑色羊毛大衣，其他保持不变 | 上传要改的图，用一句话说怎么改，没提到的地方尽量保持原样。还可以再加两张参考图（比如要换上的衣服）。 |
| control | 按参考图重画 | 保留构图换内容 | 1 | 新画面 | 描述新画面，例如：雨夜的赛博朋克街道，霓虹灯，电影感 | 自动估计参考图里的远近（深度图），保留构图和姿态，按提示词重新画内容和风格。 |
| img2img | 图生图重绘 | 以原图为底重绘 | 1 | 提示词 | 描述重绘后的画面 | 以原图为底按提示词重绘：重绘幅度越大，和原图差得越多。 |

The defaults (C4):

| mode | steps | cfg | sampler | scheduler | slg | slgLayers | slgEnd | enhance | extra |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| t2i | 25 | 2.5 | er_sde | simple | off | "22" | 0.5 | on | |
| edit | 30 | 4 | euler | normal | on | "22" | 1 | off | editStrength 1 |
| control | 25 | 3 | er_sde | simple | on | "24" | 1 | off | ctlStrength 1, ctlEnd 0.6, shift 5 |
| img2img | 25 | 2.5 | er_sde | simple | off | "22" | 0.5 | off | denoise 0.6 |

### 1.4 Prompt and negative prompt (D)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| D1 | Prompt textarea: 5 rows, spellcheck off, min-height 118px. Label and placeholder come from the mode. | G+P | `part:textarea` (`prompt: true`); texts from `spec.modes[].override` |
| D2 | Ctrl+Enter or Cmd+Enter in the prompt submits the form. | G | `part:textarea` |
| D3 | The caret position is remembered on keyup, click, select and input, so a trigger chip is inserted where the user was typing. | G | `part:textarea` |
| D4 | Negative textarea: 2 rows. Label 「反向提示词（不想出现的内容）」. Default `GEN_NEG` = `nsfw, worst quality, bad anatomy, watermark, jpeg artifact`. | P | `spec.inputs` |
| D5 | Submitting with an empty prompt focuses it and fails with 「先写一句要怎么改」 (edit) or 「先写提示词」 (other modes). This check runs before the image check. | G+P | `gen` (required, the prompt first); messages in `spec` |
| D6 | Prompt and negative are trimmed before they are stored in the params. | P | `build.build` |

### 1.5 Prompt enhancement (E)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| E1 | Checkbox `enhance` in 高级设置, label 「提示词增强（先让文本模型把提示词扩写成详细的英文描述）」. Shown in t2i, control and img2img; on by default in t2i only. | P | `spec.inputs` |
| E2 | Graph: a `TextGenerateV2` node on the text encoder with the system prompt `GEN_ENHANCE_SYSTEM` (about 4 KB, ComfyUI's official template) and these settings:<br>• sampling_mode on, temperature 0.7, top_k 64, top_p 0.95, min_p 0.05;<br>• repetition_penalty 1, presence_penalty 0, sampling seed 0;<br>• max_length 4096, thinking false, use_default_template true, mtp auto.<br>A `PreviewAny` node reports the text, and `CLIPTextEncode` takes the generated text. | P | `build.build` |
| E3 | `params.enhance` is always false in edit mode. | P | `build.build` |
| E4 | Display: the panel 「增强后的提示词」 under the verdict box. It shows the text of the job behind the waiting image on the stage, else of the running job. The text wraps (`pre-wrap`) and scrolls above 150px. | G+P | `part:text-out`; label from `spec.outputs[]` |
| E5 | The text is taken from the WebSocket `executed.output.text` and from `/history`, and stored with the job (`job.text`). | G | `run` |

### 1.6 LoRAs and trigger-word chips (F)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| F1 | Rows: a themed select (`enhanceSelect`), 「强度」, a number input (−4…4, step 0.05, default 1, aria 「LoRA 强度」), and 「移除」. At most 4 rows. 「+ 添加 LoRA」 adds the first name not in use; it is disabled when there are no names or 4 rows. | G+P | `part:loras`; limits in `spec` |
| F2 | The options:<br>• lists read: the machine's `loras` folder, minus the official edit and control LoRAs;<br>• lists not read yet: the plugin's `models` setting (`extra_models`, else the first `models` setting), folder `loras`. | G+P | `part:loras`; sources and exclusions in `spec` |
| F3 | Option label: `${short} · ${file}`, where `short` is the extra model's name up to ` \| ` or ` · `; otherwise the file name. With lists read, a file not on the machine gets 「（机器上没有）」. A saved name not in the list is kept on top. | G | `part:loras` |
| F4 | Empty texts: 「没有用 LoRA。」 if there are names to choose from; otherwise `机器上还没有 LoRA：可以在「插件」页「${name}」的设置里添加额外模型。` | P | `spec` (`empty`, `empty_none`) |
| F5 | Chips under the prompt: every trigger word of the chosen LoRAs, from the extra model's `trained_words`, without duplicates. Header 「LoRA 触发词：点一下加进提示词」. The chip's title is the raw word. `<\|artist\|>x<\|/artist\|>` is displayed as 「画师 x」. | G+P | `part:loras` + `part:textarea`; the display rule and the header are in `spec.inputs[].triggers` |
| F6 | Clicking a chip inserts the word at the caret, with `, ` before and after unless the neighbour is whitespace or `,，、`. Focus and caret move to the end of the word, and the form is saved. | G | `part:textarea` |
| F7 | In the params: `loras: [{name, strength}]`, strength clamped to −4…4. Graph: a `LoraLoaderModelOnly` chain after the mode's own LoRA. | P | `build.build` |

### 1.7 Model selects with 「跟随部署设置」 (G)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| G1 | Three selects in 高级设置: 扩散模型 (unet), 文本编码器 (clip), VAE. The first option has the value `''`, the label `跟随部署设置（${short name of the deployment's file}）` and the description `这台机器部署时选的是「${variant_name}」`. | G+P | `part:select` with `follow` |
| G2 | The deployment's file comes from `GEN_PROFILE[variant]`, a table in gen.js with the files of `standard` and `quality`. Any other variant falls back to `standard`. | P | replaced by `follow: ${MOSS_DIT}` etc., read from the instance's deployed env (§2.11, §7.4) |
| G3 | Choices: the machine's files that match `/moss_image/i`, `/qwen3\.5/i` or `/flux2/i`; all files when none match. | P | `spec` `options.match` |
| G4 | Short names and one-line descriptions per file (`GEN_MODEL_NAMES`, `GEN_MODEL_DESC`), shown in the themed dropdown (`data-desc`). | P | `spec` `names` |
| G5 | A saved pick that is not in the choices is appended as `${short}（机器上没有）`, with the description 「这台机器上没有这个文件」. | G | `part:select` |
| G6 | Retired files (`qwen3.5_9b_w4a8_gptq.safetensors`) saved in the browser or found in a picture's params go back to 「跟随部署设置」, both at load and at 复用参数. | G+P | mechanism in `gen`; the list in `spec` `retired` |
| G7 | Resolution: the explicit pick, else the deployment's file. If that file is not in a non-empty list, the first matching file is used. | G | `part:select` resolve |
| G8 | Note: 「扩散模型负责画图，文本编码器负责读懂提示词，VAE 负责把画好的结果变成图片。拿不准就用「跟随部署设置」。」 | P | `spec` note |

### 1.8 Sampler and scheduler (H)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| H1 | Samplers, each with a description: er_sde 「细节丰富，质感好」; euler 「最基础、最稳妥，画面干净」; dpmpp_2m 「线条清晰，步数少时也能收敛」; dpmpp_2m_sde 「纹理和细节更多，适合多跑几步」; euler_ancestral 「每步加入新的噪点，画面柔和、变化多」. | P | `spec` options |
| H2 | Schedulers: simple 「步子均匀分布」; normal 「也是均匀分布，和 simple 差别很小」; beta 「构图和收尾细节多分几步，中间少分」. | P | `spec` options |
| H3 | Once read, the machine's `KSampler` enums filter both lists. | G | `part:select` `available` |
| H4 | The current mode's default carries 「（默认）」 after its name. | G | `part:select` |
| H5 | A saved value outside the list stays on top as `${v}（之前选的）`, description 「不在这个列表里，换成别的以后不再显示」. Once something else is chosen, the list is refilled without it. | G | `part:select` `keep_unknown` |
| H6 | Note: 「采样器决定每一步怎样去掉噪点，调度器决定步子怎样分配。拿不准就用标着「默认」的；这几种采样器每步用时一样。」 | P | `spec` note |
| H7 | In control mode, er_sde becomes a `SamplerER_SDE` node (solver ER-SDE, max_stage 3, eta 1, s_noise 1.05); any other sampler becomes `KSamplerSelect`. Then `BasicScheduler` (denoise 1) and `SamplerCustom` (add_noise true). | P | `build.build` |

### 1.9 SLG (I)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| I1 | Checkbox 「SLG 跳层引导（细节更清楚，稍慢）」. While it is on, two fields show (`data-show="slg"`): 「SLG 跳过的层」 (text, maxlength 40) and 「SLG 作用到（0~1）」 (0.05…1, step 0.05). | G+P | `when: {slg: true}` |
| I2 | Defaults per mode: see the table in §1.3. | P | `spec.modes[].defaults` |
| I3 | Empty layers fall back to the mode's default; slgEnd is clamped to 0.05…1. | G+P | `empty: default`, min/max |
| I4 | Graph: `SkipLayerGuidanceDiTSimple` (double_layers '', single_layers = layers, start 0, end = slgEnd). It comes after the LoRAs; in control mode, after TemporalScoreRescaling and ModelSamplingAuraFlow. | P | `build.build` |

### 1.10 Aspect ratios, megapixels, custom size (J)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| J1 | 「画面比例」 chips: 1:1, 4:3, 3:4, 3:2, 2:3, 16:9, 9:16, 21:9 and 「自定义」. Each chip has an icon box drawn to its ratio (18px on the long side); the custom chip's icon is dashed. Shown in t2i only. | G+P | `part:size`; the list in `spec` |
| J2 | 「自定义」 shows 宽 and 高 (min 256, max 2048, step 16). Switching to custom starts from the size currently computed. | G | `part:size` |
| J3 | 「清晰度」 select: 0.5 MP（最快）, 1 MP（推荐）, 1.5 MP, 2 MP（最慢）. Hidden while t2i uses a custom size. | G+P | `part:size`; values in `spec` |
| J4 | Output line: `输出 ${w} × ${h}` in t2i; 「按原图的比例缩放到这个大小」 in the other modes. | G+P | `part:size`; `fit_note` in `spec` |
| J5 | Computation: total = mp × 1024²; w = √(total × a / b); h = w × b / a. Both are snapped to multiples of 16 and clamped to 256…4096. mp is clamped to 0.25…4. | G | `part:size` |
| J6 | Image modes: every input picture goes through `ImageScaleToTotalPixels` (lanczos, megapixels = mp, resolution_steps 16). The first picture sets the output size through `GetImageSize`. | P | `build.build` |

### 1.11 Numbers, seed, count (K)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| K1 | Grid of four (two on phones): 步数 1…100; CFG 0…20, step 0.1; 数量 1…8; 种子 (≥0, step 1) with the checkbox 「随机」 (title 「每张图用新的随机种子」). | G+P | `group: nums` (`columns: 4`); `part:number`, `part:count`, `part:seed` |
| K2 | A number field that does not parse is ignored while typing. On `change`, it is reset to the mode's default and written back to the field. | G | `part:number` |
| K3 | Seed. Random: every picture gets a new seed below 2⁴⁸; afterwards the form shows the last seed used. Fixed: picture i gets seed + i; the seed is clamped to 0…2⁵². | G | `part:seed` + `gen` submit loop |
| K4 | 数量 n: n separate prompts. The button reads 「生成」, or `生成 ${n} 张` when n > 1. | G | `gen`; texts in `spec.submit` |
| K5 | 「重绘幅度」 (img2img): a range input 0.05…1, step 0.05, showing the value with 2 decimals, end labels 「接近原图」/「变化大」. | G+P | `part:number` `display: slider` |
| K6 | Advanced numbers: 「改图 LoRA 强度」 0…2, step 0.05 (edit); 「参考强度」 0…3, step 0.05, 「参考作用到（0~1）」 0.05…1 and 「采样偏移 shift」 0…20, step 0.1 (control). | P | `spec.inputs` |
| K7 | Steps are rounded; every number is clamped to its range before it reaches the graph. | G | resolution of values (§3.2) |

### 1.12 Reference images (L)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| L1 | Thumbnails, 132px. A click replaces that slot through the file picker (title 「换一张」). 「×」 removes it (title 「移除」, aria 「移除这张图」). | G | `part:files` |
| L2 | Slot tags: the first is 「要改的图」 (edit), 「参考图」 (control) or 「原图」 (img2img); the others are `参考图 ${i+1}`. | P | `spec` `slots` |
| L3 | Drop zone: hidden when the mode's slots are full; keyboard Enter/Space. Its text is 「点击选择图片、拖进来，或直接 Ctrl+V 粘贴」, or 「再加一张参考图（可选）：点击、拖进来或 Ctrl+V」 once a picture is there. | G | `part:files` |
| L4 | File input: `accept` png/jpeg/webp; `multiple` when adding to a mode with more than one slot. | G+P | `accept` in `spec` |
| L5 | Files dropped anywhere on the card, or pasted while this sub-page is shown, are added. A mode without picture inputs switches to edit first, with the toast 「已切换到「一句话改图」」. | G+P | `gen`; target mode `spec.paste_mode` |
| L6 | Wrong type: toast 「只支持 PNG、JPG、WebP 图片」. Over 40 MB: toast 「图片太大了（超过 40 MB）」. | G+P | `part:files`; `max_mb` in `spec` |
| L7 | When the slots are full, a new file replaces the last one. Object URLs are revoked on replace and remove. | G | `part:files` |
| L8 | Upload at submit: hint 「正在上传图片…」, `POST /api/upload/image` (multipart `image`, `type=input`, `overwrite=false`). The name is `cg_<first 8 bytes of the SHA-256, hex>.<ext>`, so ComfyUI keeps one copy of a picture sent again; a random name if hashing fails. The result is `subfolder/name`. | G | `run` |
| L9 | The uploaded names are kept per mode (`cg-gen.inputs`). After a reload they show the 素材库 thumbnail `uploads/<name>`, falling back to ComfyUI's `/api/view?type=input` when that fails. | G | `part:files` + `gen` |
| L10 | Submitting with no picture fails with 「先选一张图片」. | P | `spec` `required` |
| L11 | Picking from the 素材库 works only from the 素材库's enlarged view (T5): 「拿去改图」, 「按它的构图重画」, 「拿去图生图」. There is no picker on the page itself. | G+P | Kept, plus a new 「从素材库选」 picker in `part:files` (§5; decision D7) |

### 1.13 Machine lists and missing-model hints (M)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| M1 | `genLoadMeta` reads, in parallel: `/api/models/loras`, `diffusion_models`, `text_encoders`, `vae`, `/api/object_info/KSampler` (sampler_name, scheduler) and `/api/object_info/LoadMoGeModel` (model_name). Both COMBO forms are accepted: `[list]` and `["COMBO", {options}]`. If loras, unets and KSampler all fail: 「读不到机器上的模型列表」. | G+P | `run` lists; what to read in `spec.lists` |
| M2 | Reload: on activation when older than 60 s, before a submit when older than 15 s, and after 「已下载」 log lines (B15). | G | `gen` |
| M3 | Missing files:<br>• the resolved unet, clip and vae;<br>• the chosen LoRAs;<br>• edit mode: the edit LoRA;<br>• control mode: the control LoRA and the MoGe model. | P | `build.build` returns `missing` |
| M4 | Text when every missing file is one of the official background files: 「这个方式要用的模型还在机器上后台下载（改图和重画的模型一共约 3 GB，一般一两分钟），下载完就能生成。」 Otherwise: `机器上没有这些模型：a、b`. | P | `build.build` returns `missing_note`; the second text is the generic default |
| M5 | The hint line under the button shows the missing text; a submit is refused with the same text. While the lists load: 「正在读取机器上的模型…」. Not ready: `「${name}」没有运行，暂时生成不了；「素材库」里的图片照样能看。` | G | `gen` (dry run of build.js, §3.8) |

### 1.14 Submit (N)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| N1 | The submit button (`primary`) is disabled while the service is not ready or a submit runs; it runs through `withBusy` (errors become toasts). | G | `gen` |
| N2 | Not ready: `选中的机器上「${name}」没有在运行，请换一台`, or `先在上面选一台运行「${name}」的机器` when no machine is picked. | G | `gen` |
| N3 | Order: ready → prompt → pictures → fresh lists → missing models → uploads → for each picture: params, graph, `POST /api/prompt`. | G | `gen` + `run` |
| N4 | Hints while submitting: 「正在上传图片…」, then 「正在提交…」, or `正在提交 ${n} 个任务…` for several. | G | `gen` |
| N5 | Body: `{prompt, client_id, extra_data: {extra_pnginfo: {colab_grabber: params}, preview_method}}`. `preview_method` is `latent2rgb` when the 「生成时显示实时预览」 checkbox (default on) is on, else `none`. | G+P | `run`; `preview` from the build result |
| N6 | The job record: `{id: prompt_id, machine, number, params, labels, status: 'queued', images: [], at}`. Jobs are kept newest first. An `execution_start` that arrived before the answer is applied at once (N7). The stage follows the new job (`sel = null`). | G | `run` + `gen` |
| N7 | `GEN.early`: an `execution_start` for an unknown prompt id is remembered (at most 50). | G | `run` |
| N8 | After the loop: forms and jobs saved, form, jobs and stage redrawn, WebSocket connected. | G | `gen` |
| N9 | SaveImage prefix: `gen/new/<mode>_<YYYYMMDD-HHMMSS-xyz>`. The name is unique, so the verdict can find the file by name on the machine and on the panel. | G | `run` gives `ctx.job.prefix`; `build` uses it |

### 1.15 Graph assembly (O) — all P, moves into build.js

| ID | Today (`genGraph`) |
| --- | --- |
| O1 | Node order: `CLIPLoader` (clip_name, type `moss_image`, device `default`) → `VAELoader` → `UNETLoader` (weight_dtype `default`). |
| O2 | Model chain: edit adds `LoraLoaderModelOnly` (edit LoRA, editStrength); control adds `LoraLoaderModelOnly` (control LoRA, 1); then the user's LoRAs. Control then adds `TemporalScoreRescaling` (tsr_k 0.95, tsr_sigma 1) and `ModelSamplingAuraFlow` (shift, sampling `flow`). SLG comes last (I4). |
| O3 | Pictures: `LoadImage` + `ImageScaleToTotalPixels` for each; `GetImageSize` on the first gives width and height. |
| O4 | Encoding, edit mode: `TextEncodeMOSSImageEdit` twice (prompt and negative). Each gets clip, vae, edit_format `Moss-Image-Edit`, image_strength 1, and `images.image_<i>` for every picture. |
| O5 | Encoding, other modes: optional enhancement (E2), then `CLIPTextEncode` for the positive and the negative. |
| O6 | Sampling, control mode: `LoadMoGeModel` → `MoGeInference` (resolution_level 9, fov_x_degrees 0, batch_size 4, force_projection, apply_mask, refine_steps 3) → `MoGeRender` (depth) → `MOSSImageControl` (strength ctlStrength, start 0, end ctlEnd) → `EmptyLatentImage` → sampler (H7) → `SamplerCustom` (noise_seed, cfg, positive and negative from the control node). |
| O7 | Sampling, other modes: `VAEEncode` of the first picture (img2img) or `EmptyFlux2LatentImage`; then `KSampler` with denoise = denoise (img2img) or 1. |
| O8 | Output: `VAEDecode` → `SaveImage` (prefix N9). The labels map node id → `GEN_STAGE[type]` or the type itself. |
| O9 | Params stored in the PNG (`colab_grabber`, v1), in this order: `{v:1, mode, prompt, negative, steps, cfg, seed, sampler, scheduler, unet, clip, vae, loras, slg, slgLayers, slgEnd, enhance, mp}`. Then by mode:<br>• t2i: `aspect, width, height`;<br>• other modes: `inputs: [names]`;<br>• edit: `editStrength`;<br>• control: `ctlStrength, ctlEnd, shift`;<br>• img2img: `denoise`. |

### 1.16 Progress over ComfyUI's WebSocket (Q)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| Q1 | URL: `ws(s)://<host>/p/<account>/<session>/<plugin>/ws?clientId=<id>`, `binaryType = arraybuffer`. One connection, for the selected machine only. | G | `run` |
| Q2 | Reconnect: backoff from 1 s, doubling, at most 30 s, while (visible or jobs pending) and ready. On open: the backoff resets and the open jobs are synced (X1). | G | `run` |
| Q3 | `status` → `exec_info.queue_remaining` (B14). | G | `run` |
| Q4 | `execution_start` → running; stage 「准备」. | G | `run` |
| Q5 | `executing` with a node → stage = the node's label, value/max reset. With node null → finished (older servers). | G | `run` |
| Q6 | `progress` → value/max, stage = the node's label. | G | `run` |
| Q7 | `executed` → collect `images` of type `output`, without duplicates; `text` → job.text. | G | `run` |
| Q8 | `execution_success` → finished. `execution_error` → error `${node_type}：${exception_message}`, or 「出错了」. `execution_interrupted` → cancelled. | G | `run` |
| Q9 | Stage labels per node type (`GEN_STAGE`): KSampler 采样, SamplerCustom 采样, TextGenerateV2 扩写提示词, MoGeInference 估计深度, MoGeRender 生成深度图, LoadMoGeModel 加载深度模型, UNETLoader 加载模型, CLIPLoader 加载文本编码器, VAELoader 加载 VAE, LoraLoaderModelOnly 加载 LoRA, CLIPTextEncode 编码提示词, TextEncodeMOSSImageEdit 编码图片和指令, VAEDecode 解码图片, VAEEncode 编码原图, SaveImage 保存, LoadImage 读取图片, ImageScaleToTotalPixels 缩放图片, MOSSImageControl 准备参考. | P | `spec.progress.stages` |
| Q10 | Binary previews: frames of type 1, format 2 = PNG, otherwise JPEG. They belong to the running job of the connected machine, become a blob URL (the previous one is revoked), and show on the stage when no waiting image is selected (`.preview`, title 「实时预览」). The URL is dropped when the job ends. | G | `run` + `part:stage` |
| Q11 | A status change redraws the whole job list; progress updates only that row. Jobs are saved with a 1.5 s debounce. | G | `gen` |
| Q12 | `finish`: status done, `ended` set; the first undecided `gen/new` image goes on the stage unless the user is looking at another (`genShowResult`). A job done without images fetches its history (X2). | G | `run` + `gen` |

### 1.17 Cancel and interrupt (R)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| R1 | 「取消」 on a running job sends `POST /api/interrupt {prompt_id}`. On a queued job it sends `POST /api/queue {delete: [id]}` and marks the job cancelled locally. | G | `run` + `part:jobs` |

### 1.18 Job list 「本次任务」 (S)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| S1 | Shows the newest 20 jobs of the selected machine. Empty: 「还没有任务：在左边填好，点「生成」。」 | G | `part:jobs` |
| S2 | Row thumbnail (52px):<br>• waiting → the stage thumbnail; a click selects it on the stage and scrolls there (title 「在上面看这张，决定要不要放入素材库」);<br>• kept → the 素材库 thumbnail;<br>• otherwise the machine's `/api/view`; a click opens the enlarged view of this tab's job images (title 「放大」).<br>A thumbnail that fails to load falls back once to the machine's `/api/view`. No image: an icon — 「!」 (error, lost), 「×」 (cancelled, discarded) or 「…」, pulsing while running. | G | `part:jobs` |
| S3 | Row body: the mode tag (coloured), the status text, the prompt (one line, ellipsis), a meter while queued or running. Row classes: `running`, `error`, `lost`, `waiting`, `dropped`, `cancelled`. | G | `part:jobs` |
| S4 | Status texts:<br>• 「排队中」;<br>• `${stage or 生成中} ${value}/${max}`;<br>• `完成 · 用时 ${s} 秒 · ${verdict}`;<br>• `失败：${error}`;<br>• 「已取消」;<br>• 「找不到了（ComfyUI 可能重启过）」.<br>Verdicts: 「待确认」, 「已放入素材库」, 「已丢弃」, 「已处理」 (decided elsewhere), 「图片找不到了」. | G | `part:jobs` |
| S5 | Actions: 「取消」 while queued or running; otherwise 「×」 (title and aria 「从列表里去掉」). 「清掉已结束的」 appears when any job of this machine has ended. | G | `part:jobs` |
| S6 | Jobs live in `sessionStorage cg-gen-jobs` (per tab, at most 60), with a client id per tab (`cg-gen-client`). | G | §6 |

### 1.19 Stage (T)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| T1 | Empty: a shape, 「生成的图片会先显示在这里」 and 「看过以后点「放入素材库」留下，或者「丢弃」」. | G | `part:stage` (texts per output type) |
| T2 | What it shows (`genStageState`): the waiting image the user picked; else, when nothing runs, the oldest waiting image; else the running job's live preview. | G | `part:stage` |
| T3 | Bar (when a job is active and no waiting image is shown): 「排队中…」 or the status text; `后面还有 ${n} 张`; a fill in %. | G | `part:stage` |
| T4 | Strip: a live tile (「排队中」/「生成中」 and %) plus the waiting thumbnails (title `待确认 ${i} / ${n}`). Shown with more than one waiting image, or one waiting image plus an active job. | G | `part:strip` |
| T5 | Clicking the image opens the enlarged view of the waiting list (title 「点击放大」). Alt text: the prompt, cut at 120 characters. | G | `part:stage` |
| T6 | Image source: the machine's `/api/view` right after the job, the panel's file otherwise; cached per path so it loads once. On a load error: a stored file switches to the panel copy; an unstored file of a job is marked gone; otherwise the verdict list reloads. | G | `part:stage` + `run.fileUrl` |

### 1.20 Pending verdicts and the 素材库 (U)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| U1 | `GET /api/library/pending?plugin=` after `whenLive()`. Items are keyed by their path in the outputs (`gen/new/x.png`). The list redraws only when its signature (path, mtime, size) changes. Overlapping calls coalesce (`again`). | G | `gen` |
| U2 | Job images the panel has become `seen`. Seen ones that vanished, or ones in `decided`, become verdict 「elsewhere」. | G | `gen` |
| U3 | Waiting = panel items ∪ this tab's finished `gen/new` images with no verdict, not gone and not already seen, minus those decided in this tab; oldest first. | G | `gen` |
| U4 | Verdict box: mode tag, `待确认 ${i} / ${n}` (or 「待确认」), `用时 ${s} 秒 · 点图片可以放大`, buttons 「放入素材库」 (primary), 「丢弃」, and `${n} 张全部放入素材库` (two or more). | G | `part:review` |
| U5 | Verdict: `POST /api/library/pending {plugin, names, keep}` in batches of 100. Jobs get the verdict and the kept path (`kept[name]` or `generated/<plugin>/gen/<name>`). The stage moves to the next waiting image, else back to the running job. | G | `gen` |
| U6 | Toasts: `${n 张}已丢弃`; `${n 张}已确认，图片传回面板后就出现在素材库里` (some still on their way); `${n 张}已放入素材库`. | G | `gen` |
| U7 | In the enlarged view: 「放入素材库」 (primary) and 「丢弃」 come first, the meta line says 「待确认，还没放入素材库」, and the picture leaves the view afterwards. No 「删除」 there. | G | `lib` + `gen` |
| U8 | Library events (`library {section: generated, plugin}`) and the 30 s timer mark the list dirty. | G | `gen` |

### 1.21 复用参数, 「use this picture」 and the enlarged view (V)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| V1 | Actions for a picture whose params name a known mode: 「复用参数」 (primary, or `small` on a waiting picture), 「复制提示词」 (clipboard, toast 「已复制」). | G+P | `spec.actions` (`reuse`, `copy`) |
| V2 | For every picture — this page's, the 素材库's, uploads and other plugins' pictures too: 「拿去改图」 (edit), 「按它的构图重画」 (control), 「拿去图生图」 (img2img). | G+P | `spec.actions` (`send`) |
| V3 | 「拿去…」 fetches the picture, makes it a `File`, replaces the target mode's pictures with it, switches mode, shows the page and focuses the prompt. Error: `读取图片失败（HTTP ${status}）`. | G | `gen` `send` (an upload is used by name, §5) |
| V4 | 复用参数, step 1: start from the mode's defaults with the current form on top, then take from the params: prompt, negative, steps, cfg, sampler, scheduler, slg, slgLayers, slgEnd, enhance, mp, denoise, editStrength, ctlStrength, ctlEnd, shift. | G+P | `build.fromParams` + generic rules |
| V4a | Step 2: a model equal to the deployment's file, or retired, becomes 「跟随部署设置」. LoRAs are copied. The seed is fixed (seedRandom off) and the count set to 1. | G | generic rules |
| V4b | Step 3, t2i: a known aspect whose computed size equals the stored size is kept; otherwise the size becomes custom W×H. The pictures come from `inputs`. | G | generic rules |
| V4c | Step 4: switch mode, show the page (sub-page, hash, scroll to the card), toast 「已填入这张图的参数（种子已固定，改提示词或参数再生成）」. | G | `gen` |
| V5 | Params table in the enlarged view (`genParamRows`), in this order:<br>• 方式;<br>• prompt label;<br>• 反向提示词 (if any);<br>• 尺寸 `W × H`, else 清晰度 `${mp} MP（按原图比例）`;<br>• 步数 / CFG;<br>• 种子;<br>• 采样器 `sampler / scheduler`;<br>• 模型 (three short names joined by ` · `);<br>• LoRA (`label  ×strength` per line);<br>• 重绘幅度;<br>• 参考强度 / 作用到;<br>• 改图 LoRA 强度 (only when ≠ 1);<br>• SLG 「开（层 x，作用到 y）」/「关」;<br>• 提示词增强 开/关 (not in edit).<br>Below: the thumbnails 「用到的图片」. | P+G | `build.describe` (rows); thumbnails generic |
| V6 | The mode label is the enlarged view's title and the coloured tag on 素材库 thumbnails (`libModeTag`). | G+P | `pageModeTag` from `spec.modes` |
| V7 | A picture of this plugin without params: 「不是生图页生成的（比如在 ComfyUI 里生成），没有记录参数。」 | G | generic text naming the page and `web_ui.title` |
| V8 | 「下载」 link; 「删除」 for kept pictures (confirm 「从面板上删除这张图片？删除后无法恢复。」, button 「删除」, toast 「已删除」). | G | `lib` |
| V9 | The 素材库 note names the page: 「…MOSS 生图页新生成的图片要先点「放入素材库」。」 | G | generic text (no plugin name) |

### 1.22 Persistence (W)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| W1 | `localStorage cg-gen` = `{mode, forms: {<mode>: {...}}, inputs: {<mode>: [names]}}`, saved 400 ms after a change and at once on `beforeunload`. Read with a fallback to `cg-gen:default` (from before the settings were shared). | G | `cg-page:<plugin>` + migration (§6) |
| W2 | On load, each mode = its defaults plus the saved values. LoRAs keep only `{name: string}` entries; retired model picks are reset. | G | `gen` |
| W3 | `localStorage cg-gen-machine`; `sessionStorage cg-gen-jobs` (60) and `cg-gen-client`. | G | §6 |
| W4 | 「这个方式恢复默认参数」: the mode's defaults, keeping prompt, negative and LoRAs. Toast `「${label}」的参数已恢复默认`. | G+P | `spec.reset` |

### 1.23 Recovering jobs after a reload (X)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| X1 | On WebSocket open, the open jobs of this machine are checked: queued, running, or done without images. `GET /api/queue` sorts them into running and pending. The rest fetch `GET /api/history/<id>` in parallel. | G | `run.recover` |
| X1a | From the history: images of type `output` (keeping the tab's verdict data), `text`, and the status — error with its message (else 「生成失败」), cancelled, or done. No history entry: lost (unless done). | G | `run.recover` |
| X2 | A job finished without images fetches its history once. | G | `run` |
| X3 | Waiting images survive closing the tab: they come back from the panel's pending list. | G | `gen` |

### 1.24 Errors (Y)

| ID | Today | G/P | Stage 2 |
| --- | --- | --- | --- |
| Y1 | A 401 from the proxy shows the login view; the error is 「登录已过期，请重新登录」. | G | `run` (same as `api()`) |
| Y2 | ComfyUI errors (`genComfyError`): `data.error` as text; or `error.message` plus each `node_errors` entry as `${class_type}：${details or message}` joined by 「；」; or `ComfyUI 返回 HTTP ${status}`. The proxy's 503 JSON (`not_ready` in agent.rs) shows through `data.error`. | G | `run` |
| Y3 | Every button action runs through `withBusy`, so a thrown error becomes a red toast. | G | `gen` |
| Y4 | Image load errors fall back as in S2 and T6. | G | parts |

### 1.25 What the page takes from app.js, library.js and plugins.js (Z)

| From | Used by gen.js |
| --- | --- |
| app.js | `$`, `$$`, `api`, `toast`, `withBusy`, `enhanceSelect` (themed select with `data-desc`), `memConfirm`, `showLogin`, `whenLive`, `state` (`machines`, `plugins`, `createSub`, `accounts`), `machineKey`, `machineOf`, `allMachines`, `accountTag`, `pluginById`, `legacyPlugin`, `activateTab`, `genHook` |
| library.js | `libOpenLightbox(items, i)` (PhotoSwipe view with side panel and actions), `libDelete`, `libForget`; library.js calls back `genModeLabel`, `genImageActions`, `genParamsView` |
| plugins.js | `plugDeployDialog(account, session, plugin)`, `plugRedeploy(account, session, plugin)` |
| style.css | `gen-*`, `mem-select*`, `meter`, `mon-state`, `gen-lb-*`, `gen-tag` with the per-mode colour classes `.t2i/.edit/.control/.img2img` |

### 1.26 Things in today's page that look broken

These carry over as bugs to avoid, not as parity items:

1. **Model selects mark a saved pick 「（机器上没有）」 before the lists load.** `genFillSelects` treats "lists not read yet" as an empty list (`genModelChoices` returns `[]` without `GEN.meta`). With no machine running, the mark stays. The LoRA rows check `GEN.meta` first and do not have this problem.
2. **One failed list request makes every file of that kind "missing".** `genLoadMeta` stores a failed list as `[]`, so `genMissing` reports every file of that folder and submits are refused until the next reload of the lists. Stage 2 keeps a failed list as "unknown".
3. **The custom size accepts more than it says.** 宽 and 高 advertise max 2048, but typed values up to 4096 are used (`genSnap` clamps to 4096).
4. **Variants other than standard and quality break 「跟随部署设置」.** `genProfile()` falls back to `standard` for any other variant. A new variant (the plugin README's own example) then follows files that machine does not have, and every submit is refused. The README admits it ("要到第二阶段才会跟着变").
5. **「拿去改图」 duplicates uploads.** On a 素材库 upload, it uploads the picture again as `cg_<hash>.png`, so 「上传的」 gets a second copy whenever the original had another name.
6. **A naming leftover.** `GEN.wsAcct` is declared but `GEN.wsMachine` is used. Harmless.
7. **No headless coverage of the progress flows.** The mock has no ComfyUI WebSocket, so progress, previews, cancel, interrupt and recovery after a reload are not covered by any check.

---

## 2. The `page:` schema

### 2.1 Overview

A page has:

- **modes**: tabs at the top, each with its own defaults and saved values;
- **inputs**: the form, in a basic section and an 「高级设置」 section;
- **lists**: read from the selected machine;
- **outputs**: what a job produces;
- **actions**: buttons on a picture's enlarged view;
- **progress labels**.

The smallest useful page:

```yaml
page:
  runner: comfyui
  build: build.js
  modes:
    - id: main
      label: 生成
  inputs:
    - id: prompt
      type: textarea
      label: 提示词
      prompt: true
      required: 先写提示词
  outputs:
    - id: image
      type: image
      pending: true
```

General rules:

- **Unknown keys are errors**, as everywhere in `plugin.yaml`.
- **Errors name the line.** Each error names the file, line, column and YAML path (e.g. `page.inputs[3].options[1].value`), using the stage-1 `locate()`.
- **The panel returns the page.** `GET /api/plugins` returns `page` as parsed: typed, unknown keys rejected, absent fields `null`. The browser applies the defaults below (`normalizePage()` in pagegen.js), so a page parsed by the mock works the same.
- **Ids.** Mode and output ids are `[a-z0-9][a-z0-9_-]{0,31}`. Input ids are `[A-Za-z][A-Za-z0-9_]{0,39}`; camelCase is allowed so MOSS keeps today's form keys (decision D4).
- **Texts.** Labels at most 40 characters, hints and help at most 300, notes at most 600. No control characters.

### 2.2 Top-level fields

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `runner` | `comfyui` \| `http` \| `openai-chat` | required | How the page talks to the service (§4). Stage 2 accepts only `comfyui`; the others are refused with 「第三/四阶段才支持」. |
| `layout` | `studio` \| `chat` \| `simple` | `studio` (`chat` for openai-chat) | `studio`: form left, stage and jobs right (today's page). `chat` and `simple` are reserved for stages 3 and 4. |
| `build` | path | `build.js` | The assembly script in the package. It must exist, end in `.js` and be at most 512 KB. |
| `title` | text | plugin name | Heading of the page. |
| `deploy_hint` | text | `""` | Added to 「还没有机器运行…」, e.g. 「第一次大约两三分钟」. |
| `migrate` | `moss-gen` | none | This page takes over the legacy image page's browser state and the v1 params in old pictures (§6.3). If several enabled plugins say it, the first in the panel's order takes it. |
| `paste_mode` | mode id | none | A file pasted or dropped in a mode without a file input switches to this mode first. That mode needs a file input. |
| `lists` | map name → source | `{}` | Lists read from the machine (§2.5). |
| `modes` | list | required, ≥ 1 | §2.3 |
| `inputs` | list | required | §2.4 |
| `groups` | map name → `{columns}` | `{}` | Layout of input groups (§2.6). |
| `outputs` | list | required, ≥ 1 | §2.8 |
| `actions` | list | `[]` | §2.9 |
| `progress` | `{stages: map}` | `{}` | §2.10 |
| `submit` | `{label, many}` | `{label: 生成, many: "生成 {n} 张"}` | Texts of the submit button; `{n}` is the count. |
| `reset` | `{label, keep: [input ids]}` | none (no button) | The per-mode 「恢复默认」 button in 高级设置; `keep` lists the values it leaves alone. |
| `advanced_label` | text | `高级设置` | Summary text of the advanced section. |
| `legacy` | `moss-gen` | — | Stage-1 key, still accepted. No generated page: the sub-page shows a notice to update the plugin (§7.5). It cannot be combined with other keys. |

### 2.3 Modes

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `id` | id | required | Stored in forms, jobs and params. |
| `label` | text ≤ 12 | required | Tab label; also the mode tag and the enlarged view's title. |
| `sub` | text ≤ 20 | `""` | Small line under the label. |
| `color` | `coral` \| `honey` \| `blue` \| `pink` \| `mint` \| `grape` | `honey` | Active tab and tag colour, from the panel's palette. |
| `hint` | text | `""` | Paragraph above the form. |
| `defaults` | map input id → value | `{}` | This mode's defaults; they win over the input's `default`. |
| `override` | map input id → fields | `{}` | Per-mode changes to an input. Allowed fields: `label`, `placeholder`, `help`, `required`, `slots`, `max`, `aspects`, `fit_note`. |

Example:

```yaml
  modes:
    - id: edit
      label: 一句话改图
      sub: 说要改哪里
      color: mint
      hint: 上传要改的图，用一句话说怎么改，没提到的地方尽量保持原样。
      defaults: {steps: 30, cfg: 4, sampler: euler}
      override:
        prompt: {label: 怎么改, required: 先写一句要怎么改}
        images: {max: 3, slots: [要改的图, "参考图 {n}"]}
```

Each mode keeps its own values (C2). An input appears in a mode when it is listed in its `modes`, or when it has no `modes`.

### 2.4 Inputs

Common fields:

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `id` | input id | required (optional for `note`) | Key in the form and in `form.values`. |
| `type` | see the table below | required | |
| `label` | text | id | Field label. For a toggle, the text beside the box. |
| `help` | text | `""` | Small text under the field. For select options, use the option's `help`. |
| `section` | `basic` \| `advanced` | `basic` | `advanced` goes into the 「高级设置」 details. |
| `group` | name | none | Consecutive inputs with the same group share a row or grid (§2.6). |
| `modes` | [mode ids] | all modes | Modes where the input exists. Values are kept and passed only for these. |
| `when` | map input id → value or [values] | none | Shown only while every listed input has one of the values (`{slg: true}`). Hidden inputs still pass their values. |
| `default` | value of the type | type default | Used when neither the mode's `defaults` nor the saved form have a value. |
| `required` | `true` or message | `false` | An empty value refuses the submit with this message (`true` → `请填写「${label}」`) and focuses the input. |

Types:

| Type | Value | Specific fields | Today's use |
| --- | --- | --- | --- |
| `text` | string | `placeholder`, `maxlength` (≤ 100000), `pattern` + `pattern_message`, `empty: default` (an empty value takes the default) | SLG layers |
| `textarea` | string | `placeholder`, `rows` (1–20), `maxlength`, `prompt: true` (§2.4.1) | prompt, negative |
| `number` | number | `min`, `max`, `step` (an integer step rounds the value), `display: field\|slider`, `digits` (decimals shown by a slider), `ends: [left, right]` (slider end labels) | steps, CFG, strengths, denoise |
| `toggle` | bool | none | enhance, SLG, preview |
| `select` | string | `options` (§2.5), `available`, `follow`, `names`, `retired`, `mark_default` (default true), `keep_unknown` (default true) | sampler, scheduler, models |
| `seed` | `{value, random}` | `max` (default 2⁵²), `random_label` (随机), `random_help` (每张图用新的随机种子) | seed |
| `count` | integer | `max` (1–32, default 8) | 数量; the page submits that many jobs |
| `size` | `{aspect, mp, width, height}` | `aspects` (list of `"w:h"` or `false`), `custom` (`{min, max, step}` or `false`), `megapixels` (`[{value, label}]`), `mp_label`, `fit_note`, `snap` (16), `max_side` (4096) | ratio, 清晰度, custom size |
| `images` | `[{name}]` | `accept` (`png`, `jpeg`, `webp`, `gif`), `max` (1–8), `max_mb` (1–200), `slots` (labels; `{n}` = slot number; the last one repeats), `library` (true = 「从素材库选」) | reference pictures |
| `loras` | `[{name, strength}]` | `max`, `strength` `{min, max, step, default}`, `options` (§2.5), `info` (a `models` setting id), `triggers` (§2.4.2), `empty`, `empty_none` (`{plugin}` = plugin name) | LoRA rows and chips |
| `note` | none | `text` | the two notes in 高级设置 |
| `audio` | `[{name}]` | like `images`, `accept` audio types | reserved, stage 4 (reference voices) |
| `boxes` | `[{bbox, kind, caption, text}]` | `canvas: <size input id>` | reserved, §8 |

What build.js receives for each value is described in §3.2.

Examples:

```yaml
    - {id: steps, type: number, label: 步数, group: nums, min: 1, max: 100, step: 1}

    - id: denoise
      type: number
      label: 重绘幅度
      modes: [img2img]
      display: slider
      min: 0.05
      max: 1
      step: 0.05
      digits: 2
      ends: [接近原图, 变化大]

    - {id: slg, type: toggle, label: SLG 跳层引导（细节更清楚，稍慢）, section: advanced, group: checks}

    - {id: slgLayers, type: text, label: SLG 跳过的层, section: advanced, group: slg, when: {slg: true}, maxlength: 40, empty: default}

    - {id: seed, type: seed, label: 种子, group: nums, default: {value: 0, random: true}}

    - id: size
      type: size
      label: 画面比例
      aspects: ["1:1", "4:3", "3:4", "16:9", "9:16"]
      custom: {min: 256, max: 2048, step: 16}
      mp_label: 清晰度
      megapixels:
        - {value: 1, label: 1 MP（推荐）}
        - {value: 2, label: 2 MP（最慢）}
      fit_note: 按原图的比例缩放到这个大小

    - id: images
      type: images
      label: 图片
      modes: [edit]
      accept: [png, jpeg, webp]
      max: 3
      max_mb: 40
      slots: [要改的图, "参考图 {n}"]
      library: true
      required: 先选一张图片

    - type: note
      section: advanced
      text: 采样器决定每一步怎样去掉噪点……
```

#### 2.4.1 The prompt input

One `textarea` may carry `prompt: true`. That input:

- submits the form on Ctrl+Enter;
- receives trigger chips;
- is checked first among the required inputs (D5);
- is what 「复制提示词」 copies, what the job list shows, and the alt text of pictures.

The runner also stores it as `meta.prompt` when build.js does not set one.

#### 2.4.2 LoRA rows and trigger chips

```yaml
    - id: loras
      type: loras
      label: LoRA
      max: 4
      strength: {min: -4, max: 4, step: 0.05, default: 1}
      options:
        list: loras                                     # 机器上的 loras 文件夹（lists 里的名字）
        exclude: ["${MOSS_EDIT_LORA}", "${MOSS_CTL_LORA}"]
        before_machine: {setting: extra_models, folder: loras}
      info: extra_models          # 名字、触发词：这个 models 设置里的条目
      triggers:
        into: prompt              # 触发词点一下加到哪一栏
        title: LoRA 触发词：点一下加进提示词
        show:                     # 显示时的替换（原样的词仍然是插入的内容）
          - {match: '<\|artist\|>(.*?)<\|/artist\|>', as: '画师 $1'}
      empty: 没有用 LoRA。
      empty_none: "机器上还没有 LoRA：可以在「插件」页「{plugin}」的设置里添加额外模型。"
```

### 2.5 Options, lists and dynamic sources

**Static options.** A list of plain strings, or of `{value, label, help}`:

```yaml
      options:
        - {value: er_sde, help: 细节丰富，质感好}
        - {value: euler, help: 最基础、最稳妥，画面干净}
        - beta                      # 只写值：显示的名字就是值
```

**Lists** are declared once under `page.lists`. Inputs and build.js (`ctx.lists.<name>`) both use them.

| Source | Example | Read from | When |
| --- | --- | --- | --- |
| ComfyUI model folder | `{models: loras}` | `GET <service>/api/models/<folder>` | machine selected and ready |
| ComfyUI node option | `{enum: KSampler.sampler_name}` | `GET <service>/api/object_info/<Node>` → `input.required` or `input.optional`; both `[list]` and `["COMBO", {options}]` forms | same |
| Plugin setting (`models` type) | `{setting: extra_models, folder: loras}` | the plugin's settings in `GET /api/plugins` (file names of that folder) | always |
| Service JSON (stage 4) | `{get: /voices, pick: name}` | `GET <service><path>` | reserved for `http` |

How lists are read:

- A list that cannot be read is **unknown** (`null`), not empty.
- The lists are read again:
  - on activation, when older than 60 s;
  - before a submit, when older than 15 s;
  - after an instance log line starting with 「已下载」.
- When every machine-read list fails: 「读不到机器上的模型列表」.

**Dynamic options of a select or of LoRA rows:**

```yaml
      options:
        list: unets               # page.lists 里的名字
        match: moss_image         # 只列匹配的（不区分大小写的正则）；一个都不匹配时全部列出
        exclude: [a.safetensors]  # 不列出的文件（可以写 ${NAME}）
        before_machine: {setting: extra_models, folder: loras}   # 还没读到列表时用这个
```

**Filtering static options by a list.** `available: samplers` keeps only the static options the machine has, once that list is known.

**Selects of model files** have these extra fields:

| Key | Meaning |
| --- | --- |
| `follow` | A file name, usually `${NAME}` (§2.11). It adds the first option `跟随部署设置（${short}）` (value `''`) with the description `这台机器部署时选的是「${variant_name}」`. That option resolves to the file; if the file is not in a known, non-empty list, to the first option offered (G7). |
| `names` | Map file name → `[short name, one-line description]`. Files not listed show their file name. |
| `retired` | Files that go back to 「跟随部署设置」 when found in saved forms or in params (G6). |
| `mark_default` | 「（默认）」 after the current mode's default. Default true for static options, false with `follow`. |
| `keep_unknown` | A saved value not offered stays on top: 「（之前选的）」 for static options (H5), 「（机器上没有）」 once the list is known (G5). Before the list is known, nothing is marked (fixes §1.26 item 1). |

### 2.6 Sections and groups

- **Sections.** Inputs are drawn in their order within their section; `basic` comes first, then the `advanced` details (closed on load, as today), with the `reset` button at its end.
- **Groups.** Consecutive inputs with the same `group` share a grid. `groups.<name>.columns` (1–6) sets the columns. On phones, grids wider than two columns use two (today's `.gen-nums`).
- **Toggle-only groups** are drawn as a checklist (`.gen-checks`).
- **Inputs without a group.** In `basic`, each takes a full row. In `advanced`, consecutive ones form one grid (`.gen-adv-grid`, min 200px per column).
- **Notes** span the whole grid width.

```yaml
  groups:
    nums: {columns: 4}            # 步数、CFG、数量、种子一行四个
```

### 2.7 Validation

| Rule | Where | Behaviour |
| --- | --- | --- |
| `required` | inputs | Checked at submit only, in this order: the prompt input first, then the others in spec order. The first failure is shown and its input focused. Not checked in dry runs. |
| `min`, `max`, `step` | number, count, seed, strengths | While typing: ignored if the field does not parse. On change: if it does not parse, reset to the default and write it back (K2). Clamped before build.js sees the value. |
| `maxlength`, `pattern` | text, textarea | `maxlength` is enforced by the field. `pattern` fails the submit with `pattern_message`. |
| `max`, `max_mb`, `accept` | images | Enforced when a file is added (toasts L6). |
| `custom` min/max, `max_side` | size | Snapped and clamped (J5). |
| `validate(form, ctx)` | build.js, optional | Cross-field checks. Returns `[{input, message}]`; the first one is shown like a `required` failure. |

### 2.8 Outputs

```yaml
  outputs:
    - id: image
      type: image                # image | audio | video | text
      label: 图片
      pending: true              # 文件放在输出的 gen/new/ 下，等「放入素材库」或「丢弃」
    - id: enhanced
      type: text
      label: 增强后的提示词
```

- **File outputs** (`image`, `audio`, `video`). With `pending: true`, the runner gives build.js a save prefix under `gen/new/`, and new files wait for the user's verdict (§4.2.7). With `pending: false`, the prefix is under `gen/`, files go straight into the 素材库, and the stage shows the result without verdict buttons.
- **Text outputs** show under the stage with their label (E4). For ComfyUI, build.js says which node produces each text output (`outputs: {enhanced: "<node id>"}`). With exactly one text output declared, any node's text goes there.

### 2.9 Actions on outputs

Actions are buttons in the enlarged view. They show for this page's pictures and, where they apply, for 素材库 pictures.

| `do` | Fields | Applies to | Effect |
| --- | --- | --- | --- |
| `reuse` | `label` | pictures whose params belong to this page (§3.4) | Fill the form from the params (V4) |
| `copy` | `label` | same | Copy the params' prompt |
| `send` | `label`, `mode`, `input` | any 素材库 item whose kind the target input accepts | Put the item into that input of that mode (replacing what is there), switch mode, show the page, focus the prompt (V3) |

```yaml
  actions:
    - {do: reuse, label: 复用参数}
    - {do: copy, label: 复制提示词}
    - {do: send, label: 拿去改图, mode: edit, input: images}
```

### 2.10 Progress

```yaml
  progress:
    stages:                      # 正在运行的节点类型 -> 进度里显示的步骤
      KSampler: 采样
      VAEDecode: 解码图片
```

The runner labels each node of a job in this order:

1. the label build.js returned for that node id;
2. `stages[class_type]`;
3. the class type itself.

What the progress shows is generic:

- job status (queued, running, done, error, cancelled, lost);
- the current step label and `value/max`;
- percentage meters in the stage bar, the job row and the strip's live tile;
- `后面还有 ${n} 张`;
- `ComfyUI 队列里还有 ${n} 个`;
- live previews.

### 2.11 `${NAME}` references

`follow` and `exclude` may name deployment variables as `${NAME}`, the same syntax `plugin.yaml` uses for paths.

- **Resolution.** They are resolved in the browser with the selected machine's deployed env (§3.2 `ctx.machine.env`): `machine.env` plus the deployed variant's `env`, as deployed.
- **Unresolved names.** With no machine selected, a `follow` option shows 「跟随部署设置」 without a file name, and `exclude` entries are dropped.
- **Save check.** Every `NAME` must be set in `machine.env` or in every variant's `env`.

### 2.12 Checks on install and on save

These are added to the stage-1 checks (plugin-framework.md §3.2). Like those, they refuse the save or the install, with Chinese messages naming the line (decision D2).

- **Ids.** Unique within modes, inputs (notes excepted), outputs; formats as in §2.1.
- **Types.** Types and keys are known; keys belong to the input's type (the stage-1 pattern: one all-optional struct plus per-type allowed keys, so messages read like 「options 只用于 select 类型」).
- **References.**
  - `modes[].defaults` and `override` keys name inputs of that mode, with values of the right type.
  - Override fields are allowed for that type.
  - `when` keys name inputs.
  - Static `default` and `defaults` values of a select are among its options.
  - `options.list`, `available` and `loras.options.list` name declared lists.
  - `info` and `before_machine.setting` name a `models` setting; `folder` is one of its folders.
  - `triggers.into` names a textarea.
  - `actions[].mode` exists and its `input` is a file input of that mode.
  - `paste_mode` has a file input.
  - `reset.keep` names inputs.
  - At most one input has `prompt: true`.
- **Sources.** `{models: f}` is a plain folder name; `{enum: Node.input}` has that form.
- **Patterns.** `match` and `triggers.show[].match` compile with the `regex` crate. Patterns it cannot parse (look-around, back-references) are refused with 「请用简单一点的写法」.
- **Ranges.** `min ≤ max`; `step > 0`; aspects match `^\d+:\d+$`; megapixels between 0.1 and 16; `images.max` 1–8; `max_mb` 1–200; `count.max` 1–32.
- **Colours** are from the palette.
- **`${NAME}`** as in §2.11.
- **The build file** exists, ends in `.js` and is at most 512 KB. This check runs where the package files are known: install, startup load, and saving `plugin.yaml` in the editor.
- **`runner`** is `comfyui` in stage 2.

JavaScript syntax and runtime errors in build.js cannot be checked on the server. They show on the page and in the editor with their line (§3.5, §3.9).

### 2.13 Compatibility with stage 1

- `page: {legacy: moss-gen}` stays valid (§2.2): no generated page, and a notice to update (§7.5).
- A plugin installed in stage 1 with any other `page:` content is checked by these rules after the upgrade. If it fails, it shows problems and cannot be deployed until fixed (risk listed in §11.3).
- `api:` is still kept as written until stage 3.

---

## 3. The build.js contract

### 3.1 The file

build.js is a classic script, not a module: no `import` or `export`. It declares top-level functions; the sandbox calls them by name.

```js
// MOSS 生图：把表单变成 ComfyUI 的工作流（API 格式）。
// 在面板的隔离环境里运行：不能联网，拿不到页面和登录状态。
function build(form, ctx) {
  const g = cg.graph();
  // …
  return { prompt: g.prompt, meta: { v: 1, mode: form.mode } };
}
```

| Function | Required | Called |
| --- | --- | --- |
| `build(form, ctx)` | yes | at submit (once per job), in dry runs for hints (§3.8), in the editor's test-run |
| `validate(form, ctx)` | no | at submit, after the `required` checks |
| `fromParams(params, ctx)` | no | 复用参数 (§3.4) |
| `describe(params, ctx)` | no | the params table in the enlarged view (§3.4) |
| `parse(response, ctx)` | `http` runner only | stage 4 (§4.3) |

Rules for authors:

- **Pure functions.** No state between calls; the Worker may be restarted at any time.
- **Top-level code** only declares constants and functions.
- **Plain data.** Return JSON-compatible data only.

### 3.2 What build receives

`form`:

```js
{
  mode: 't2i',
  values: {                       // only the inputs of this mode; resolved and clamped
    prompt: '雨夜的东京街头…',
    negative: 'nsfw, worst quality, …',
    size: { aspect: '3:4', mp: 1, width: 880, height: 1184 },  // width/height: the computed output size
    steps: 25, cfg: 2.5,
    count: 2,                     // informational; the page calls build once per job
    seed: 123456789,              // this job's seed (random already drawn; fixed: seed + index)
    loras: [{ name: 'style21-lokr-f8-step18500-comfy.safetensors', strength: 0.9 }],
    sampler: 'er_sde', scheduler: 'simple',
    unet: 'moss_image_sft_bf16.safetensors',   // 「跟随部署设置」 already resolved to a file
    clip: '…', vae: '…',
    slg: false, slgLayers: '22', slgEnd: 0.5, enhance: true, preview: true,
    images: ['cg_3f2a9c01d4e5b6a7.png'],       // names on the service (uploaded first); edit/control/img2img
  },
}
```

How each value is resolved:

| Input type | Value given to build |
| --- | --- |
| number | clamped; rounded when `step` is an integer; invalid → default |
| text with `empty: default` | trimmed; empty → default |
| select with `follow` | `''` resolved (G7) |
| select whose value is unknown | kept (build may flag it missing) |
| seed | the number for this job |
| loras | entries without a name dropped; strengths clamped |
| images | the names on the service |
| size | width/height computed (J5); custom sizes snapped |

`ctx`:

| Field | Example | Notes |
| --- | --- | --- |
| `plugin` | `'moss-image'` | |
| `page` | the normalized page spec | read-only; for labels in `describe`, `cg.label` |
| `machine.label` | `'GPU L4'` | |
| `machine.vram_gb` | `22.5` or `null` | |
| `machine.variant`, `machine.variant_name` | `'quality'`, `'高画质'` | the deployed variant |
| `machine.env` | `{COMFY_DIR, MOSS_DIT, MOSS_TE, MOSS_VAE, MOSS_EDIT_LORA, …}` | `machine.env` plus the variant's `env`, as deployed. No `CG_*`, tokens or settings (§3.7). |
| `lists` | `{loras: [...], unets: [...], samplers: [...], moge: null}` | `page.lists`; `null` = could not be read |
| `settings` | `{extra_models: [{id, name, filename, folder, trained_words, …}]}` | the plugin's settings without the `secret` ones |
| `job.index`, `job.count` | `0`, `2` | |
| `job.prefix` | `'gen/new/t2i_20261212-153000-k3f'` | save prefix for the files; under `gen/new/` when the output is `pending` |
| `job.stamp` | `'20261212-153000-k3f'` | the unique part |
| `dry` | `false` | `true` in dry runs: pictures not yet uploaded appear as `'(待上传 1)'`; only `missing` is used |

### 3.3 What build returns

ComfyUI runner:

```js
{
  prompt: { "1": { class_type: 'CLIPLoader', inputs: { … } }, … },  // required (except dry runs): the API prompt
  labels: { "17": '采样' },        // optional: progress labels by node id (before progress.stages)
  meta: { v: 1, mode: 't2i', prompt: '…', … },  // optional: stored as the PNG's colab_grabber (≤ 64 KB as JSON)
  missing: ['moss_image_edit_lora_rank_64_bf16.safetensors'],  // optional: files the machine lacks → refused
  missing_note: '这个方式要用的模型还在机器上后台下载…',          // optional: text instead of 机器上没有这些模型：…
  outputs: { enhanced: "12" },     // optional: text output id → node id
  preview: true,                   // optional: live previews (latent2rgb); default true
}
```

What the runner adds to `meta` before it is stored:

- `plugin` (the plugin id) and `mode`, unless build set them;
- `prompt`, taken from the prompt input when absent.

Without `meta`, it stores `{plugin, mode, prompt, form: values}`, so 复用参数 and the params table work without plugin code (decision D5).

`http` runner (stage 4): `{request: {method, path, json | form, headers}, meta, missing}`; `parse()` maps the reply (§4.3).

`openai-chat` runner (stage 3): `build` optional; when present, it returns the request body (`model`, `messages`, sampling options) (§4.4).

### 3.4 Optional functions

| Function | Takes | Returns |
| --- | --- | --- |
| `validate(form, ctx)` | as `build` | `[{input, message}]`, empty when fine |
| `fromParams(params, ctx)` | the picture's params (any version) | `{mode, values}` in form-state shape (seed as `{value, random}`, images as `[{name}]`, size as `{aspect, mp, width, height}`), or `null` when it does not recognise them |
| `describe(params, ctx)` | the picture's params | `[[label, text], …]` rows for the enlarged view |

Generic rules around them:

- **Ownership.** Params belong to the plugin in `params.plugin`. Without that key: to the item's plugin folder (`generated/<plugin>/…`). For v1 params with neither (uploads): to the page with `migrate: moss-gen` (decision D8).
- **复用参数**, in order:
  1. `fromParams` when build.js has it, else `params.form`; neither → no 「复用参数」 button.
  2. Merge over the current form of that mode, on top of the mode's defaults (V4).
  3. Selects with `follow`: a value equal to the followed file, or retired, becomes `''`.
  4. Seed: `{value, random: false}`. Count: 1.
  5. Size: a known aspect with the same computed size is kept, else custom (V4b); with no aspect, only `mp` is taken.
  6. Images: cut to the mode's `max`.
- **Params table.** `describe` when present. Otherwise generic: one row per input of the mode in spec order, with its label and a formatted value — toggles 开/关, selects their option label, size `W × H` or `${mp} MP（按原图比例）`, LoRA lines. File inputs show thumbnails under 「用到的图片」 in both cases.

### 3.5 Errors

- **User errors.** `throw cg.error('先写提示词', 'prompt')`. The message is shown like a `required` failure: toast and hint line, with the input focused. Dry runs ignore them.
- **Bugs.** Any other exception is shown as `「${plugin name}」的 build.js 出错（第 ${line} 行）：${name}: ${message}`, as a toast at submit and in the hint line during dry runs. The editor's test-run jumps to that line. The line comes from the stack frame of `build.js` (§3.7.5).
- **Syntax errors at load.** The page draws its form (from the spec) and shows the note `「${name}」的 build.js 第 ${line} 行有错误：${message}。在「插件」页「编辑」里改好后刷新。` with a button 「编辑」, which opens `plugEditor` on that file and line. Submit stays disabled.
- **Bad results** are reported as bugs:
  - a missing `prompt`;
  - a result too large;
  - non-JSON data;
  - `meta` over 64 KB;
  - a `labels` or `outputs` value that is not a node id.

### 3.6 Helpers in the sandbox (`cg`)

| Helper | Does |
| --- | --- |
| `cg.error(message, input?)` | A user error (§3.5) |
| `cg.graph()` | `{add(type, inputs) → id, out(id, slot = 0) → [id, slot], prompt}`: node ids are `"1"`, `"2"`, … in order (today's `add`/`out` in `genGraph`) |
| `cg.clamp(v, lo, hi, dflt)` | today's `genClamp` |
| `cg.missing(list, file)` | `true` only when the list is known and lacks the file |
| `cg.label(ctx, inputId, value)` | display name of a value from that input's `names` or options |
| `cg.basename(path)` | last path part |

### 3.7 The sandbox (build box)

#### 3.7.1 What the panel sends today

`src/web.rs` and the whole `src/` tree, checked on 2026-12-12:

- **No security headers.** The panel sends no `Content-Security-Policy`, no `X-Frame-Options`, no `Referrer-Policy`.
- **Cache headers only.** `/` is served with `Cache-Control: no-cache`; scripts and the style sheet with their cache headers only.
- **One exception.** Only `GET /api/library/file` adds `X-Content-Type-Options: nosniff` (`src/library.rs`).

Consequences for the design:

- **The page can compile code.** `new Function` and `eval` work in the panel page. The editor relies on that today: `edCheckJs` in plugins.js compiles `.js` files with `new Function` (without calling them) and bisects lines to place a syntax error. Nothing stops build.js from being run in the page itself if someone wrote the code that way. The design therefore never evaluates plugin code in the panel's window.
- **A future CSP would break the old check silently.** A panel CSP without `'unsafe-eval'` would make `edCheckJs` return "no problem" (it treats `EvalError` as "cannot check"). Stage 2 moves syntax checking into the sandbox.
- **No inherited CSP.** A `srcdoc`, `about:blank` or `blob:` frame would inherit the parent's CSP: today none, later perhaps a strict one that forbids the inline runner and `eval`. So the sandbox document is served from its own URL with its own CSP header, and never inherits.
- **The theme script.** `index.html` has an inline script in `<head>` (the theme). A future panel CSP needs a hash for it; that is not part of stage 2.

#### 3.7.2 Design

1. **The frame.** The page creates one hidden frame for the whole panel, on first need:

   ```html
   <iframe sandbox="allow-scripts" src="/buildbox.html?v=<ASSET_VERSION>" referrerpolicy="no-referrer" hidden></iframe>
   ```

   Without `allow-same-origin`, the frame has an opaque origin. It cannot read the panel's DOM, storage or cookies, and its requests would be cross-site, so the `SameSite=Strict` login cookie (`auth.rs`) would not be sent. Without `allow-popups`, `allow-forms`, `allow-top-navigation` and `allow-modals`, it cannot open windows, submit forms, move the panel or show dialogs.
2. **Its headers.** The panel serves `/buildbox.html` without login (it holds no data), with:

   ```
   Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:;
     worker-src blob:; child-src blob:; connect-src 'none'; img-src 'none'; style-src 'none';
     font-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none';
     base-uri 'none'; frame-ancestors 'self'
   Referrer-Policy: no-referrer
   X-Content-Type-Options: nosniff
   Cache-Control: (versioned like the scripts)
   ```

   - The `sandbox` directive keeps the document sandboxed even when opened directly in a tab.
   - `default-src 'none'` and `connect-src 'none'` block `fetch`, XHR, WebSocket, EventSource, images, fonts and media.
   - `'unsafe-inline'` covers the frame's own runner script. The document contains no other HTML, and `blob:` scripts can only be made by code already running in the frame.
3. **The Worker.** The frame never runs plugin code itself. For each loaded build.js it starts a dedicated Worker from a `blob:` script = the prelude (`static/buildbox-prelude.js`, K lines) + the build.js text + `//# sourceURL=build.js`. Under CSP Level 3 a `blob:` worker takes its creator's policy; T0 verifies that, and the deleted globals cover a browser that does not. The prelude:
   - runs inside one function and sets only `self.cg`, so names in build.js cannot clash with it;
   - keeps private references to what it needs;
   - deletes `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `Worker`, `SharedWorker`, `BroadcastChannel`, `indexedDB` and `caches` from the global object (defence in depth behind the CSP);
   - defines `cg`;
   - installs the message loop.

   A Worker cannot navigate, open windows or touch any DOM. A runaway call is stopped with `worker.terminate()`.
4. **Fallback** (decision D1). If the spike (§11, T0) finds a target browser that cannot start a `blob:` Worker in an opaque-origin frame, the frame runs build.js itself. Then:
   - the CSP still blocks the network;
   - a parent watchdog removes the frame on any second `load` event, which catches self-navigation;
   - the time limit cannot be enforced: a runaway loop may freeze the tab.

   The editor's test-run says which mode is in use.

#### 3.7.3 Messages

The parent posts with target origin `'*'`, since an opaque origin cannot be named, and accepts only messages whose `event.source` is that frame's `contentWindow`. The frame accepts only messages from `window.parent`.

| Direction | Message |
| --- | --- |
| frame → parent | `{t: 'ready', worker: true \| false}` once |
| parent → frame | `{t: 'load', key, prelude, source}`. `key` = `<plugin>@<package sig>`, or `<plugin>@test-<n>` in the editor. |
| frame → parent | `{t: 'loaded', key, ok: true, fns: ['build', 'describe', …]}` or `{t: 'loaded', key, ok: false, error: {message, line, column}}` |
| parent → frame | `{t: 'call', id, key, fn, args, ms}` |
| frame → parent | `{t: 'result', id, ok: true, value}` or `{t: 'result', id, ok: false, error: {kind, message, input, line, column}}`. `kind` is one of `user`, `error`, `timeout`, `missing` (no such function), `size`, `crash`. |
| parent → frame | `{t: 'drop', key}` (frees a Worker) |

#### 3.7.4 Limits

| What | Limit |
| --- | --- |
| build.js source | 512 KB (also checked on save, §2.12) |
| arguments of a call | 4 MB as JSON, checked in the parent |
| result | 4 MB as JSON, checked in the Worker; `meta` 64 KB, checked by the runner |
| time per call | 2 s, then terminate the Worker and answer `timeout`; the next call starts a new one |
| time to load | 5 s |
| queue | one call at a time per key, at most 20 waiting; dry runs coalesce to the latest |

#### 3.7.5 Line numbers

- **Syntax errors.** The Worker's script fails to parse and fires an `error` event (`ErrorEvent` with `lineno`, `colno`) on the Worker object. The frame subtracts the prelude's K lines.
- **Runtime errors.** The prelude catches the exception, finds the first stack frame in `build.js` (`build.js:LINE:COL` in Chrome, Edge, Firefox and Safari thanks to `sourceURL`), and subtracts K.
- **Load-time errors** (top-level code that throws) arrive like syntax errors.
- **Verification.** The spike checks all of this in headless Edge (§10.3, `cdp_sandbox.mjs`).

#### 3.7.6 Threats and what stops them

| Threat | Stopped by |
| --- | --- |
| Reading the login cookie | HttpOnly cookie; opaque origin (`document.cookie` throws); no network |
| Calling the panel's API as the user | Opaque origin → cross-site → the `SameSite=Strict` cookie is not sent; `connect-src 'none'`; network globals deleted in the Worker |
| Sending prompts or settings to the internet | `default-src 'none'`; no popups, forms or top navigation; a Worker cannot navigate; frame `load` watchdog |
| Reading or changing the panel page | Opaque origin; cross-origin frame |
| Injecting HTML into the page | Every value from build.js is rendered with `textContent`. The API prompt is only ever posted to the plugin's own `/p/…/api/prompt`. `http` paths are confined to the plugin's prefix (§4.3). |
| Runaway code | Worker terminated after 2 s |
| Memory blow-up | Can crash the frame's process; the panel recreates the frame. Where the browser keeps sandboxed frames in the page's process, the tab may crash (residual). |
| Forged messages from other windows | `event.source` checks on both sides |
| Secrets | `ctx` never carries tokens or `secret` settings; `machine.env` excludes `CG_*` (§3.2) |

### 3.8 When build runs

| When | Function | Notes |
| --- | --- | --- |
| Submit | `validate`, then `build` per job | after `required` checks, fresh lists and uploads |
| Dry run | `build` with `ctx.dry` | 300 ms after a change, a list update or a machine change, while the page is shown, ready and its lists are known. Only `missing` and `missing_note` are used: the hint line (M5). User errors are ignored; bugs show in the hint line. |
| 复用参数 | `fromParams` | |
| Enlarged view | `describe` | asynchronous: the side panel shows 「读取参数…」 until it answers |
| Editor | `build` (test-run), and load-only syntax checks | §3.9 |

### 3.9 Test-running build.js in the editor

`plugEditor` (plugins.js) gains two things:

- **Syntax check on save.** For `.js` files, the check uses the build box: load-only, exact line and column. The old `edCheckJs` bisection remains a fallback when the sandbox is unavailable.
- **「试运行」.** Shown when the open file is the plugin's `page.build`. It runs the editor's **unsaved** text, and opens a dialog with:
  - a mode picker and a JSON field holding `form.values`, filled from the generated page's current form for that mode (or the defaults);
  - the machine facts and lists of the page's selected machine, or empty lists with the note 「没有选机器：机器上的列表是空的，缺少的文件会被列出来」;
  - buttons 「运行 build」, 「运行 describe」 (on the params of the last run), 「运行 fromParams」.
- **Results.** Shown as sections: 「工作流」 (the API prompt, pretty-printed and folded per node with its class type), 「进度标签」, 「PNG 里记下的参数」, 「缺少的文件」, plus the time taken and the sandbox mode (Worker / frame). An error shows its kind and message and a button 「跳到第 N 行」 that calls the editor's `jump(line, column)`.

---

## 4. Runners

### 4.1 Interface

A runner is created per generated page. `page.base()` is `/p/<account>/<session>/<plugin>` of the selected machine.

```js
// static/runners.js
PageRunners.comfyui = (page) => ({
  lists(spec)            → Promise<{[name]: string[] | null}>,  // page.lists sources it supports
  connect(), close(),                                            // progress channel; reconnects by itself
  prepareFile(item)      → Promise<string>,  // a file input item → the name the service knows
  submit(built, job)     → Promise<{id, number}>,               // one build result
  cancel(job)            → Promise<void>,
  recover(jobs)          → Promise<void>,    // after (re)connecting: what became of open jobs
  fileUrl(file)          → string,           // where an output can be seen before the panel has it
});
```

The runner reports back through the page:

- `page.jobChanged(job, full)`;
- `page.preview(jobId, blobUrl)`;
- `page.queue(n)`;
- `page.jobFinished(job)`.

### 4.2 The `comfyui` runner

This is generic for every ComfyUI-based plugin. Nothing in it knows MOSS.

#### 4.2.1 Requests

| Purpose | Request through `page.base()` |
| --- | --- |
| folder list | `GET /api/models/<folder>` |
| node options | `GET /api/object_info/<Node>` |
| upload | `POST /api/upload/image` (multipart `image`, `type=input`, `overwrite=false`, `subfolder` when the name has one) |
| submit | `POST /api/prompt` `{prompt, client_id, extra_data: {extra_pnginfo: {colab_grabber: meta}, preview_method}}` |
| queue | `GET /api/queue`; `POST /api/queue {delete: [id]}` |
| interrupt | `POST /api/interrupt {prompt_id}` |
| history | `GET /api/history/<id>` |
| view | `/api/view?filename&subfolder&type` |
| progress | WebSocket `/ws?clientId=<client id>` |

Errors are formatted as in Y2; a 401 shows the login view (Y1).

#### 4.2.2 Files going in

`prepareFile(item)`:

- **A new local file**: upload with today's content name `cg_<sha256 prefix>.<ext>` (L8).
- **A 素材库 upload** (`uploads/<rel>`): the machine's `uploads` sync holds it as `<rel>`. The runner checks `GET /api/view?type=input&filename=…&subfolder=…`, and uploads the bytes from `/api/library/file` only if the machine does not have it yet. No duplicate copies (fixes §1.26 item 5).
- **Any other 素材库 item** (a generated picture): fetch it, then upload it like a new file.

#### 4.2.3 Submit

The page calls build once per job with that job's seed and `ctx.job.prefix`. The runner:

1. adds `plugin`, `mode` and `prompt` to `meta`;
2. posts the prompt;
3. records the job `{id, number, machine, mode, meta, labels, status: 'queued', files: [], texts: {}, at}`;
4. applies an early `execution_start` (N7).

Labels come from build first, then `progress.stages`, then the class type (§2.10).

#### 4.2.4 WebSocket

As in Q1–Q12:

- **Connection.** Backoff from 1 s up to 30 s, while the 创作 tab is visible or jobs are pending, and the service is ready.
- **Status messages.** `status` → queue count; `execution_start`, `executing`, `progress`, `executed`, `execution_success`, `execution_error`, `execution_interrupted` → job state.
- **Unknown types** are ignored. Newer ComfyUI versions also send `progress_state` and `execution_cached`.
- **Previews.** Binary frames of type 1 (format 2 = PNG, otherwise JPEG) become previews of the running job.

#### 4.2.5 Outputs

- **Files.** `executed.output.images` entries (and `audio` or `gifs` for later types) of type `output` become `job.files` (`{kind, filename, subfolder, type}`), without duplicates.
- **Text.** `output.text` (e.g. `PreviewAny`) becomes `job.texts[<output id>]`: the id build mapped to that node, or the only text output declared.
- **After a reload.** `/history` brings back the same data.

#### 4.2.6 Cancel

R1: interrupt when running; delete from the queue and mark cancelled locally when queued.

#### 4.2.7 The pending verdict flow (generic by path)

1. Files saved under `gen/new/` in the plugin's `outputs` sync reach the panel as `generated/<plugin>/gen/new/<name>` (plugin-framework.md §10.4).
2. The page lists them with `GET /api/library/pending?plugin=` and decides with `POST /api/library/pending {plugin, names, keep}`, as in U1–U8.
3. Until the panel has a file, the stage shows it from `fileUrl()` (`/api/view`).
4. A verdict given before arrival is carried out on arrival (`output_arrived`).

#### 4.2.8 Recovery after a reload

As in X1–X3: `recover()` runs on every WebSocket open, and for jobs finished without files. A job in neither the queue nor the history becomes `lost`, unless it is done.

#### 4.2.9 Client id

One per browser tab, shared by every page: `sessionStorage cg-page-client` (§6). ComfyUI sends a prompt's messages to the client id that submitted it, so tabs do not see each other's progress.

### 4.3 The `http` runner (stage 4)

Reserved; only the interface is fixed now, so the speech plugin slots in.

- **Request.** `build` returns `{request: {method, path, json | form, headers}}`.
  - `path` is resolved with `new URL(page.base() + path, location.origin)`. The runner refuses it unless the result is same-origin and its pathname starts with `page.base() + '/'`. This stops build.js from steering the logged-in page to other panel addresses.
  - `form` may reference file inputs (`{voice: {input: 'voice'}}`); the runner attaches the bytes as multipart.
- **Reply.** `parse(response, ctx)` receives `{status, headers, json | text}` and returns either:
  - `{done: true, files: [{kind, file}], texts: {id: text}}`, where `file` is a path in the plugin's `outputs` sync (`gen/new/x.wav` → pending verdict, as for ComfyUI); or
  - `{done: false, poll: {method, path, after_ms}, progress: {label, value, max}}`.
- **Long jobs.** The proxy waits at most 55 s for a response head (agent.rs `HEAD_TIMEOUT`), so long work must use the polling form.
- **Before the panel has a file**, the stage shows it through `page.http.view` (e.g. `/files/{file}` on the service).
- **Lists** may read service JSON (`{get: /voices, pick: name}`).

### 4.4 The `openai-chat` runner (stage 3)

Reserved; stage 3 designs the page.

- **Layout.** `layout: chat` replaces the studio layout: a conversation view, a system-prompt field, image attachments (the file input part), thinking shown folded, export.
- **Requests.** The runner posts `/v1/chat/completions` with `stream: true` to the plugin's service and reads the SSE stream through `fetch`. `build`, if present, shapes the request body.
- **Reused parts:**
  - the machine bar;
  - the `files` input, for attachments from the 素材库;
  - `text-out`;
  - library `send` actions (「拿去对话」);
  - the sandbox.
- **Prompt expansion for image pages** (§8) runs through this runner as a pre-step.

---

## 5. The shared components

All parts live in `static/components.js`. Each takes the normalized input spec (with the mode's override applied) and the page object, and returns `{el, read(), write(value), refresh(), focus()}`.

- **Built in code.** Parts build their DOM in JS and never use `innerHTML` with spec or build.js text.
- **Classes, not ids.** Several pages can exist at once, so parts identify elements with classes and `data-plugin`, `data-input` and `data-act` attributes. The checks use these attributes (§10.2).

| Part | Behaviour (inventory IDs) | Reuses (CSS / app.js) |
| --- | --- | --- |
| `machine-bar` | picker, state chip, queue text, open-UI button, note and deploy button (B1–B14) | `.card-head`, `.inline-select.gen-machine`, `.mon-state`, `.gen-note`; `enhanceSelect`, `machineKey`, `accountTag`, `allMachines`, `machineOf`, `pluginById`, `plugDeployDialog`, `plugRedeploy`, `activateTab` |
| `modes` | tab bar with label, sub-line, colour, ARIA (C1–C2) | `.gen-modes`, `.gen-mode-name`; colour classes `.c-<colour>` replace `[data-mode="t2i"]` |
| `textarea` | prompt behaviour (D1–D3, F6), placeholder/label per mode, chips area | `.gen-form textarea`, `.gen-triggers`, `.gen-chips`, `.gen-chip` |
| `text` | maxlength, pattern, `empty: default` | form inputs |
| `number` | field or slider with output and end labels; parse/clamp rules (K2, K5) | `.gen-range`, `.gen-range-ends` |
| `toggle` | checkbox; checklists for toggle-only groups | `.gen-checks`, `label.inline` |
| `select` | static or dynamic options, descriptions, `（默认）`, `（之前选的）`, `（机器上没有）`, `follow`, `retired`, `match`, `available` (G1–G7, H1–H5) | `enhanceSelect` (`data-desc`), `.mem-select*` |
| `seed` | number plus 「随机」 (K1, K3) | `.gen-seed`, `.gen-seed-head` |
| `count` | number 1…max; drives the button text (K4) | `.gen-nums` |
| `size` | chips with ratio icons, custom W×H, MP select, output line, `fit_note`; computes width/height (J1–J5); normalizes reused sizes (V4b) | `.gen-ratios`, `.gen-ratio`, `.gen-size-row`, `.gen-size-line`, `.gen-mp` |
| `files` | thumbnails, slot tags, replace/remove, drop zone, file picker, paste and drop targets, type/size toasts, object-URL hygiene, thumbnails after reload; **new**: 「从素材库选」 opens a picker of `GET /api/library?section=uploads&kind=<kind>` (a grid of thumbnails, 加载更多) and adds the picked item by its library path (L1–L11) | `.gen-inputs`, `.gen-input*`, `.gen-drop*`, `.lib-grid`, `.lib-item` in the picker dialog; `openModal` |
| `loras` | rows, strength, add/remove, labels from settings info, missing marks, empty texts, trigger chips with display rules (F1–F6) | `.gen-loras`, `.gen-lora*`; `enhanceSelect` |
| `note` | paragraph across the grid | `.gen-adv-note` |
| `stage` | empty state, waiting image or live preview, bar, click to enlarge, error fallbacks (T1–T6); kinds image/audio (`<audio>`)/video | `.gen-stage*`, `.meter` |
| `strip` | live tile and waiting thumbnails (T4) | `.gen-strip*` |
| `review` | verdict box (U4) | `.gen-review*` |
| `text-out` | labelled text panel per text output (E4) | `.gen-enhanced` |
| `jobs` | the 「本次任务」 list (S1–S5) | `.gen-jobs*`, `.gen-job*`, `.gen-tag`; `withBusy` |
| `submit` | button and hint line (N1, N4, M5) | `.gen-submit`, `.gen-hint` |
| `advanced` | the 「高级设置」 details and the reset button (W4) | `.gen-adv*` |
| `view-actions` | buttons for the enlarged view from `spec.actions` and the verdict (U7, V1–V3) | `libOpenLightbox` `ctx.button` / `ctx.link` |
| `params-view` | `describe` rows or the generic table, plus input thumbnails (V5) | `.gen-lb-params`, `.gen-lb-inputs` |

CSS changes:

- **Additions** go in one new section at the end of `style.css`: the colour classes `.c-coral` … `.c-grape` for `.gen-modes button.active` and `.gen-tag`; the picker dialog; the editor test-run dialog.
- **Rules that target ids** become classes: `.gen-form #gen-prompt` and `.gen-review-actions #btn-gen-keep-all`.
- **The per-mode colour classes** `.t2i`, `.edit`, `.control`, `.img2img` are removed together with gen.js.

---

## 6. State and migration

### 6.1 Keys

| Key | Storage | Shape |
| --- | --- | --- |
| `cg-page:<plugin>` | localStorage | `{v: 1, mode, forms: {<mode>: {<input id>: value}}}`, saved 400 ms after a change and at once on `beforeunload` |
| `cg-page:<plugin>:machine` | localStorage | `"<account>/<session>"` |
| `cg-page:<plugin>:jobs` | sessionStorage | `[Job]`, newest first, at most 60 |
| `cg-page-client` | sessionStorage | the ComfyUI client id of this tab |
| `cg-library`, `cg-theme`, `colab-create-sub` | unchanged | |

File inputs are stored as `[{name}]`; files not yet uploaded are not stored (as today). Unknown keys in a stored form are kept, so an input removed and added back keeps its value.

```js
// Job
{ id, machine, mode, number, at, started, ended,
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled' | 'lost',
  stage, value, max, error,
  meta,                      // what went into the PNG
  labels,                    // node id → progress text
  files: [{ kind: 'image', filename, subfolder, type, verdict, kept, seen, gone }],
  texts: { enhanced: '…' } }
```

### 6.2 Load rules

For each mode, the value of an input is the first one found:

1. the saved value;
2. the mode's `defaults`;
3. the input's `default`;
4. the type's default.

Then:

- retired select values become `''`;
- LoRA entries without a string `name` are dropped;
- numbers that do not parse take the default;
- an `mp` that is not one of the offered megapixels takes the default.

The last rule changes today's behaviour slightly: today such a value is kept but not shown (decision D16).

### 6.3 Migration of the `cg-gen*` keys

The migration runs when a page with `migrate: moss-gen` initializes, separately for each storage:

- the localStorage part runs when `cg-page:<id>` is absent;
- the sessionStorage part runs when `cg-page:<id>:jobs` is absent.

| Old | New |
| --- | --- |
| `cg-gen`, else `cg-gen:default` → `mode` | `mode`, if the mode exists |
| `forms[m]`: every key that is an input id of mode m | copied as is (the MOSS ids are today's keys) |
| `forms[m].aspect`, `mp`, `width`, `height` | `forms[m].size = {aspect, mp, width, height}` |
| `forms[m].seed`, `seedRandom` | `forms[m].seed = {value: seed, random: seedRandom}` |
| `inputs[m]` (names) | `forms[m].images = [{name}]`, cut to the mode's `max` |
| `cg-gen-machine` | `cg-page:<id>:machine` |
| `cg-gen-jobs` | `cg-page:<id>:jobs`, each job: `params → meta`, `mode = params.mode`, `images → files` (kind image; verdict, kept, seen and gone kept), `text → texts[<the page's first text output>]`; other fields copied |
| `cg-gen-client` | `cg-page-client`, if absent |

- **Old keys stay untouched** for one release, so going back to the stage-1 build loses nothing (decision D10). A later release deletes them.
- **Jobs survive the upgrade.** The panel reloads open tabs on a new version (`reloadForNewVersion`), and sessionStorage survives that reload, so jobs running during the upgrade are recovered by the new page with the same client id.
- **Old pictures stay reusable.** v1 params in old PNGs belong to the page with `migrate: moss-gen` (§3.4), so 复用参数 keeps working on them.
- **Tested by** `cdp_migrate.mjs` and by the `legacy` and `missing` variants of the ported sampler and models checks (§10).

### 6.4 Tabs and devices

As today:

- forms and the machine choice are per browser, shared by its tabs;
- jobs are per tab;
- waiting pictures come from the panel, so they are the same everywhere.

---

## 7. The MOSS-Image plugin after stage 2

### 7.1 `plugin.yaml`

Outside `page:`, the changes are:

- **`version: 1.1.0`.**
- **Three names in `machine.env`**, so the page follows every file the plugin downloads:
  - `MOSS_EDIT_LORA: moss_image_edit_lora_rank_64_bf16.safetensors`;
  - `MOSS_CTL_LORA: moss_image_color_depth_control.safetensors`;
  - `MOSS_MOGE: moge_3_vitg_fp16.safetensors`.

  The three background downloads use `${MOSS_EDIT_LORA}` etc. in their `path` (decision D11).
- **The README** loses the stage-1 note that the page still has its own file names, and gains a section 「页面（page）和 build.js」.

The complete `page:` section:

```yaml
page:
  # ── 「创作」里「MOSS 生图」的页面 ─────────────────────────────────────────────
  # 面板按这一段生成页面：上面一排是生成方式（modes），左边是表单（inputs），右边是结果和本次任务。
  # 点「生成」时，build.js 把表单里的值变成 ComfyUI 的工作流，面板交给选中机器上的 ComfyUI。
  # 改了这一段或 build.js，保存后刷新页面就用上，不用重新部署。写法见「插件」页的「插件编写说明」。
  runner: comfyui              # 用 ComfyUI 出图：提交工作流、看进度、取结果
  build: build.js              # 把表单变成工作流的脚本（在隔离环境里运行，不能联网）
  migrate: moss-gen            # 接过旧生图页在这个浏览器里记下的参数、任务和机器，以及旧图片里的参数
  deploy_hint: 第一次大约两三分钟
  paste_mode: edit             # 文生图时粘贴或拖进图片：切换到「一句话改图」
  submit:
    label: 生成
    many: "生成 {n} 张"
  reset:
    label: 这个方式恢复默认参数
    keep: [prompt, negative, loras]    # 恢复默认时留着的

  # 从选中的机器读的列表（ComfyUI 的模型文件夹、节点的选项）；下面的选项和 build.js（ctx.lists）都用它们
  lists:
    loras: {models: loras}
    unets: {models: diffusion_models}
    clips: {models: text_encoders}
    vaes: {models: vae}
    samplers: {enum: KSampler.sampler_name}
    schedulers: {enum: KSampler.scheduler}
    moge: {enum: LoadMoGeModel.model_name}

  modes:
    - id: t2i
      label: 文生图
      sub: 用文字描述画面
      color: coral
      hint: 用文字描述想要的画面。开着「提示词增强」（高级设置里）时，一句话也会被扩写成详细的描述。
      override:
        prompt: {placeholder: 描述画面：主体、动作、场景、光线、风格……中文也可以}
      defaults: {steps: 25, cfg: 2.5, sampler: er_sde, scheduler: simple, slg: false, slgLayers: "22", slgEnd: 0.5, enhance: true}

    - id: edit
      label: 一句话改图
      sub: 说要改哪里
      color: mint
      hint: 上传要改的图，用一句话说怎么改，没提到的地方尽量保持原样。还可以再加两张参考图（比如要换上的衣服）。
      override:
        prompt: {label: 怎么改, placeholder: 例如：把她的外套换成黑色羊毛大衣，其他保持不变, required: 先写一句要怎么改}
        images: {max: 3, slots: [要改的图, "参考图 {n}"]}
        size: {aspects: false}
      defaults: {steps: 30, cfg: 4, sampler: euler, scheduler: normal, slg: true, slgLayers: "22", slgEnd: 1, editStrength: 1}

    - id: control
      label: 按参考图重画
      sub: 保留构图换内容
      color: blue
      hint: 自动估计参考图里的远近（深度图），保留构图和姿态，按提示词重新画内容和风格。
      override:
        prompt: {label: 新画面, placeholder: 描述新画面，例如：雨夜的赛博朋克街道，霓虹灯，电影感}
        images: {max: 1, slots: [参考图]}
        size: {aspects: false}
      defaults: {steps: 25, cfg: 3, sampler: er_sde, scheduler: simple, slg: true, slgLayers: "24", slgEnd: 1, enhance: false, ctlStrength: 1, ctlEnd: 0.6, shift: 5}

    - id: img2img
      label: 图生图重绘
      sub: 以原图为底重绘
      color: grape
      hint: 以原图为底按提示词重绘：重绘幅度越大，和原图差得越多。
      override:
        prompt: {placeholder: 描述重绘后的画面}
        images: {max: 1, slots: [原图]}
        size: {aspects: false}
      defaults: {steps: 25, cfg: 2.5, sampler: er_sde, scheduler: simple, slg: false, slgLayers: "22", slgEnd: 0.5, enhance: false, denoise: 0.6}

  groups:
    nums: {columns: 4}         # 步数、CFG、数量、种子一行四个（手机上两个一行）

  inputs:
    # ── 基本 ──
    - id: images
      type: images
      label: 图片
      modes: [edit, control, img2img]
      accept: [png, jpeg, webp]
      max_mb: 40
      library: true            # 「从素材库选」：素材库里上传过的图片
      required: 先选一张图片

    - id: prompt
      type: textarea
      label: 提示词
      prompt: true             # 这一栏是「提示词」：Ctrl+Enter 生成；LoRA 触发词加到这里；「复制提示词」复制它
      rows: 5
      required: 先写提示词

    - id: negative
      type: textarea
      label: 反向提示词（不想出现的内容）
      rows: 2
      default: nsfw, worst quality, bad anatomy, watermark, jpeg artifact

    - id: size
      type: size
      label: 画面比例
      aspects: ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9"]
      custom: {min: 256, max: 2048, step: 16}       # 「自定义」的宽和高
      mp_label: 清晰度
      megapixels:
        - {value: 0.5, label: 0.5 MP（最快）}
        - {value: 1, label: 1 MP（推荐）}
        - {value: 1.5, label: 1.5 MP}
        - {value: 2, label: 2 MP（最慢）}
      fit_note: 按原图的比例缩放到这个大小           # 改图、重画、图生图没有画面比例，显示这句
      default: {aspect: "1:1", mp: 1, width: 1024, height: 1024}

    - {id: steps, type: number, label: 步数, group: nums, min: 1, max: 100, step: 1}
    - {id: cfg, type: number, label: CFG, group: nums, min: 0, max: 20, step: 0.1}
    - {id: count, type: count, label: 数量, group: nums, max: 8}
    - {id: seed, type: seed, label: 种子, group: nums, default: {value: 0, random: true}}

    - id: denoise
      type: number
      label: 重绘幅度
      modes: [img2img]
      display: slider
      min: 0.05
      max: 1
      step: 0.05
      digits: 2
      ends: [接近原图, 变化大]

    - id: loras
      type: loras
      label: LoRA
      max: 4
      strength: {min: -4, max: 4, step: 0.05, default: 1}
      options:
        list: loras
        exclude: ["${MOSS_EDIT_LORA}", "${MOSS_CTL_LORA}"]      # 改图、重画自己用的 LoRA 不列出来
        before_machine: {setting: extra_models, folder: loras}   # 还没读到机器上的列表时：「额外模型」里的 LoRA
      info: extra_models       # 名字和触发词来自「额外模型」设置
      triggers:
        into: prompt
        title: LoRA 触发词：点一下加进提示词
        show:
          - {match: '<\|artist\|>(.*?)<\|/artist\|>', as: '画师 $1'}
      empty: 没有用 LoRA。
      empty_none: "机器上还没有 LoRA：可以在「插件」页「{plugin}」的设置里添加额外模型。"

    # ── 高级设置 ──
    - id: sampler
      type: select
      label: 采样器
      section: advanced
      available: samplers      # 只列机器上有的
      options:
        - {value: er_sde, help: 细节丰富，质感好}
        - {value: euler, help: 最基础、最稳妥，画面干净}
        - {value: dpmpp_2m, help: 线条清晰，步数少时也能收敛}
        - {value: dpmpp_2m_sde, help: 纹理和细节更多，适合多跑几步}
        - {value: euler_ancestral, help: 每步加入新的噪点，画面柔和、变化多}
    - id: scheduler
      type: select
      label: 调度器
      section: advanced
      available: schedulers
      options:
        - {value: simple, help: 步子均匀分布}
        - {value: normal, help: 也是均匀分布，和 simple 差别很小}
        - {value: beta, help: 构图和收尾细节多分几步，中间少分}
    - type: note
      section: advanced
      text: 采样器决定每一步怎样去掉噪点，调度器决定步子怎样分配。拿不准就用标着「默认」的；这几种采样器每步用时一样。

    - id: unet
      type: select
      label: 扩散模型
      section: advanced
      options: {list: unets, match: moss_image}
      follow: ${MOSS_DIT}       # 第一项「跟随部署设置」：这台机器部署时下载的文件（plugin.yaml 的 env）
      names:                    # 文件名: [显示的名字, 一句说明]
        moss_image_sft_bf16.safetensors: [SFT BF16 高画质, 原始精度，画质最好]
        moss_image_sft_int8_convrot.safetensors: [SFT int8 标准, int8 压缩版，体积减半，画质略低]
        moss_image_base_bf16.safetensors: [Base BF16, 未经后训练，适合配社区 LoRA]
        moss_image_base_int8_convrot.safetensors: [Base int8, 未经后训练的 int8 压缩版]
    - id: clip
      type: select
      label: 文本编码器
      section: advanced
      options: {list: clips, match: 'qwen3\.5'}
      follow: ${MOSS_TE}
      retired: [qwen3.5_9b_w4a8_gptq.safetensors]   # 已不再下载：之前选了它的，改回「跟随部署设置」
      names:
        Heretic-Qwen3.5-9B-int8-convrot-Comfy.safetensors: [Qwen3.5 Heretic, 去掉拒答的版本，两种组合都用它]
        qwen3.5_9b_w4a8_gptq.safetensors: [Qwen3.5 9B w4a8, 官方旧版 4 位压缩，已不再下载]
        qwen3.5_9b_int8_convrot.safetensors: [Qwen3.5 9B int8, 官方版，int8 压缩]
        qwen3.5_9b_bf16.safetensors: [Qwen3.5 9B BF16, 官方版，原始精度，很占显存]
    - id: vae
      type: select
      label: VAE
      section: advanced
      options: {list: vaes, match: flux2}
      follow: ${MOSS_VAE}
      names:
        flux2-vae.safetensors: [完整 VAE, FLUX.2 完整版，和小号只差像素级细节]
        flux2-vae_small.safetensors: [小号 VAE, 体积小四分之一，画质几乎一样]
    - type: note
      section: advanced
      text: 扩散模型负责画图，文本编码器负责读懂提示词，VAE 负责把画好的结果变成图片。拿不准就用「跟随部署设置」。

    - {id: editStrength, type: number, label: 改图 LoRA 强度, section: advanced, modes: [edit], min: 0, max: 2, step: 0.05}
    - {id: ctlStrength, type: number, label: 参考强度, section: advanced, modes: [control], min: 0, max: 3, step: 0.05}
    - {id: ctlEnd, type: number, label: 参考作用到（0~1）, section: advanced, modes: [control], min: 0.05, max: 1, step: 0.05}
    - {id: shift, type: number, label: 采样偏移 shift, section: advanced, modes: [control], min: 0, max: 20, step: 0.1}

    - id: enhance
      type: toggle
      label: 提示词增强（先让文本模型把提示词扩写成详细的英文描述）
      section: advanced
      group: checks
      modes: [t2i, control, img2img]
    - {id: slg, type: toggle, label: SLG 跳层引导（细节更清楚，稍慢）, section: advanced, group: checks}
    - {id: preview, type: toggle, label: 生成时显示实时预览, section: advanced, group: checks, default: true}
    - {id: slgLayers, type: text, label: SLG 跳过的层, section: advanced, group: slg, when: {slg: true}, maxlength: 40, empty: default}
    - {id: slgEnd, type: number, label: SLG 作用到（0~1）, section: advanced, group: slg, when: {slg: true}, min: 0.05, max: 1, step: 0.05}

  outputs:
    - id: image
      type: image
      label: 图片
      pending: true            # 新图先等「放入素材库」或「丢弃」
    - id: enhanced
      type: text
      label: 增强后的提示词      # 哪个节点出这段文字由 build.js 告诉面板（PreviewAny）

  actions:                     # 放大看图时的按钮：这个页面的图，也包括素材库里的图
    - {do: reuse, label: 复用参数}
    - {do: copy, label: 复制提示词}
    - {do: send, label: 拿去改图, mode: edit, input: images}
    - {do: send, label: 按它的构图重画, mode: control, input: images}
    - {do: send, label: 拿去图生图, mode: img2img, input: images}

  progress:
    stages:                    # 正在运行的节点 -> 进度里显示的步骤
      KSampler: 采样
      SamplerCustom: 采样
      TextGenerateV2: 扩写提示词
      MoGeInference: 估计深度
      MoGeRender: 生成深度图
      LoadMoGeModel: 加载深度模型
      UNETLoader: 加载模型
      CLIPLoader: 加载文本编码器
      VAELoader: 加载 VAE
      LoraLoaderModelOnly: 加载 LoRA
      CLIPTextEncode: 编码提示词
      TextEncodeMOSSImageEdit: 编码图片和指令
      VAEDecode: 解码图片
      VAEEncode: 编码原图
      SaveImage: 保存
      LoadImage: 读取图片
      ImageScaleToTotalPixels: 缩放图片
      MOSSImageControl: 准备参考
```

### 7.2 `build.js` outline

About 300 lines, most of them the enhancement system prompt and `graph()`.

```js
// MOSS 生图：把页面上的表单变成 ComfyUI 的工作流（API 格式），照 ComfyUI 官方的 MOSS-Image 模板。
// 在面板的隔离环境里运行：不能联网，拿不到页面和登录状态。

const ENHANCE_SYSTEM = "You are a prompt engineer …";   // gen.js GEN_ENHANCE_SYSTEM, verbatim

/** Files this machine was deployed with (plugin.yaml: variants' env and machine.env). */
function deployed(ctx) { const e = ctx.machine.env; return { edit: e.MOSS_EDIT_LORA, control: e.MOSS_CTL_LORA, moge: e.MOSS_MOGE }; }

/** The PNG's colab_grabber params, v1 layout (gen.js genParams). */
function params(form, ctx) { … }

/** The API prompt (gen.js genGraph), through cg.graph(); returns { prompt, enhanced } (PreviewAny's node id). */
function graph(p, ctx) { … }

/** Files the machine lacks and the text for them (gen.js genMissing + genMissingText). */
function missing(p, ctx) { … }

function build(form, ctx) {
  const p = params(form, ctx);
  const g = graph(p, ctx);
  const m = missing(p, ctx);
  return { prompt: g.prompt, meta: p, outputs: g.enhanced ? { enhanced: g.enhanced } : {},
           preview: form.values.preview !== false, missing: m.list, missing_note: m.note };
}

/** v1 params → form state (gen.js genApplyParams' mapping; the generic rules of §3.4 do the rest). */
function fromParams(p, ctx) { … }

/** Rows of the enlarged view (gen.js genParamRows), with cg.label() for model and mode names. */
function describe(p, ctx) { … }
```

Where every gen.js symbol goes:

| gen.js | Goes to |
| --- | --- |
| `GEN_ENHANCE_SYSTEM`, `genParams`, `genGraph`, `genMissing`, `genMissingText`, `genParamRows`, the mapping part of `genApplyParams` | build.js (`ENHANCE_SYSTEM`, `params`, `graph`, `missing`, `describe`, `fromParams`) |
| `GEN_EDIT_LORA`, `GEN_CTL_LORA`, `GEN_MOGE`, `GEN_OFFICIAL`, `GEN_TEXT_ENCODER`, `GEN_PROFILE` | `plugin.yaml` env (`MOSS_*`), read as `ctx.machine.env` and through `follow` / `exclude` |
| `GEN_MODES`, `GEN_DEFAULTS`, `GEN_COMMON`, `GEN_NEG`, `GEN_ASPECTS`, `GEN_MPS`, `GEN_SAMPLERS`, `GEN_SCHEDULERS`, `GEN_MODEL_NAMES`, `GEN_MODEL_DESC`, `GEN_RETIRED`, `GEN_STAGE` | page spec |
| `GEN_PROFILE_NAMES` | the instance's `variant_name` |
| `genClamp`, `genSnap`, `genSize`, `genRandSeed` | `cg.clamp`; `part:size`; `part:seed` |
| `genStamp`, `GEN_NEW` | runner (`ctx.job.prefix`) |
| `genComfy`, `genComfyError`, `genUpload`, `genUploadName`, `genLoadMeta`, `genOptions`, WebSocket and progress functions, `genCancel`, `genSyncJobs`, `genSyncJob`, `genViewUrl` and the path helpers | comfyui runner |
| `genModelChoices`, `genResolveModels`, `genShortList`, `genFillSelects`, `genSetOptions` | `part:select` |
| `genLoraInfo`, `genLoraLabel`, `genLoraOptions`, `genExtraModels`, `genRenderLoras`, `genRenderTriggers`, `genInsertPrompt` | `part:loras`, `part:textarea` |
| `genRenderInputs`, `genAddFiles`, `genPickFile`, `genReleaseInputs`, `genUseImage` | `part:files`, `gen` `send` |
| everything about the stage, strip, review, waiting list, verdicts, jobs, machine picker, status, persistence and hooks | `gen` and the parts of §5 |
| `genImageActions`, `genViewOf`, `genParamsView`, `genModeLabel`, `genShowPage`, `genApplyParams` (generic part) | `gen` (`pageImageActions`, `pageParamsView`, `pageModeTag`, reuse) |

The golden test in §10.4 holds build.js to today's graphs and params.

### 7.3 What remains in panel code

Nothing MOSS-specific, except the one-time browser migration of the legacy page's storage (§6.3). That code knows the old `cg-gen*` layout the way the server migration knows the old `comfy/` paths, and it runs only for the page that declares `migrate: moss-gen`. The same declaration claims v1 params without a `plugin` key (§3.4).

### 7.4 Weights that change through `plugin.yaml`

- **No file names in panel code.** The page never names a weight file. 「跟随部署设置」 is `${MOSS_DIT}`, `${MOSS_TE}` and `${MOSS_VAE}` from the instance's deployed env. The background files are `${MOSS_EDIT_LORA}`, `${MOSS_CTL_LORA}` and `${MOSS_MOGE}`, used by build.js for `missing` and by the LoRA exclusion.
- **A new variant** (e.g. the README's `lowvram`) works as soon as it is deployed:
  - its `MOSS_DIT` is followed;
  - a file not in `names` shows its file name;
  - a file that does not match `match` makes the select list every file, as today.
- **The panel side.** `InstanceView` gains `env`: `machine.env` plus the variant's `env` as deployed, taken from the stored deployment config (`frozen.env`). Every `CG_*` name (`CG_GPU`, `CG_VRAM_GB`, `CG_SET_*`) is removed. That config never holds tokens or secrets (plugin-framework.md §15), so nothing secret reaches the page. It also survives panel restarts, because runtime.json keeps `config`.
- **Machines deployed with the stage-1 plugin** have `MOSS_DIT`, `MOSS_VAE` and `MOSS_TE` but not the three new names.
  - build.js falls back to today's literal names when `MOSS_EDIT_LORA` etc. are absent. The fallback lives in build.js, not in the panel.
  - The LoRA list's `exclude` entries stay unresolved there, so the two official LoRAs show in the LoRA list until that machine is redeployed. This is cosmetic and temporary.

### 7.5 Updating installed copies

Built-in plugins are installed only when absent; updating takes a click on 「更新到内置版本」 (plugin-framework.md §5.2). An installed MOSS plugin keeps `page: {legacy: moss-gen}` until it is updated.

Proposal (decision D9):

1. **Unedited copies update themselves.** (Superseded by the as-built rule in §13, D9: the step runs at every start and works for every future version, using the recorded `builtin_sig`.) A startup step replaces the installed `moss-image` with the new built-in when its package signature equals the signature recorded at its last built-in install, or the stage-1 built-in's signature. In other words, the user never edited it. The step is logged: 「内置插件「MOSS 生图」已更新到 1.1.0（第二阶段的页面）」.
2. **Edited copies show a notice.** Otherwise the MOSS sub-page says: 「这个插件还是第一阶段的页面描述，新页面要更新到内置版本 1.1.0：更新会覆盖你对插件文件的修改，先「导出」可以留一份。」 It has buttons 「更新到内置版本 1.1.0」 and 「导出」.

---

## 8. Future features as plugin edits

These are not designed here. The table checks that each one becomes an edit of the plugin, and lists the generic pieces it would need.

| Feature (from 「MOSS 全家桶」) | Plugin edits | Generic pieces needed |
| --- | --- | --- |
| 12-step turbo LoRA | `downloads` (background) of the LoRA with an env name. A toggle 「极速」 (or a mode) whose defaults set steps 12 and CFG 1. build.js adds `LoraLoaderModelOnly` when on. | **`sets`** on a toggle or a select option: values applied to other inputs when it changes (small, new). Without it, a separate mode works today. |
| Upscale ×1.5 with re-sampling | A toggle and fields (upscale model select from `lists: {ups: {models: upscale_models}}`, denoise, steps); the model file via `downloads` or 额外模型 (the `upscale_models` folder already exists). build.js appends `UpscaleModelLoader` → `ImageUpscaleWithModel` → `ImageScaleBy` → `VAEEncode` → `KSampler` (low denoise) → `VAEDecode` → `SaveImage`. | Several files per job (already in `job.files`). A `send` action from a job or stage picture to an 「放大」 mode, which needs `actions` on the stage and job rows, not only in the enlarged view (small). |
| Tiled ×2 upscale | Custom nodes (UltimateSDUpscale or similar) recorded in `state/custom_nodes.json` or installed by `setup.py`; build.js uses them. | **`requires.nodes`** per mode: the runner checks `object_info/<Node>` and shows 「需要先装 … 节点」 like the missing-model hint. |
| Face and hand detailers (Impact Pack) | Custom nodes (Impact Pack, Impact Subpack). Detector models (`ultralytics/bbox` face and hand YOLO, SAM) as `downloads`. Toggles with denoise and steps; build.js nodes. | `requires.nodes` (above); `lists` from those model folders, as `{models: <folder>}` when ComfyUI lists them, else `{enum: Node.input}`. |
| JSON layout with boxes drawn by the user | A mode 「排版生图」 with a `boxes` input; build.js writes the MOSS layout JSON (`summary.caption`, `items[{label, caption, text, bbox}]`, `bbox_coord_space: abs_centralized`, `bbox_format: yxyx`, as `MOSSImageLayoutPrompt` does) for the chosen size and feeds it to `CLIPTextEncode`. | **`boxes` input type**: a canvas with the size input's aspect; draw, move, resize, delete; per box: kind (text, object, character), caption, text; value normalized 0–1000 `[y0, x0, y1, x1]` (the 「Create Bounding Boxes」 convention). |
| Boxes drawn by an AI | A button 「让 AI 排版」 on the `boxes` input. | **A `fill` action**: an input filled from a build.js function's result (e.g. `layout(form, ctx)` returning a chat request); the relay below. |
| 4 MP size preset | Add `{value: 4, label: 4 MP}` to `size.megapixels`; raise `custom.max` if wanted (`max_side` is 4096). | none |
| Separately configurable prompt-expansion model (online LLM API or a future chat plugin) | Settings: `expander` select (「文本编码器（现在的）」 / 「对话插件」 / 「在线 API」), `api_base` text, `api_key` secret, `model` text. build.js gains `expand(form, ctx)` returning a chat request. | **A pre-step in the runner**: `page.before_submit: expand` runs the request through the `openai-chat` runner (a chat plugin on a machine), or through **a panel relay** `POST /api/plugins/<id>/relay` that adds the `secret` setting on the server, so the key never reaches the browser or the sandbox. The answer goes into `ctx.expanded` and shows as a text output. |

---

## 9. The authoring guide in the panel

**Where it lives.**

- **The file.** `static/guide.html`, an HTML fragment written by us and served like the other page files (`/guide.html?v=…`). It is shown in a wide dialog 「插件编写说明」 with a table of contents on the left.
- **Ways in:**
  - a button 「插件编写说明」 in the head of the 插件 page's 「已安装的插件」 card;
  - a button 「说明」 in the editor bar, next to 「Tab 缩进两格 · Ctrl+S 保存」;
  - the link 「怎么写？」 in page error notes (§3.5).
- **Deep links.** The dialog scrolls to the section a caller names, e.g. `build` from the editor of build.js, `page` from plugin.yaml.

**Outline**, in Chinese, with examples that can be copied:

1. 插件是什么：一个文件夹；装在面板上；部署到机器上运行；「创作」里有它的页面
2. 文件和限制：plugin.yaml、build.js、脚本；大小、路径、编辑和保存时的检查
3. plugin.yaml 的部署部分：id、variants、downloads、settings、machine、syncs、web_ui（每项一段 + 例子）
4. 页面 `page:`
   - 4.1 最小的页面
   - 4.2 生成方式 modes（defaults、override）
   - 4.3 输入 inputs：每种类型一段（text、textarea、number、toggle、select、seed、count、size、images、loras、note），各带例子
   - 4.4 选项和从机器读的列表（lists、follow、names、retired、`${名字}`）
   - 4.5 显示条件、高级设置、分组
   - 4.6 必填和校验
   - 4.7 输出、动作、进度
5. build.js
   - 5.1 写成什么样：一个普通脚本，几个函数
   - 5.2 `build(form, ctx)`：form 和 ctx 里有什么（表格）
   - 5.3 返回什么：工作流、参数、缺少的文件、文字输出
   - 5.4 `cg` 帮助函数
   - 5.5 报错：`cg.error` 和行号
   - 5.6 隔离环境：不能联网、两秒限制、不要依赖上一次调用
   - 5.7 `fromParams`、`describe`、`validate`
6. 试运行和排错：编辑器的「试运行」；常见错误和它们的提示
7. 例子 A：最小的 ComfyUI 生图插件（一个方式、提示词、步数、种子）
8. 例子 B：「MOSS 生图」逐段解读（page 和 build.js）
9. 素材库、等待确认、复用参数是怎么来的（gen/new、PNG 里的参数）
10. 更新内置插件、导出、版本号、改了什么要重新部署（机器上的部分）和什么不用（页面和 build.js）
11. 以后的阶段：对话（openai-chat）和语音（http）插件会怎么写（占位）

---

## 10. Test plan

Rules of the setup:

- **The mock and the checks live in the scratchpad**, outside the repository: `<scratchpad>`, with `shots\mock.js` and the `cdp_*.mjs` files in the scratchpad root.
- **Each check gets a fresh mock** through `run_suite.sh`.
- **The panel itself is never built or run locally.** The mock serves `static/` directly.

### 10.1 Mock changes (`shots/mock.js`)

1. **Static files.** New files under `static/` are served as they are. `/buildbox.html` gets the sandbox CSP header (§3.7.2), copied from `web.rs`; `cdp_sandbox.mjs` compares the two strings.
2. **Plugin files from the repository.** `plugin.yaml` and `build.js` are read on every request, so edits show without restarting the mock. `/api/plugins/moss-image/file?path=build.js` serves the real file.
3. **The page spec.** `moss-image.page` is parsed from the repository's `plugin.yaml`. Neither js-yaml nor PyYAML is installed; install `js-yaml` into the scratchpad with `npm install --ignore-scripts js-yaml@4`. The generator normalizes the page itself (§2.1), so the mock passes the parsed YAML as it is.
4. **`InstanceView.env`** per variant:
   - quality: bf16 DiT, full VAE;
   - standard: int8 DiT, small VAE;
   - both: `MOSS_TE`, `MOSS_EDIT_LORA`, `MOSS_CTL_LORA`, `MOSS_MOGE`, `COMFY_DIR`, `COMFY_ARGS`.
5. **A ComfyUI WebSocket emulation** at `/p/<a>/<s>/<plugin>/ws`. It is a hand-written RFC 6455 handshake and framing (`node:crypto` for `Sec-WebSocket-Accept`, about 80 lines, no packages). Per submitted prompt, in order:
   1. `status`;
   2. `execution_start`;
   3. `executing` for each node in id order;
   4. `progress` 1…steps on the sampler node (steps taken from `KSampler` or `BasicScheduler` in the graph), 40 ms apart;
   5. a binary preview frame (a small JPEG from the samples) every 5 steps;
   6. `executed` for `PreviewAny` (a canned English caption) and `SaveImage` (`<prefix>_00001_.png` in `gen/new`);
   7. `executing` null and `execution_success`.
6. **ComfyUI endpoints:**
   - `GET /api/queue` (running and pending as `[number, prompt_id, …]`);
   - `POST /api/queue {delete}`;
   - `POST /api/interrupt` → `execution_interrupted`;
   - `GET /api/history/<id>` (outputs and status messages of finished prompts);
   - `POST /api/prompt` checks every COMBO value against the mock lists and answers 400 with `node_errors` 「Value not in list」, as ComfyUI does;
   - `POST /api/upload/image` echoes the multipart file name and keeps the bytes for `/api/view?type=input`.
7. **Outputs reach the panel.** 1.5 s after `executed`, the file joins the pending list and the mock pushes `library {section: generated, plugin}`.
8. **Test hooks.** `/mock/comfy?fail=1` (next job errors), `slow=ms`, `drop=1` (close every WebSocket now), `restart=1` (forget queue and history: lost jobs), `nopanel=1` (files never reach the panel: 「图片找不到了」).
9. **A second ComfyUI plugin** `hello-comfy` (one mode; prompt, steps, a static select, a toggle; a 20-line build.js), to prove the generator is generic.
10. **Error plugins.** A plugin `broken-build` whose build.js has a syntax error on a known line. `voice-lab` keeps `page: null`, so the placeholder path stays covered.

### 10.2 Porting the existing checks

pagegen.js exposes an inspection object for checks only: `window.PAGES` (a Map plugin id → page). Each page offers `mode`, `form(mode)`, `ready()`, `lists`, `jobs`, `machine`, `dryBuild(mode)` (resolves to the build result) and `resolved(mode)` (resolved values). Elements are found by `[data-plugin="moss-image"]` plus `[data-input=…]` and `[data-act=…]`.

| Check | Changes |
| --- | --- |
| `cdp_sampler.mjs` | Wait for `PAGES.get('moss-image').lists` instead of `GEN.meta`. `#gen-sampler` → `[data-input="sampler"] select`. `genParams` + `genGraph` → `await page.dryBuild('t2i')`. Saved settings: `cg-gen` → `cg-page:moss-image`. The `legacy` variant (seeds `cg-gen:default` with deis/karras) now also tests the migration: same assertions. |
| `cdp_models.mjs` | `genProfile()` → `state.machines` instance variant. `genResolveModels` → `page.resolved('t2i')`. The `missing` variant (seeds `vae: ae.safetensors` in `cg-gen:default`) tests migration and the 「（机器上没有）」 mark. New: no 「（机器上没有）」 before the lists load (§1.26 item 1). |
| `cdp_flow.mjs` | Selectors: stage image, review box, 「全部放入素材库」, 「丢弃」, machine select, state chip and note move to data attributes. `genReady()` → `page.ready()`. All assertions and toasts stay. |
| `cdp_library.mjs` | The enlarged view's action list must equal `['下载','复用参数','复制提示词','拿去改图','按它的构图重画','拿去图生图','删除']`. 复用参数 lands on `#create/moss-image` with `page.mode === 't2i'` and the prompt filled. The pane name `legacy` → `page`. |
| `cdp_overview.mjs` | The image-page part uses the page object (drop the internal `genBase` / `genOutputFile` / `genInputThumb` assertions or map them to the runner). Pane list `['page','placeholder','library','plugins']`. Deep link `#gen` → `create/moss-image` in pane `page`. The `voice-lab` placeholder text is the new one. |

### 10.3 New checks

| Check | What it proves |
| --- | --- |
| `cdp_sandbox.mjs` | In the build box:<br>• `fetch`, XHR, WebSocket, EventSource, `importScripts`, image loading and `new Worker` all fail;<br>• `parent.document` throws;<br>• no cookie;<br>• an endless loop is stopped in about 2 s and the panel stays responsive (a timer keeps firing);<br>• syntax and runtime errors report the right line and column;<br>• results over the limits are refused;<br>• messages from another frame are ignored;<br>• the CSP header equals web.rs's;<br>• in fallback mode, a frame navigation is caught. |
| `cdp_progress.mjs` | Submit → queued → running with stage labels and % → preview on the stage → strip live tile → executed → waiting → keep; the enhanced text panel; 数量 2 with fixed and random seeds; cancel queued; interrupt running; an error job; a reload mid-job recovering through `/queue` and `/history`; WebSocket drop and backoff reconnect; a lost job after `restart=1`; 「图片找不到了」 with `nopanel=1`. |
| `cdp_migrate.mjs` | Seed `cg-gen` (all four modes, LoRAs, custom size, fixed seed, pictures), `cg-gen-machine`, `cg-gen-jobs` (with verdicts and text) and `cg-gen-client`. After load: the same values per mode, the machine, job rows and statuses, the client id, the waiting pictures. The old keys are untouched, and a second load does not migrate again. |
| `cdp_generic.mjs` | `hello-comfy` renders from its spec, validates, submits through its build.js and shows progress. `broken-build` shows the note with its line and the 「编辑」 button. The editor's 「试运行」 shows the API prompt, and an error jumps to its line. |
| `cdp_paste.mjs` | Drop and paste (switching t2i → edit with the toast), file-type and size toasts, slot replacement, 「从素材库选」 (uploads used by name, no re-upload), the three 「拿去…」 actions. |

### 10.4 Golden graph test (Node, no browser)

`parity_graph.mjs` loads:

- today's `gen.js`: saved as `old-static/gen.js` from the commit before the switch, in a `vm` context with stubs for the DOM helpers it touches at load (`$`, `$$`, `document`, `localStorage`, `sessionStorage`);
- the new `build.js` with `static/buildbox-prelude.js`, in another `vm` context.

For a matrix of cases it compares `{graph, labels}` and `params` from `genParams` + `genGraph` with `{prompt, meta}` from `build()`. Normalization before comparing: the SaveImage prefix's stamp is passed equal on both sides, `meta.plugin` is removed, and the labels are compared after applying `progress.stages`.

The cases:

- all four modes;
- enhancement on and off;
- SLG on and off, empty layers;
- 0 and 2 LoRAs;
- er_sde and euler in control;
- each aspect plus a custom size;
- mp 0.5 and 2;
- edit with 1 and 3 pictures;
- explicit and followed models on both variants;
- clamping edges (steps 0 and 101, CFG −1, strength 5).

The test also runs `describe(p)` against `genParamRows(p)` for the same params, and `fromParams` + the generic reuse rules against `genApplyParams`.

### 10.5 The parity run

1. Run every check above, phone and dark variants included, where the checks support them.
2. Take paired screenshots, old and new, with `run_before.sh`-style runs:
   - old: a copy of today's `static/` plus today's mock;
   - new: the working tree.

   They cover each mode with 高级设置 open, the stage while waiting, the job list and the enlarged view, at 1200 and 390 wide, light and dark. Compare them side by side.
3. Walk §1 row by row: A1 … Y4. Mark each row with the check or screenshot that shows it, or with "real machine" (§10.6). A row with no evidence blocks the switch.

### 10.6 Only on a real machine

These need a held machine with the plugin deployed, and the user's approval before any machine is grabbed for a test.

- **WebSocket messages** of the installed ComfyUI version: order, `progress_state`, `execution_cached`, preview frame format.
- **Real behaviour of uploads and the queue**:
  - `/upload/image` and `LoadImage` with 素材库 uploads in subfolders;
  - `/history` shapes, including `PreviewAny` text;
  - queue delete and interrupt on a real queue.
- **Each mode end to end:** t2i with enhancement, edit with 3 pictures, control (MoGe depth, ER-SDE), img2img; a LoRA with trigger words.
- **Missing-model behaviour** while the background files are still downloading right after a deployment.
- **The outputs sync and the verdict flow**: arrival time, a verdict given before arrival.
- **A variant with different weights** (§7.4), including a machine deployed with the stage-1 plugin.
- **The sandbox on the user's browsers**: desktop Edge or Chrome, and the phone.

---

## 11. Implementation plan

Working rules, from the memory notes:

- **Sub-agents write the code.** The main agent reviews and commits, pushing straight to `main`.
- **CI builds.** Nobody runs `cargo` or `docker` locally; CI (clippy, Docker) builds.
- **JavaScript is checked locally** with `node --check` and the mock checks.
- **Models by difficulty** (haiku, sonnet or opus); the column below suggests one per task.

### 11.1 Sub-tasks and file ownership

No two tasks that run at the same time touch the same file.

| Task | What | Files (owned) | Model | Needs |
| --- | --- | --- | --- | --- |
| T0 | Sandbox spike in headless Edge: blob Worker in an opaque-origin frame, CSP inheritance, `terminate`, `ErrorEvent` line numbers, stack lines with `sourceURL`, navigation watchdog. Output: a short report and a working `buildbox.html` draft. | scratchpad only (`spike/`) and a mock route | sonnet | — |
| T1 | Rust:<br>• `src/page.rs` (new): the page structs, the checks of §2.12, serialization for `GET /api/plugins`;<br>• `src/plugins.rs`: calls the checks, the build-file check, `page.legacy` accepted, `plugin_json` page;<br>• `src/agent.rs`: `InstanceView.env`;<br>• `src/web.rs`: routes and `ASSET_VERSION` for the new static files, `/buildbox.html` with its CSP, `/guide.html`;<br>• `src/migrate.rs`: the unedited-MOSS update, §7.5.<br>Also creates the empty static stubs so `include_str!` compiles. | `src/page.rs`, `src/plugins.rs`, `src/agent.rs`, `src/web.rs`, `src/migrate.rs`, stubs of `static/pagegen.js`, `components.js`, `runners.js`, `buildbox.js`, `buildbox-prelude.js`, `buildbox.html`, `guide.html` | opus | this document |
| T2 | MOSS plugin: `page:` (§7.1), the env names, `build.js` (§7.2), README; the golden test of §10.4 in the scratchpad. | `plugins/moss-image/*` | opus | this document; the prelude interface (§3.6) |
| T3 | Build box: frame document, parent client (`BuildBox.load / call / check`), prelude with `cg` and the network deletions. | `static/buildbox.html`, `static/buildbox.js`, `static/buildbox-prelude.js` | sonnet | T0, T1 stubs |
| T4 | Components and CSS (§5). | `static/components.js`, `static/style.css` | sonnet | T1 stubs |
| T5 | ComfyUI runner (§4.2). | `static/runners.js` | opus | T1 stubs |
| T6 | Generator and integration:<br>• `pagegen.js`: pages, state, migration, submit, verdicts, reuse and send, the library hooks, `PAGES`;<br>• `index.html`: the `page` pane, script tags, the legacy pane removed;<br>• `app.js`: pane list, `pageHook`, `resolveCreateSub('legacy')` → the `migrate: moss-gen` page, placeholder texts;<br>• `library.js`: generic tag, title, actions, params view and note;<br>• `plugins.js`: syntax check through the build box, 「试运行」, the 「插件编写说明」 buttons, the update notice. | `static/pagegen.js`, `static/index.html`, `static/app.js`, `static/library.js`, `static/plugins.js` | opus | T3, T4, T5 |
| T7 | Mock (§10.1) and checks (§10.2, §10.3). The WebSocket emulation can start with T1. | scratchpad only | sonnet | T2 for the page spec; T6 for the ports |
| T8 | Guide content (§9). | `static/guide.html` | sonnet | this document |
| T9 | Removal and docs: delete `static/gen.js` and its route and constant in `web.rs`, the old mode colour classes in `style.css`; README sections for 创作, 素材库, 插件 and the generated pages (the README still describes the pre-stage-1 UI); an "as built in stage 2" section in this document. | `static/gen.js`, `src/web.rs`, `static/style.css`, `README.md`, `docs/page-generator.md` | sonnet (haiku for the deletions) | T6 done; T1 and T4 finished with those files |
| T10 | Parity run (§10.5), fixes through the owning tasks, then real-machine checks with the user (§10.6). | — | main agent | all |

### 11.2 Order

1. **In parallel:** T0, T1, T2, T8, and the WebSocket part of T7.
2. **Freeze the interfaces** of §3.3, §3.6, §4.1 and §5 (already fixed here; adjust only through this document), then in parallel: T3 (after T0), T4, T5.
3. **T6.**
4. **T7:** ports and new checks. Then T10's parity run, and fixes.
5. **T9.**
6. **Commits.** Commit 1: T1 alone. It is safe on its own: new routes, checks that accept `legacy: moss-gen`, `env` in the view. Commit 2: everything else as one switch, so the live panel never runs half a migration (decision D14). Wait for the CI run matching each commit's SHA.
7. **Deploy, then the real-machine checks** (§10.6).

### 11.3 Risks

| Risk | Mitigation |
| --- | --- |
| Browsers differ on Workers in opaque-origin frames, CSP inheritance or error line numbers | T0 first; fallback mode (§3.7.2); `cdp_sandbox.mjs` |
| build.js drifts from today's graphs | golden test (§10.4) on every change of build.js |
| A Rust schema mistake costs CI rounds (no local cargo; CI runs only clippy, so unit tests would not run) | keep page.rs flat (the stage-1 pattern); propose adding `cargo test` to CI (decision D13) |
| Migration loses the user's forms or jobs | `cdp_migrate.mjs`; old keys kept (§6.3) |
| An edited MOSS plugin stays on `legacy: moss-gen` | notice with update and export (§7.5) |
| A stage-1 plugin with another `page:` content becomes invalid | only `legacy` existed in practice; the 插件 page lists the problem with its line |
| Dry runs on every change cost CPU on phones | 300 ms debounce, coalescing, only while shown and ready |
| Instances marked 「插件已修改」 after page-only edits invite needless redeploys | propose a machine signature without `page:` and the build file (decision D3) |
| Mock and real ComfyUI differ | real-machine list (§10.6) |

### 11.4 Interfaces at a glance (for the sub-agents)

```js
// static/buildbox.js
BuildBox.load(key, source)              → Promise<{ ok, fns, error? }>
BuildBox.call(key, fn, args, { ms })    → Promise<value>   // rejects with { kind, message, input, line, column }
BuildBox.check(source)                  → Promise<null | { line, column, message }>
BuildBox.mode()                         → 'worker' | 'frame' | null

// static/components.js
PageParts[type].create(inputSpec, page) → { el, read(), write(value), refresh(), focus() }
PageParts.machineBar(page) / .modes(page) / .stage(page) / .strip(page) / .review(page) / .textOut(page, output)
         / .jobs(page) / .submit(page) / .advanced(page) / .viewActions(page, item, ctx) / .paramsView(page, item)

// static/runners.js
PageRunners.comfyui(page) → { lists, connect, close, prepareFile, submit, cancel, recover, fileUrl }

// static/pagegen.js (globals used by app.js and library.js)
pageOnTab(name), pageOnSub(sub), pageOnPlugins(), pageOnMachines(), pageOnLibrary(change)
pageModeTag(item) → element | null      pageModeLabel(plugin, params) → string
pageImageActions(item, ctx) → [buttons] pageParamsView(item) → [elements] (filled asynchronously)
window.PAGES : Map<pluginId, Page>      // for checks
```

---

## 12. Decisions to confirm

| # | Decision | Proposal |
| --- | --- | --- |
| D1 | How build.js is isolated | A sandboxed iframe served by the panel (`/buildbox.html`, own CSP, no `allow-same-origin`) with a Worker inside. If a target browser cannot start the Worker, run in the frame (network still blocked, no hard time limit). Alternative: refuse to run build.js in such a browser. |
| D2 | What a page-spec error blocks | Like every `plugin.yaml` error: the save or install is refused, and a plugin with problems cannot be deployed. A missing build file counts. JavaScript errors in build.js only affect the page. |
| D3 | 「插件已修改，重新部署后生效」 after page-only edits | Page and build.js edits apply on a page reload without redeploying. Compute `changed` from a machine signature that leaves out `page:` and the build file, so these edits do not ask for a redeploy. |
| D4 | Composite values and input ids | `size` and `seed` hold small objects. MOSS keeps today's form keys as input ids (camelCase allowed), so migration and old params map 1:1. |
| D5 | What goes into the PNG | MOSS keeps today's v1 `colab_grabber` layout plus a `plugin` key. Plugins without `meta` get `{plugin, mode, prompt, form}`. |
| D6 | The params table | MOSS keeps today's exact rows through `describe()`. Other plugins get a generic table from their spec. |
| D7 | 「从素材库选」 on file inputs | New: a picker of the 素材库's uploads on the page. 素材库 uploads are used by name, without uploading a second copy. |
| D8 | Owner of old pictures without a `plugin` key | The page that declares `migrate: moss-gen`, so 复用参数 keeps working on old pictures, uploads included. |
| D9 | Updating installed MOSS copies | Replace an unedited copy automatically at startup, logged. An edited copy shows a notice with 「更新到内置版本」 and 「导出」. This relaxes "built-ins are never overwritten automatically" for unedited copies only. |
| D10 | Old browser keys | Kept for one release after the migration, then deleted. |
| D11 | Names of the background files | Move the edit LoRA, control LoRA and MoGe file names into `machine.env` (`MOSS_EDIT_LORA`, `MOSS_CTL_LORA`, `MOSS_MOGE`), so the page follows `plugin.yaml` for every file. |
| D12 | Runners in stage 2 | Only `comfyui` is built. `http` and `openai-chat` are reserved; specs naming them are refused until their stage. |
| D13 | Rust unit tests | Add `cargo test` to CI so the page checker's tests run. Today CI runs only clippy. |
| D14 | Switching over | One commit switches over: the generator, the new MOSS plugin and the removal of `gen.js` together. No toggle between old and new page ("replace means replace"). |
| D15 | Mode colours | Mode colours come from the panel palette only: coral, honey, blue, pink, mint, grape. |
| D16 | A saved megapixel value that is not offered | Falls back to the default. Today it is kept but not shown. |
| D17 | Sandbox limits | 2 s per call, build.js at most 512 KB, PNG params at most 64 KB. |

---

## 13. As built in stage 2

Where the code differs from the design above, or adds to it. The file headers (`static/components.js`, `runners.js`, `buildbox.js`) and `src/page.rs` are the authority for details; this section lists what a reader of the sections above would get wrong.

### 13.1 The build box (`buildbox.js`, `buildbox.html`, `buildbox-prelude.js`)

- **Result limit: 5 MB, not 4 MB** (§3.7, the limits table). The Worker checks the JSON result against 5 MB (`MAX_RESULT` in the prelude) and answers `size`. The arguments of a call stay at 4 MB, checked in the parent. build.js at most 512 KB (D17).
- **The parent owns the timer.** The frame's timers can be throttled when the page is in the background, so the parent starts its own when it sends `call`. When `ms` is up it sends `{t: 'kill', id, key, ms}`; the frame terminates that Worker and answers `timeout` (a new Worker starts for the next call, so build.js must keep no state). The frame keeps its own timer as a second line. If the frame does not answer within `ms + 2500` the parent drops the whole frame (kind `crash`, 「隔离环境没有响应」); the next call makes a new one.
- **The frame's messages** (the table in §3.7 plus):
  - `parent → frame {t: 'load', key, prelude, source}`: the parent fetches the prelude once (`/buildbox-prelude.js?v=`) and hands its text over, so the frame counts the prelude's lines and reports build.js's own line numbers. V8 counts `\r`, `\r\n`, U+2028 and U+2029 as line breaks, and so does the frame; saving a build file with U+2028 or U+2029 in it is refused in the editor, because the editor's lines would differ.
  - `frame → parent {t: 'loaded', key, ok: false, error: {kind, message, line, column}}`: `kind` is `load` (a top-level throw or syntax error; a top-level loop is stopped after 5 s as `load` line 0), `size`, `unsupported` or `crash`.
  - `parent → frame {t: 'kill', id, key, ms}` as above.
  - A call's error `kind` is `user` (`cg.error`, with `input`), `error` (a bug in build.js, with line and column), `timeout`, `missing`, `size`, `crash` or `unsupported`. Only functions build.js declared can be called; after a failed load every call fails at once with `crash` and the load error's position.
- **No in-frame fallback (D1).** `BuildBox.mode()` is `'worker'`, `'frame'` or `null`; only `'worker'` runs code. In a browser without Worker mode, load, call and check fail with kind `unsupported` (「这个浏览器不能隔离运行插件脚本」) and the page shows that message instead of running build.js. The editor's syntax check then falls back to its own.
- **`cg` helpers in build.js:** `error`, `graph`, `clamp`, `basename`, `missing(list, file)` (true only when `list` is an array that lacks `file`) and `label(ctx, inputId, value)` (looks in `ctx.page.inputs`: `names[value]`, then `options` `{value, label}`, then `String(value)`).

### 13.2 What `page.rs` refuses

- **Text limits as implemented:** mode label 12 characters, mode `sub` 20, input, option, megapixel and `names` short labels 40, every other text (hints, help, placeholders, messages, button texts) 300, notes 600. No newlines anywhere.
- **Refused until their stage:** runners `http` and `openai-chat`, layouts `chat` and `simple`, input types `audio` and `boxes`, list sources `get` and `pick`.
- **Rules where §2 was silent:**
  - `loras.options` must be the `{list, …}` form;
  - `available` cannot be combined with options read from a list;
  - a `when` value must have the type of the input it refers to, and `when` on `seed`, `size`, `images` or `loras` is refused;
  - static option values are text;
  - a list source `{setting}` must give `folder`;
  - a `note` needs `text` and refuses `default` and `required`.
- **`legacy` is refused.** `page: {legacy: moss-gen}` of stage 1 no longer works: `check()` answers 「旧版页面（legacy）已不再支持：请在「插件」页更新到内置版本，或改成新的 page 描述」 at `page.legacy`, so the plugin lists a problem and gets no page. The key is still read (the page parses), so the 创作 sub-page of an edited stage-1 copy shows the §7.5 notice with 「更新到内置版本」 and 「导出」 next to that problem. `static/gen.js`, its route, its constant and its share of `ASSET_VERSION` are gone (D14).
- **`page` in `GET /api/plugins`** holds the typed page whenever `page:` parses, even with value problems (their paths start with `page`); it is `null` when `page:` is absent or does not parse. The browser draws no page for a plugin with problems. Every key is present, absent ones `null`; numbers come as floats (`8.0`) except `maxlength`, `rows`, `digits`, `snap`, `max_side` and `columns`.

### 13.3 Values and resolution

- **Type defaults** (when neither the mode's `defaults` nor the input's `default` gives one): textarea and text `''`, number `0`, count `1`, select `''` (= follow), toggle `false`, seed `{value: 0, random: true}`, size `{aspect: '1:1', mp: 1, width: 1024, height: 1024}`, images `[]`, loras `[]`. A partly saved `size` or `seed` merges with its default key by key. The 256 lower bound for computed sizes comes from `custom.min`.
- **`required` trims.** A prompt of only spaces counts as empty. `required` runs before the part's `validate()`, so in edit mode the picture message comes before the prompt's.
- **Labels in picture modes:** no 「图片」 label above the pictures, and no 「画面比例」 where `aspects: false` (it shows in t2i only).
- **Seed:** `random: true` draws a new seed per job (below 2^48); after submitting, the form shows the last seed with `random: true` kept. 试运行 shows resolved values (seed as a number), not form state.
- **What build.js gets:** `PageParts.resolve` per input: a `follow` select with `''` becomes the deployed file or the first one offered; `size` gives width and height; seed and images are resolved by the page. Values arrive already clamped, so build.js does not clamp again and the ranges live in plugin.yaml.
- **`ctx`** for `describe(item, ctx)` and `fromParams(params, ctx)` carries `page` and `settings`. The normalized page keeps `modes[].label`, `modes[].override.<id>.label/required`, and `inputs[]` id, label, required, prompt, type, info, names, options. A `fromParams()` that returns `null` hides 复用参数 for that item.
- **`describe()` while it works.** `PageParts.paramsView` shows 「读取参数…」 at once when `page.describe` returns a promise, and fills the generic rows only when describe gives a non-array result or fails. The generator no longer works around it.

### 13.4 The page and the runner

- **`InstanceView.env`** (`agent.rs`): `{NAME: "value"}` from the deployed `machine.env` plus the deployed variant's `env`, without every `CG_*` name and without `HF_TOKEN` and `CIVITAI_TOKEN`. The page sees it as `page.machine().env`. For MOSS it holds `COMFY_DIR`, `COMFY_ARGS`, `MOSS_TE`, `MOSS_EDIT_LORA`, `MOSS_CTL_LORA`, `MOSS_MOGE`, `MOSS_DIT` and `MOSS_VAE`. A machine deployed with 1.0.0 lacks the three new names; build.js then falls back to the old literal file names.
- **The runner's job record has `outputs`** (text output id → node id, from build.js's result) next to the fields of §6.1; recovery after a reload reads the texts from that node of the history.
- **`page.preview()` and `page.queue()` serve both ways.** The runner reports with arguments (`page.preview(jobId, url | null)`, `page.queue(n | null)`); components.js reads them without. The page defines each as one function that tells the two apart with `arguments.length`.
- **Interrupted jobs in the history** have `status_str` `error` and an `execution_interrupted` message; recovery tests for that message first and shows 已取消. A failed list request gives `null` (unknown); a node the machine does not have gives `[]`.
- **Submit order:** fresh lists (`maxAge: 15000`), then every file input's `prepareFile`, then per job `jobCtx(mode, i, n)`, build, `runner.submit`. A bad build result rejects with `error.kind === 'bug'`.
- **Browser keys:** `cg-page-client` takes over `cg-gen-client`; the runner's jobs are `cg-page:<plugin>:jobs`; the page's forms `cg-page:<plugin>`. The old `cg-gen*` keys are migrated once by the page that declares `migrate: moss-gen` (§6.3) and kept for one release (D10).

### 13.5 Decisions as built

- **D3.** `changed` compares a machine signature that leaves out the `page:` section, comment-only edits of plugin.yaml and the build file, so page edits and build.js edits ask for no redeploy.
- **D9.** At every start, an installed built-in plugin that was never edited is replaced by the bundled version, with a log line (「内置插件「MOSS 生图」已更新到 1.2.0」); there is no marker. "Never edited" means its package signature equals the one the panel recorded when it last installed or updated that plugin from its built-in copy (`plugins.<id>.builtin_sig` in config.json, written by the startup install, `POST /api/plugins/builtin/:id` and this step), or one of the stage-1 signatures kept in `migrate.rs` (moss-image `2e51160c…`, for installs from before the record). Any edit (the editor, upload, URL install) changes the signature; an overwrite install from a zip or URL also clears the record. A copy identical to the bundled one gets the record too. The decision is the pure function `migrate::should_update(installed, recorded, stage1, bundled)`. An edited copy keeps `legacy`, lists the problem above and shows the §7.5 notice.
- **D1.** Refuse, not fall back (see 13.1).
- **D13.** `cargo test` is part of CI; the page checker's tests run there. They include `the_builtin_moss_plugin_passes`, which reads the real `plugins/moss-image/plugin.yaml`.

### 13.6 The checks

The golden test (`golden/parity_graph.mjs`, run against the real `pagegen.js` through `pagegen_adapter.mjs`) ends at 458 forms: 449 identical, 9 expected differences, 0 unexpected. The 「edit prompt of spaces only」 difference is gone: `required` trims, so the picture message comes first, as today. `hello-comfy` (a second, one-mode ComfyUI plugin) and `broken-build` (a build.js with an error on line 2) are in the mock (`MOCK_EXTRA=1`) and have their own check, `cdp_extra.mjs`.
