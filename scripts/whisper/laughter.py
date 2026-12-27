#!/usr/bin/env python3
"""
Finds laughter in a session's per-person tracks. Started by
server/features/transcription/services/reactions/laughter.ts, in the Python
that transcription already uses (numpy and onnxruntime come with
faster-whisper), once a session has been transcribed.

One JSON request on stdin:

  {"model": "<onnx file>", "ffmpeg": "ffmpeg",
   "tracks": [{"person": "<id>", "path": "<audio file>", "startMs": 0}, ...]}

One JSON envelope per line on stdout:

  {"kind": "progress", "done": 1, "total": 4}
  {"kind": "result", "heard": ["<id>", ...], "laughs": [{"person", "startMs", "endMs", "score"}, ...]}
  {"kind": "error", "error": "..."}

It reads the audio, writes no file and uses no network. stdin stays open for
as long as the server wants the answer: when it closes, the process ends.

The model (CED-tiny) scores two seconds of sound at a time against a list of
everyday sounds. A microphone also hears the other people in the room or on a
loudspeaker, so a laugh that is the same sound, clearly louder, on someone
else's track is counted for that person only.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from typing import Any, Iterator

# onnxruntime reports usage to its maker unless this is set before it loads.
os.environ["ORT_DISABLE_TELEMETRY"] = "1"

SAMPLE_RATE = 16_000
WINDOW = 2 * SAMPLE_RATE
HOP = 10_240  # 0.64 s
BLOCK = 600 * SAMPLE_RATE
BATCH = 16
# Laughter, baby laughter, giggle, snicker, belly laugh, chuckle or chortle.
LAUGH_CLASSES = [16, 17, 18, 19, 20, 21]
# Real laughs score low: half of those found on open recordings of real
# meetings and a dinner sat between 0.1 and 0.2, and few of the extra ones
# were wrong. Set from those, not yet from a real campaign's tracks.
THRESHOLD = 0.1
MERGE_GAP_MS = 1_000
SILENCE_RMS = 1e-3
# A leak: this much louder on the other track, and this alike.
LEAK_RATIO = 1.5
LEAK_LIKENESS = 0.5
LEAK_MAX_DELAY = 800  # samples, 50 ms


class Unreadable(Exception):
    """ffmpeg could not read a track."""


def emit(envelope: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(envelope) + "\n")
    sys.stdout.flush()


# The ffmpeg being read from, so that ending early does not leave it running.
reading: list[subprocess.Popen] = []


def decode(ffmpeg: str, path: str, start_s: float | None = None, length_s: float | None = None) -> subprocess.Popen:
    seek = [] if start_s is None else ["-ss", f"{start_s:.3f}"]
    limit = [] if length_s is None else ["-t", f"{length_s:.3f}"]
    child = subprocess.Popen(
        [ffmpeg, "-hide_banner", "-v", "error", "-nostdin", *seek, "-i", path, *limit,
         "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "s16le", "-"],
        # Never this process's stdin: Windows holds up a program that starts
        # with a pipe someone is already waiting on, as end_with_server is.
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    reading[:] = [child]
    return child


def to_float(np: Any, raw: bytes) -> Any:
    return np.frombuffer(raw[: len(raw) // 2 * 2], np.int16).astype(np.float32) / 32768


def windows(np: Any, ffmpeg: str, path: str) -> Iterator[tuple[int, Any]]:
    """(first sample, two seconds of sound) for every window that is not
    silence. A long track is read in blocks, so memory does not grow with it."""
    child = decode(ffmpeg, path)
    assert child.stdout is not None
    at, carry = 0, np.zeros(0, np.float32)
    while True:
        raw = child.stdout.read(BLOCK * 2)
        last = len(raw) < BLOCK * 2
        sound = np.concatenate([carry, to_float(np, raw)])
        start = 0
        while start + WINDOW <= len(sound) or (last and start < len(sound)):
            piece = sound[start : start + WINDOW]
            if len(piece) >= SAMPLE_RATE // 10 and float(np.sqrt((piece**2).mean())) >= SILENCE_RMS:
                yield at + start, np.pad(piece, (0, WINDOW - len(piece)))
            start += HOP
        if last:
            break
        carry = sound[start:]
        at += start
    if child.wait() != 0:
        raise Unreadable


def find_laughs(np: Any, session: Any, ffmpeg: str, track: dict[str, Any]) -> list[dict[str, Any]]:
    laughs: list[dict[str, Any]] = []
    batch: list[Any] = []
    starts: list[int] = []

    def score_batch() -> None:
        # The published file names this output "logits", but it is already 0 to 1.
        scores = session.run(None, {"waveform": np.stack(batch)})[0][:, LAUGH_CLASSES].max(axis=1)
        for start, score in zip(starts, scores.tolist()):
            if score < THRESHOLD:
                continue
            # A window's score speaks for its middle hop.
            begin = track["startMs"] + round((start + (WINDOW - HOP) / 2) * 1000 / SAMPLE_RATE)
            end = begin + round(HOP * 1000 / SAMPLE_RATE)
            if laughs and begin - laughs[-1]["endMs"] <= MERGE_GAP_MS:
                laughs[-1]["endMs"] = end
                laughs[-1]["score"] = max(laughs[-1]["score"], round(score, 3))
            else:
                laughs.append({"person": track["person"], "startMs": begin, "endMs": end, "score": round(score, 3)})
        batch.clear()
        starts.clear()

    for start, piece in windows(np, ffmpeg, track["path"]):
        batch.append(piece)
        starts.append(start)
        if len(batch) == BATCH:
            score_batch()
    if batch:
        score_batch()
    return laughs


def is_leak(np: Any, own: Any, other: Any) -> bool:
    n = min(len(own), len(other))
    if n < SAMPLE_RATE // 10:
        return False
    own, other = own[:n], other[:n]
    if float((other**2).mean()) < float((own**2).mean()) * LEAK_RATIO**2:
        return False
    size = 2 * n
    match = np.fft.irfft(np.fft.rfft(own, size) * np.conj(np.fft.rfft(other, size)))
    peak = max(np.abs(match[:LEAK_MAX_DELAY]).max(), np.abs(match[-LEAK_MAX_DELAY:]).max())
    return bool(peak / (np.sqrt(float((own**2).sum()) * float((other**2).sum())) + 1e-9) > LEAK_LIKENESS)


def drop_leaks(np: Any, ffmpeg: str, tracks: list[dict[str, Any]], found: list[list[dict[str, Any]]]) -> list[dict[str, Any]]:
    def sound(track: dict[str, Any], start_ms: int, length_ms: int) -> Any:
        offset = start_ms - track["startMs"]
        if offset < 0 or offset >= track.get("durationMs", float("inf")):
            return np.zeros(0, np.float32)
        return to_float(np, decode(ffmpeg, track["path"], offset / 1000, length_ms / 1000).communicate()[0])

    kept: list[dict[str, Any]] = []
    for track, laughs in zip(tracks, found):
        for laugh in laughs:
            # Only someone laughing at the same moment can be its source.
            rivals = [
                other
                for other, theirs in zip(tracks, found)
                if other["person"] != track["person"]
                and any(o["startMs"] <= laugh["endMs"] and o["endMs"] >= laugh["startMs"] for o in theirs)
            ]
            if rivals:
                start = max(track["startMs"], laugh["startMs"] - 300)
                length = min(laugh["endMs"] - start + 300, 5_000)
                own = sound(track, start, length)
                if any(is_leak(np, own, sound(other, start, length)) for other in rivals):
                    continue
            kept.append(laugh)
    return sorted(kept, key=lambda laugh: laugh["startMs"])


def end_with_server() -> None:
    sys.stdin.buffer.read()
    for child in reading:
        child.kill()
        child.wait()
    os._exit(1)


def main() -> None:
    request = json.loads(sys.stdin.buffer.readline())

    import numpy as np
    import onnxruntime as ort

    # After the imports, which on Windows may touch stdin as they load.
    threading.Thread(target=end_with_server, daemon=True).start()

    options = ort.SessionOptions()
    options.intra_op_num_threads = max(1, (os.cpu_count() or 2) // 2)
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(request["model"], options, providers=["CPUExecutionProvider"])

    tracks = request["tracks"]
    heard: list[dict[str, Any]] = []
    found = []
    for index, track in enumerate(tracks):
        try:
            found.append(find_laughs(np, session, request["ffmpeg"], track))
            heard.append(track)
        except Unreadable:
            pass
        emit({"kind": "progress", "done": index + 1, "total": len(tracks)})
    if not heard:
        raise RuntimeError("none of the audio could be read")
    people = list(dict.fromkeys(track["person"] for track in heard))
    emit({"kind": "result", "heard": people, "laughs": drop_leaks(np, request["ffmpeg"], heard, found)})


if __name__ == "__main__":
    try:
        main()
        code = 0
    except Exception as err:  # noqa: BLE001 - the server shows its own words
        emit({"kind": "error", "error": f"{type(err).__name__}: {err}"})
        code = 1
    # Not sys.exit: the thread still waiting on stdin would make Python abort.
    os._exit(code)
