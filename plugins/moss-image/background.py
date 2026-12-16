"""MOSS-Image plugin background loop: started once ComfyUI is ready, it runs until the plugin stops.
Every half minute:
- custom nodes installed, updated or removed on this machine (through ComfyUI-Manager) are
  recorded in state/custom_nodes.json; the shared `state` sync carries the list to the panel and
  to the other machines, and setup.py installs it on the next machine;
- official MOSS-Image files (moss_data.CATALOG) that saved workflows use are downloaded."""
import json
import os
import subprocess
import time
from pathlib import Path

import cg
import moss_data as data

COMFY = Path(os.environ.get("COMFY_DIR") or "/content/ComfyUI")
WORKFLOWS = COMFY / "user" / "default" / "workflows"
NODES = Path(cg.expand("state/custom_nodes.json"))
EVERY = 30
NOTE_NODES = {"Note", "MarkdownNote"}


# ---------------------------------------------------------------- custom nodes

def git(d, *args):
    r = subprocess.run(["git", "-C", str(d), *args], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    return r.stdout.strip() if r.returncode == 0 else ""


def valid_node(name, url):
    # what the panel accepted before (comfy.rs save_nodes); ComfyUI-Manager comes with ComfyUI
    return (isinstance(name, str) and bool(name) and not any(c in name for c in ("/", "\\", "\0"))
            and name not in (".", "..") and name.lower() != "comfyui-manager"
            and isinstance(url, str) and url.startswith(("https://", "http://", "git@")))


def installed_nodes():
    root, nodes = COMFY / "custom_nodes", []
    if root.is_dir():
        for d in sorted(root.iterdir()):
            if not d.is_dir() or not (d / ".git").exists() or d.name.endswith(".disabled"):
                continue
            url = git(d, "remote", "get-url", "origin")
            if valid_node(d.name, url):
                nodes.append({"name": d.name, "url": url, "commit": git(d, "rev-parse", "HEAD")})
    return nodes


def merge(shared, before, now):
    """This machine's changes (before -> now) applied to the shared list: what other machines
    recorded meanwhile stays."""
    def key(n):
        name = n.get("name") if isinstance(n, dict) else None
        return name if isinstance(name, str) else None

    was = {n["name"]: n for n in before}
    is_ = {n["name"]: n for n in now}
    # A failed or deferred restore was never in `before`: it is not a local removal.
    removed = was.keys() - is_.keys()
    out = [n for n in shared if key(n) not in removed]
    index = {key(n): i for i, n in enumerate(out)}
    for name, n in is_.items():
        if was.get(name) != n:
            if name in index:
                out[index[name]] = n
            elif len(out) < 300:  # limit additions, never truncate a longer saved list
                index[name] = len(out)
                out.append(n)
    return out


def read_shared():
    try:
        nodes = json.loads(NODES.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    # Only a missing file is a fresh list. On a read error, setup skips the restore and
    # the background loop retries the same local changes rather than replacing saved nodes.
    if not isinstance(nodes, list):
        raise ValueError("自定义节点记录不是列表")
    return nodes


def write_shared(nodes):
    # the same form the panel kept (a list of {name, url, commit}); the sync skips the .tmp file
    NODES.parent.mkdir(parents=True, exist_ok=True)
    tmp = NODES.with_name(NODES.name + ".tmp")
    tmp.write_text(json.dumps(nodes, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, NODES)


def record_nodes(before):
    now = installed_nodes()
    if now == before:
        return now
    shared = read_shared()
    merged = merge(shared, before, now)
    if merged != shared:
        write_shared(merged)
        names = {n["name"] for n in now}
        added = [n["name"] for n in now if n not in before]
        removed = [n["name"] for n in before if n["name"] not in names]
        parts = []
        if added:
            parts.append("安装或更新了 " + "、".join(added))
        if removed:
            parts.append("删除了 " + "、".join(removed))
        cg.log("已记下这台机器上自定义节点的变化：" + "；".join(parts))
    return now


# ---------------------------------------------------------------- official files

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
    used = set()
    if WORKFLOWS.is_dir():
        for p in WORKFLOWS.rglob("*.json"):
            try:
                workflow_files(json.loads(p.read_text(encoding="utf-8", errors="ignore")), used)
            except (OSError, ValueError):
                pass
    return [m for m in data.CATALOG if m["file"] in used]


retry_at = {}  # file -> (failures, time of the next attempt)


def download_catalog():
    """Official files the saved workflows use: needed whatever the chosen weights."""
    for m in referenced_catalog():
        dst = COMFY / "models" / m["folder"] / m["file"]
        # fetch_file checks existing models under the same lock as the agent's downloads.
        if retry_at.get(m["file"], (0, 0))[1] > time.time():
            continue
        started = []

        def announce(done, total, m=m):
            if not started:  # only once the download really runs (not when another has the file)
                started.append(True)
                cg.log(f"后台下载保存的工作流用到的官方文件 {m['file']}（{m['size'] / 2**30:.1f} GB）")

        try:
            got = cg.fetch_file(m["url"], dst, size=m["size"], name=m["file"], on_progress=announce, wait=False)
        except cg.Busy:
            continue  # the agent (or another script) is downloading it right now
        except Exception as e:
            n = retry_at.get(m["file"], (0, 0))[0] + 1
            retry_at[m["file"]] = (n, time.time() + min(30 * 2 ** n, 3600))
            cg.warn(f"{m['file']} 下载失败，稍后重试：{str(e)[-200:]}")
            continue
        retry_at.pop(m["file"], None)
        if got:
            cg.log(f"已下载 {m['file']}")


def main():
    before = installed_nodes()
    while True:
        # the first round waits too: the agent's own background downloads start first
        time.sleep(EVERY)
        try:
            before = record_nodes(before)
        except Exception as e:
            cg.warn(f"记录自定义节点失败：{e}")
        try:
            download_catalog()
        except Exception as e:
            cg.warn(f"下载官方文件失败：{e}")


if __name__ == "__main__":
    main()
