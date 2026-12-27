#!/usr/bin/env python3
"""
Says how much a few moments of sound are like a voice. Started by
server/features/transcription/services/whisper/unspokenLines.ts for the lines
a cloud speech model wrote but doubted itself, in the Python that
transcription already uses.

One JSON request on stdin:

  {"pieces": [{"path": "<16 kHz mono WAV>", "spans": [[startMs, endMs], ...]}, ...]}

One JSON envelope on stdout:

  {"kind": "result", "speech": [[0.03, 0.97], ...]}
  {"kind": "error", "error": "..."}

`speech` has one number per span, 0 to 1: the highest answer of the speech
finder that comes with faster-whisper (Silero), anywhere in the span or half a
second either side of it. It reads the files, writes none and uses no network.
stdin stays open for as long as the server wants the answer: when it closes,
the process ends.
"""

from __future__ import annotations

import json
import os
import sys
import threading
import wave

# onnxruntime reports usage to its maker unless this is set before it loads.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"

SAMPLE_RATE = 16_000
ROW = 512  # samples the speech finder reads at a time
EDGE = SAMPLE_RATE // 2


def speech_in(model, piece: dict) -> list[float]:
    import numpy as np

    with wave.open(piece["path"], "rb") as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (SAMPLE_RATE, 1, 2):
            raise ValueError("a piece must be 16 kHz mono 16-bit")
        sound = np.frombuffer(wav.readframes(wav.getnframes()), np.int16).astype(np.float32) / 32768
    # Half a second of silence first, so the finder has settled when a piece
    # opens with the word.
    sound = np.concatenate([np.zeros(EDGE, np.float32), sound, np.zeros(EDGE, np.float32)])
    sound = np.pad(sound, (0, -len(sound) % ROW))
    voice = model(sound).reshape(-1)
    out = []
    for start_ms, end_ms in piece["spans"]:
        # The span moved past the silence, then widened by the same half second.
        first = max(0, int(start_ms * SAMPLE_RATE / 1000) // ROW)
        last = int(end_ms * SAMPLE_RATE / 1000 + 2 * EDGE) // ROW + 1
        near = voice[first:last]
        # A span past the end of the piece says nothing, so it counts as a voice.
        out.append(round(float(near.max()), 4) if len(near) else 1.0)
    return out


def end_with_server() -> None:
    sys.stdin.buffer.read()
    os._exit(1)


def main() -> int:
    try:
        # Bytes, not text: Windows would read an accented folder name wrongly.
        request = json.loads(sys.stdin.buffer.readline())
        from faster_whisper.vad import get_vad_model  # type: ignore

        # After the imports, which on Windows may touch stdin as they load.
        threading.Thread(target=end_with_server, daemon=True).start()
        model = get_vad_model()
        answer = {"kind": "result", "speech": [speech_in(model, piece) for piece in request["pieces"]]}
    except Exception as exc:  # noqa: BLE001 - the server keeps every line then
        answer = {"kind": "error", "error": str(exc)}
    print(json.dumps(answer), flush=True)
    return 0 if answer["kind"] == "result" else 1


if __name__ == "__main__":
    # Not sys.exit: the thread still waiting on stdin would make Python abort.
    os._exit(main())
