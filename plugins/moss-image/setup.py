"""MOSS-Image plugin setup: ComfyUI, its requirements and the custom nodes recorded in
state/custom_nodes.json. Safe to run again: a machine prepared before (also by the old agent at the
same place) is reused."""
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import cg

COMFY = Path(os.environ.get("COMFY_DIR") or "/content/ComfyUI")
NODES = Path(cg.expand("state/custom_nodes.json"))
# ComfyUI and public tunnels of the old layout: the panel's old agent and the standalone launcher
OLD_PROCESSES = [b"/content/ComfyUI/main.py", b"main.py --listen 0.0.0.0 --port 8188", b"comfy_keepalive_daemon.py",
                 b"/content/cloudflared", b"/content/frpc_linux_amd64"]
# the old agent's record of the outputs it had sent
OLD_SENT = Path("/tmp/colab_grabber_comfy_sync.json")


def alive(pid):
    try:
        with open(f"/proc/{pid}/stat", "rb") as f:
            return f.read().rsplit(b")", 1)[1].split()[0] != b"Z"
    except (OSError, IndexError):
        return False


def owner(pid):
    """The plugin whose service a process belongs to, or None when no agent started it."""
    try:
        with open(f"/proc/{pid}/environ", "rb") as f:
            for item in f.read().split(b"\0"):
                if item.startswith(b"CG_PLUGIN="):
                    return item[len(b"CG_PLUGIN="):].decode(errors="replace")
    except OSError:
        pass
    return None


def stop_old_comfy():
    """Free the GPU memory: a ComfyUI left from before (this plugin's or the old layout's) and the
    standalone launcher's public tunnels, which must not stay up now that the panel is the only way
    in. Another plugin's service is left alone."""
    needles = set(OLD_PROCESSES) | {str(COMFY / "main.py").encode()}
    mine = os.environ.get("CG_PLUGIN", "")
    pids = []
    for d in os.listdir("/proc"):
        if not d.isdigit() or int(d) == os.getpid():
            continue
        try:
            with open(f"/proc/{d}/cmdline", "rb") as f:
                cmd = f.read().replace(b"\0", b" ")
        except OSError:
            continue
        if any(n in cmd for n in needles) and owner(d) in (None, mine):
            pids.append(int(d))
    if not pids:
        return
    for sig, wait in ((signal.SIGTERM, 15), (signal.SIGKILL, 5)):
        for pid in pids:
            try:
                os.kill(pid, sig)
            except OSError:
                pass
        end = time.time() + wait
        while time.time() < end and any(alive(p) for p in pids):
            time.sleep(0.5)
        if not any(alive(p) for p in pids):
            break
    cg.log(f"已停止旧的 ComfyUI / 公网隧道进程（{len(pids)} 个）")
    if any(alive(p) for p in pids):
        cg.warn("有旧的 ComfyUI 进程没能结束，显存可能不够")


def ensure_comfy():
    if (COMFY / "main.py").is_file():
        cg.log("ComfyUI 已安装，跳过克隆")
    else:
        cg.step("安装 ComfyUI")
        cg.run(["git", "clone", "-q", "--depth", "1", "https://github.com/Comfy-Org/ComfyUI.git", str(COMFY)],
               "克隆 ComfyUI ")
    cg.step("安装 ComfyUI 依赖")
    cg.run([sys.executable, "-m", "pip", "install", "-q", "-r", str(COMFY / "requirements.txt")], "安装 ComfyUI 依赖")
    manager_req = COMFY / "manager_requirements.txt"
    if manager_req.is_file():
        cg.run([sys.executable, "-m", "pip", "install", "-q", "-r", str(manager_req)], "安装 ComfyUI-Manager ")


def load_nodes():
    try:
        nodes = json.loads(NODES.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [n for n in nodes if isinstance(n, dict)] if isinstance(nodes, list) else []


def install_nodes():
    """The custom nodes recorded by every machine (background.py keeps the list)."""
    cg.step("安装自定义节点")
    root = COMFY / "custom_nodes"
    root.mkdir(exist_ok=True)
    for n in load_nodes():
        name, url = str(n.get("name") or ""), str(n.get("url") or "")
        if not url or not name or "/" in name or name in (".", ".."):
            continue
        d = root / name
        try:
            if not d.exists():
                cg.log(f"安装节点 {name}")
                cg.run(["git", "clone", "-q", url, str(d)], f"克隆节点 {name} ")
                if n.get("commit"):
                    subprocess.run(["git", "-C", str(d), "checkout", "-q", str(n["commit"])],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            req = d / "requirements.txt"
            if req.is_file():
                cg.run([sys.executable, "-m", "pip", "install", "-q", "-r", str(req)], f"安装节点 {name} 的依赖")
        except Exception as e:
            cg.warn(f"节点 {name} 安装失败，已跳过：{str(e)[-300:]}")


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
    cg.step("准备 ComfyUI")
    stop_old_comfy()
    ensure_comfy()
    install_nodes()
    keep_old_sent()


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        cg.error(e)
        sys.exit(1)
