import test from 'node:test'
import assert from 'node:assert/strict'
import { tokenize, initial, edit, buildPlan, transcript } from '../src/edl'
import { fromTrack, sequenceLength, validateArrangement, join } from '../src/sequence'
import { tuneCut } from '../src/trim'
import { recommend, extractHighlights } from '../src/highlights'
const timed = (lines: string[], step = 5) =>
  tokenize(
    lines.map((text, i) => ({ text, start: i * step, end: (i + 1) * step, speaker: 'Reader' })),
    step * lines.length,
  )
test('bilingual extraction favors recurring ideas, explicit takeaways and questions, with no repeated or invented phrases', () => {
  const lines = [
    'Good morning.',
    'The real problem with audio editing is time.',
    'Why does editing audio take so long?',
    'We saved 80% of our editing time with one shortcut!',
    'Coffee today.',
    'Thank you and goodbye.',
  ]
  const tokens = timed(lines)
  const list = recommend(tokens, buildPlan(tokens, 30), 10)
  assert.ok(list.length >= 2 && list.length <= 8)
  assert.match(list[0].text, /80%|problem/)
  for (const [i, c] of list.entries()) {
    assert.equal(c.text, lines.slice(c.first, c.last + 1).join(' '))
    assert.ok(c.end > c.start && c.end - c.start <= 12.5)
    assert.ok(list.slice(i + 1).every((x) => x.first > c.last || x.last < c.first))
    assert.ok(c.reason.length)
  }
  assert.deepEqual(recommend(tokens, buildPlan(tokens, 30), 10), list)
  const zh = timed([
    '大家好。',
    '为什么剪辑这么慢？',
    '删除文稿就能完成剪辑。',
    '剪辑速度快了3倍。',
    '再见！',
  ])
  const best = recommend(zh, buildPlan(zh, 25), 10)[0]
  assert.match(best.text, /剪辑/)
})
test('never recommend or cross locked audio, flagged gaps or media filenames, and never send deleted text', () => {
  const t = timed([
    'left.',
    'forbidden1.',
    'after.',
    'forbidden2.',
    'next.',
    'forbidden3.',
    'last.',
    'forbidden4.',
    'end.',
  ])
  t[1].protected = true
  t[3].mediaOnly = true
  t[5] = { ...t[5], kind: 'pause', text: '', audible: true }
  t[7].deleted = true
  const list = recommend(t, buildPlan(t, 45), 30)
  assert.ok(list.length >= 3)
  for (const x of list) {
    assert.doesNotMatch(x.text, /forbidden/)
    assert.ok([1, 3, 5].every((i) => i < x.first || i > x.last))
  }
  assert.deepEqual(
    recommend(
      t.map((t) => ({ ...t, deleted: true })),
      buildPlan(t, 45),
      10,
    ),
    [],
  )
  assert.throws(() => extractHighlights(fromTrack(t, 45), [{ first: 0, last: 2 }]))
  assert.throws(() => extractHighlights(fromTrack(t, 45), []))
  assert.throws(() =>
    extractHighlights(fromTrack(t, 45), [
      { first: 0, last: 0 },
      { first: 0, last: 0 },
    ]),
  )
})
test('a highlight uses edited timings across shortened gaps, millisecond handles and multiple recording clocks', () => {
  const t = timed(['one.', 'removed.', 'two.'], 1)
  t[1].deleted = true
  const cut = tuneCut(t, 3, 0, -60, 75)
  const other = timed(['three.', 'four.'], 1)
  const doc = join([fromTrack(cut, 3), fromTrack(other, 2, 1)])
  const raw = structuredClone(doc)
  const clip = extractHighlights(doc, [
    { first: 3, last: 3 },
    { first: 0, last: 2 },
  ])
  assert.deepEqual(clip.sequence, [
    { asset: 0, start: 0, end: 0.94 },
    { asset: 0, start: 2.075, end: 3 },
    { asset: 1, start: 0, end: 1 },
  ])
  assert.ok(Math.abs(sequenceLength(clip.sequence) - 2.865) < 1e-6)
  validateArrangement(clip, [3, 2])
  assert.doesNotMatch(transcript(clip.tokens), /removed/)
  assert.equal(clip.tokens.length, 3)
  assert.deepEqual(raw, doc)
  const h = edit(initial(doc.tokens), { type: 'compose', document: clip })
  assert.deepEqual(edit(h, { type: 'undo' }).tokens, doc.tokens)
  const g = tokenize(
    [
      { text: 'start', start: 0, end: 1, speaker: 'A' },
      { text: 'end', start: 4, end: 5, speaker: 'A' },
    ],
    5,
  )
  g[1].keep = 0.2
  const r = extractHighlights(fromTrack(g, 5), [{ first: 0, last: 2 }])
  assert.ok(Math.abs(sequenceLength(r.sequence) - 2.2) < 1e-6)
  assert.ok(Math.abs(r.tokens[1].end - 1.2) < 1e-6)
  assert.equal(r.tokens[1].keep, undefined)
})
test('a word-level long script with no punctuation yields bounded text and duration candidates', () => {
  const words = timed(
    Array.from({ length: 3200 }, (_, i) => (i % 7 === 0 ? 'testing' : 'audio')),
    0.25,
  )
  const list = recommend(words, buildPlan(words, 800), 15)
  assert.equal(list.length, 8)
  assert.ok(list.every((x) => x.end - x.start <= 18.75 && x.text.length <= 1800))
  assert.deepEqual(recommend([], buildPlan([], 3), 10), [])
})

test('English demo highlights leave out explicit restart cues and prefer the full question with its answer', () => {
  const t = timed([
    'Start here.',
    'Wait, let me start over.',
    'Why does editing take so long?',
    'One trick saves 80% of the time!',
    'A final note.',
  ])
  const list = recommend(t, buildPlan(t, 25), 10)
  assert.ok(list.length)
  assert.ok(!list.some((c) => /start over/.test(c.text)))
  assert.equal(list[0].text, 'Why does editing take so long? One trick saves 80% of the time!')
  const cn = timed(['我重说一遍。', '为什么方法重要？', '它帮我节省了半小时。'])
  assert.ok(!recommend(cn, buildPlan(cn, 15), 10).some((c) => c.text.includes('重说')))
})

import demo from '../src/demo.json'
test('near-length suggestions do not include an unrelated three-second leftover from the Chinese demo', () => {
  const duration = demo.at(-1)!.end
  const words = tokenize(demo, duration)
  const rows = recommend(words, buildPlan(words, duration), 30)
  assert.ok(rows.length >= 2)
  assert.ok(rows.every((r) => r.end - r.start >= 15))
  const short = timed(['一段完整的话。'], 3)
  const one = recommend(short, buildPlan(short, 3), 30)
  assert.equal(one.length, 1)
  assert.doesNotMatch(one[0].reason, /接近目标时长|near the requested length/)
  const normal = timed(['开始了。', '继续。', '结尾。', '感谢。'], 5)
  assert.match(
    recommend(normal, buildPlan(normal, 20), 10)[0].reason,
    /接近目标时长|near the requested length/,
  )
})
