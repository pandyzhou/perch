#!/usr/bin/env bash
# MOSS-Image plugin: start ComfyUI. It listens on 127.0.0.1 only, on the port the agent picked;
# the panel reaches it through the agent.
set -u
python3 "$CG_PKG/prepare.py"
cd "$COMFY_DIR" || exit 1
args=(--listen 127.0.0.1 --port "$CG_PORT" --enable-compress-response-body)
if [ -f manager_requirements.txt ]; then
  args+=(--enable-manager)  # ComfyUI-Manager comes with ComfyUI now
fi
export CUDA_CACHE_MAXSIZE=4294967296
# the absolute path lets setup.py find a ComfyUI left running; COMFY_ARGS is split into words on purpose
# shellcheck disable=SC2086
exec python3 "$COMFY_DIR/main.py" "${args[@]}" ${COMFY_ARGS:-}
