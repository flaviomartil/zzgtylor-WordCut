import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenize, edit, initial, buildPlan, editedAt, type Token } from '../src/edl'
import { cutDetails, tuneCut, auditionAt } from '../src/trim'
import { fromTrack, validateArrangement } from '../src/sequence'
import { cues } from '../src/exports'
const line = (n: number) =>
  tokenize(
    Array.from({ length: n }, (_, i) => ({ speaker: 'A', text: 'word' + i, start: i, end: i + 1 })),
    n,
  )
const cut = (indices: number[], n = 5) => edit(initial(line(n)), { type: 'toggle', indices }).tokens
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' != ' + b)
test('moving both edges of one continuous cut changes playback and subtitle timing without rewriting raw timestamps', () => {
  const t = cut([1, 2])
  const orig = structuredClone(t)
  const detail = cutDetails(t, 5)
  assert.equal(detail.length, 1)
  assert.equal(detail[0].first, 1)
  assert.equal(detail[0].last, 2)
  const moved = tuneCut(t, 5, 0, -50, 80)
  const plan = buildPlan(moved, 5)
  assert.deepEqual(plan.cuts, [{ start: 0.95, end: 3.08 }])
  close(plan.total, 2.87)
  close(editedAt(plan, 4), 1.87)
  assert.equal(cues(moved, plan).at(-1)?.end, 2870)
  assert.equal(moved[1].start, 1)
  assert.deepEqual(buildPlan(moved, 5, true), buildPlan(t, 5, true))
  assert.deepEqual(t, orig)
  assert.deepEqual(tuneCut(moved, 5, 0, 0, 0), t)
  const h = edit(initial(t), { type: 'compose', document: fromTrack(moved, 5) })
  assert.deepEqual(edit(h, { type: 'undo' }).tokens, t)
  assert.deepEqual(edit(edit(h, { type: 'undo' }), { type: 'redo' }).tokens, moved)
})
test('shortened gaps support independent cut tuning. Reset and a different gap length do not inherit obsolete handles', () => {
  const t = tokenize(
    [
      { speaker: 'A', text: 'yes', start: 0, end: 1 },
      { speaker: 'A', text: 'why', start: 3, end: 5 },
    ],
    5,
  )
  const shortened = edit(initial(t), { type: 'shorten', indices: [1], keep: 0.4 }).tokens
  const moved = tuneCut(shortened, 5, 0, -100, 120)
  close(buildPlan(moved, 5).total, 3.18)
  const restored = edit(initial(moved), { type: 'shorten', indices: [1], keep: 0 })
  assert.equal(buildPlan(restored.tokens, 5).total, 5)
  const changed = edit(restored, { type: 'shorten', indices: [1], keep: 0.2 })
  close(buildPlan(changed.tokens, 5).total, 3.2)
  const whole = edit(initial(moved), { type: 'toggle', indices: [1] })
  close(buildPlan(whole.tokens, 5).total, 3.03)
})
test('keep the outer boundary, a narrow island of speech and adjacent locked audio safe', () => {
  const t = cut([0, 4])
  assert.throws(() => tuneCut(t, 5, 0, -1, 0))
  assert.throws(() => tuneCut(t, 5, 1, 0, 1))
  assert.throws(() => tuneCut(t, 5, 2, 0, 0))
  const inside = cut([2])
  inside[1].protected = inside[3].protected = true
  assert.throws(() => tuneCut(inside, 5, 0, -40, 0))
  assert.throws(() => tuneCut(inside, 5, 0, 0, 40))
  const tiny = cut([1, 3])
  tiny[2].end = tiny[3].start = 2.1
  const [a, b] = cutDetails(tiny, 5)
  assert.ok(a.maxOut <= 49 && b.minIn >= -49)
  const final = tuneCut(tuneCut(tiny, 5, 0, 0, a.maxOut), 5, 1, b.minIn, 0)
  const detail = buildPlan(final, 5)
  assert.equal(detail.cuts.length, 2)
  assert.ok(detail.clips[1].end > detail.clips[1].start)
  assert.throws(() => tuneCut(tiny, 5, 0, NaN, 0))
  assert.throws(() => tuneCut(tiny, 5, 0, 0, 251))
  assert.throws(() => tuneCut(tiny, 5, 0, 0, 3.5))
  const bad = { ...inside[2], trim: { left: 3, right: 500, keep: 0 } } as Token
  assert.throws(() =>
    validateArrangement(fromTrack([inside[0], inside[1], bad, ...inside.slice(3)], 5), [5]),
  )
})
test('loop stays on the two adjoining sides, skips earlier deletions and limits context at the start and end', () => {
  const t = cut([1, 3, 5], 7)
  const p = buildPlan(t, 7)
  const around = auditionAt(p, 1, 1.5)
  assert.deepEqual(
    around.clips.map((c) => [c.start, c.end]),
    [
      [0.5, 1],
      [2, 3],
      [4, 5],
      [6, 6.5],
    ],
  )
  assert.equal(around.total, 3)
  assert.equal(auditionAt(buildPlan(cut([0]), 5), 0, 1).total, 1)
  assert.equal(auditionAt(buildPlan(cut([4]), 5), 0, 1).total, 1)
})

test('fine trim cannot borrow from an outer voice past a nested reply or enter flagged audio', () => {
  const nested = tokenize(
    [
      { speaker: 'A', text: 'long', start: 0, end: 3 },
      { speaker: 'B', text: 'short', start: 1, end: 1.2 },
      { speaker: 'A', text: 'gone', start: 3, end: 4 },
      { speaker: 'A', text: 'after', start: 4, end: 5 },
    ],
    5,
  )
  nested[2].deleted = true
  assert.equal(cutDetails(nested, 5)[0].minIn, 0)
  const t = line(5)
  t[1] = { ...t[1], kind: 'pause', text: '', audible: true }
  t[3] = { ...t[3], kind: 'pause', text: '', reviewBefore: true }
  t[2].deleted = true
  const d = cutDetails(t, 5)[0]
  assert.equal(d.minIn, 0)
  assert.equal(d.maxOut, 0)
})

test('neither handle can slide a short deletion completely off the removed word', () => {
  for (const duration of [0.02, 0.0005]) {
    const t = tokenize(
      [
        { speaker: 'A', text: 'one', start: 0, end: 1 },
        { speaker: 'A', text: 'tiny', start: 1, end: 1 + duration },
        { speaker: 'A', text: 'three', start: 1 + duration, end: 2 },
      ],
      2,
    )
    t[1].deleted = true
    assert.throws(() => tuneCut(t, 2, 0, -100, -100))
    assert.throws(() => tuneCut(t, 2, 0, 100, 100))
    t[1].trim = { keep: 0, left: -100, right: -100 }
    const edited = buildPlan(t, 2)
    assert.ok(edited.cuts[0].end > 1)
    assert.ok(edited.cuts[0].start < 1 + duration)
  }
})
