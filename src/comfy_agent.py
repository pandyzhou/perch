#!/usr/bin/env python3
"""Colab Grabber ComfyUI agent.

Started detached on the held machine by the panel. It installs ComfyUI and the
MOSS-Image weights, restores the account's workflows / settings / uploads and
custom nodes from the panel, starts ComfyUI on 127.0.0.1 and connects back to the
panel over a WebSocket. The panel forwards its (logged-in) users' requests to
ComfyUI through that connection, so ComfyUI is never exposed to the internet.
Files created on the machine (workflows, settings, uploads, outputs) and the list
of installed custom nodes are copied back to the panel, so the next machine
starts where this one stopped.

Configuration comes as JSON in the CG_COMFY environment variable.
"""
import asyncio
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

CFG = json.loads(os.environ["CG_COMFY"])
BASE = CFG["url"].rstrip("/")
TOKEN = CFG["token"]
COMFY = Path("/content/ComfyUI")
PORT = 8188
COMFY_LOG = Path("/content/comfyui.log")
SYNC_STATE = Path("/tmp/colab_grabber_comfy_sync.json")
UA = {"User-Agent": "colab-grabber-comfy-agent"}
DIRS = {"user": COMFY / "user" / "default", "input": COMFY / "input", "output": COMFY / "output"}
MAX_FILE = {"user": 50 << 20, "input": 200 << 20, "output": 1 << 30}
SKIP_DIRS = {"__pycache__", ".ipynb_checkpoints"}
SKIP_USER = ("ComfyUI-Manager/cache/",)
KIND_LABEL = {"user": "工作流和设置", "input": "上传的文件", "output": "生成的文件"}
UPLOAD_CHUNK = 8 << 20
TEMPLATE_MARK = "colab_grabber_templates.json"  # under user/default: official workflows already put in place
MODEL_FOLDERS = {"loras", "checkpoints", "diffusion_models", "text_encoders", "vae", "upscale_models",
                 "controlnet", "embeddings", "clip_vision", "style_models", "unet", "clip"}
BODY_CHUNK = 256 << 10

# tunnel frames: 1 byte type + 4 byte stream id + payload
T_HTTP_REQ, T_HTTP_BODY, T_HTTP_END = 0x01, 0x02, 0x03
T_WS_OPEN, T_WS_TEXT, T_WS_BIN, T_WS_CLOSE = 0x10, 0x11, 0x12, 0x13
T_CANCEL, T_STOP = 0x20, 0x21
R_HEAD, R_BODY, R_END, R_ERR = 0x81, 0x82, 0x83, 0x84
R_WS_OPENED, R_WS_TEXT, R_WS_BIN, R_WS_CLOSE = 0x90, 0x91, 0x92, 0x93

STOP = threading.Event()
COMFY_PROC = [None]
MODEL_LOCK = threading.Lock()


class Revoked(Exception):
    """The panel no longer accepts this agent's token."""


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def api(method, path, body=None, ctype=None, timeout=60, raw=False):
    headers = {"Authorization": "Bearer " + TOKEN, **UA}
    if ctype:
        headers["Content-Type"] = ctype
    req = urllib.request.Request(BASE + path, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = r.read()
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 410):
            raise Revoked() from None
        raise
    if raw:
        return data
    return json.loads(data) if data else None


_last_progress = [0.0]


def report(step=None, progress=None, line=None, phase=None, error=None, force=False):
    """Tell the panel how the deployment goes (best effort; progress is throttled)."""
    if progress is not None and step is None and line is None and not force:
        if time.time() - _last_progress[0] < 2:
            return
        _last_progress[0] = time.time()
    if step:
        log("== " + step)
    if line:
        log(line)
    payload = {k: v for k, v in (("step", step), ("progress", progress), ("line", line),
                                  ("phase", phase), ("error", error)) if v is not None}
    try:
        api("POST", "/api/comfy/agent/status", json.dumps(payload).encode(), "application/json", timeout=20)
    except Revoked:
        raise
    except Exception as e:
        log(f"status report failed: {e}")


def run(cmd, what, timeout=1800):
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    if p.returncode != 0:
        raise RuntimeError(f"{what}失败：\n{(p.stdout or '')[-1500:]}")
    return p.stdout


def tail(path, n=3000):
    try:
        return path.read_text(errors="ignore")[-n:]
    except OSError:
        return ""


def port_open():
    try:
        with socket.create_connection(("127.0.0.1", PORT), timeout=1):
            return True
    except OSError:
        return False


def kill_matching(needles):
    me = os.getpid()
    killed = 0
    for d in os.listdir("/proc"):
        if not d.isdigit() or int(d) == me:
            continue
        try:
            with open(f"/proc/{d}/cmdline", "rb") as f:
                cmd = f.read().replace(b"\0", b" ")
        except OSError:
            continue
        if any(n in cmd for n in needles):
            try:
                os.kill(int(d), signal.SIGTERM)
                killed += 1
            except OSError:
                pass
    return killed


# ---------------------------------------------------------------- deployment

def stop_old_comfy():
    """Start from a clean ComfyUI: our own earlier instance, or one started by the
    standalone launcher script together with its public tunnels (which must not
    stay up now that the panel is the only way in)."""
    n = kill_matching([b"/content/ComfyUI/main.py", b"main.py --listen 0.0.0.0 --port 8188",
                       b"comfy_keepalive_daemon.py", b"/content/cloudflared", b"/content/frpc_linux_amd64"])
    if n:
        report(line=f"已停止旧的 ComfyUI / 公网隧道进程（{n} 个）")
    for _ in range(30):
        if not port_open():
            return
        time.sleep(0.5)
    raise RuntimeError("8188 端口一直被占用，旧的 ComfyUI 没能结束")


def ensure_comfy():
    if (COMFY / "main.py").is_file():
        report(line="ComfyUI 已安装，跳过克隆")
    else:
        report(step="安装 ComfyUI")
        run(["git", "clone", "-q", "--depth", "1", "https://github.com/Comfy-Org/ComfyUI.git", str(COMFY)],
            "克隆 ComfyUI ")
    report(step="安装 ComfyUI 依赖")
    run([sys.executable, "-m", "pip", "install", "-q", "-r", str(COMFY / "requirements.txt")], "安装 ComfyUI 依赖")
    manager_req = COMFY / "manager_requirements.txt"
    if manager_req.is_file():
        run([sys.executable, "-m", "pip", "install", "-q", "-r", str(manager_req)], "安装 ComfyUI-Manager ")


def safe_rel(rel):
    parts = rel.replace("\\", "/").split("/")
    if not parts or any(p in ("", ".", "..") for p in parts):
        return None
    return "/".join(parts)


def restore(kind):
    """Copy the panel's files of this kind onto the machine; returns them as the sync baseline."""
    root = DIRS[kind]
    root.mkdir(parents=True, exist_ok=True)
    files = api("GET", f"/api/comfy/agent/files?kind={kind}") or []
    baseline, fetched = {}, 0
    for f in files:
        rel = safe_rel(f["path"])
        if not rel:
            continue
        target = root / rel
        size, mtime = int(f["size"]), int(f["mtime"])
        try:
            st = target.stat()
            if st.st_size == size and int(st.st_mtime) == mtime:
                baseline[rel] = [size, mtime]
                continue
        except OSError:
            pass
        q = urllib.parse.urlencode({"kind": kind, "path": rel})
        data = api("GET", f"/api/comfy/agent/file?{q}", raw=True, timeout=600)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(target.name + ".cgtmp")
        tmp.write_bytes(data)
        os.utime(tmp, (mtime, mtime))
        os.replace(tmp, target)
        baseline[rel] = [size, mtime]
        fetched += 1
    if files:
        report(line=f"{KIND_LABEL[kind]}：共 {len(files)} 个，新拉取 {fetched} 个")
    return baseline


def seed_templates():
    """Put ComfyUI's official MOSS-Image workflows among the account's saved workflows, each
    once: a workflow the user deleted does not come back."""
    wf = DIRS["user"] / "workflows"
    mark = DIRS["user"] / TEMPLATE_MARK
    try:
        done = set(json.loads(mark.read_text(encoding="utf-8")))
    except Exception:
        done = set()
    before, added = set(done), []
    for t in CFG.get("templates") or []:
        name = t.get("name") or ""
        if not name or name in done or "/" in name:
            continue
        target = wf / name
        if not target.exists():
            try:
                with urllib.request.urlopen(urllib.request.Request(t["url"], headers=UA), timeout=30) as r:
                    text = r.read().decode("utf-8")
                for old, new in (t.get("remap") or {}).items():
                    text = text.replace(old, new)
                json.loads(text)
                wf.mkdir(parents=True, exist_ok=True)
                target.write_text(text, encoding="utf-8")
                added.append(name)
            except Exception as e:
                report(line=f"官方工作流 {name} 下载失败（不影响使用）：{e}")
                continue
        done.add(name)
    if done != before:
        try:
            mark.parent.mkdir(parents=True, exist_ok=True)
            mark.write_text(json.dumps(sorted(done)), encoding="utf-8")
        except OSError:
            pass
    if added:
        report(line="已放入 ComfyUI 官方 MOSS-Image 工作流：" + "、".join(added))


def rename_weights():
    """Weights the panel downloads in place of others ("renames": old file -> new file): a saved
    workflow that still names an old file is pointed at the new one, or it would ask for a file
    that is not there. The sync sends the rewritten workflow back to the panel."""
    renames = CFG.get("renames") or {}
    wf = DIRS["user"] / "workflows"
    if not renames or not wf.is_dir():
        return
    changed = []
    for p in sorted(wf.rglob("*.json")):
        try:
            text = p.read_text(encoding="utf-8")
            new = text
            for old, current in renames.items():
                new = new.replace(old, current)
            if new == text:
                continue
            json.loads(new)
            p.write_text(new, encoding="utf-8")
            changed.append(p.relative_to(wf).as_posix())
        except (OSError, ValueError):
            continue
    if changed:
        report(line="已把保存的工作流里的旧模型文件名换成现在用的：" + "、".join(changed))


def install_nodes():
    nodes = api("GET", "/api/comfy/agent/nodes") or []
    root = COMFY / "custom_nodes"
    root.mkdir(exist_ok=True)
    for n in nodes:
        name, url = n.get("name") or "", n.get("url") or ""
        if not url or not name or "/" in name or name in (".", ".."):
            continue
        d = root / name
        try:
            if not d.exists():
                report(line=f"安装节点 {name}")
                run(["git", "clone", "-q", url, str(d)], f"克隆节点 {name} ")
                if n.get("commit"):
                    subprocess.run(["git", "-C", str(d), "checkout", "-q", n["commit"]],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            req = d / "requirements.txt"
            if req.is_file():
                run([sys.executable, "-m", "pip", "install", "-q", "-r", str(req)], f"安装节点 {name} 的依赖")
        except Exception as e:
            report(line=f"⚠️ 节点 {name} 安装失败，已跳过：{str(e)[-300:]}")


def ensure_aria2():
    if shutil.which("aria2c"):
        return True
    for cmd in (["apt-get", "install", "-y", "-qq", "aria2"], ["apt-get", "update", "-qq"],
                ["apt-get", "install", "-y", "-qq", "aria2"]):
        subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if shutil.which("aria2c"):
            return True
    return False


def fetch(url, dst, size, aria, on_progress):
    tmp = dst.with_name(dst.name + ".part")
    if aria:
        cmd = ["aria2c", "-q", "--allow-overwrite=true", "--auto-file-renaming=false", "--continue=true",
               "-x", "16", "-s", "16", "-k", "8M", "--file-allocation=none", "--max-tries=5", "--retry-wait=3",
               "-d", str(dst.parent), "-o", tmp.name, url]
        p = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        while p.poll() is None:
            time.sleep(2)
            try:
                on_progress(min(size, tmp.stat().st_blocks * 512))
            except OSError:
                pass
        if p.returncode == 0 and tmp.is_file():
            os.replace(tmp, dst)
            (dst.parent / (tmp.name + ".aria2")).unlink(missing_ok=True)
            return
        report(line=f"aria2c 下载 {dst.name} 失败，改用普通下载")
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r, open(tmp, "wb") as f:
        got = 0
        while True:
            chunk = r.read(4 << 20)
            if not chunk:
                break
            f.write(chunk)
            got += len(chunk)
            on_progress(got)
    os.replace(tmp, dst)


NOTE_NODES = {"Note", "MarkdownNote"}


def workflow_files(o, found):
    """File names a workflow's nodes are set to use: their widget values (UI format, subgraphs
    included) or inputs (API format); a file only mentioned in a note does not count."""
    if isinstance(o, dict):
        values = []
        if o.get("type") not in NOTE_NODES:
            for key in ("widgets_values", "widgets_values_named"):
                w = o.get(key)
                values += list(w.values()) if isinstance(w, dict) else w if isinstance(w, list) else []
        if "class_type" in o and isinstance(o.get("inputs"), dict):
            values += list(o["inputs"].values())
        for v in values:
            if isinstance(v, str) and len(v) < 300:
                found.add(v.replace("\\", "/").rsplit("/", 1)[-1])
        for v in o.values():
            workflow_files(v, found)
    elif isinstance(o, list):
        for v in o:
            workflow_files(v, found)
    return found


def referenced_catalog():
    """Official MOSS-Image files the saved workflows use: needed whatever the chosen weight set."""
    wf = DIRS["user"] / "workflows"
    used = set()
    if wf.is_dir():
        for p in wf.rglob("*.json"):
            try:
                workflow_files(json.loads(p.read_text(encoding="utf-8", errors="ignore")), used)
            except (OSError, ValueError):
                pass
    return [m for m in CFG.get("catalog") or [] if m["file"] in used]


def model_ok(m):
    try:
        return (COMFY / "models" / m["folder"] / m["file"]).stat().st_size == m["size"]
    except OSError:
        return False


def download_models():
    """The chosen MOSS-Image weights: ComfyUI starts once they are there."""
    todo = [m for m in CFG.get("models") or [] if not model_ok(m)]
    if not todo:
        report(line="模型已在机器上，跳过下载")
        return
    total = sum(m["size"] for m in todo)
    report(step=f"下载模型（共 {total / 2**30:.1f} GB）")
    aria = ensure_aria2()
    done = 0
    for m in todo:
        dst = COMFY / "models" / m["folder"] / m["file"]
        dst.parent.mkdir(parents=True, exist_ok=True)
        fetch(m["url"], dst, m["size"], aria, lambda n, base=done: report(progress=round((base + n) * 100 / total, 1)))
        if not model_ok(m):
            raise RuntimeError(f"{m['file']} 下载不完整")
        done += m["size"]
        report(line=f"已下载 {m['file']}")
    report(progress=100, force=True)


_retry_at = {}  # file -> (failures, time of the next attempt)


def download_background():
    """Official files besides the chosen weights, fetched while ComfyUI already runs: what the
    image page needs (editing, redrawing from a reference) and what the saved workflows use."""
    todo, seen = [], set()
    for m in (CFG.get("background") or []) + referenced_catalog():
        key = (m["folder"], m["file"])
        if key in seen or model_ok(m):
            continue
        seen.add(key)
        if _retry_at.get(m["file"], (0, 0))[1] <= time.time():
            todo.append(m)
    if not todo:
        return
    total = sum(m["size"] for m in todo)
    report(line=f"后台下载官方模型（共 {total / 2**30:.1f} GB）：" + "、".join(m["file"] for m in todo))
    aria = ensure_aria2()
    for m in todo:
        dst = COMFY / "models" / m["folder"] / m["file"]
        dst.parent.mkdir(parents=True, exist_ok=True)
        try:
            fetch(m["url"], dst, m["size"], aria, lambda n: None)
            if not model_ok(m):
                raise RuntimeError("文件大小不对")
            _retry_at.pop(m["file"], None)
            report(line=f"已下载 {m['file']}")
        except Revoked:
            raise
        except Exception as e:
            n = _retry_at.get(m["file"], (0, 0))[0] + 1
            _retry_at[m["file"]] = (n, time.time() + min(30 * 2 ** n, 3600))
            report(line=f"⚠️ {m['file']} 下载失败，稍后重试：{str(e)[-200:]}")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_auth(url, headers, dst, size, on_progress):
    """Credentials go to the original site only: follow its redirect (to a signed storage
    link) ourselves, without them."""
    if not headers:
        return fetch(url, dst, size, ensure_aria2(), on_progress)
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        r = opener.open(urllib.request.Request(url, headers={**UA, **headers}), timeout=60)
    except urllib.error.HTTPError as e:
        location = e.headers.get("Location")
        if e.code in (301, 302, 303, 307, 308) and location:
            return fetch(urllib.parse.urljoin(url, location), dst, size, ensure_aria2(), on_progress)
        if e.code in (401, 403):
            raise RuntimeError(f"没有下载权限（HTTP {e.code}），检查令牌是否正确") from None
        raise
    tmp = dst.with_name(dst.name + ".part")
    with r, open(tmp, "wb") as f:
        got = 0
        while True:
            chunk = r.read(4 << 20)
            if not chunk:
                break
            f.write(chunk)
            got += len(chunk)
            on_progress(got)
    os.replace(tmp, dst)


def download_extras():
    """Extra models the user added in the panel (LoRAs from Civitai, files on HuggingFace...)."""
    with MODEL_LOCK:
        data = api("GET", "/api/comfy/agent/models") or {}
        for m in data.get("models") or []:
            folder, name = m.get("folder", ""), m.get("filename", "")
            if folder not in MODEL_FOLDERS or not name or "/" in name or "\\" in name or name.startswith("."):
                continue
            dst = COMFY / "models" / folder / name
            if dst.is_file() and dst.stat().st_size > 0:
                continue
            dst.parent.mkdir(parents=True, exist_ok=True)
            size = int(m.get("size") or 0)
            label = m.get("name") or name
            report(line=f"下载额外模型 {label}" + (f"（约 {size / 2**20:.0f} MB）" if size else ""))
            try:
                fetch_auth(m["url"], m.get("headers") or {}, dst, max(size, 1), lambda n: None)
                report(line=f"已下载额外模型 {name}（放在 {folder}）")
            except Revoked:
                raise
            except Exception as e:
                report(line=f"⚠️ 额外模型 {name} 下载失败：{str(e)[-300:]}")


def watch_models():
    """Right away, then every half minute: official files still missing, and models added in
    the panel while this machine runs."""
    first = True
    while first or not STOP.wait(30):
        first = False
        try:
            with MODEL_LOCK:
                download_background()
            download_extras()
        except Revoked:
            STOP.set()
            return
        except Exception as e:
            log(f"models: {e}")


def start_comfy():
    args = [sys.executable, str(COMFY / "main.py"), "--listen", "127.0.0.1", "--port", str(PORT),
            "--enable-compress-response-body"]
    if (COMFY / "manager_requirements.txt").is_file():
        args.append("--enable-manager")
    args += CFG.get("extra_args") or []
    logf = open(COMFY_LOG, "ab")
    env = dict(os.environ, CUDA_CACHE_MAXSIZE="4294967296")
    COMFY_PROC[0] = subprocess.Popen(args, cwd=str(COMFY), stdout=logf, stderr=subprocess.STDOUT,
                                     stdin=subprocess.DEVNULL, env=env, start_new_session=True)
    deadline = time.time() + 600
    while time.time() < deadline:
        if COMFY_PROC[0].poll() is not None:
            raise RuntimeError("ComfyUI 启动后退出了：\n" + tail(COMFY_LOG))
        if port_open():
            report(line="ComfyUI 已启动")
            return
        time.sleep(1)
    raise RuntimeError("ComfyUI 启动超时：\n" + tail(COMFY_LOG))


def mirror_frontend():
    """Copy ComfyUI's frontend files to the panel once per version: the panel then serves
    them itself and only API calls cross the long way between this machine and the panel."""
    try:
        import importlib.metadata as md
        import comfyui_frontend_package as fp
        version = md.version("comfyui-frontend-package")
        static = Path(fp.__file__).parent / "static"
        if not (static / "index.html").is_file():
            return
    except Exception as e:
        log(f"frontend package not found: {e}")
        return
    q = urllib.parse.urlencode({"version": version})
    try:
        if not (api("GET", f"/api/comfy/agent/static?{q}") or {}).get("have"):
            report(line=f"正在把 ComfyUI 前端 {version} 复制到面板（之后打开页面会快很多）")
            tgz = Path("/tmp/colab_grabber_frontend.tgz")
            with tarfile.open(tgz, "w:gz", compresslevel=6) as tf:
                tf.add(str(static), arcname=".")
            size = tgz.stat().st_size
            with open(tgz, "rb") as f:
                offset = 0
                while offset < size:
                    chunk = f.read(UPLOAD_CHUNK)
                    qq = urllib.parse.urlencode({"version": version, "offset": offset, "total": size})
                    api("PUT", f"/api/comfy/agent/static?{qq}", chunk, "application/octet-stream", timeout=600)
                    offset += len(chunk)
            tgz.unlink(missing_ok=True)
        api("POST", f"/api/comfy/agent/static?{q}", b"", "application/octet-stream")
        report(line=f"ComfyUI 前端 {version} 已由面板直接提供")
    except Revoked:
        STOP.set()
    except Exception as e:
        log(f"frontend mirror failed: {e}")


def stop_comfy():
    p = COMFY_PROC[0]
    if p is not None and p.poll() is None:
        p.terminate()
        try:
            p.wait(timeout=15)
        except subprocess.TimeoutExpired:
            p.kill()


# ---------------------------------------------------------------- file sync

class Sync(threading.Thread):
    """Every few seconds: copies new and changed files back to the panel, and fetches the
    workflows, settings and uploads other machines saved there meanwhile."""

    def __init__(self, baselines):
        super().__init__(daemon=True)
        try:
            saved = json.loads(SYNC_STATE.read_text())
        except Exception:
            saved = {}
        self.known = {
            "user": baselines.get("user", {}),
            "input": baselines.get("input", {}),
            "output": saved.get("output", {}),
        }
        self.pending = {}
        self.nodes_sig = None
        self.nodes_at = 0.0

    def scan(self, kind):
        root, out = DIRS[kind], {}
        if not root.exists():
            return out
        for dirpath, dirnames, filenames in os.walk(root, followlinks=True):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
            for fn in filenames:
                if fn.endswith((".cgtmp", ".part", ".aria2", ".tmp")):
                    continue
                p = Path(dirpath) / fn
                rel = p.relative_to(root).as_posix()
                if kind == "user" and rel.startswith(SKIP_USER):
                    continue
                try:
                    st = p.stat()
                except OSError:
                    continue
                if st.st_size <= MAX_FILE[kind]:
                    out[rel] = [st.st_size, int(st.st_mtime)]
        return out

    def upload(self, kind, rel, size, mtime):
        with open(DIRS[kind] / rel, "rb") as f:
            offset = 0
            while True:
                chunk = f.read(UPLOAD_CHUNK)
                q = urllib.parse.urlencode({"kind": kind, "path": rel, "offset": offset, "total": size, "mtime": mtime})
                api("PUT", f"/api/comfy/agent/file?{q}", chunk, "application/octet-stream", timeout=300)
                offset += len(chunk)
                if offset >= size or not chunk:
                    return

    def pass_once(self):
        for kind in ("user", "input", "output"):
            current, known = self.scan(kind), self.known[kind]
            for rel, sig in current.items():
                if known.get(rel) == sig:
                    continue
                key = (kind, rel)
                if self.pending.get(key) != sig:  # still being written? wait for one more scan
                    self.pending[key] = sig
                    continue
                try:
                    self.upload(kind, rel, sig[0], sig[1])
                    known[rel] = sig
                    self.pending.pop(key, None)
                except Revoked:
                    raise
                except Exception as e:
                    log(f"upload {kind}/{rel} failed: {e}")
            if kind != "output":  # outputs stay on the panel even when removed here
                for rel in [r for r in known if r not in current]:
                    try:
                        api("DELETE", "/api/comfy/agent/file?" + urllib.parse.urlencode({"kind": kind, "path": rel}))
                        known.pop(rel, None)
                    except Revoked:
                        raise
                    except Exception as e:
                        log(f"delete {kind}/{rel} failed: {e}")
        # what other machines saved (other machines can run their own ComfyUI on the same files)
        for kind in ("user", "input"):
            self.pull(kind)
        try:
            SYNC_STATE.write_text(json.dumps({"output": self.known["output"]}))
        except OSError:
            pass
        if time.time() - self.nodes_at > 60:
            self.sync_nodes()

    @staticmethod
    def sig_of(path):
        try:
            st = path.stat()
        except OSError:
            return None
        return [st.st_size, int(st.st_mtime)]

    def pull(self, kind):
        """Fetch the files the panel has in another version than this machine last saw, and
        remove those it no longer has. A file changed here and not sent yet is left alone:
        its upload goes first, and the last one saved wins."""
        root, known = DIRS[kind], self.known[kind]
        remote = {}
        for f in api("GET", f"/api/comfy/agent/files?kind={kind}") or []:
            rel = safe_rel(f["path"])
            if rel and not (kind == "user" and rel.startswith(SKIP_USER)) and int(f["size"]) <= MAX_FILE[kind]:
                remote[rel] = [int(f["size"]), int(f["mtime"])]
        fetched = removed = 0
        for rel, sig in remote.items():
            if known.get(rel) == sig:
                continue
            target = root / rel
            local = self.sig_of(target)
            if local == sig:
                known[rel] = sig
                continue
            if local is not None and local != known.get(rel):
                continue
            q = urllib.parse.urlencode({"kind": kind, "path": rel})
            data = api("GET", f"/api/comfy/agent/file?{q}", raw=True, timeout=600)
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp = target.with_name(target.name + ".cgtmp")
            tmp.write_bytes(data)
            os.utime(tmp, (sig[1], sig[1]))
            os.replace(tmp, target)
            known[rel] = sig
            self.pending.pop((kind, rel), None)
            fetched += 1
        for rel in [r for r in known if r not in remote]:
            target = root / rel
            if self.sig_of(target) == known[rel]:
                try:
                    target.unlink()
                    removed += 1
                except OSError:
                    pass
            known.pop(rel, None)
        if fetched or removed:
            log(f"pulled {kind}: {fetched} fetched, {removed} removed")

    def sync_nodes(self):
        self.nodes_at = time.time()
        root, nodes = COMFY / "custom_nodes", []
        if root.is_dir():
            for d in sorted(root.iterdir()):
                if not d.is_dir() or not (d / ".git").exists() or d.name.endswith(".disabled"):
                    continue
                if d.name.lower() == "comfyui-manager":  # built into ComfyUI (--enable-manager)
                    continue

                def git(*a):
                    r = subprocess.run(["git", "-C", str(d), *a], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
                    return r.stdout.strip() if r.returncode == 0 else ""

                url = git("remote", "get-url", "origin")
                if url:
                    nodes.append({"name": d.name, "url": url, "commit": git("rev-parse", "HEAD")})
        sig = json.dumps(nodes, sort_keys=True)
        if sig != self.nodes_sig:
            api("PUT", "/api/comfy/agent/nodes", sig.encode(), "application/json")
            self.nodes_sig = sig

    def run(self):
        while not STOP.is_set():
            try:
                self.pass_once()
            except Revoked:
                log("token revoked (sync)")
                STOP.set()
                return
            except Exception as e:
                log(f"sync error: {e}")
            STOP.wait(5)


# ---------------------------------------------------------------- tunnel

async def serve(ws, http):
    import aiohttp

    out = asyncio.Queue(maxsize=256)
    streams, tasks = {}, {}

    async def emit(kind, sid, payload=b""):
        await out.put(bytes([kind]) + sid.to_bytes(4, "big") + payload)

    async def sender():
        while True:
            await ws.send_bytes(await out.get())

    async def do_http(sid, head, q):
        try:
            chunks = []
            while True:
                c = await q.get()
                if c is None:
                    break
                chunks.append(c)
            body = b"".join(chunks)
            # only the client's own Accept-Encoding: bodies are passed through still encoded
            async with http.request(head["m"], f"http://127.0.0.1:{PORT}{head['p']}", headers=head.get("h") or [],
                                    data=body or None, allow_redirects=False,
                                    skip_auto_headers=("Accept-Encoding",)) as r:
                hdrs = [[k.decode("latin-1"), v.decode("latin-1")] for k, v in r.raw_headers]
                await emit(R_HEAD, sid, json.dumps({"s": r.status, "h": hdrs}).encode())
                async for chunk in r.content.iter_chunked(BODY_CHUNK):
                    await emit(R_BODY, sid, chunk)
            await emit(R_END, sid)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            await emit(R_ERR, sid, json.dumps({"e": f"{type(e).__name__}: {e}"}).encode())
        finally:
            streams.pop(sid, None)
            tasks.pop(sid, None)

    async def do_ws(sid, head, q):
        opened = False
        try:
            async with http.ws_connect(f"ws://127.0.0.1:{PORT}{head['p']}", max_msg_size=0, compress=0) as cws:
                opened = True
                await emit(R_WS_OPENED, sid, b'{"ok":true}')

                async def pump_in():
                    while True:
                        m = await q.get()
                        if m is None:
                            await cws.close()
                            return
                        kind, data = m
                        if kind == T_WS_TEXT:
                            await cws.send_str(data.decode("utf-8", "replace"))
                        else:
                            await cws.send_bytes(data)

                pin = asyncio.create_task(pump_in())
                try:
                    async for msg in cws:
                        if msg.type == aiohttp.WSMsgType.TEXT:
                            await emit(R_WS_TEXT, sid, msg.data.encode())
                        elif msg.type == aiohttp.WSMsgType.BINARY:
                            await emit(R_WS_BIN, sid, msg.data)
                        else:
                            break
                finally:
                    pin.cancel()
            await emit(R_WS_CLOSE, sid)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            if opened:
                await emit(R_WS_CLOSE, sid)
            else:
                await emit(R_WS_OPENED, sid, json.dumps({"ok": False, "e": str(e)}).encode())
        finally:
            streams.pop(sid, None)
            tasks.pop(sid, None)

    send_task = asyncio.create_task(sender())
    try:
        async for msg in ws:
            if msg.type != aiohttp.WSMsgType.BINARY:
                if msg.type in (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.CLOSED, aiohttp.WSMsgType.ERROR):
                    break
                continue
            d = msg.data
            if len(d) < 5:
                continue
            kind, sid, p = d[0], int.from_bytes(d[1:5], "big"), d[5:]
            q = streams.get(sid)
            if kind in (T_HTTP_REQ, T_WS_OPEN):
                q = asyncio.Queue()
                streams[sid] = q
                handler = do_http if kind == T_HTTP_REQ else do_ws
                tasks[sid] = asyncio.create_task(handler(sid, json.loads(p), q))
            elif kind == T_HTTP_BODY and q is not None:
                q.put_nowait(p)
            elif kind in (T_HTTP_END, T_WS_CLOSE) and q is not None:
                q.put_nowait(None)
            elif kind in (T_WS_TEXT, T_WS_BIN) and q is not None:
                q.put_nowait((kind, p))
            elif kind == T_CANCEL:
                t = tasks.pop(sid, None)
                if t is not None:
                    t.cancel()
                streams.pop(sid, None)
            elif kind == T_STOP:
                log("stop requested by the panel")
                stop_comfy()
                STOP.set()
                break
    finally:
        for t in list(tasks.values()):
            t.cancel()
        send_task.cancel()


async def tunnel():
    import aiohttp

    ws_url = BASE.replace("https://", "wss://", 1).replace("http://", "ws://", 1) + "/api/comfy/agent/ws"
    backoff = 1
    timeout = aiohttp.ClientTimeout(total=None, sock_connect=30)
    async with aiohttp.ClientSession(auto_decompress=False, timeout=timeout) as http:
        while not STOP.is_set():
            try:
                async with http.ws_connect(ws_url, headers={"Authorization": "Bearer " + TOKEN, **UA},
                                           heartbeat=20, max_msg_size=0, compress=0) as ws:
                    backoff = 1
                    log("tunnel connected")
                    await serve(ws, http)
                    log("tunnel closed")
            except aiohttp.WSServerHandshakeError as e:
                if e.status in (401, 403, 410):
                    log("token revoked (tunnel)")
                    STOP.set()
                    break
                log(f"tunnel handshake failed: HTTP {e.status}")
            except asyncio.CancelledError:
                raise
            except Exception as e:
                log(f"tunnel error: {e!r}")
            if not STOP.is_set():
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 30)


async def watchdog():
    loop = asyncio.get_running_loop()
    while not STOP.is_set():
        await asyncio.sleep(10)
        p = COMFY_PROC[0]
        if p is not None and p.poll() is not None and not STOP.is_set():
            log("ComfyUI exited, restarting")
            try:
                await loop.run_in_executor(None, lambda: report(line="⚠️ ComfyUI 意外退出，正在重启"))
                await loop.run_in_executor(None, start_comfy)
            except Exception as e:
                log(f"restart failed: {e}")


async def run_async():
    tasks = [asyncio.create_task(tunnel()), asyncio.create_task(watchdog())]
    while not STOP.is_set():
        await asyncio.sleep(1)
    for t in tasks:
        t.cancel()


def main():
    try:
        report(phase="deploying", step="准备")
        stop_old_comfy()
        ensure_comfy()
        report(step="恢复工作流、设置和上传的文件")
        baselines = {kind: restore(kind) for kind in ("user", "input")}
        seed_templates()
        rename_weights()
        report(step="安装自定义节点")
        install_nodes()
        download_models()
        report(step="下载额外模型")
        download_extras()
        report(step="启动 ComfyUI")
        start_comfy()
        report(step="连接面板")
    except Revoked:
        log("token revoked during deployment")
        stop_comfy()
        return
    except Exception as e:
        log(f"deployment failed: {e}")
        try:
            report(phase="failed", error=str(e)[-2000:])
        except Exception:
            pass
        return
    Sync(baselines).start()
    threading.Thread(target=mirror_frontend, daemon=True).start()
    threading.Thread(target=watch_models, daemon=True).start()
    try:
        asyncio.run(run_async())
    finally:
        # only a revoked token or the panel's stop request end the agent: ComfyUI goes too
        STOP.set()
        stop_comfy()
        log("agent stopped")


if __name__ == "__main__":
    main()
