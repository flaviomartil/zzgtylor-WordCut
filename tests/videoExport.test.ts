import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { buildPlan, tokenize, type Plan, type Word } from '../src/edl'
import type { Track } from '../src/project'
import { videoClock, videoSettings } from '../src/videoSettings'
import { encodeMp4, movieDownload } from '../src/videoExport'

const example = { width: 960, height: 540, fps: 25 }

test('MP4 and bundled XML select the same 559 frames including the four-frame island', async () => {
  const words: Word[] = JSON.parse(await readFile('public/examples/words.json', 'utf8'))
  const tokens = tokenize(words, 30)
  const from = tokens.findIndex((t) => t.text === 'Well,')
  const to = tokens.findIndex((t) => t.text === 'over.')
  for (let i = from; i <= to; i++) tokens[i].deleted = true
  for (const t of tokens) if (t.kind === 'pause' && t.end - t.start > 0.8) t.keep = 0.3
  const plan = buildPlan(tokens, 30)
  const clock = videoClock(plan, 30, videoSettings(example), 1.25)
  const ids = Array.from(clock.timestamps(), (t) => Math.floor((t - 1.25) * 25))
  assert.equal(clock.length, 559)
  const expected = [
    [0, 94],
    [117, 175],
    [298, 302],
    [319, 486],
    [513, 749],
  ].flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i))
  assert.deepEqual(ids, expected)
})

test('output dimensions fit portrait, square and landscape sources with even H.264 pixel counts', () => {
  function dimensions(width: number, height: number, limit: 720 | 1080 | 'source' = 1080) {
    const s = videoSettings({ width, height, fps: 25 }, limit)
    return [s.width, s.height]
  }
  assert.deepEqual(dimensions(2160, 3840), [1080, 1920])
  assert.deepEqual(dimensions(2160, 3840, 720), [720, 1280])
  assert.deepEqual(dimensions(3840, 2160, 'source'), [3840, 2160])
  assert.deepEqual(dimensions(2048, 2048), [1080, 1080])
  assert.deepEqual(dimensions(641, 481), [640, 480])
  assert.deepEqual(dimensions(960, 540), [960, 540])
  assert.equal(videoSettings({ ...example, fps: 120 }).fps, 60)
  assert.equal(videoSettings({ ...example, fps: NaN }).fps, 30)
})

test('fractional frame clock stays monotonic and rounds cumulative cuts only', () => {
  const settings = videoSettings({ ...example, fps: 29.97 })
  assert.equal(settings.fps, 30000 / 1001)
  const plan: Plan = { total: 0, clips: [], cuts: [] }
  for (let i = 0; i < 5000; i++) {
    const duration = i % 3 === 0 ? 0.003 : 0.1367
    plan.clips.push({ start: i * 0.15, end: i * 0.15 + duration, offset: plan.total })
    plan.total += duration
  }
  const clock = videoClock(plan, 750, settings, 0)
  assert.equal(clock.length, Math.round(plan.total * settings.fps))
  let last = -1,
    count = 0
  for (const timestamp of clock.timestamps()) {
    assert.ok(timestamp > last && timestamp < 750)
    last = timestamp
    count++
  }
  assert.equal(count, clock.length)
})

test('regular MP4 size patch does not truncate the movie, even across Blob boundaries', async () => {
  const movie = movieDownload()
  const write = (position: number, bytes: number[]) =>
    movie.write({ type: 'write', position, data: Uint8Array.from(bytes) })
  write(0, [1, 2, 3, 4])
  write(4, [5, 6, 7, 8])
  write(3, [12, 13, 14])
  write(8, [9, 10])
  const blob = movie.blob()
  assert.equal(blob.type, 'video/mp4')
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3, 12, 13, 14, 7, 8, 9, 10])
  assert.throws(() => write(12, [1]))
  assert.throws(() => write(400000000, [1]))
})

test('cancelled, audio-only and empty edits never commit a destination file', async () => {
  const plan = buildPlan([], 3)
  const audioOnly = { name: 'audio.wav' } as Track
  const video = { name: 'video.mp4', video: example } as Track
  for (const [track, p, signal] of [
    [video, plan, AbortSignal.abort()],
    [audioOnly, plan, undefined],
    [video, buildPlan([], 0), undefined],
  ] as const) {
    const events: string[] = []
    const stream = new WritableStream({
      write() {
        events.push('write')
      },
      close() {
        events.push('close')
      },
      abort() {
        events.push('abort')
      },
    })
    await assert.rejects(
      encodeMp4(track, p, undefined, signal, stream),
      signal ? { name: 'AbortError' } : Error,
    )
    assert.deepEqual(events, ['abort'])
    assert.equal(stream.locked, false)
  }
})
