// A word said right after a silence belongs with the words after it, not with
// whatever was said before the silence. transcribe.py replaces the step of
// faster-whisper that puts words back in time; the stub below holds the parts
// of faster-whisper 1.2.1 that step uses.

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const python = [['python3', []], ['python', []], ['py', ['-3']]].find(
  ([cmd, args]) => spawnSync(cmd, [...args, '-c', 'pass'], { timeout: 20_000 }).status === 0,
)
if (!python) console.warn('[transcribe.afterSilence.test] skipped: no Python 3 on PATH')

const RUN = `
import bisect, json, sys
from types import SimpleNamespace as Of
sys.path.insert(0, sys.argv[1])
import transcribe


class SpeechTimestampsMap:
    def __init__(self, chunks, rate):
        self.rate, self.chunk_end_sample, self.before = rate, [], []
        end = silent = 0
        for c in chunks:
            silent += c["start"] - end
            end = c["end"]
            self.chunk_end_sample.append(end - silent)
            self.before.append(silent / rate)

    def get_chunk_index(self, time, is_end=False):
        sample = int(time * self.rate)
        if is_end and sample in self.chunk_end_sample:
            return self.chunk_end_sample.index(sample)
        return min(bisect.bisect(self.chunk_end_sample, sample), len(self.chunk_end_sample) - 1)

    def get_original_time(self, time, at=None, is_end=False):
        return round(self.before[self.get_chunk_index(time, is_end) if at is None else at] + time, 2)


whisper = Of(SpeechTimestampsMap=SpeechTimestampsMap)
transcribe._words_after_silence(whisper)
# Speech at 10 to 13 s and at 60 to 63 s, so the two meet at 3 s once the silence is out.
chunks = [{"start": 160000, "end": 208000}, {"start": 960000, "end": 1008000}]
word = lambda text, start, end: Of(word=text, start=start, end=end)
segments = [
    Of(words=[word("a", 0.4, 1.0), word("name", 1.0, 2.6), word("I", 2.6, 3.1), word("will", 3.1, 3.6), word("go", 5.0, 6.0)]),
]
# The word after the moved one started in the quiet too; and one stretch cut in two with no silence out.
segments_untimed = [Of(words=[], start=0.5, end=3.0)]
segments_early = [Of(words=[word("there", 2.1, 2.95), word("I", 2.95, 3.3)])]
unbroken = [{"start": 160000, "end": 208000}, {"start": 208000, "end": 256000}]
segments_unbroken = [Of(words=[word("dragon", 2.3, 2.95), word("flies", 2.95, 3.5)])]
segments_two = [Of(words=[word("Right.", 2.5, 2.95)]), Of(words=[word("Let's", 2.95, 3.3)]), Of(words=[], start=2.9, end=3.5)]
read = lambda segs, chunks: [[s.start, s.end, [[w.word, w.start, w.end] for w in s.words]] for s in whisper.restore_speech_timestamps(segs, chunks, 16000)]
print(json.dumps(read(segments, chunks) + read(segments_untimed, chunks) + read(segments_early, chunks) + read(segments_unbroken, unbroken) + read(segments_two, chunks)))
`

describe.skipIf(!python)('the first word after a silence', () => {
  const [cmd, args] = python ?? []
  const run = python && spawnSync(cmd, [...args, '-c', RUN, HERE], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } })

  it('goes with the words after the silence, and every other word stays', () => {
    expect(run.stderr).toBe('')
    const [[start, end, words]] = JSON.parse(run.stdout)
    expect(words).toEqual([
      ['a', 10.4, 11],
      ['name', 11, 12.6],
      // Its own start lies in the silence, so it is given the start of the speech.
      ['I', 60, 60.1],
      ['will', 60.1, 60.6],
      ['go', 62, 63],
    ])
    expect([start, end]).toEqual([10.4, 63])
  })

  it('never starts a word before the one it follows', () => {
    expect(JSON.parse(run.stdout)[2][2]).toEqual([['there', 60, 60], ['I', 60, 60.3]])
  })

  it('keeps the next line after a line that was moved', () => {
    const lines = JSON.parse(run.stdout).slice(4)
    expect(lines.map(([start, end]) => [start, end])).toEqual([[60, 60], [60, 60.3], [60, 60.5]])
  })

  it('moves nothing where one stretch of talk was cut in two', () => {
    expect(JSON.parse(run.stdout)[3][2]).toEqual([['dragon', 12.3, 12.95], ['flies', 12.95, 13.5]])
  })

  it('places a segment without word times as before', () => {
    expect(JSON.parse(run.stdout)[1]).toEqual([10.5, 13, []])
  })
})
