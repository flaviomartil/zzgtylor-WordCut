import assert from 'node:assert/strict'
import { test } from 'node:test'
import 'fake-indexeddb/auto'
import { buildPlan, edit, initial, tokenize, transcript, type Token } from '../src/edl'
import { roughAction, roughItems } from '../src/rough'
import { demoTools } from '../src/demoTools'
import { loadDraft, saveDraft } from '../src/drafts'
import type { Track } from '../src/project'
import en from '../src/demo-en.json'
import zh from '../src/demo.json'

function script(text: string) {
  const words = text.split(' ').map((text, i) => ({ start: i, end: i + 1, text, speaker: 'A' }))
  return tokenize(words, words.length)
}
function mark(start: number, end: number) {
  return { start, end, reason: 'Discarded take' }
}
function spans(tokens: Token[], suggestions: ReturnType<typeof mark>[] = []) {
  return roughItems(tokens, suggestions).map(({ kind, start, end }) => [kind, start, end])
}

test('English demo compares the two takes, counts each cut once and predicts the rendered EDL duration', () => {
  const tokens = tokenize(en, 30)
  const preset = demoTools({ demo: true, demoLang: 'en' }, tokens, buildPlan(tokens, 30), false)!
  const items = roughItems(tokens, preset.suggestions)
  assert.deepEqual(items, roughItems(tokens))
  assert.deepEqual(
    items.map((i) => i.kind),
    ['gap', 'filler', 'repeat', 'gap', 'gap'],
  )
  const [, , retake] = items
  assert.equal(
    tokens
      .slice(retake.start, retake.end + 1)
      .map((t) => t.text)
      .join(' '),
    'I found a bakery last Friday. Wait, let me start over.',
  )
  const original = initial(tokens)
  const action = roughAction(items)
  const preview = edit(original, action)
  assert.deepEqual(original, initial(tokenize(en, 30)))
  assert.ok(Math.abs(buildPlan(preview.tokens, 30).total - 22.7362) < 1e-7)
  assert.match(transcript(preview.tokens), /Well, I found a bakery last spring/)
  assert.deepEqual(roughItems(preview.tokens, preset.suggestions), [])
  assert.equal(edit(preview, action), preview)
  assert.equal(preview.undo.length, 1)
  const undone = edit(preview, { type: 'undo' })
  assert.deepEqual(undone.tokens, original.tokens)
  assert.deepEqual(edit(undone, { type: 'redo' }), preview)
})

test('Chinese demo keeps meaningful conjunctions and does not relabel unchecked fillers as retakes', () => {
  const tokens = tokenize(zh, 72.6236)
  const preset = demoTools({ demo: true, demoLang: 'zh' }, tokens, buildPlan(tokens, 72.6236), false)!
  const items = roughItems(tokens, preset.suggestions)
  assert.deepEqual(
    items.filter((i) => i.kind !== 'gap').map((i) => [i.kind, tokens[i.start].text]),
    [
      ['filler', '嗯，'],
      ['filler', '呃，'],
    ],
  )
  assert.equal(items.length, 5)
  const edited = edit(initial(tokens), roughAction(items))
  assert.match(transcript(edited.tokens), /就是有一天/)
  assert.match(transcript(edited.tokens), /然后/)
  const gapsOnly = roughItems(tokens, preset.suggestions, { fillers: [] })
  assert.deepEqual(
    gapsOnly,
    items.filter((i) => i.kind === 'gap'),
  )
  assert.deepEqual(
    roughItems(tokens, [], { fillers: ['就是'] })
      .filter((i) => i.kind === 'filler')
      .map((i) => tokens[i.start].text),
    ['就是'],
  )
})

test('local phrase matching requires adjacent, same-speaker repetition or an explicit restart', () => {
  assert.deepEqual(spans(script('We fixed it. We fixed it.')), [['repeat', 0, 2]])
  assert.deepEqual(spans(script('这 是 第一 组。 我 重说 一遍。 这 是 第一 个。')), [['repeat', 0, 6]])
  for (const text of [
    'Cut it cut it',
    'yes yes yes yes yes yes',
    'Did we win? Did we win?',
    'We like the sun. We like the moon.',
  ]) {
    assert.deepEqual(spans(script(text)), [])
  }
  const tokens = script('Who knows why Who knows why')
  tokens[3].speaker = 'B'
  assert.deepEqual(spans(tokens, [mark(0, 3)]), [])
  tokens[3].speaker = 'A'
  tokens[2].deleted = true
  assert.deepEqual(spans(tokens, [mark(0, 2)]), [])
})

test('overlapping, invalid and all-speech model suggestions cannot wipe the script or double-count a filler', () => {
  const tokens = script('Um, wrong take sorry actual take')
  const items = roughItems(tokens, [
    mark(1, 3),
    mark(0, 2),
    mark(0, 2),
    mark(-1, 3),
    mark(3, 2),
    mark(1, 98),
    mark(3, 5),
  ])
  assert.deepEqual(
    items.map((i) => [i.kind, i.start, i.end]),
    [['repeat', 0, 2]],
  )
  assert.equal(items[0].reason, 'Discarded take')
  assert.deepEqual(spans(script('One whole line'), [mark(0, 2)]), [])
  const h = initial(script('Um uh'))
  assert.equal(roughItems(h.tokens).length, 1)
  assert.equal(edit(h, { type: 'rough', indices: [0, 1], gaps: [], keep: 0.3 }), h)
  assert.equal(edit(h, roughAction([])), h)
})

test('strict threshold, individual opt-outs and protected tails all survive review', () => {
  const tokens = tokenize(
    [
      { text: 'umm', start: 0, end: 1, speaker: 'A' },
      { text: 'uh', start: 1.8, end: 2, speaker: 'A' },
      { text: 'fine', start: 3, end: 4, speaker: 'A' },
    ],
    200,
  )
  const h = initial(tokens)
  assert.deepEqual(spans(tokens), [
    ['filler', 2, 2],
    ['gap', 3, 3],
  ])
  const selected = roughItems(tokens, [], { threshold: 0.75, keep: 0.25 }).filter(
    (i) => i.kind === 'gap' && i.start !== 3,
  )
  const partial = edit(h, roughAction(selected, 0.25))
  assert.deepEqual(
    partial.tokens.map((t) => t.keep),
    [undefined, 0.25, undefined, undefined, undefined, undefined],
  )
  assert.ok(partial.tokens.every((t) => !t.deleted))
  assert.equal(tokens[5].protected, true)
  assert.equal(edit(h, { type: 'rough', indices: [5], gaps: [5], keep: 0.3 }), h)
  assert.equal(edit(h, roughAction(selected, 0)), h)
  const previous = edit(h, { type: 'toggle', indices: [2, 3] })
  assert.equal(edit(previous, roughAction(roughItems(tokens))), previous)
})

test('a rough cut is a single draft-safe history entry including the previous gap length', async () => {
  const h = initial(tokenize(en, 30))
  const first = edit(h, { type: 'shorten', indices: [13], keep: 0.9 })
  const applied = edit(first, roughAction(roughItems(first.tokens)))
  assert.equal(applied.tokens[13].keep, 0.3)
  const file = new File(['test'], 'demo.wav')
  const track = { duration: 30, demo: false, title: 'Draft', hash: 'rough', name: file.name, file } as Track
  const reload = async () => (await loadDraft('rough', undefined, undefined, async () => track)).history
  const rev = await saveDraft('rough', 0, track, applied)
  const restored = await reload()
  assert.deepEqual(restored, applied)
  const undone = edit(restored, { type: 'undo' })
  assert.deepEqual(undone.tokens, first.tokens)
  assert.deepEqual(undone.undo, first.undo)
  await saveDraft('rough', rev, track, undone)
  assert.deepEqual(edit(await reload(), { type: 'redo' }), applied)
  assert.equal(edit(undone, { type: 'toggle', indices: [0] }).redo.length, 0)
})

test('a damaged rough cut with a word listed as a pause is rejected on restore', async () => {
  const file = new File(['test'], 'broken.wav')
  const track = {
    duration: 3,
    demo: false,
    title: 'Corrupt',
    hash: 'invalid',
    name: file.name,
    file,
  } as Track
  const h = initial(script('one two three'))
  h.undo.push({ type: 'rough', indices: [0], gaps: [1], keep: 0.3, prior: [null] })
  await saveDraft('broken', 0, track, h)
  await assert.rejects(
    loadDraft('broken', undefined, undefined, async () => track),
    /草稿数据不完整|Draft data is incomplete/,
  )
})
