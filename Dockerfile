# syntax=docker/dockerfile:1

# ---------- build the Rust web app ----------
FROM rust:1-bookworm AS builder
WORKDIR /src

# Cache dependencies separately from the source.
COPY Cargo.toml ./
RUN mkdir src && echo 'fn main() {}' > src/main.rs \
    && cargo build --release \
    && rm -rf src

COPY src ./src
COPY static ./static
RUN touch src/main.rs && cargo build --release

# ---------- runtime: Python + official Colab CLI ----------
FROM python:3.12-slim-bookworm

# Pin a CLI version with --build-arg COLAB_CLI_VERSION=x.y.z (empty = latest).
ARG COLAB_CLI_VERSION=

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
    TZ_OFFSET_HOURS=8

COPY --from=builder /src/target/release/colab-grabber /usr/local/bin/colab-grabber

VOLUME ["/data"]
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["colab-grabber"]
