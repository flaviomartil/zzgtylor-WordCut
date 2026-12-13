import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenize, buildPlan, initial, edit, transcript } from '../src/edl'
import { fromTrack, validateArrangement, join, section, splitPlan } from '../src/sequence'
import { cutWave, waveRegions, nearestRegion } from '../src/wave'
import { openDocument, projectData, type Track } from '../src/project'
import { tuneCut } from '../src/trim'

const word = (start: number, end: number, text = 'Talk') => ({ start, end, speaker: 'A', text })
const original = () => fromTrack(tokenize([word(0, 1), word(4, 5, 'Next')], 5), 5)
test('a waveform edit in an audible gap keeps speech, source placement and both cut edges exact', () => {
  const doc = original()
  doc.tokens[1].audible = true
  const before = structuredClone(doc)
  const { document, index } = cutWave(doc, 1.375, 2.003)
  assert.deepEqual(doc, before)
  assert.equal(index, 2)
  assert.deepEqual(buildPlan(document.tokens, 5).cuts, [{ start: 1.375, end: 2.003 }])
  assert.equal(transcript(document.tokens), transcript(doc.tokens))
  assert.ok(document.tokens.slice(1, 4).every((t) => t.audible))
  assert.deepEqual(document.sequence, doc.sequence)
  validateArrangement(document, [5])
  const updated = edit(initial(doc.tokens), { type: 'compose', document })
  const back = edit(updated, { type: 'undo' })
  assert.deepEqual(back.tokens, before.tokens)
  assert.deepEqual(edit(back, { type: 'redo' }).tokens, document.tokens)
  assert.equal(buildPlan(edit(updated, { type: 'toggle', indices: [index] }).tokens, 5).total, 5)
  const base = { hash: 'original', duration: 5, title: 'show', name: 'A.wav' } as Track
  const json = projectData({ ...base, sequence: document.sequence, assets: [base] }, document.tokens)
  assert.deepEqual(openDocument(JSON.parse(json), base).tokens, document.tokens)
})
test('explicit full gap reaches the next speech boundary, trim respects speech, second edits remain independent', () => {
  const doc = original()
  const { document } = cutWave(doc, 1, 4)
  assert.deepEqual(buildPlan(document.tokens, 5).cuts, [{ start: 1, end: 4 }])
  assert.throws(() => tuneCut(document.tokens, 5, 0, -1, 0))
  assert.throws(() => tuneCut(document.tokens, 5, 0, 0, 1))
  const first = cutWave(doc, 2, 2.3).document
  const second = cutWave(first, 2.9, 3.1).document
  assert.deepEqual(buildPlan(second.tokens, 5).cuts, [
    { start: 2, end: 2.3 },
    { start: 2.9, end: 3.1 },
  ])
  assert.throws(() => cutWave(first, 2.1, 3))
  assert.throws(() => cutWave(doc, 0.99, 2))
  assert.throws(() => cutWave(doc, 3.99, 4.2))
  assert.throws(() => cutWave(doc, NaN, 2))
  assert.throws(() => cutWave(doc, 3, 2))
  assert.throws(() => cutWave(doc, 2, 2.001))
  assert.throws(() => cutWave(doc, 1, Infinity))
})
test('short untimed spaces including head and tail are editable without deleting an enclosing word', () => {
  const doc = fromTrack(tokenize([word(0.25, 1), word(1.22, 1.8)], 2), 2)
  const regions = waveRegions(doc)
  assert.deepEqual(
    regions.map((x) => [x.start, x.end]),
    [
      [0, 0.25],
      [1, 1.22],
      [1.8, 2],
    ],
  )
  assert.equal(nearestRegion(regions, 1.1), 1)
  assert.equal(nearestRegion(regions, 1.75), 2)
  assert.equal(nearestRegion([], 0), -1)
  for (const [start, end] of [
    [0.04, 0.13],
    [1.05, 1.22],
    [1.85, 1.97],
  ]) {
    const { document } = cutWave(doc, start, end)
    validateArrangement(document, [2])
    assert.deepEqual(buildPlan(document.tokens, 2).cuts, [{ start, end }])
  }
})
test('protected tails, overlapping replies, trimmed pauses and deleted audio stay outside waveform selection', () => {
  const locked = fromTrack(tokenize([word(0, 2), word(0.9, 1.1)], 185), 185)
  assert.deepEqual(waveRegions(locked), [])
  assert.throws(() => cutWave(locked, 1.2, 1.6))
  assert.throws(() => cutWave(locked, 2.3, 2.6))
  const doc = original()
  doc.tokens[1].keep = 0.3
  assert.deepEqual(waveRegions(doc), [])
  delete doc.tokens[1].keep
  doc.tokens[1].deleted = true
  assert.deepEqual(waveRegions(doc), [])
})
test('untranscribed file markers can be split while retaining a real part of the project', () => {
  const doc = fromTrack(tokenize([word(0, 4, 'Interview.mov')], 4), 4)
  doc.tokens[0].mediaOnly = true
  const { document } = cutWave(doc, 0.25, 3.5)
  validateArrangement(document, [4])
  assert.ok(document.tokens.every((t) => t.mediaOnly))
  assert.deepEqual(buildPlan(document.tokens, 4).cuts, [{ start: 0.25, end: 3.5 }])
  assert.equal(transcript(document.tokens), '')
  assert.throws(() => cutWave(doc, 0, 4))
})

test('short leading audio stays with its own source after a waveform edit and reorder', () => {
  const one = fromTrack(tokenize([word(0.25, 2, 'First')], 2), 2, 0)
  const two = fromTrack(tokenize([{ ...word(0.25, 2, 'Second'), speaker: 'B' }], 2), 2, 1)
  const doc = join([one, two])
  const original = structuredClone(doc)
  assert.deepEqual(
    waveRegions(doc).map((r) => [r.start, r.end]),
    [
      [0, 0.25],
      [2, 2.25],
    ],
  )
  const fixed = cutWave(doc, 2.05, 2.18).document
  validateArrangement(fixed, [2, 2])
  assert.deepEqual(doc, original)
  assert.equal(fixed.tokens[1].breakBefore, true)
  assert.equal(fixed.tokens[1].speaker, 'B')
  assert.equal(fixed.tokens.at(-1)?.leadIn, undefined)
  assert.equal(fixed.tokens.at(-1)?.breakBefore, undefined)
  assert.equal(transcript(fixed.tokens), transcript(doc.tokens))
  assert.equal(doc.tokens[1].leadIn, 0.25)
  assert.deepEqual(buildPlan(fixed.tokens, 4).cuts, [{ start: 2.05, end: 2.18 }])
  const moved = join([section(fixed, 1, fixed.tokens.length), section(fixed, 0, 1)])
  validateArrangement(moved, [2, 2])
  const pieces = splitPlan(moved.sequence, buildPlan(moved.tokens, 4))
  assert.deepEqual(
    pieces.map((p) => [
      p.asset,
      Math.round(1000 * p.start),
      Math.round(1000 * p.end),
      Math.round(1000 * p.offset),
    ]),
    [
      [1, 0, 50, 0],
      [1, 180, 2000, 50],
      [0, 0, 2000, 1870],
    ],
  )
})

test('adjacent tail and lead-in at a join cannot be removed in one waveform edit', () => {
  const doc = join([
    fromTrack(tokenize([word(0, 1.8, 'First')], 2), 2, 0),
    fromTrack(tokenize([word(0.25, 2, 'Second')], 2), 2, 1),
  ])
  assert.deepEqual(
    waveRegions(doc).map((r) => [r.start, r.end]),
    [
      [1.8, 2],
      [2, 2.25],
    ],
  )
  assert.throws(() => cutWave(doc, 1.95, 2.05))
  const a = cutWave(doc, 1.9, 2).document
  assert.equal(a.tokens.at(-1)?.leadIn, 0.25)
  assert.equal(a.tokens.at(-1)?.breakBefore, true)
  const b = cutWave(a, 2, 2.25).document
  validateArrangement(b, [2, 2])
  assert.deepEqual(buildPlan(b.tokens, 4).cuts, [{ start: 1.9, end: 2.25 }])
  assert.equal(transcript(b.tokens), transcript(doc.tokens))
})

test('waveform trim handles stop at the join even next to pauses or media markers', () => {
  const first = fromTrack(tokenize([word(0, 1, 'First')], 2), 2, 0)
  const second = fromTrack(tokenize([word(0, 2, 'Second')], 2), 2, 1)
  second.tokens[0].mediaOnly = true
  const doc = join([first, second])
  const a = cutWave(doc, 1.9, 2).document
  assert.throws(() => tuneCut(a.tokens, 4, 0, 0, 1))
  const b = cutWave(doc, 2, 2.15).document
  assert.throws(() => tuneCut(b.tokens, 4, 0, -1, 0))
})

test('the order of cuts either side of a splice cannot hide its unlabelled tail', () => {
  const doc = join([
    fromTrack(tokenize([word(0, 1.8, 'First')], 2), 2, 0),
    fromTrack(tokenize([word(0.25, 2, 'Second')], 2), 2, 1),
  ])
  for (const [a, b, c, d] of [
    [1.9, 2, 2, 2.1],
    [1.9, 2, 2, 2.25],
    [1.85, 1.95, 2, 2.1],
    [1.85, 1.95, 2.05, 2.15],
  ]) {
    const right = cutWave(doc, c, d).document
    const result = cutWave(right, a, b).document
    const other = cutWave(cutWave(doc, a, b).document, c, d).document
    assert.deepEqual(result, other)
    validateArrangement(result, [2, 2])
    assert.deepEqual(
      buildPlan(result.tokens, 4).cuts,
      b === c
        ? [{ start: a, end: d }]
        : [
            { start: a, end: b },
            { start: c, end: d },
          ],
    )
    const first = edit(
      { ...initial(doc.tokens), sequence: doc.sequence },
      { type: 'compose', document: right },
    )
    const second = edit(first, { type: 'compose', document: result })
    const back = edit(second, { type: 'undo' })
    assert.deepEqual(back.tokens, right.tokens)
    const original = edit(back, { type: 'undo' })
    assert.deepEqual(original.tokens, doc.tokens)
    assert.deepEqual(edit(edit(original, { type: 'redo' }), { type: 'redo' }).tokens, result.tokens)
  }
  const deleted = edit(initial(doc.tokens), { type: 'toggle', indices: [1] })
  assert.deepEqual(waveRegions({ ...doc, tokens: deleted.tokens }), [])
})
