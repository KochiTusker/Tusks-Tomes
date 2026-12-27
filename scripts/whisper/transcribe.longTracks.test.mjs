// A long track must not need more memory than a short one in the two steps
// that read it before the model does: the sound features, and finding where
// somebody speaks. transcribe.py gives both a block at a time, and what comes
// out has to be what faster-whisper makes of the whole track, number for
// number (to the last digit a different processor library may round). The stubs below do faster-whisper 1.2.1's own arithmetic, and note
// how much they were given at once.

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const works = (cmd, args) => spawnSync(cmd, args, { timeout: 20_000 }).status === 0
const python = [['python3', []], ['python', []], ['py', ['-3']]].find(([cmd, args]) =>
  works(cmd, [...args, '-c', 'import numpy']),
)
if (!python) console.warn('[transcribe.longTracks.test] skipped: no Python 3 with numpy on PATH')

const FASTER_WHISPER = `
import numpy as np


class FeatureExtractor:
    n_fft, hop_length, sampling_rate = 400, 160, 16000

    def __init__(self):
        self.mel_filters = np.random.default_rng(1).random((128, 201), dtype="float32")
        self.most_frames = 0

    def stft(self, sound, n_fft, hop_length, window=None, center=True, return_complex=None):
        if center:
            sound = np.pad(sound, (n_fft // 2, n_fft // 2), mode="reflect")
        frames = np.lib.stride_tricks.sliding_window_view(sound, n_fft)[::hop_length]
        self.most_frames = max(self.most_frames, len(frames))
        return np.fft.rfft(frames * window, axis=-1).T

    def __call__(self, waveform, padding=160, chunk_length=None):
        waveform = np.pad(waveform.astype(np.float32), (0, padding))
        window = np.hanning(self.n_fft + 1)[:-1].astype("float32")
        stft = self.stft(waveform, self.n_fft, self.hop_length, window=window, return_complex=True)
        mel = self.mel_filters @ (np.abs(stft.astype("complex64")[..., :-1]) ** 2)
        mel = np.log10(np.clip(mel, 1e-10, None))
        return (np.maximum(mel, mel.max() - 8.0) + 4.0) / 4.0


class WhisperModel:
    def __init__(self, *args, **kwargs):
        self.feature_extractor = FeatureExtractor()
`

const VAD = `
import functools
import numpy as np


class Session:
    """Answers from the row and from what the rows before it left behind."""
    most_rows = 0

    def run(self, _, given):
        h, c, out = given["h"].copy(), given["c"].copy(), []
        self.most_rows = max(self.most_rows, len(given["input"]))
        for row in given["input"]:
            h[...] = 0.5 * h + row[:64].sum()
            c[...] = 0.9 * c + row[64:].sum()
            out.append([h[0, 0, 0] + c[0, 0, 0]])
        return np.array(out, dtype="float32"), h, c


class SileroVADModel:
    def __init__(self):
        self.session = Session()

    def __call__(self, audio, num_samples=512, context_size_samples=64):
        rows = audio.reshape(-1, num_samples)
        context = rows[..., -context_size_samples:]
        context[-1] = 0
        rows = np.concatenate([np.roll(context, 1, 0), rows], 1)
        zeros = np.zeros((1, 1, 128), dtype="float32")
        return self.session.run(None, {"input": rows, "h": zeros, "c": zeros})[0]


@functools.lru_cache
def get_vad_model():
    return SileroVADModel()
`

const COMPARE = `
import json, sys
import numpy as np
sys.path[:0] = sys.argv[1:3]
import transcribe
from faster_whisper import FeatureExtractor, vad

# Small blocks, so that a test's track is a long one.
transcribe.FEATURE_FRAMES_AT_ONCE, transcribe.SPEECH_ROWS_AT_ONCE = 1000, 300
model = transcribe._load_model("m", "cpu", "int8")
extractor, finder = model.feature_extractor, vad.get_vad_model()
noise = np.random.default_rng(2)
answer = {"features": [], "speech": []}
# Shorter than a block, exactly one, one sample more, and several with a ragged end.
for samples in (90_000, 160_000, 160_001, 1_234_567):
    # Quiet, then loud: the loudest moment of the whole track sets the scale of every block.
    sound = noise.normal(size=samples).astype("float32") * np.linspace(0.0001, 1, samples, dtype="float32")
    blocks, whole = extractor(sound), FeatureExtractor()(sound)
    answer["features"].append(blocks.shape == whole.shape and bool(np.abs(blocks - whole).max() < 1e-5))
    padded = np.pad(sound, (0, 512 - samples % 512))
    answer["speech"].append(bool(np.allclose(finder(padded.copy()), vad.SileroVADModel()(padded.copy()))))
answer["frames"], answer["rows"] = extractor.most_frames, finder.session.most_rows
print(json.dumps(answer))
`

describe.skipIf(!python)('a long track, a block at a time', () => {
  let dir
  let answer
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'long-tracks-'))
    mkdirSync(path.join(dir, 'faster_whisper'))
    writeFileSync(path.join(dir, 'faster_whisper', '__init__.py'), FASTER_WHISPER)
    writeFileSync(path.join(dir, 'faster_whisper', 'vad.py'), VAD)
    writeFileSync(path.join(dir, 'compare.py'), COMPARE)
    const [cmd, args] = python
    const run = spawnSync(cmd, [...args, path.join(dir, 'compare.py'), dir, HERE], {
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
    })
    if (run.status !== 0) throw new Error(run.stderr)
    answer = JSON.parse(run.stdout.trim().split('\n').at(-1))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('gives the same sound features as the whole track at once', () => {
    expect(answer.features).toEqual([true, true, true, true])
  })

  it('finds the same speech as the whole track at once', () => {
    expect(answer.speech).toEqual([true, true, true, true])
  })

  it('never holds more than one block', () => {
    expect(answer.frames).toBeLessThanOrEqual(1002)
    expect(answer.rows).toBeLessThanOrEqual(300)
  })
})
