"""Set up Basalt before the agent downloads the selected pack, then serve it on the agent's port."""
import hashlib
import os
import platform
import sys
import tarfile
import tempfile
from pathlib import Path

import cg

VERSION = "v0.7.2"
RELEASE = f"basalt-{VERSION}-linux-x64"
URL = f"https://github.com/jesdga95/basalt/releases/download/{VERSION}/{RELEASE}.tar.gz"
SIZE = 83105208
SHA256 = "2fea0afddfc95f6860628905c8001d6bb1e65e4514ff6e923c8cc241346aa04d"


def check_machine():
    if sys.platform != "linux" or platform.machine() != "x86_64" or sys.version_info < (3, 12):
        raise RuntimeError("Basalt 需要 Linux x86_64 和 Python 3.12 以上版本，请换用 Colab G4")
    try:
        gpu = cg.run(["nvidia-smi", "-i", "0", "--query-gpu=compute_cap", "--format=csv,noheader"],
                     "读取 GPU 计算能力", timeout=30).strip()
    except (OSError, RuntimeError) as e:
        raise RuntimeError(f"无法检查 GPU，请确认已连接 G4：{e}") from None
    if gpu != "12.0":
        raise RuntimeError(f"Qwen4 对话需要 G4（Blackwell，计算能力 12.0），当前为 {gpu}。其他机型可用「对话模型」运行 GGUF。")


def environment():
    env = os.environ.copy()
    for key in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV", "HF_TOKEN", "CIVITAI_TOKEN"):
        env.pop(key, None)
    env["PYTHONNOUSERSITE"] = "1"
    env["LD_LIBRARY_PATH"] = "/usr/local/cuda/lib64" + (":" + env["LD_LIBRARY_PATH"] if env.get("LD_LIBRARY_PATH") else "")
    return env


def unpack(work):
    root = work / RELEASE
    if root.is_dir():
        return root
    cg.step(f"下载并校验 Basalt {VERSION}")
    archive = work / (RELEASE + ".tar.gz")
    fetched = cg.download(URL, archive, size=SIZE, sha256=SHA256, name="Basalt")
    # cg.download skips an existing private file of the right size. Verify it before extracting executables.
    if not fetched:
        with archive.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != SHA256:
                archive.unlink()
                raise RuntimeError("Basalt 安装包校验失败，已清理，请重新部署")
    with tempfile.TemporaryDirectory(dir=work) as staging:
        with tarfile.open(archive, "r:gz") as package:
            package.extractall(staging, filter="data")
        (Path(staging) / RELEASE).rename(root)
    archive.unlink()
    return root


def install(root):
    env = environment()
    try:
        cg.run([root / "bin/basalt", "--version"], "检查 Basalt", timeout=30, env=env)
    except (OSError, RuntimeError) as e:
        raise RuntimeError(f"Basalt 无法运行，请检查 CUDA 13、glibc 2.38 和 GCC 13 运行库：{e}") from None
    python = root / ".venv/bin/python"
    ready = root / ".cg-ready"
    if python.is_file() and ready.is_file():
        cg.log(f"复用本机的 Basalt {VERSION} 和 Python 环境")
        return
    cg.step("安装 Basalt 独立运行环境")
    # Colab may have no ensurepip. Use the host pip to install into the private interpreter.
    cg.run([sys.executable, "-I", "-m", "venv", "--without-pip", root / ".venv"], "创建 Basalt 虚拟环境", env=env)
    cg.run([sys.executable, "-I", "-m", "pip", "--python", python, "install", "--no-user", "--no-input",
            "--disable-pip-version-check", "-q", "-r", root / "requirements.txt"], "安装 Basalt 依赖", env=env)
    ready.touch()


def integer(value, label):
    # Number fields may arrive as JSON floats. Basalt expects integer arguments.
    if int(value) != value:
        raise ValueError(f"{label}请填写整数")
    return int(value)


def options(settings):
    context = integer(settings["context"], "最大上下文")
    parallel = integer(settings["parallel"], "最大并发请求数")
    cache = integer(settings["cache_gib"], "对话停放缓存")
    args = ["--alias", settings["model_name"], "--max-context", str(context), "--max-running", str(parallel),
            "--kv", settings["kv"], "--ple-io", settings["ple_io"], "--conversation-cache-mib", str(cache * 1024)]
    if cache:
        args += ["--conversation-cache-slots", str(integer(settings["cache_slots"], "停放对话数"))]
    if settings["drafter"] == "off":
        args += ["--spec", "0"]
    else:
        args += ["--drafter", settings["drafter"]]
    if settings["vision"]:
        args += ["--vision", "dynamic"]
    return args


def main(action):
    work = Path(os.environ["CG_WORK"])
    args = options(cg.settings())
    if action == "setup":
        cg.step("检查 G4 显卡和运行环境")
        check_machine()
        install(unpack(work))
        return
    root = work / RELEASE
    model = work / "models" / os.environ["MODEL_FILE"]
    cg.step(f"用 Basalt 加载 {model.name}")
    cmd = [str(root / "bin/basalt"), "serve", "--python", str(root / ".venv/bin/python"), "--model", str(model),
           "--host", "127.0.0.1", "--port", os.environ["CG_PORT"], *args]
    os.execve(cmd[0], cmd, environment())


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception as exc:
        cg.error(exc)
        sys.exit(1)
