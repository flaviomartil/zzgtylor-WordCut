import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import demo from '../src/demo.json'
import {
  buildPlan,
  tokenize,
  transcript,
  edit,
  initial,
  paragraphs,
  defaultFillers,
  fillerKey,
} from '../src/edl'
import { encodeWav } from '../src/wav'
test('demo EDL shortens six pauses while retaining every word and the expected WAV frames', async () => {
  const duration = 72.6236
  const tokens = tokenize(demo, duration)
  const remove = tokens.flatMap((t, i) => (t.kind === 'pause' ? [i] : []))
  assert.equal(remove.length, 6)
  assert.equal(paragraphs(tokens).length, 6)
  const edited = edit(initial(tokens), { type: 'shorten', indices: remove, keep: 0.28 }).tokens
  const plan = buildPlan(edited, duration)
  assert.ok(Math.abs(plan.total - duration + 5.8 - 6 * 0.28) < 1e-6)
  assert.equal(transcript(tokens), transcript(edited))
  const sr = 24000
  const data = new Float32Array(Math.round(duration * sr)).fill(0.2)
  const b = {
    numberOfChannels: 1,
    sampleRate: sr,
    length: data.length,
    duration,
    peaks: new Float32Array(),
    read: async (start: number, end: number) => [data.subarray(start, end)],
  }
  const out = await encodeWav(b, plan.clips)
  assert.equal(out.size, 44 + Math.round((duration - 5.8 + 6 * 0.28) * sr) * 2)
})

test('default filler cleanup keeps optional Chinese connective phrases in the spoken demo', () => {
  const original = tokenize(demo, 72.6236)
  const indices = original.flatMap((t, i) =>
    t.kind === 'word' && defaultFillers.includes(fillerKey(t)) ? [i] : [],
  )
  assert.deepEqual(
    indices.map((i) => original[i].text),
    ['嗯，', '呃，'],
  )
  const edited = edit(initial(original), { type: 'toggle', indices })
  for (const k of ['就是', '然后', '那个'])
    assert.ok(edited.tokens.some((t) => fillerKey(t) === k && !t.deleted))
  const clean = transcript(edited.tokens)
  assert.match(clean, /就是有一天/)
})

test('the 30-second English walkthrough survives saving and reopening with matching SRT cues', async () => {
  const { default: english } = await import('../src/demo-en.json')
  const { captions } = await import('../src/exports')
  const { projectData, openDocument } = await import('../src/project')
  const raw = tokenize(english, 30)
  const gaps = raw.flatMap((t, i) => (t.kind === 'pause' && t.end - t.start > 0.8 ? [i] : []))
  assert.equal(gaps.length, 3)
  const start = raw.findIndex((t) => t.text === 'Well,')
  const last = raw.findIndex((t) => t.text === 'over.')
  const cut = edit(initial(raw), {
    type: 'toggle',
    indices: Array.from({ length: last - start + 1 }, (_, i) => start + i),
  })
  const shorter = edit(cut, { type: 'shorten', indices: gaps, keep: 0.3 })
  const named = edit(shorter, { type: 'rename', from: 'Sam', to: 'Robin' })
  const track = {
    duration: 30,
    name: 'demo-en.mp3',
    title: 'City Walks',
    hash: 'a'.repeat(64),
  } as import('../src/project').Track
  const { tokens } = openDocument(JSON.parse(projectData(track, named.tokens)), track)
  const plan = buildPlan(tokens, 30)
  assert.ok(Math.abs(plan.total - 22.3717) < 1e-6)
  const srt = captions(tokens, plan, 'srt')
  assert.doesNotMatch(srt, /Friday|start over|\[Sam\]/)
  assert.match(srt, /00:00:06,373 --> .*\n\[Robin\] I found a bakery last spring/)
  assert.deepEqual(edit(named, { type: 'undo' }).tokens, shorter.tokens)
})
