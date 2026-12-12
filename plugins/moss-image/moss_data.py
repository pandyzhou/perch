"""MOSS-Image 插件的数据：官方模型文件清单和官方工作流模板。

这里的表可以直接改，脚本不用动。每种模型组合自己下载的 DiT、VAE 和共用的文本编码器写在
plugin.yaml 里（variants 和 downloads），文件名通过 MOSS_DIT、MOSS_TE、MOSS_VAE 传到这里。
"""
import os

HF_MOSS = "https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main"
HF_MOGE = "https://huggingface.co/Comfy-Org/MoGe/resolve/main"


def _moss(folder, file, size):
    # the repository keeps each file in a folder named like its folder under ComfyUI/models
    return {"folder": folder, "file": file, "size": size, "url": f"{HF_MOSS}/{folder}/{file}"}


# 保存的工作流可能用到的官方文件：Comfy-Org/MOSS-Image 仓库里的（不含以前用的 w4a8 文本编码器），
# 加上颜色/深度控制模板要的深度模型。ComfyUI 启动后，保存的工作流里用到哪个、机器上还没有，就在后台下载哪个。
# folder：ComfyUI/models 下的文件夹；file：文件名；size：准确的字节数（用来判断下载完整）；url：下载链接。
CATALOG = [
    _moss("diffusion_models", "moss_image_base_bf16.safetensors", 10_164_655_808),
    _moss("diffusion_models", "moss_image_base_int8_convrot.safetensors", 5_413_698_958),
    _moss("diffusion_models", "moss_image_sft_bf16.safetensors", 10_164_655_808),
    _moss("diffusion_models", "moss_image_sft_int8_convrot.safetensors", 5_413_698_958),
    _moss("text_encoders", "qwen3.5_9b_bf16.safetensors", 19_306_312_328),
    _moss("text_encoders", "qwen3.5_9b_int8_convrot.safetensors", 9_748_121_532),
    _moss("vae", "flux2-vae.safetensors", 336_211_292),
    _moss("vae", "flux2-vae_small.safetensors", 249_521_340),
    _moss("loras", "moss_image_color_depth_control.safetensors", 313_063_368),
    _moss("loras", "moss_image_edit_lora_rank_64_bf16.safetensors", 297_382_216),
    {"folder": "geometry_estimation", "file": "moge_3_vitg_fp16.safetensors", "size": 2_501_605_198,
     "url": f"{HF_MOGE}/geometry_estimation/moge_3_vitg_fp16.safetensors"},
]

# 放进保存的工作流里的 ComfyUI 官方 MOSS-Image 模板，每个只放一次（用户删掉的不会再出现）。
# （GitHub 上 workflow_templates 仓库里的模板名，保存成的文件名）
TEMPLATE_BASE = "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates"
TEMPLATES = [
    ("image_moss_image_t2i", "MOSS-Image_T2I.json"),
    ("image_moss_image_edit", "MOSS-Image_Edit.json"),
    ("image_moss_image_color_depth_control", "MOSS-Image_Control.json"),
]

# 官方模板里写的 DiT、文本编码器和 VAE……
TEMPLATE_SET = [
    "moss_image_sft_int8_convrot.safetensors",
    "qwen3.5_9b_w4a8_gptq.safetensors",
    "flux2-vae_small.safetensors",
]
# ……以及控制模板里写的另一个（更大的）文本编码器。放进来时都换成这台机器下载的文件，模板就不会要求额外下载。
TEMPLATE_INT8_ENCODER = "qwen3.5_9b_int8_convrot.safetensors"

# 以前两种组合都用的文本编码器：保存的工作流里还写着它的，换成现在用的（MOSS_TE）。
OLD_TEXT_ENCODER = "qwen3.5_9b_w4a8_gptq.safetensors"

# user/default 下记录「哪些官方模板已经放过」的文件
TEMPLATE_MARK = "colab_grabber_templates.json"


# ---- helpers: usually nothing to change below

def chosen():
    """DiT, text encoder and VAE this machine got (plugin.yaml: MOSS_DIT, MOSS_TE, MOSS_VAE)."""
    return [os.environ.get("MOSS_DIT", ""), os.environ.get("MOSS_TE", ""), os.environ.get("MOSS_VAE", "")]


def template_remap(files=None):
    """Official template file -> the chosen one, so that a seeded template needs no other download."""
    files = files or chosen()
    remap = {}
    for official, mine in zip(TEMPLATE_SET, files):
        if mine and official != mine:
            remap[official] = mine
    if files[1]:
        remap[TEMPLATE_INT8_ENCODER] = files[1]
    return remap


def renames(files=None):
    """Old file -> current file, for saved workflows."""
    te = (files or chosen())[1]
    return {OLD_TEXT_ENCODER: te} if te and te != OLD_TEXT_ENCODER else {}
