"""MOSS-Image plugin, run by setup.py after the shared user folder was restored:
- the official MOSS-Image workflows join the saved ones, once each;
- only new templates have their model names adapted; never rewrite existing user files;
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
                # ComfyUI may already be serving another plugin. Never overwrite a workflow
                # saved in the shared workspace while this template was downloading.
                with target.open("x", encoding="utf-8") as f:
                    f.write(text)
                added.append(name)
            except FileExistsError:
                pass
            except Exception as e:
                cg.warn(f"官方工作流 {name} 下载失败，请稍后在 ComfyUI 中手动打开工作流：{e}")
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
    for fn in (seed_templates, write_mirror):
        try:
            fn()
        except Exception as e:
            cg.warn(f"启动前的准备出了问题（不影响使用）：{e}")


if __name__ == "__main__":
    main()
