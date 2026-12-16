"""Prepare MOSS for the machine's shared ComfyUI after state, user and input were restored.
The agent owns ComfyUI and runs us with its Python before starting or attaching to the service.
"""
import json
import os
import sys
import tempfile
from pathlib import Path

import cg
import prepare
from background import read_shared, valid_node

COMFY = Path(os.environ.get("COMFY_DIR") or "/content/ComfyUI")
# the old agent's record of the outputs it had sent
OLD_SENT = Path("/tmp/colab_grabber_comfy_sync.json")


def node_requirements(d, name):
    req = d / "requirements.txt"
    if req.is_file():
        cg.run([sys.executable, "-m", "pip", "install", "-q", "--no-input", "--disable-pip-version-check",
                "-r", str(req)], f"安装节点 {name} 的依赖", timeout=180)


def install_nodes():
    """Never change the node tree or the Python environment underneath a running service."""
    root = COMFY / "custom_nodes"
    running = os.environ.get("CG_COMFY_RUNNING") == "1"
    try:
        nodes = read_shared()
    except (OSError, ValueError, RecursionError) as e:
        cg.warn(f"无法读取自定义节点列表，已跳过恢复：{e}")
        return
    deferred = []
    for n in nodes:
        if not isinstance(n, dict) or not valid_node(n.get("name"), n.get("url")):
            continue
        name, url = n["name"], n["url"]
        try:
            d = root / name
            if running:
                if not d.is_dir():
                    deferred.append(name)
                continue
            if d.is_dir():  # keep local edits, but the shared venv may be new
                node_requirements(d, name)
                continue
            cg.step(f"安装自定义节点 {name}")
            root.mkdir(exist_ok=True)
            # A failed clone, checkout or install must not leave a half-installed node to load.
            with tempfile.TemporaryDirectory(dir=root, suffix=".disabled") as tmp:
                node = Path(tmp) / name
                cg.run(["git", "clone", "-q", "--", url, str(node)], f"克隆节点 {name} ",
                       timeout=90, env=dict(os.environ, GIT_TERMINAL_PROMPT="0"))
                if n.get("commit"):
                    cg.run(["git", "-C", str(node), "checkout", "-q", "--detach", str(n["commit"])],
                           f"切换节点 {name} 到记录的版本", timeout=30)
                node_requirements(node, name)
                node.rename(d)
        except Exception as e:
            cg.warn(f"节点 {name} 安装失败，已跳过：{str(e)[-300:]}")
    if deferred:
        cg.warn("共享 ComfyUI 正在运行。如需补装节点，请等队列空闲后停止本机所有 ComfyUI 插件，"
                f"再先部署 MOSS 生图。本次跳过：{'、'.join(deferred)}")


def keep_old_sent():
    """A machine that ran the old agent: what it sent stays sent, so the agent's output sync does
    not send every generated image again ($CG_RUN/sync-output.json is that sync's memory)."""
    run = os.environ.get("CG_RUN")
    memory = Path(run) / "sync-output.json" if run else None
    if memory is None or memory.exists() or not OLD_SENT.is_file():
        return
    try:
        sent = json.loads(OLD_SENT.read_text()).get("output") or {}
        memory.write_text(json.dumps({"path": str(COMFY / "output"), "known": sent}), encoding="utf-8")
        cg.log(f"沿用旧版本记下的已传回文件（{len(sent)} 个），不会重复上传")
    except (OSError, ValueError, AttributeError):
        pass


def main():
    cg.step("准备 MOSS 生图")
    install_nodes()
    keep_old_sent()
    prepare.main()


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        cg.error(e)
        sys.exit(1)
