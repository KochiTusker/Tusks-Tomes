# Notices for the Tusk's Tomes image

This image runs Tusk's Tomes (MIT licence, see `Tusks-Tomes-LICENSE` in this
folder) together with software written by other people. This page says what
that software is and under which terms it is here. The full list, one line per
package with its licence and the path of its licence text, is
`THIRD-PARTY-NOTICES.md` in this folder. The licence texts themselves are in
the sub-folders next to it. All of it is generated while the image is built,
from what is installed in it.

## What the image contains

- **Tusk's Tomes**, the app, and Node.js to run it.
- **Whisper**, for turning recordings into text: faster-whisper, CTranslate2,
  PyAV, onnxruntime and their Python dependencies, in their own Python
  environment. There is no PyTorch. On Intel and AMD PCs (`linux/amd64`) the
  NVIDIA libraries for graphics-card transcription are included. On Apple
  Silicon and other ARM machines (`linux/arm64`) there are no NVIDIA files.
- **ffmpeg**, for reading audio and video files and for making the Campaign
  Wrapped video: the program that the
  `ffmpeg-static` npm package downloads when the image is built.
- **Debian GNU/Linux** system packages (Python, git, certificates and the
  base system). Their licence texts are in `/usr/share/doc/<package>/copyright`
  inside the image, as Debian ships them.

## What the image does not contain

- **Claude Code is not in the image.** Anthropic's terms let a product use
  Claude Code but not redistribute it. When you sign in to Claude from Tomes,
  a small installer in the image downloads Claude Code from Anthropic into your
  own storage (the home volume). It is yours, under Anthropic's terms, not part
  of this image.
- **Codex is not in the image either.** It is downloaded from OpenAI the same
  way, when you sign in to it.
- No PyTorch and no Graphify.
- No graphics driver. An NVIDIA card's driver is the computer's own.
- No model weights. Whisper models are downloaded from Hugging Face the first
  time you use them, into your own storage, under each model's own licence.

## NVIDIA cuDNN and cuBLAS (amd64 only)

The `linux/amd64` image includes NVIDIA's runtime libraries for graphics-card
transcription: cuBLAS and cuDNN, from NVIDIA's own pip packages
`nvidia-cublas-cu12` and `nvidia-cudnn-cu12`, and any `nvidia-*` package those
two depend on. They are installed directly, not through PyTorch (the image has
no PyTorch), and are unmodified, as NVIDIA distributes them on PyPI. They are
redistributed under NVIDIA's licence terms. Each package's licence text is
copied into `python-whisper/nvidia-*/License.txt` in this folder. They are not
open-source software: the terms are NVIDIA's, and they apply to those files
only. The `linux/arm64` image has none of them.

## ffmpeg (the ffmpeg-static program, GPL)

`ffmpeg` is the program that the `ffmpeg-static` npm package (version 5.3.0,
licence `GPL-3.0-or-later` as the app's lock file states) downloads while the
image is built. It is the same compact build the Windows version uses. It sits
in the image at `/tomes/Tusks-Tomes/node_modules/ffmpeg-static/ffmpeg`, with
the `ffmpeg.LICENSE` and `ffmpeg.README` files the package downloads beside
it. Debian's `ffmpeg` package is not installed (there is no `/usr/bin/ffmpeg`)
and nothing sets `FFMPEG_PATH`, so Tomes finds this program through the npm
package.

This build is licensed under the **GNU General Public License**. Its own
licence text is `ffmpeg.LICENSE`, in the folder named above and copied into
`node-app/ffmpeg-static-*/` in this folder; `ffmpeg.README` beside it says
more about the build. Tusk's Tomes runs ffmpeg as a separate program and does
not link against it. The rest of the `ffmpeg-static` package is a small
JavaScript wrapper, listed in `THIRD-PARTY-NOTICES.md`.

Source offer: The ffmpeg program in this image is distributed under the GNU General Public License. You may ask for the complete corresponding source code of the exact build in this image. Write to the project through its repository's issue tracker and name the image version you have. This offer is valid for at least three years after this image was last offered for download.

ffmpeg is used to read audio and video files, and to make a Campaign Wrapped
video when the user asks for one; plain text transcripts do not need it.

## Debian packages

The base system, Python, git and certificates are Debian packages, installed
with `apt` when the image is built.

- The licence of each Debian package in the image is its copyright file,
  `/usr/share/doc/<package>/copyright`, inside the image. The exact version of
  every Debian package installed is listed in `THIRD-PARTY-NOTICES.md` (section
  "Debian packages").
- Corresponding source for every Debian package, at the version installed, comes
  from the Debian archive. Look the package up by its **source package** and
  **version** (both are on its line in `THIRD-PARTY-NOTICES.md`):
  - https://snapshot.debian.org/package/<source>/<version>/ (every version ever
    published; write the version with its epoch URL-encoded, for example
    `1%3A2.3-1` for `1:2.3-1`)
  - https://packages.debian.org/source/bookworm/<source> (the current version
    in Debian 12), with the files in https://deb.debian.org/debian/pool/main/
  - https://sources.debian.org/src/<source>/ to browse the source.
- Debian package versions are not pinned in this image beyond the base image
  it is built on, so a rebuild may carry newer Debian updates; the list inside
  each image says what that image has.

## Claude Code and Codex: not in this image

Neither is shipped. Each is downloaded, unmodified, from its publisher's npm
package into the user's own storage when the user signs in to it
(`/usr/local/bin/tomes-fetch`): Claude Code (`@anthropic-ai/claude-code`)
under Anthropic's terms, Codex (`@openai/codex`, https://github.com/openai/codex)
under the Apache License 2.0. The versions fetched are the ones this image was
tested with, named in its environment as `TOMES_CLAUDE_CODE_VERSION` and
`TOMES_CODEX_VERSION`.

## Everything else

The remaining npm and Python packages carry their own permissive licences (mostly
MIT, ISC, BSD and Apache-2.0), listed in `THIRD-PARTY-NOTICES.md` with a copy of
each text. A few packages ship no licence text of their own; the list says which.
If you find a mistake in this list, please open an issue on the project's
repository.
