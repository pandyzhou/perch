# 语音合成（tts，占位）

把文字读成声音：用一段参考录音克隆音色，可以控制情感和语速，很长的文字自动分段。

**这是一个占位插件。** 页面（「创作」里的「语音合成」）和「素材库」的处理都已经做好了，但还没有接语音模型，所以现在**不能部署**：

- 「插件」页上这个插件带「占位」标记，没有部署按钮；
- 「创作 › 语音合成」页能打开，表单的样子都摆出来了，但「生成」按钮是关的；
- 页面顶部的机器条会显示 `plugin.yaml` 里 `placeholder` 写的那句话。

## 服务接口

给想接模型的人：只要在机器上起一个服务，照下面的接口实现，`plugin.yaml` 的页面和 `build.js` 都不用改。服务只监听 `127.0.0.1:$CG_PORT`。

| 接口 | 说明 |
| --- | --- |
| `GET /health` | 模型加载好了回 200 `{"ok": true}`；加载中回 503。 |
| `POST /jobs` | 请求体是 `build.js` 拼出来的：`text`、`voice`、`voice_text`（可选：这个音色的参考文本，不知道就是 `""`）、`emotion` `{mode, audio?, vector?, text?, alpha?}`、`speed`、`lang`、`segment_tokens`、`interval_ms`、`random`、`out`、`meta`。回 202 `{"job": "j_…", "status": "queued", "position": 0}`。 |
| `GET /jobs/:id` | `{"job", "status": "queued"\|"running"\|"done"\|"error"\|"cancelled", "position", "progress": 0..1, "stage": "合成第 2/5 段", "files": ["gen/new/speak_….wav"], "seconds": 12.4, "error": null}`。不认识的任务回 404。 |
| `POST /jobs/:id/cancel` | 回 200 `{"ok": true}`。正在跑的任务在两段之间停下。 |
| `GET /files/<path>` | `output` 文件夹里的文件（`audio/wav`），声音传回面板以前用来先试听。 |

规则：

- **文件。** `voice` 和 `emotion.audio` 是 `voices` 文件夹里的路径（素材库里上传的声音同步到机器的 `voices/` 下）。文件还没到的，最多等 60 秒（上传同步需要时间），再没有就让任务失败：「参考音频还没传到机器上：过一会儿再试」。
- **一次一个任务。** 队列放在内存里；服务重启会丢掉，页面上会显示「任务找不到了」。
- **输出。** 写 `<out>.wav`（16 位 PCM），再写一个 `<out>.wav.json`，内容是 `{"v": 1, "params": meta}`。`out` 形如 `gen/new/speak_<时间戳>`，放在 `output/` 下，同步会把它传回「素材库」，等你点「放入素材库」或「丢弃」。
- **长文本** 由服务分段。模型自己有分段功能的就用它的（IndexTTS 是 `max_text_tokens_per_segment`）。

## 打算接 IndexTTS-2.5（草图）

- **模型。** `IndexTeam/IndexTTS-2.5`（2026-08-10 发布，不需要登录就能下载）：中、英、日、西班牙文，语速用 `duration_factor`（0.5～2.0，大于 1 更慢），八种情绪向量，也能用一句话描述情绪。权重约 5.5 GB：`gpt.pth` 3.26 GB、`s2mel.pth` 415 MB、`codec.pth` 607 MB，另有 `feat1.pt`、`feat2.pt`、`wav2vec2bert_stats.pt`、`config.yaml`、tiktoken 文件；情绪描述要 `qwen0.6bemo4-merge/`（1.19 GB）。第一次运行还会自己下载 w2v-bert-2.0、MaskGCT 语义编码器、CAMPPlus、BigVGAN 到 `checkpoints/hf_cache/`。
- **环境。** `uv sync`，Python `>=3.10,<3.12`，torch 2.8（cu128）。Colab 镜像是 Python 3.13，所以 uv 自己建一个 3.11 环境。
- **调用。** `from indextts.infer_v2_5 import IndexTTS2`，`infer(spk_audio_prompt, text, output_path, lang, emo_audio_prompt=None, emo_alpha=1.0, emo_vector=None, use_emo_text=False, emo_text=None, use_random=False, interval_silence=200, max_text_tokens_per_segment=120, duration_factor=1.0, …)`。输出 22.05 kHz WAV，显存约 6 GB（模型卡）。
- **没有现成的服务**：仓库里只有 Gradio 的 `webui.py`，所以要自己写一个小的 `server.py`（aiohttp，约 300 行）。
- **许可。** bilibili Model Use License Agreement：月活不到一亿或年收入不到 10 亿元可商用；要保留声明；不能用来改进别的模型（非商用除外）。这不是法律意见，用之前自己读一遍。

`server.py` 里的对应关系：

| 页面 / 请求 | IndexTTS |
| --- | --- |
| `lang` | `lang` |
| `voice` | `spk_audio_prompt=<voices>/<文件>` |
| 情感 `none` | 什么也不传 |
| 情感 `audio` | `emo_audio_prompt`，`emo_alpha=alpha` |
| 情感 `vector` | `emo_vector=[v×alpha …]`（`emo_alpha` 对向量是否也起作用，要实测） |
| 情感 `text` | `use_emo_text=True`、`emo_text`、`emo_alpha`（要 `use_qwen_emo=True`） |
| `speed` | `duration_factor = clamp(1/speed, 0.5, 2)` |
| `segment_tokens` | `max_text_tokens_per_segment` |
| `interval_ms` | `interval_silence` |
| `random` | `use_random` |

模型启动时加载一次（`use_qwen_emo=True`）。进度按分段数算；库没有回调就只显示「合成中」。

## 怎么让它能部署

1. 改 `plugin.yaml`：
   - **删掉 `placeholder` 那一行**，`version` 改成 `1.0.0`；
   - 加 `tokens: [huggingface]`；
   - 加 `downloads`：上面那些权重文件和大小，下载到 `${CG_WORK}/checkpoints/…`（`qwen0.6bemo4-merge` 也要）；
   - `machine:` 里加 `setup: python3 setup.py`，`env:` 里加 `INDEXTTS_COMMIT`（固定一个提交）。`HF_HOME` 由脚本设成 `$CG_WORK/hf`（`machine.env` 的值不会展开变量）；
   - 加 `variants`：`bf16`（`when: {gpu: "L4|A100|H100|G4"}`，`env: {TTS_BF16: "1"}`）和给 T4 用的 `fp32`（T4 没有 BF16，显存要实测）；
   - `vram_gb` 按实测改。
2. 写 `setup.py`：装 uv，取 `INDEXTTS_COMMIT` 的源码包，`uv sync`；再加载一次模型做预热，让附带的下载在部署时完成，而不是第一次请求时。
3. 写 `server.py`，实现上面的接口。
4. 页面和 `build.js` 不用改（也许加一句 `<字|拼音>` 的说明，以及阿拉伯文跑通后加进 `lang`）。

面板上已经装着这个插件的：没改过的副本在面板启动时自动换成新版；改过的，在「插件」页点「更新到内置版本」。

别的候选模型（同一个插件换一个 `server.py`）：Fun-CosyVoice 3（Apache-2.0，情感只能用一句话描述，克隆要参考录音的文字）；MOSS-TTS v1.5（Apache-2.0，8B，显存要 23～27 GB，没有情感和语速，不适合 T4 和 L4）。
