import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { detectRetakes, type Suggestion } from '../src/ai'
import { evalCases, measure } from '../src/eval'
import { edit, initial } from '../src/edl'

const fakeKey = 'mocked-key-only'
const noop = () => {}
const signal = () => new AbortController().signal

function mockGemini(t: TestContext, answer: (sent: [number, string][]) => unknown) {
  const calls: Request[] = []
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    calls.push(request)
    const body = await request.clone().json()
    const payload = answer(JSON.parse(body.input))
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
    return Response.json({
      id: '1',
      model: 'gemini-3.5-flash-lite',
      status: 'completed',
      steps: [{ type: 'model_output', content: [{ type: 'text', text }] }],
    })
  })
  return calls
}

// Simulated AI suggestions: two correct cuts plus false positives on the echo,
// emphatic repetition and quoted-speech keep spans. No real network is used.
const modelEn: Suggestion[] = [
  { start: 5, end: 9, reason: 'repeated question, cut it' },
  { start: 16, end: 20, reason: 'false start' },
  { start: 29, end: 30, reason: 'repetition' },
  { start: 34, end: 34, reason: 'quote' },
  { start: 38, end: 38, reason: 'stutter' },
]
const modelZh: Suggestion[] = [
  { start: 3, end: 5, reason: '重复的问题，剪掉' },
  { start: 13, end: 17, reason: '重录' },
  { start: 22, end: 23, reason: '重复' },
  { start: 26, end: 26, reason: '引用' },
  { start: 30, end: 30, reason: '口吃' },
]

const modelByLang: Record<'en' | 'zh', Suggestion[]> = { en: modelEn, zh: modelZh }

test('demo preset proposals match the labeled cut spans with no false positives', () => {
  for (const lang of ['en', 'zh'] as const) {
    const c = evalCases[lang]
    const demo = c.cut.map((s) => ({ start: s.start, end: s.end, reason: 'demo preset' }))
    const report = measure('demo', lang, demo)
    assert.equal(report.proposals, c.cut.length)
    assert.equal(report.correct, c.cut.length)
    assert.equal(report.falsePositives, 0)
    assert.equal(report.missed, 0)
  }
})

test('model proposals are reported by language and source, flagging emphasis/echo/quote false positives', async (t: TestContext) => {
  for (const lang of ['en', 'zh'] as const) {
    const c = evalCases[lang]
    mockGemini(t, () => ({ suggestions: modelByLang[lang] }))
    const proposals = await detectRetakes(c.tokens, fakeKey, signal(), noop)
    const report = measure('model', lang, proposals)
    assert.equal(report.proposals, 5)
    assert.equal(report.correct, 2)
    assert.equal(report.falsePositives, 3)
    assert.equal(report.missed, 0)
  }
})

test('demo presets and live model results are never combined', () => {
  const c = evalCases.en
  const demo = measure('demo', 'en', c.cut.map((s) => ({ start: s.start, end: s.end })))
  const model = measure('model', 'en', modelEn)
  assert.notEqual(demo.source, model.source)
  assert.equal(demo.falsePositives, 0)
  assert.equal(model.falsePositives, 3)
})

test('cutting retakes keeps emphasis, echoes and quotes untouched (rejected false positives)', () => {
  for (const lang of ['en', 'zh'] as const) {
    const c = evalCases[lang]
    const before = initial(c.tokens)
    const allCut = c.cut.flatMap((s) =>
      Array.from({ length: s.end - s.start + 1 }, (_, i) => s.start + i)
    )
    const after = edit(before, { type: 'toggle', indices: allCut })
    for (const i of allCut) assert.ok(after.tokens[i].deleted, `${lang} cut index ${i}`)
    for (const k of c.keep) {
      for (let i = k.start; i <= k.end; i++) {
        assert.ok(!after.tokens[i].deleted, `${lang} keep index ${i} must stay`)
      }
    }
    assert.deepEqual(c.tokens, before.tokens)
  }
})

test('one undo restores all applied cut edits', () => {
  for (const lang of ['en', 'zh'] as const) {
    const c = evalCases[lang]
    const before = initial(c.tokens)
    const allCut = c.cut.flatMap((s) =>
      Array.from({ length: s.end - s.start + 1 }, (_, i) => s.start + i)
    )
    const applied = edit(before, { type: 'toggle', indices: allCut })
    assert.ok(allCut.some((i) => applied.tokens[i].deleted))
    const restored = edit(applied, { type: 'undo' })
    assert.deepEqual(restored.tokens, before.tokens)
  }
})
