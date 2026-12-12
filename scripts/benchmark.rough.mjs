// Transcript-only stress check. No media files or AI requests.
import assert from 'node:assert/strict'
import { buildPlan, edit, initial, tokenize } from '../src/edl.ts'
import { roughAction, roughItems } from '../src/rough.ts'

const duration = 8 * 3600
const missingTail = 180
const cycles = (duration - missingTail) / 10
const words = Array.from({ length: cycles * 27 }, (_, i) => {
  const j = i % 27
  const turn = Math.floor(i / 27)
  const start = turn * 10 + j / 3
  // Deliberate repeated phrase, one filler, then unique control tokens.
  const text = j < 6 ? ['Here', 'we', 'go.'][j % 3] : j === 12 ? 'um' : 'item' + i
  return { text, start, end: start + 0.25, speaker: turn % 2 ? 'A' : 'B' }
})
const h = initial(tokenize(words, duration))
assert.equal(h.tokens.at(-1).protected, true)
const start = performance.now()
const items = roughItems(h.tokens)
const detectionMs = performance.now() - start
const counts = Object.fromEntries(
  ['repeat', 'filler', 'gap'].map((kind) => [kind, items.filter((item) => item.kind === kind).length]),
)
assert.deepEqual(counts, { repeat: cycles, filler: cycles, gap: cycles - 1 })
const applied = edit(h, roughAction(items))
const plan = buildPlan(applied.tokens, duration)
assert.equal(applied.undo.length, 1)
assert.deepEqual(applied.tokens.at(-1), h.tokens.at(-1))
assert.equal(plan.clips.at(-1).end, duration)
assert.ok(plan.clips.at(-1).start < duration - missingTail)
assert.equal(roughItems(applied.tokens).length, 0)
const restored = edit(applied, { type: 'undo' })
assert.deepEqual(restored.tokens, h.tokens)
assert.deepEqual(edit(restored, { type: 'redo' }).tokens, applied.tokens)
console.log(
  JSON.stringify(
    {
      words: words.length,
      duration,
      missingTail,
      counts,
      actions: items.length,
      detectionMs: Math.round(detectionMs),
      editedSeconds: Number(plan.total.toFixed(3)),
    },
    null,
    2,
  ),
)
