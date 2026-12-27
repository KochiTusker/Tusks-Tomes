# syntax=docker/dockerfile:1.7
#
# Tusk's Tomes as a container image. Build from the repository root:
#   docker build -f docker/image/Dockerfile -t tusks-tomes:local .
# or let compose do it: docker compose -f docker/compose.yaml build
#
# Everything a native install decides on the user's PC (which Python, which
# Whisper packages, which CLI versions) is decided here, once, so every PC
# that runs this image runs the same bytes.
#
# Nothing optional is in it: what only some users need (Claude Code, Codex) is
# fetched when they first ask for it. Adding weight here is a decision, never
# an accident: the size budget is a test.
#
# Layers go from the least to the most often changed, so an app update
# downloads only the top layers and never the Whisper environment again:
# OS packages -> Whisper -> app -> build identity -> sign-in gate.
#
# The build context is filtered by Dockerfile.dockerignore, an allowlist, so a
# file not named there cannot reach the image.

#
# One Dockerfile, two processor families (docker buildx --platform):
#   linux/amd64  Intel and AMD PCs and Intel Macs. Whisper runs on an NVIDIA
#                card (cuDNN and cuBLAS are in the image) and on the processor.
#   linux/arm64  Apple Silicon Macs and ARM Linux. No CUDA exists there, so
#                Whisper runs on the processor.

# The base image, by digest: Node 24.24.0 (LTS) on Debian bookworm with Python 3.11,
# the base the image of 2026-12-17 was built and tested on. A tag alone
# moves whenever Docker Hub republishes it, so two builds of one commit could
# run a different Node or Debian; the digest never moves. Tusk's Vault pins
# the same digest, so both run the same Node. A pin also holds back Node and
# Debian security fixes, so move it with each release build that has a few
# weeks behind it: pull the new node:24-bookworm-slim, put its digest here and
# in Vault's Dockerfile, rebuild and run the container suite on both.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

# ---- Build the client bundle and the server --------------------------------
# Its output is plain JavaScript, so it always runs on the builder's own
# processor; an arm64 image never runs vite under emulation.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
WORKDIR /tomes/Tusks-Tomes
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# ---- The image people run ----------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV DEBIAN_FRONTEND=noninteractive \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /tomes/Tusks-Tomes

# Whisper: faster-whisper and what it runs on, at the versions in
# whisper-constraints.txt, in the folder the app looks in
# (vendor/python-venv). The setup script of a native install also installs
# PyTorch, about 3.5 GB that faster-whisper never calls (the transcription
# script treats it as optional), so the environment is made here instead.
#
# On amd64, cuDNN and cuBLAS come from NVIDIA's own packages. They are what
# lets the engine use an NVIDIA card; a card's driver does not include them,
# and a container cannot borrow them from the PC. No driver is in the image:
# that is the PC's, and the launcher checks it is recent enough.
COPY docker/image/whisper-constraints.txt /tomes/whisper-constraints.txt
ARG TARGETARCH
# /tomes/whisper-site names the venv's site-packages whatever Python version
# Debian ships, so the paths below need no version number. The last line
# fails the build if a dependency ever brings PyTorch back.
RUN export PIP_CONSTRAINT=/tomes/whisper-constraints.txt \
 && python3 -m venv vendor/python-venv \
 && vendor/python-venv/bin/pip install --upgrade pip \
 && if [ "$TARGETARCH" = "amd64" ]; then card="nvidia-cublas-cu12 nvidia-cudnn-cu12"; else card=""; fi \
 && vendor/python-venv/bin/pip install faster-whisper ctranslate2 $card \
 && ln -s "$(vendor/python-venv/bin/python -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')" /tomes/whisper-site \
 && vendor/python-venv/bin/pip freeze > /tomes/whisper-packages.txt \
 && vendor/python-venv/bin/python -c 'import faster_whisper, ctranslate2' \
 && ! vendor/python-venv/bin/python -c 'import torch' 2>/dev/null
# CTranslate2 loads cuBLAS and cuDNN by name, from these folders. On arm64
# they do not exist and the variable does nothing.
ENV LD_LIBRARY_PATH=/tomes/whisper-site/nvidia/cublas/lib:/tomes/whisper-site/nvidia/cudnn/lib
RUN if [ "$TARGETARCH" = "amd64" ]; then \
      test -d /tomes/whisper-site/nvidia/cublas/lib && test -d /tomes/whisper-site/nvidia/cudnn/lib; \
    fi
# The transcription script, after the environment it runs in: the 2 GB layer
# above depends only on whisper-constraints.txt, so a change to the script
# never makes anyone download that layer again.
COPY scripts/whisper/ scripts/whisper/

# The subscription CLIs, pinned: everyone runs the versions tested here.
# Raise these deliberately and test sign-in again.
#
# Graphify is not here either: nothing in a chronicle reads its map, and
# without it the app keeps that one button disabled, as on any install that
# lacks it.
#
# Claude Code and Codex each serve only the people who sign in to them, so the
# image carries neither (Anthropic's terms also forbid shipping Claude Code).
# It carries only `tomes-fetch` (docker/fetch/tomes-fetch.sh), which downloads
# these versions from their publishers into the user's own storage when they
# sign in.
ARG CODEX_VERSION=0.179.0
ARG CLAUDE_CODE_VERSION=2.1.356

# The app: production dependencies, the built output, and the files the server
# reads from its own folder at run time.
COPY package.json package-lock.json ./
# ffmpeg is the compact build the ffmpeg-static package downloads during
# npm ci, with its licence and README beside it: the one a normal install
# uses, which the app finds by itself. It serves one job, measuring how long
# each uploaded track is. ffmpeg-static also keeps a copy of its download in
# /root/.cache, removed in the same step so it never reaches the layer. The
# last line fails the build if ffmpeg did not arrive.
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force \
 && rm -rf /root/.cache \
 && node_modules/ffmpeg-static/ffmpeg -version > /dev/null

# Third-party licence notices, generated from what is installed (the Whisper
# environment, the production node_modules with ffmpeg-static's files, the Debian packages),
# so they follow the pinned versions and the processor family. Here, after
# every package is in and before the app's own files, so an app update does
# not run it again.
COPY LICENSE /tomes/licenses/Tusks-Tomes-LICENSE
COPY docker/image/licenses/NOTICE.md /tomes/licenses/NOTICE.md
COPY docker/image/licenses/generate.py /tmp/generate-licenses.py
RUN python3 -I /tmp/generate-licenses.py --out /tomes/licenses && rm /tmp/generate-licenses.py
COPY --from=build /tomes/Tusks-Tomes/dist ./dist
COPY --from=build /tomes/Tusks-Tomes/dist-server ./dist-server
COPY docs/ docs/
# In the app's Help, this guide is the "Install with Docker" page
# (docs/guides.json). One text, two places.
COPY docker/README.md docs/getting-started/docker.md
# The Help tab also serves these three from the repository root, as a normal
# install does (server/features/help/routes/docs.ts).
COPY CONTRIBUTING.md ./
COPY .github/SECURITY.md .github/CODE_OF_CONDUCT.md .github/
COPY scripts/lore/ scripts/lore/
COPY scripts/setup/ scripts/setup/

# Mount points, owned by the unprivileged user so volumes and bind mounts
# start out writable. Everything else in the image is read-only at run time.
RUN mkdir -p /tomes/Tusks-Tomes/Sessions /tomes/Tusks-Tomes/.diagnose \
             /tomes/Tusks-Lore /tomes/copy /tomes/tusks-vault /tomes/obsidian-vault /models /tomes/home \
 && chown -R node:node /tomes/Tusks-Tomes/Sessions /tomes/Tusks-Tomes/.diagnose \
             /tomes/Tusks-Lore /tomes/copy /tomes/tusks-vault /tomes/obsidian-vault /models /tomes/home

# What this image is: the app's version, which build of it, and the commit it
# was made from. The Updates card and the support file read it, so a user's
# report names the image and the maintainer can run the same one. Late, so a
# new build number rebuilds nothing heavy.
ARG TOMES_BUILD=local
ARG TOMES_COMMIT=unknown
RUN node -e 'const [build, commit] = process.argv.slice(1); require("fs").writeFileSync("/tomes/build.json", JSON.stringify({ version: require("./package.json").version, build, commit }) + "\n")' "$TOMES_BUILD" "$TOMES_COMMIT"
LABEL org.opencontainers.image.title="Tusk's Tomes" \
      org.opencontainers.image.version="${TOMES_BUILD}" \
      org.opencontainers.image.revision="${TOMES_COMMIT}"

# The fetcher for Claude Code and Codex, and the sign-in gate, last, so
# changing them rebuilds nothing beneath them.
COPY --chmod=0755 docker/fetch/tomes-fetch.sh /usr/local/bin/tomes-fetch
COPY docker/gate/gate.mjs /tomes/gate/gate.mjs

# Claude Code and Codex, once a user signs in, live in the home volume; that
# folder comes first on PATH, where Tomes looks for `claude` and `codex`.
# DISABLE_AUTOUPDATER keeps Claude Code at the tested version until an image
# update moves it. FFMPEG_PATH is left unset on purpose: the app then uses the
# ffmpeg-static binary above. TUSKS_CLI_FETCH makes Settings' Sign in
# buttons for Claude Code and Codex run the fetcher, which downloads the tool on
# first sign-in.
ENV NODE_ENV=production \
    TUSKS_CLI_FETCH=tomes-fetch \
    HOME=/tomes/home \
    HF_HOME=/models/huggingface \
    ORT_DISABLE_TELEMETRY=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    DISABLE_AUTOUPDATER=1 \
    TOMES_CLAUDE_CODE_VERSION=${CLAUDE_CODE_VERSION} \
    TOMES_CODEX_VERSION=${CODEX_VERSION} \
    GATE_PORT=5180
ENV PATH=${HOME}/.tomes-cli/bin:${PATH}
# The lore folder is the one the launchers mount here (TOMES_LORE_DIR in
# .env). Naming it is the choice: Tomes sets it up the first time it sees it,
# with no button to press, and never looks for a folder by name beside itself.
ENV TUSKS_LORE_DIR=/tomes/Tusks-Lore
# The Input folder is the one the launchers mount read-only here (compose
# TOMES_OBSIDIAN_VAULT). Naming it lets a saved Input folder that was a browser
# copy, now gone, move to the mount by itself.
ENV TUSKS_INPUT_DIR=/tomes/obsidian-vault
USER node
EXPOSE 5180
# While starting it is asked every second (Docker Engine 25 or newer), so the
# start launchers hear that Tomes is ready as soon as it is. Reads GATE_PORT, which moves to the published port when the container shares
# a Linux host's network (compose.linux-engine.yaml).
HEALTHCHECK --interval=10s --timeout=3s --start-period=90s --start-interval=1s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.GATE_PORT||5180)+'/__gate/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "/tomes/gate/gate.mjs"]
