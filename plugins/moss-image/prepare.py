"""MOSS-Image plugin, run by start.sh before ComfyUI starts (after the panel's files were restored):
- the official MOSS-Image workflows join the saved ones, once each;
- saved workflows naming the old text encoder get the current one;
- ComfyUI's frontend is offered to the panel's mirror ($CG_RUN/mirror.json).
It never fails: ComfyUI runs without any of this."""
import json
import os
import urllib.request
from pathlib import Path

import cg
import moss_data as data

COMFY = Path(os.environ.get("COMFY_DIR") or "/content/ComfyUI")
USER = COMFY / "user" / "default"
WORKFLOWS = USER / "workflows"


def seed_templates():
    """A template the user deleted does not come back: the mark file remembers what was put."""
    mark = USER / data.TEMPLATE_MARK
    try:
        done = set(json.loads(mark.read_text(encoding="utf-8")))
    except Exception:
        done = set()
    before, added = set(done), []
    remap = data.template_remap()
    for src, name in data.TEMPLATES:
        if not name or name in done or "/" in name:
            continue
        target = WORKFLOWS / name
        if not target.exists():
            try:
                url = f"{data.TEMPLATE_BASE}/{src}.json"
                with urllib.request.urlopen(urllib.request.Request(url, headers=cg.UA), timeout=30) as r:
                    text = r.read().decode("utf-8")
                for old, new in remap.items():
                    text = text.replace(old, new)
                json.loads(text)
                WORKFLOWS.mkdir(parents=True, exist_ok=True)
                target.write_text(text, encoding="utf-8")
                added.append(name)
            except Exception as e:
                cg.log(f"官方工作流 {name} 下载失败（不影响使用）：{e}")
                continue
        done.add(name)
    if done != before:
        try:
            mark.parent.mkdir(parents=True, exist_ok=True)
            mark.write_text(json.dumps(sorted(done)), encoding="utf-8")
        except OSError:
            pass
    if added:
        cg.log("已放入 ComfyUI 官方 MOSS-Image 工作流：" + "、".join(added))


def rename_weights():
    """A saved workflow that still names a file this plugin no longer downloads would ask for a
    missing file: point it at the current one. The user sync sends the rewritten workflow back."""
    renames = data.renames()
    if not renames or not WORKFLOWS.is_dir():
        return
    changed = []
    for p in sorted(WORKFLOWS.rglob("*.json")):
        try:
            text = p.read_text(encoding="utf-8")
            new = text
            for old, current in renames.items():
                new = new.replace(old, current)
            if new == text:
                continue
            json.loads(new)
            p.write_text(new, encoding="utf-8")
            changed.append(p.relative_to(WORKFLOWS).as_posix())
        except (OSError, ValueError):
            continue
    if changed:
        cg.log("已把保存的工作流里的旧模型文件名换成现在用的：" + "、".join(changed))


def write_mirror():
    """The panel serves ComfyUI's frontend itself once it has a copy, so only API calls take the
    long way to this machine."""
    run = os.environ.get("CG_RUN")
    if not run:
        return
    try:
        import importlib.metadata as md
        import comfyui_frontend_package as fp
        version = md.version("comfyui-frontend-package")
    except Exception:
        return
    static = Path(fp.__file__).parent / "static"
    if not (static / "index.html").is_file():
        return
    target = Path(run) / "mirror.json"
    tmp = target.with_name("mirror.json.tmp")
    tmp.write_text(json.dumps({"dir": str(static), "version": version}), encoding="utf-8")
    os.replace(tmp, target)


def main():
    for fn in (seed_templates, rename_weights, write_mirror):
        try:
            fn()
        except Exception as e:
            cg.warn(f"启动前的准备出了问题（不影响使用）：{e}")


if __name__ == "__main__":
    main()
