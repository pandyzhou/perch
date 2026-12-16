"""Shared ComfyUI installation. Run from the detached GPU warm-up or from the
agent, never from a plugin's process. Importing this module only defines paths
and functions; using a text-only plugin needs neither git nor a working venv.
"""
import hashlib
import importlib.metadata
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

COMFY_DIR = Path("/content/ComfyUI")
PYTHON = Path("/content/cg/comfy-venv/bin/python")
REPO = "https://github.com/Comfy-Org/ComfyUI.git"


def step(text):
    print("::step:: " + text, flush=True)


def run(args, what, timeout=300):
    # Colab can inject its own packages through PYTHONPATH, and pip can be
    # configured to write to a user or system directory. Only the venv may change.
    env = os.environ.copy()
    for key in ("PYTHONPATH", "PYTHONHOME", "PYTHONUSERBASE", "VIRTUAL_ENV",
                "PIP_USER", "PIP_TARGET", "PIP_PREFIX", "PIP_ROOT", "PIP_PYTHON"):
        env.pop(key, None)
    env.update(GIT_TERMINAL_PROMPT="0", PYTHONNOUSERSITE="1", PIP_CONFIG_FILE=os.devnull)
    try:
        result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True, errors="replace", env=env, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"{what}超时（超过 {timeout} 秒）") from None
    except OSError as e:
        raise RuntimeError(f"{what}失败：{e}") from e
    if result.returncode:
        raise RuntimeError(f"{what}失败：{result.stdout.strip()[-1500:]}")
    return result.stdout.strip()


def ensure_source():
    if not (COMFY_DIR / "main.py").is_file():
        if COMFY_DIR.exists() and (not COMFY_DIR.is_dir() or any(COMFY_DIR.iterdir())):
            raise RuntimeError(f"{COMFY_DIR} 已有内容但缺少 main.py，未覆盖，请检查工作区")
        step("下载 ComfyUI（含完整历史和版本标签）")
        # Publish the checkout all at once. Never reset, clean or switch an
        # existing checkout: even an older machine can contain user edits.
        with tempfile.TemporaryDirectory(prefix=".cg-comfy-", dir=COMFY_DIR.parent) as tmp:
            checkout = Path(tmp) / "source"
            run(["git", "clone", "-q", REPO, checkout], "下载 ComfyUI")
            if not (checkout / "main.py").is_file():
                raise RuntimeError("下载 ComfyUI 失败：仓库中缺少 main.py")
            checkout.rename(COMFY_DIR)
    if not (COMFY_DIR / ".git").exists():
        return  # a manually installed copy without git metadata
    git = ["git", "-C", COMFY_DIR]
    shallow = run([*git, "rev-parse", "--is-shallow-repository"], "检查 ComfyUI 仓库") == "true"
    tags = run([*git, "tag", "--list", "v[0-9]*"], "检查 ComfyUI 版本标签")
    if shallow or not re.search(r"^v\d+\.\d+\.\d+$", tags, re.MULTILINE):
        step("补全 ComfyUI 历史和版本标签（不切换当前版本）")
        deepen = ["--unshallow"] if shallow else []
        run([*git, "fetch", "-q", *deepen, "--tags", "--no-recurse-submodules", "origin"], "下载 ComfyUI 版本标签")


def fingerprint(requirements):
    # Do not invalidate the environment on a plugin or panel upgrade. Changes
    # to the dependency inputs or Colab's Python / GPU stack do matter.
    digest = hashlib.sha256()
    for value in (sys.version, sys.base_prefix, str(Path(sys.executable).resolve())):
        digest.update(value.encode() + b"\0")
    for name in ("torch", "torchvision", "torchaudio", "triton"):
        try:
            version = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            version = ""
        digest.update(f"{name}={version}\0".encode())
    for req in requirements:
        digest.update(req.name.encode() + b"\0" + req.read_bytes() + b"\0")
    return digest.hexdigest()


def check_venv(venv):
    # Never point pip at a broken venv whose interpreter falls back to the
    # system prefix. The system Python provides pip, even without ensurepip.
    check = ("import sys, pathlib; "
             "sys.exit(0 if sys.prefix != sys.base_prefix and "
             "pathlib.Path(sys.prefix).samefile(sys.argv[1]) and "
             "'include-system-site-packages = true' in (pathlib.Path(sys.prefix) / 'pyvenv.cfg').read_text() else 1)")
    run([PYTHON, "-I", "-c", check, venv], "检查 ComfyUI 隔离环境")


def pip_launchers():
    # --without-pip does not create console scripts. A node invoking plain
    # `pip` or `pip3` must not silently fall through to /usr/local/bin/pip.
    for name in ("pip", "pip3", f"pip{sys.version_info.major}.{sys.version_info.minor}"):
        launcher = PYTHON.with_name(name)
        if not launcher.exists():
            tmp = launcher.with_name(name + ".tmp")
            tmp.write_text(f'#!/bin/sh\nexec "{PYTHON}" -I -m pip "$@"\n', encoding="utf-8")
            tmp.chmod(0o755)
            tmp.replace(launcher)


def ensure_dependencies():
    venv = PYTHON.parents[1]
    marker = venv / ".cg-ready"
    requirements = [COMFY_DIR / "requirements.txt"]
    if not requirements[0].is_file():
        raise RuntimeError("安装 ComfyUI 依赖失败：缺少 requirements.txt")
    manager = COMFY_DIR / "manager_requirements.txt"
    if manager.is_file():
        requirements.append(manager)
    else:
        print("::warn:: 当前 ComfyUI 没有 manager_requirements.txt，保留原版本，不安装 Manager", flush=True)
    signature = fingerprint(requirements)
    if PYTHON.is_file() and marker.is_file() and marker.read_bytes() == signature.encode():
        try:
            check_venv(venv)
            pip_launchers()
            return
        except RuntimeError:
            pass  # repair an interrupted or damaged venv below
    marker.unlink(missing_ok=True)
    step("准备 ComfyUI 隔离环境（复用系统 GPU 库）")
    # A venv is not relocatable: its executables contain absolute shebangs.
    # Create/repair it in place, serialized by the lock; publish only the marker.
    run([sys.executable, "-I", "-m", "venv", "--system-site-packages", "--without-pip", venv],
        "创建 ComfyUI 隔离环境")
    check_venv(venv)
    pip_launchers()
    step("安装 ComfyUI 基础依赖和 Manager")
    args = [sys.executable, "-I", "-m", "pip", "--python", PYTHON, "install", "--no-user",
            "--disable-pip-version-check", "--no-input", "-q"]
    for req in requirements:
        args.extend(["-r", req])
    run(args, "安装 ComfyUI 依赖", timeout=1200)
    tmp = marker.with_suffix(".tmp")
    tmp.write_bytes(signature.encode())
    tmp.replace(marker)


def ensure():
    import fcntl  # the installation target is Linux

    root = PYTHON.parents[2]
    root.mkdir(parents=True, exist_ok=True)
    with (root / "comfy-setup.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            step("等待本机正在进行的 ComfyUI 安装")
            fcntl.flock(lock, fcntl.LOCK_EX)
        ensure_source()
        ensure_dependencies()
    print("ComfyUI 运行环境已就绪", flush=True)


def preinstall(since):
    """Detached supervisor. GNU timeout owns a process group including any
    git/pip children. Hand the outcome to the next ordinary keep-alive, even
    when the machine has no agent and no way to reach the panel directly.
    """
    result = PYTHON.parents[2] / f"comfy-setup-{int(since)}.result"
    try:
        code = subprocess.call(["timeout", "--kill-after=15s", "30m", sys.executable, "-I", "-u", __file__])
    except OSError as error:
        print(f"启动 ComfyUI 预装失败：{error}", flush=True)
        code = 1
    status = "ok" if code == 0 else "failed"
    if code in (124, 137):
        print("ComfyUI 预装超时，部署插件时将重试", flush=True)
        status = "timeout"
    tmp = result.with_suffix(".tmp")
    tmp.write_text(status, encoding="ascii")
    tmp.replace(result)
    return code


if __name__ == "__main__":
    try:
        if len(sys.argv) == 3 and sys.argv[1] == "--preinstall":
            sys.exit(preinstall(sys.argv[2]))
        ensure()
    except Exception as error:
        print(f"::error:: ComfyUI 环境准备失败：{error}", flush=True)
        sys.exit(1)
