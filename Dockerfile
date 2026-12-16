# syntax=docker/dockerfile:1
# The binary is not built here: CI builds it in rust:<version>-slim-bookworm (the version is the channel of
# rust-toolchain.toml; the same glibc as this image) and hands it in as dist/colab-grabber. To build the image by hand, put such a release binary there first.
# The page is inside the binary: build the front end before it (cd web && npm ci && npm run build, so that
# web/dist exists), then cargo build --release with REQUIRE_WEB_DIST=1 (without it a missing web/dist
# gives a binary with no page).

# ---------- fetch MiSans webfont (pre-split by unicode-range) ----------
FROM alpine:3 AS fonts
ARG MISANS_VERSION=4.1.0
WORKDIR /fonts
RUN set -eux; apk add --no-cache curl findutils; \
    base="https://cdn.jsdelivr.net/npm/misans@${MISANS_VERSION}/lib/Normal"; \
    for spec in Bold:700 Heavy:900; do \
        name="${spec%%:*}"; weight="${spec##*:}"; \
        curl -fsSL --retry 3 "$base/MiSans-$name.min.css" -o "$name.css"; \
        grep -o "MiSans-$name\.[0-9]*\.woff2" "$name.css" | sort -u \
            | xargs -P 8 -I{} curl -fsSL --retry 3 "$base/{}" -o "{}"; \
        sed -i "s/font-weight:[0-9]*/font-weight:$weight/g; s#url('#url('/fonts/#g" "$name.css"; \
    done; \
    cat Bold.css Heavy.css > misans.css; rm Bold.css Heavy.css; \
    test "$(ls *.woff2 | wc -l)" -gt 150

# ---------- runtime: Python + official Colab CLI ----------
FROM python:3.12-slim-bookworm

# The Colab CLI the panel drives, at a fixed version: the panel reads its output, so a newer CLI is taken
# on purpose, by changing this line (or --build-arg COLAB_CLI_VERSION=x.y.z; empty = the latest).
ARG COLAB_CLI_VERSION=0.8.1

RUN apt-get update \
    && apt-get install -y --no-install-recommends tini ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# keyrings.alt gives the CLI a file-based keyring, since a container has no
# desktop secret service; the token file lives in the /data volume.
RUN pip install --no-cache-dir \
        "google-colab-cli${COLAB_CLI_VERSION:+==${COLAB_CLI_VERSION}}" \
        keyrings.alt \
    && colab version

ENV HOME=/data \
    DATA_DIR=/data \
    XDG_DATA_HOME=/data/.local/share \
    XDG_CONFIG_HOME=/data/.config \
    PYTHON_KEYRING_BACKEND=keyrings.alt.file.PlaintextKeyring \
    PYTHONUNBUFFERED=1 \
    BIND=0.0.0.0:8080 \
    TZ_OFFSET_HOURS=8 \
    FONTS_DIR=/app/fonts \
    BUILTIN_PLUGINS_DIR=/app/plugins

COPY --chmod=755 dist/colab-grabber /usr/local/bin/colab-grabber
COPY --from=fonts /fonts /app/fonts
COPY fonts/ /app/fonts/
COPY plugins/ /app/plugins/

VOLUME ["/data"]
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["colab-grabber"]
