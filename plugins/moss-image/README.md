# MOSS 生图（moss-image）

用机器上共享的 [ComfyUI](https://github.com/Comfy-Org/ComfyUI) 运行 MOSS-Image。可以在「创作」里生图，也可以打开本机的 ComfyUI。部署就绪后，默认工作流是 `MOSS-Image_T2I.json`，改图和控制模板仍在工作流列表中。

- 工作流和 ComfyUI 的设置在所有机器之间共用一份，一台机器上保存的，其他机器几秒内就能看到。
- 上传的图片和「素材库」的上传是同一批文件；生成的图片会传回面板，放进「素材库」。
- 在一台机器上用 ComfyUI-Manager 装的自定义节点会被记下来，下一台机器部署时自动安装。
- 「创作」里的生图页面由 `plugin.yaml` 最后的 `page` 一段和 `build.js` 生成：改它们不用重新部署，保存后刷新页面就用上。

## 文件

| 文件 | 作用 |
| --- | --- |
| `plugin.yaml` | 插件说明：模型组合（variants）、要下载的文件、同步的文件夹、启动方式，以及「创作」里的页面（`page`） |
| `build.js` | 点「生成」时把页面上的表单变成 ComfyUI 的工作流；在面板的隔离环境里运行，不能联网 |
| `moss_data.py` | 官方模型文件清单（`CATALOG`）、官方工作流模板和模板里的文件名替换 |
| `setup.py` | 部署时准备记下的自定义节点，然后运行 `prepare.py` |
| `prepare.py` | 放入官方工作流（只适配新模板，不改已保存的工作流）、把 ComfyUI 的网页文件交给面板缓存 |
| `background.py` | ComfyUI 启动后一直运行：记下自定义节点的变化，下载保存的工作流用到的官方文件 |

## 部署时的顺序

1. 代理程序确认机器的 ComfyUI 环境就绪，恢复插件的 `state`（里面的 `custom_nodes.json` 是记下的自定义节点），以及共享的工作流、设置和上传文件。
2. 运行 `setup.py`，准备自定义节点、模板和网页镜像。
3. 下载这个组合的模型（DiT、VAE、文本编码器），再下载「额外模型」里的文件。
4. 代理程序启动或复用本机的 ComfyUI，等待服务就绪。插件共用同一个执行队列，下载模型不会立即占用显存。
5. 后台下载生图页要用的文件（「一句话改图」和「按参考图重画」的 LoRA、深度模型），启动 `background.py`。

ComfyUI 装在 `/content/ComfyUI`（和旧版本同一个位置）。插件自己的文件在机器上的 `/content/cg/plugins/moss-image/`：`pkg/` 是这些文件，`run/` 里有 `setup.log`、`background.log`。

共享模型目录里同一份文件只下载一次。下载地址不同时，填写与已有完整文件匹配的 `sha256` 即可复用。未填 `sha256` 时，已有完整文件只按原地址复用。下载中断后，原地址可以续传；换地址则清掉上次的残片，重新下载。换成不同文件时请换文件名。需要新增节点或更改启动参数（如切换「低内存」）时，请等队列空闲，停止本机所有使用 ComfyUI 的插件，再先部署 MOSS 生图。

## 换模型文件

每个组合（`variants` 里的一项）自己下载 DiT、VAE 和文本编码器（`downloads` 里 `when: start` 的那一项）。换一个文件：

1. 改 `url`，`size` 改成新文件准确的字节数（HuggingFace 文件页面上能看到；不知道就删掉 `size` 这一行，有文件就算下载好了）。
2. 文件名写在 `env` 里：组合的 `MOSS_DIT`、`MOSS_VAE`、`MOSS_TE`；`machine.env` 里是后台下载的三个文件 `MOSS_EDIT_LORA`（改图的 LoRA）、`MOSS_CTL_LORA`（按参考图重画的 LoRA）、`MOSS_MOGE`（估计深度的模型）。`path` 用的就是这些名字。DiT、文本编码器和 VAE 的名字还会替换首次放入的官方模板里的文件名。
3. 在「插件」页重新部署。

生图页按每台机器部署时的这些名字找文件：「高级设置」里的「跟随部署设置」就是那台机器的 `MOSS_DIT`、`MOSS_TE`、`MOSS_VAE`；改图和重画用那台机器的 `MOSS_EDIT_LORA`、`MOSS_CTL_LORA`、`MOSS_MOGE`。用 1.0.0 版插件部署的机器还没有后三个名字，生图页先用原来的文件名，LoRA 列表里也会暂时多出这两个官方 LoRA；重新部署后就好。

## 加一种组合

在 `variants` 里照着已有的写一项：

```yaml
  - id: lowvram            # 小写字母、数字、- 和 _
    name: 省显存
    vram_gb: 12            # 部署前用来提醒显存够不够
    when: { gpu: "T4" }    # 可选：按机器型号自动选，写正则；不写就是都符合
    env:
      MOSS_DIT: xxx.safetensors
      MOSS_VAE: flux2-vae_small.safetensors
      MOSS_TE: yyy.safetensors
    downloads:
      - url: https://huggingface.co/…/xxx.safetensors
        path: ${COMFY_DIR}/models/diffusion_models/${MOSS_DIT}
        size: 123456789
      - url: https://huggingface.co/…/yyy.safetensors   # 文本编码器也是自己的，不共用
        path: ${COMFY_DIR}/models/text_encoders/${MOSS_TE}
        size: 123456789
        when: start
```

自动选的时候按顺序取第一个 `when` 符合的组合，所以有 `when` 的写在前面。

用新组合部署的机器，生图页的「跟随部署设置」就是它的文件。想在「高级设置」的列表里显示好认的名字，在 `page` 里扩散模型（`unet`）或 VAE（`vae`）的 `names` 加一行（见下面）；没加的显示文件名。

## 「低内存（实验）」组合

给内存只有 12.7 GB 左右的普通 T4 用。标准组合（T4 上自动选的）的文本编码器 11.9 GB，加上 DiT 5.4 GB，比这样的机器的内存还大，ComfyUI 很可能因内存不足被杀掉。「低内存（实验）」组合（`lowmem`）改用官方更小的文本编码器 `qwen3.5_9b_w4a8_gptq.safetensors`（7.3 GB），DiT 和 VAE 和标准组合一样，并给 ComfyUI 加了 `--fast-disk --cache-none --disable-pinned-memory`（原因写在 `plugin.yaml` 里）。

- **怎么选**：不会自动选，要在部署对话框里手动选「低内存（实验）」。
- **没在真正的普通 T4 上试过**，能不能跑起来、要多久都没有验证；每次生成都要重新读模型，会比标准组合慢。
- **更稳的办法**：如果能拿到内存高的 T4，用标准组合更保险。
- **提示词**：这个文本编码器是官方的，不是去掉拒答的 Heretic 版，会拒绝一部分提示词。生图页的模型选项跟着部署走，用的就是它；提示词增强照常能用。
- 改文件或参数：改 `variants` 里 `lowmem` 的 `env`（`MOSS_TE`、`COMFY_ARGS`）和 `downloads`，然后重新部署。

## 页面（page）和 build.js

「创作」里的 MOSS 生图页面是面板按 `plugin.yaml` 的 `page` 一段画出来的：

- `modes`：上面一排生成方式（文生图、一句话改图、按参考图重画、图生图重绘）。每种方式有自己的默认值（`defaults`），`override` 改输入项在这个方式里的样子（名字、提示文字、必填时的提示、图片张数）。
- `inputs`：左边的表单，按顺序画；`section: advanced` 的放进「高级设置」，`modes` 写了的只在这些方式里有。
- `lists`：从选中的机器读的列表（模型文件夹、采样器和调度器、深度模型）。
- `outputs`、`actions`、`progress`：生成的图片、放大看图时的按钮、进度里显示的步骤名。

点「生成」时，面板把表单里的值交给 `build.js`，它返回 ComfyUI 的工作流，面板再交给选中机器上的 ComfyUI。

改 `page` 或 `build.js` 不用重新部署，保存后刷新页面就用上；`page` 以外的部分才要重新部署。保存时面板会检查 `page` 的写法，写错了会指出是哪一行；`build.js` 里的错误显示在页面上，也带行号。完整的写法见「插件」页的「插件编写说明」。

### 改默认值

每个方式的默认值写在 `modes` 里那个方式的 `defaults` 里。例如文生图默认 30 步：

```yaml
    - id: t2i
      …
      defaults: {steps: 30, cfg: 2.5, sampler: er_sde, scheduler: simple, slg: false, slgLayers: "22", slgEnd: 0.5}
```

- 所有方式共用的默认值写在输入项自己的 `default` 里（例如反向提示词、实时预览）。两处都写了的，方式的 `defaults` 优先。
- `defaults` 只能写这个方式里有的输入项；采样器、调度器的默认值要是 `options` 里有的。
- 浏览器会记住表单里的值，记下的值优先于默认值。改了默认值在页面上看不到变化时，打开「高级设置」点「这个方式恢复默认参数」（提示词、反向提示词和 LoRA 不变）。

### 改范围、加选项

- 数字的范围：输入项的 `min`、`max`、`step`。`build.js` 拿到的值已经在范围里，不用跟着改 `build.js`。
- 采样器、调度器：在 `sampler` 或 `scheduler` 的 `options` 里加一行，例如 `- {value: dpmpp_3m_sde, help: 一句说明}`。机器上的 ComfyUI 没有的不会列出来。
- 清晰度：在 `size` 的 `megapixels` 里加一行，例如 `- {value: 6, label: 6 MP}`（0.1～16 之间）。现在有 0.5 / 1 / 1.5 / 2 / 4 MP；官方推荐 1～2 MP，4 MP（2K）是外推，最慢，画面可能不稳。预设比例的边长最大 4096；「自定义」的宽和高最大 2048（2048 × 2048 正好 4 MP），要更大改 `custom` 的 `max`。
- 画面比例：在 `size` 的 `aspects` 里加 `"宽:高"`，例如 `"5:4"`。
- 模型的显示名：扩散模型（`unet`）、文本编码器（`clip`）、VAE（`vae`）的 `names` 里加 `文件名: [显示的名字, 一句说明]`。不再下载的文件写进 `retired`，之前选了它的改回「跟随部署设置」。
- LoRA：最多几行是 `loras` 的 `max`，强度的范围是 `strength`。

### 加一种生成方式

1. 在 `modes` 里照着已有的加一项：`id`（小写字母、数字、`-`、`_`）、`label`（12 个字以内）、`sub`、`color`（coral、honey、blue、pink、mint、grape）、`hint`、`defaults`。
2. 要用图片的：把新方式加进 `images` 的 `modes`，并在这个方式的 `override` 里写 `images: {max: 张数, slots: [第一张的标签, "参考图 {n}"]}`（`{n}` 是第几张）。不用画面比例的写 `size: {aspects: false}`。
3. 其他只在某些方式里有的输入项（例如 `denoise`），把新方式加进它们的 `modes`。
4. 在 `build.js` 里写这个方式的工作流：把 id 加进开头的 `MODES`，在 `graph()` 里加节点；要写进图片参数的值加在 `params()` 里，放大看图时要显示的加在 `describe()` 里。还没写工作流时点「生成」，页面会提示 `build.js` 里还没有这个方式。

### build.js

- 一个普通的脚本，写几个函数，面板按名字调用：
  - `build(form, ctx)`：每张图调用一次。`form.mode` 是方式，`form.values` 是这个方式的表单值，已经按 `page` 处理过：数字在范围里，「跟随部署设置」换成了文件名，种子是这张图的种子，图片是上传后的文件名。返回工作流（`prompt`）、写进图片的参数（`meta`）、机器上缺的文件（`missing`）和缺文件时的说明（`missing_note`）。
  - `validate(form, ctx)`：提交前的检查，返回要提示的问题。
  - `fromParams(params, ctx)`：「复用参数」时把图片里记下的参数变回表单的值。
  - `describe(params, ctx)`：放大看图时旁边的参数表。
  - `expand(form, ctx)`：提示词下面的「扩写」选「机器上的模型」时调用，返回只用文本编码器扩写提示词的工作流（`prompt`）和报出文字的节点（`text`，PreviewAny）。扩写的要求是「设置」里的（`ctx.expandSystem`）。
- `ctx` 里有：选中机器部署时的 env（`ctx.machine.env`，例如 `MOSS_EDIT_LORA`）、从机器读到的列表（`ctx.lists`，名字就是 `page.lists` 里的，读不到的是 `null`；改 `lists` 的名字时 `build.js` 里也要跟着改）、插件的设置（`ctx.settings`）、这张图的文件名前缀（`ctx.job.prefix`）。
- `cg` 是面板给的小工具：`cg.graph()` 搭工作流（`add(节点类型, 输入)` 返回节点 id，`out(id, 第几个输出)` 用来连线），`cg.missing(列表, 文件)` 判断机器上缺不缺这个文件，`cg.label(ctx, 输入项, 值)` 取显示的名字，`cg.error(提示, 输入项)` 给用户一句提示。
- 它在面板的隔离环境里运行：不能联网，拿不到页面和登录状态，一次调用最多 2 秒，也不要依赖上一次调用留下的东西。
- 在「插件」页「编辑」里打开 `build.js` 时可以「试运行」：用页面上的表单跑一次，看生成的工作流、写进图片的参数和缺的文件；出错时可以跳到那一行。
- 写进图片的参数（`meta`）沿用旧生图页的格式，旧图片和新图片都能「复用参数」。

### 进度里的步骤名

`progress.stages` 里写 `节点类型: 显示的名字`，没写的节点显示节点类型。

## 官方文件清单和模板

`moss_data.py` 里：

- `CATALOG`：保存的工作流可能用到的官方文件。ComfyUI 启动后，保存的工作流里用到了哪个、机器上还没有，`background.py` 就在后台下载哪个。
- `TEMPLATES`：放进保存的工作流里的官方模板，每个只放一次，删掉的不会再出现（记录在 `user/default/colab_grabber_templates.json`）。
- `TEMPLATE_SET`、`TEMPLATE_INT8_ENCODER`：官方模板里写的文件名，放进来时换成这台机器下载的文件。
- 用户保存的工作流和其他插件的文件不做批量替换。如果旧工作流指向机器上未下载的编码器，请在对应节点选择已安装的模型。

## 自定义节点

`state/custom_nodes.json` 是一个列表，每项是 `{"name": 文件夹名, "url": git 地址, "commit": 版本}`，保存在面板上，部署了这个插件的机器共用。`setup.py` 只在共享服务尚未启动时安装列表里的节点。装不上或服务已运行时，缺少的节点会记入警告，保留在列表里，不阻断部署。需要这些节点的工作流仍需等节点装好才能使用。要重试，请等队列空闲，停止本机所有共享插件，再先部署 MOSS 生图。`background.py` 只把这台机器上实际新增、更新或删除的节点合并进列表。
