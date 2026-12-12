# MOSS 生图（moss-image）

在机器上安装 [ComfyUI](https://github.com/Comfy-Org/ComfyUI) 和 MOSS-Image 的模型，启动 ComfyUI。面板通过代理程序访问它：「创作」里的 MOSS 生图页面用它出图，也可以直接打开 ComfyUI 的页面。

- 工作流和 ComfyUI 的设置在所有机器之间共用一份，一台机器上保存的，其他机器几秒内就能看到。
- 上传的图片和「素材库」的上传是同一批文件；生成的图片会传回面板，放进「素材库」。
- 在一台机器上用 ComfyUI-Manager 装的自定义节点会被记下来，下一台机器部署时自动安装。

## 文件

| 文件 | 作用 |
| --- | --- |
| `plugin.yaml` | 插件说明：模型组合（variants）、要下载的文件、同步的文件夹、启动方式 |
| `moss_data.py` | 官方模型文件清单（`CATALOG`）、官方工作流模板和模板里的文件名替换 |
| `setup.py` | 部署时运行：停掉旧的 ComfyUI，安装 ComfyUI、它的依赖和记下的自定义节点 |
| `start.sh` | 启动 ComfyUI（先运行 `prepare.py`） |
| `prepare.py` | ComfyUI 启动前：放入官方工作流、把旧的文本编码器文件名换成现在用的、把 ComfyUI 的网页文件交给面板缓存 |
| `background.py` | ComfyUI 启动后一直运行：记下自定义节点的变化，下载保存的工作流用到的官方文件 |

## 部署时的顺序

1. 恢复 `state`（里面的 `custom_nodes.json` 是记下的自定义节点）。
2. 运行 `setup.py`。
3. 恢复工作流、设置和上传的图片。
4. 下载这个组合的模型（DiT、VAE）和共用的文本编码器，再下载「额外模型」里的文件。
5. 运行 `start.sh`，等 `/system_stats` 有响应。
6. 后台下载生图页要用的文件（编辑和控制用的 LoRA、深度模型），启动 `background.py`。

ComfyUI 装在 `/content/ComfyUI`（和旧版本同一个位置）。插件自己的文件在机器上的 `/content/cg/plugins/moss-image/`：`pkg/` 是这些文件，`run/` 里有 `setup.log`、`service.log`、`background.log`。

## 换模型文件

每个组合（`variants` 里的一项）自己下载 DiT 和 VAE，文本编码器写在下面的 `downloads` 里，两个组合共用。换一个文件：

1. 改 `url`，`size` 改成新文件准确的字节数（HuggingFace 文件页面上能看到；不知道就删掉 `size` 这一行，有文件就算下载好了）。
2. 文件名写在 `env` 里：组合的 `MOSS_DIT`、`MOSS_VAE`，`machine.env` 的 `MOSS_TE`。`path` 用的就是这些名字，官方模板和旧工作流里的文件名也会换成它们。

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
    downloads:
      - url: https://huggingface.co/…/xxx.safetensors
        path: ${COMFY_DIR}/models/diffusion_models/${MOSS_DIT}
        size: 123456789
```

自动选的时候按顺序取第一个 `when` 符合的组合，所以有 `when` 的写在前面。

注意：第一阶段的生图页面（旧页面）里还写着 `standard` 和 `quality` 两套文件名，新加的组合或换掉的文件，生图页面要到第二阶段才会跟着变；在 ComfyUI 页面里用不受影响。

## 官方文件清单和模板

`moss_data.py` 里：

- `CATALOG`：保存的工作流可能用到的官方文件。ComfyUI 启动后，保存的工作流里用到了哪个、机器上还没有，`background.py` 就在后台下载哪个。
- `TEMPLATES`：放进保存的工作流里的官方模板，每个只放一次，删掉的不会再出现（记录在 `user/default/colab_grabber_templates.json`）。
- `TEMPLATE_SET`、`TEMPLATE_INT8_ENCODER`：官方模板里写的文件名，放进来时换成这台机器下载的文件。
- `OLD_TEXT_ENCODER`：以前用的文本编码器，保存的工作流里写着它的，启动前换成现在用的。

## 自定义节点

`state/custom_nodes.json` 是一个列表，每项是 `{"name": 文件夹名, "url": git 地址, "commit": 版本}`，和工作流一样保存在面板上、所有机器共用。`setup.py` 部署时安装列表里的节点（装不上的跳过，下次部署再试）；`background.py` 把这台机器上新装、更新或删掉的节点改进列表，别的机器记下的不受影响。
