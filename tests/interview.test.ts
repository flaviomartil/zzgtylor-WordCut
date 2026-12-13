import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tokenize, edit, initial, buildPlan, transcript, gapStatus } from '../src/edl'
import { projectData, openDocument, type Track } from '../src/project'
import { partialTokens, checkPartial } from '../src/partial'
import { parseTranscript } from '../src/gemini'
import { captions } from '../src/exports'
import { roughItems } from '../src/rough'
import { selectedText } from '../src/cleanCopy'

const track = { title: 'Interview', name: 'dialog.wav', hash: 'test', duration: 3 } as Track
const words = [
  { speaker: 'A', text: 'Really?', start: 0, end: 2 },
  { speaker: 'B', text: 'Yes!', start: 0.5, end: 0.9 },
  { speaker: 'A', text: 'Go on.', start: 2.4, end: 3 },
]

test('nested replies keep both speakers in the transcript, captions and shared track', () => {
  const { tokens } = openDocument(words, track)
  assert.deepEqual(
    tokens.map((t) => [t.text, t.start, t.end]),
    words.map((t) => [t.text, t.start, t.end]),
  )
  assert.deepEqual(
    tokens.map((t) => !!t.protected),
    [true, true, false],
  )
  assert.match(transcript(tokens), /Really\?[\s\S]+B\s+Yes![\s\S]+Go on\./)
  const h = initial(tokens)
  assert.equal(edit(h, { type: 'toggle', indices: [0, 1] }), h)
  assert.deepEqual(roughItems(tokens, [{ start: 0, end: 1, reason: 'repeat' }]), [])
  const cut = edit(h, { type: 'toggle', indices: [0, 1, 2] })
  const plan = buildPlan(cut.tokens, 3)
  assert.equal(plan.total, 2.4)
  assert.match(captions(cut.tokens, plan, 'srt'), /00:00:00,500 --> 00:00:00,900\n\[B\] Yes!/)
  assert.match(captions(cut.tokens, plan, 'vtt'), /\[A\] Really\?/)
  const doc = JSON.parse(projectData(track, cut.tokens))
  doc.tokens[0].deleted = true
  delete doc.tokens[1].protected
  assert.deepEqual(openDocument(doc, track).tokens, cut.tokens)
})

test('a chain of overlapping voices creates only the actual silence, including at a preview boundary', () => {
  const input = [...words.slice(0, 2), { ...words[1], text: 'I agree.', start: 1.8, end: 2.3 }]
  const full = tokenize(input, 4)
  assert.deepEqual(
    full.map((t) => !!t.protected),
    [true, true, true, false],
  )
  assert.equal(full.at(-1)?.start, 2.3)
  const preview = partialTokens(input.slice(0, 2), 5, 2.5)
  checkPartial(preview, 5, 2.5)
  assert.equal(preview.at(-1)?.start, 2)
})

test('out-of-order Gemini speaker annotations are sorted without a false missing-tail alert', () => {
  const warnings: string[] = []
  const raw = parseTranscript(
    {
      status: 'completed',
      steps: [
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: '',
              annotations: [...words].reverse().map((w) => ({
                type: 'word_info' as const,
                speaker: w.speaker,
                text: w.text,
                start_offset: w.start + 's',
                end_offset: w.end + 's',
              })),
            },
          ],
        },
      ],
    },
    123,
    (s) => warnings.push(s),
  )
  assert.deepEqual(warnings, [])
  assert.deepEqual(
    tokenize(raw, 3).map((t) => t.text),
    words.map((w) => w.text),
  )
})

test('word correction updates captions and clean copy, preserves time and supports undo and redo', () => {
  const h = initial(tokenize(words, 3))
  const action = { type: 'correct' as const, index: 1, to: ' Absolutely! ' }
  const fix = edit(h, action)
  assert.deepEqual(buildPlan(fix.tokens, 3), buildPlan(h.tokens, 3))
  assert.match(selectedText(fix.tokens, 1, 1), /Absolutely!/)
  assert.match(captions(fix.tokens, buildPlan(fix.tokens, 3), 'srt'), /\[B\] Absolutely!/)
  assert.deepEqual(edit(fix, { type: 'undo' }).tokens, h.tokens)
  assert.deepEqual(edit(edit(fix, { type: 'undo' }), { type: 'redo' }), fix)
  for (const to of [' ', 'x'.repeat(121), 'A\nB']) assert.equal(edit(h, { ...action, to }), h)
  const gap = initial(tokenize([{ ...words[2] }], 3))
  assert.equal(edit(gap, { ...action, index: 0 }), gap)
  const doc = JSON.parse(projectData(track, fix.tokens))
  assert.deepEqual(openDocument(doc, track).tokens, fix.tokens)
})

test('short questionable gaps need individual approval even after a project round trip', () => {
  const tokens = tokenize(
    [
      { ...words[0], end: 1 },
      { ...words[2], reviewBefore: true },
    ],
    3,
  )
  const restored = openDocument(JSON.parse(projectData(track, tokens)), track).tokens
  assert.equal(gapStatus(restored[1], 0.8, 0.3), 'review')
  assert.ok(roughItems(restored).every((r) => r.reviewFirst))
})
