// Run from the repository root via the accompanying rebuild script.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { buildPlan, edit, initial, tokenize } from '../../src/edl.ts'
import { captions, timelineXml } from '../../src/exports.ts'
import { encodeWav } from '../../src/wav.ts'
import { encodeMp3 } from '../../src/mp3.ts'

const dir = 'public/examples'
const temp = process.argv[2]
const words = JSON.parse(readFileSync('src/demo-en.json', 'utf8'))
const raw = execFileSync(
  'ffmpeg',
  ['-v', 'error', '-i', 'public/demo-en.mp3', '-ar', '48000', '-ac', '1', '-f', 'f32le', '-'],
  { maxBuffer: 8_000_000 },
)
const channel = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
const duration = channel.length / 48000
assert.equal(duration, 30)
const audio = {
  length: channel.length,
  sampleRate: 48000,
  numberOfChannels: 1,
  duration,
  read: async (a, b) => [channel.subarray(a, b)],
}
const track = {
  title: 'City Walks • Two Stops Early',
  name: 'before.mp4',
  video: { width: 960, height: 540, fps: 25 },
  duration,
  audio,
}
const original = tokenize(words, duration)
const first = original.findIndex((t) => t.text === 'Well,')
const last = original.findIndex((t) => t.text === 'over.')
assert.ok(first >= 0 && first < last)
const indices = Array.from({ length: last - first + 1 }, (_, i) => i + first)
const take = edit(initial(original), { type: 'toggle', indices })
const gaps = original.flatMap((t, i) => (t.kind === 'pause' && t.end - t.start > 0.8 ? [i] : []))
assert.equal(gaps.length, 3)
const { tokens } = edit(take, { type: 'shorten', indices: gaps, keep: 0.3 })
const plan = buildPlan(tokens, duration)
assert.equal(Math.round(plan.total * 10000), 223717)
const srt = captions(tokens, plan, 'srt')
assert.equal(srt.trim(), readFileSync('docs/after.srt', 'utf8').trim())
const mp3 = Buffer.from(await (await encodeMp3(audio, plan.clips)).arrayBuffer())
assert.ok(
  mp3.equals(readFileSync('docs/after.mp3')),
  'Unexpected audio change. Check the mix and decoder version.',
)
const wav = await encodeWav(audio, plan.clips)
writeFileSync(temp + '/edited.wav', Buffer.from(await wav.arrayBuffer()))
writeFileSync(dir + '/words.json', JSON.stringify(words) + '\n')
writeFileSync(dir + '/after.mp3', mp3)
writeFileSync(dir + '/after.srt', srt.trimEnd() + '\n')
writeFileSync(
  dir + '/before.vtt',
  captions(original, buildPlan(original, duration), 'vtt').trimEnd() + '\n',
)
writeFileSync(dir + '/after.vtt', captions(tokens, plan, 'vtt').trimEnd() + '\n')
for (const format of ['fcpxml', 'xml'])
  writeFileSync(dir + '/after.' + format, timelineXml(track, plan, format))
console.log(plan)
