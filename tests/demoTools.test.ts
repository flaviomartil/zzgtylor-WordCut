import { test } from 'node:test'
import assert from 'node:assert/strict'
import english from '../src/demo-en.json'
import chinese from '../src/demo.json'
import { demoTools } from '../src/demoTools'
import { buildPlan, edit, initial, tokenize, type Token } from '../src/edl'
import { language, setLanguage } from '../src/i18n'

const en = { demo: true, demoLang: 'en' } as const
const zh = { demo: true, demoLang: 'zh' } as const
const original = tokenize(english, 30)

function preset(tokens: Token[], track: typeof en | typeof zh = en) {
  const plan = buildPlan(tokens, track === en ? 30 : 72.6236)
  const data = demoTools(track, tokens, plan, false)
  assert.ok(data)
  const phrases = data.suggestions.map(({ start, end }) =>
    tokens
      .slice(start, end + 1)
      .map((t) => t.text)
      .join(' '),
  )
  return { ...data, phrases, times: data.notes.split('\n').map((line) => line.slice(0, 5)) }
}

test('no-key English demo marks the restart cue exactly and leaves both takes untouched', (t) => {
  const before = language()
  t.after(() => setLanguage(before, false))
  setLanguage('en', false)
  const result = preset(original)
  assert.deepEqual(result.phrases, ['Wait, let me start over.'])
  assert.match(result.notes, /bakery/)
  assert.deepEqual(result.times, ['00:00', '00:12', '00:20'])
  assert.deepEqual(original, tokenize(english, 30))
  const partial = edit(initial(original), { type: 'toggle', indices: [result.suggestions[0].start + 1] })
  assert.deepEqual(preset(partial.tokens).suggestions, [])
})

test('Chinese sample marks only hesitations, skips cuts and restores suggestions on undo', (t) => {
  const before = language()
  t.after(() => setLanguage(before, false))
  setLanguage('zh', false)
  const tokens = tokenize(chinese, 72.6236)
  const data = preset(tokens, zh)
  assert.deepEqual(data.phrases.sort(), ['呃，', '嗯，'].sort())
  assert.match(data.notes, /葱油香/)
  assert.deepEqual(data.times, ['00:00', '00:12', '00:26', '00:49', '01:01'])
  const cut = edit(initial(tokens), { type: 'toggle', indices: [data.suggestions[0].start] })
  assert.deepEqual(preset(cut.tokens, zh).suggestions, data.suggestions.slice(1))
  assert.deepEqual(preset(edit(cut, { type: 'undo' }).tokens, zh).suggestions, data.suggestions)
})

test('renaming a speaker preserves matches and edited demo chapter times follow gap shortening, cuts and undo', () => {
  const renamed = edit(initial(original), { type: 'rename', from: 'Sam', to: 'Robin' })
  assert.deepEqual(preset(renamed.tokens), preset(original))
  const gaps = original.flatMap((t, i) => (t.kind === 'pause' ? [i] : []))
  const shorter = edit(renamed, { type: 'shorten', indices: gaps, keep: 0.3 })
  const data = preset(shorter.tokens)
  assert.deepEqual(data.times, ['00:00', '00:11', '00:17'])
  const [{ start, end }] = data.suggestions
  const cut = edit(shorter, {
    type: 'toggle',
    indices: Array.from({ length: end - start + 1 }, (_, i) => start + i),
  })
  assert.deepEqual(preset(cut.tokens).times, ['00:00', '00:09', '00:16'])
  assert.deepEqual(preset(cut.tokens).phrases, [])
  assert.deepEqual(preset(edit(cut, { type: 'undo' }).tokens), data)
})

test('removing a whole chapter omits it and reanchors the first surviving chapter at zero', () => {
  const intro = original.flatMap((t, i) => (t.start < 12.9015 ? [i] : []))
  const cut = edit(initial(original), { type: 'toggle', indices: intro })
  assert.deepEqual(preset(cut.tokens).times, ['00:00', '00:07'])
  assert.deepEqual(preset(cut.tokens).phrases, [])
})

test('presets never substitute for a configured key, user media or mismatched imported transcripts', () => {
  const plan = buildPlan(original, 30)
  assert.equal(demoTools(en, original, plan, true), null)
  assert.equal(demoTools({ ...en, demo: false }, original, plan, false), null)
  assert.equal(demoTools({ demo: true }, original, plan, false), null)
  assert.equal(demoTools(zh, original, plan, false), null)
  for (const change of [{ text: 'Unrelated' }, { start: 0.05 }]) {
    const altered = [{ ...original[0], ...change }, ...original.slice(1)]
    assert.equal(demoTools(en, altered, plan, false), null)
  }
})
