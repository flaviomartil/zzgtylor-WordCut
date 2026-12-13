import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildPlan,
  defaultFillers,
  edit,
  fillerKey,
  fillerWords,
  initial,
  tokenize,
  transcript,
  type Token,
  type Word,
} from '../src/edl'
import { localRetakes, roughAction, roughItems, selectedFiller } from '../src/rough'

function timed(parts: string[], breaks: Record<number, number> = {}) {
  let clock = 0
  const words: Word[] = parts.map((text, i) => {
    clock += breaks[i] ?? 0
    const start = clock
    clock += 0.35
    return { text, speaker: 'A', start, end: clock }
  })
  return tokenize(words, clock)
}

test('offline retakes compare the words inside Chinese clauses but only cut whole timestamps', () => {
  for (const [original, corrected] of [
    [
      ['第三个重点是……', '哎不对', '我重说一遍，'],
      ['第三个', '重点', '其实是价格。'],
    ],
    [['第三个重点是……哎不对我重说一遍，'], ['第', '三', '个', '重点其实是价格。']],
    [['第三个', '重点', '是价格。'], ['第三个重点是价格。']],
  ]) {
    const tokens = timed(original.concat(corrected))
    const suggestions = localRetakes(tokens)
    assert.equal(suggestions.length, 1)
    const [s] = suggestions
    assert.deepEqual([s.local, s.start, s.end], [true, 0, original.length - 1])
    const rows = roughItems(tokens, suggestions)
    assert.deepEqual(rows, roughItems(tokens))
    const h = edit(initial(tokens), roughAction(rows))
    assert.equal(h.undo.length, 1)
    assert.ok(transcript(h.tokens).endsWith(corrected.join('')))
    // A stale underline cannot be applied after either take is manually removed.
    assert.deepEqual(roughItems(h.tokens, suggestions), [])
    assert.deepEqual(
      roughItems(edit(initial(tokens), { type: 'toggle', indices: [s.end + 1] }).tokens, suggestions),
      [],
    )
    assert.deepEqual(edit(h, { type: 'undo' }).tokens, tokens)
  }
})

test('local retakes understand English reset cues after a short pause', () => {
  const tokens = timed(
    ['I’m', 'going', 'to', 'London.', 'Sorry,', 'let me try this again.', "I'm going", 'to Paris.'],
    { 4: 0.6, 6: 1.1 },
  )
  const rows = roughItems(tokens)
  assert.deepEqual(
    rows.map(({ kind, start, end }) => [kind, start, end]),
    [
      ['repeat', 0, 6],
      ['gap', 7, 7],
    ],
  )
  const cut = edit(initial(tokens), roughAction(rows))
  assert.equal(cut.tokens[7].keep, 0.3)
  assert.ok(transcript(cut.tokens).endsWith("I'm going to Paris."))
  const shortened = edit(initial(tokens), { type: 'shorten', indices: [4], keep: 0.3 })
  assert.deepEqual(localRetakes(shortened.tokens), [])
})

test('local matching preserves emphasis, incomplete repeats, distinct continuations and intervening speech', () => {
  for (const parts of [
    ['第三个重点是……哎不对我重说一遍，第三个重点其实是价格。'],
    ['第三个重点是……哎不对我重说一遍，第', '三个重点其实是价格。'],
    ['今天是个好日子。', '今天是个好日子所以我要出去玩。'],
    ['今天天气真好。', '我再说一遍。', '今天', '天气真好。'],
    ['他说得很对！', '他', '说得很对！'],
    ['你说', '我该怎么办。', '你说', '我该怎么办？'],
    ['我们今天去公园。', '我们今天去学校。'],
    ['We are here.', 'We', 'are', 'here', 'for you.'],
    ['We are here.', 'We are here?'],
    ['We are here.', 'An important correction.', 'Let me start again.', 'We are here today.'],
    ['Am I right?', 'Am I right?'],
  ]) {
    assert.deepEqual(localRetakes(timed(parts)), [], parts.join('|'))
  }
  const parts = ['We', 'made', 'it.', 'We made it.']
  assert.deepEqual(localRetakes(timed(parts, { 3: 2.01 })), [])
  const tokens = timed(parts)
  tokens[3].speaker = 'B'
  assert.deepEqual(localRetakes(tokens), [])
  tokens[3].speaker = 'A'
  tokens[2].protected = true
  assert.deepEqual(localRetakes(tokens), [])
})

test('a filler cannot take an acronym, a character in a word, a whole long ASR span or all speech', () => {
  const tokens = timed(['U.M.', '金', '额，', '额', '度', '还有', '嗯，', '一句话。'])
  assert.deepEqual(
    roughItems(tokens).map((t) => t.start),
    [6],
  )
  tokens[6].end += 3
  for (const t of tokens.slice(7)) {
    t.start += 3
    t.end += 3
  }
  assert.deepEqual(roughItems(tokens), [])
  assert.deepEqual(roughItems(timed(['Um', '.'])), [])
})

function checkFillers(tokens: Token[], expected: string[], enabled = defaultFillers) {
  // Quick edits lists all eligible chips, then applies only the enabled ones.
  const allowed = new Set(fillerWords)
  const quick = tokens.filter(
    (t, i) => selectedFiller(tokens, i, allowed) && enabled.includes(fillerKey(t)),
  )
  assert.deepEqual(
    quick.map((t) => t.text),
    expected,
  )
  const rows = roughItems(tokens, [], { fillers: enabled }).filter((r) => r.kind === 'filler')
  assert.deepEqual(
    rows.map((r) => tokens[r.start].text),
    expected,
  )
}

test('Cantonese negation survives both cleanup paths even if the hesitation chip is enabled', () => {
  const tokens = timed(['我', '唔', '同意。', '你', '唔', '可以去。', '唔，', '我想想。'])
  checkFillers(tokens, [])
  checkFillers(tokens, ['唔，'], [...defaultFillers, '唔'])
  const original = initial(tokens)
  const edited = edit(original, roughAction(roughItems(tokens)))
  assert.deepEqual(buildPlan(edited.tokens, tokens.at(-1)!.end).cuts, [])
  assert.match(transcript(edited.tokens), /我唔同意。你唔可以去。/)
})

test('preserve standalone responses, questions and split acknowledgements across both cleanup paths', () => {
  for (const reply of ['嗯', '嗯。', '呃', 'Uh', 'Um']) {
    const tokens = timed(['同意吗？', reply, '下一题。'], { 1: 0.6, 2: 0.7 })
    tokens[2].speaker = 'B'
    checkFillers(tokens, [])
  }
  for (const words of [
    ['好了吗？', '嗯，', '可以了。'],
    ['好了吗', '嗯', '可以了'],
    ['好了', '？', '嗯', '可以了。'],
    ['好了吗', '嗯'],
    ['先这样。', '嗯', '。', '继续。'],
    ['这里', '嗯？', '怎么了？'],
    ['开始', '嗯', '嗯', '继续。'],
    ['Well,', 'uh', 'huh,', 'I agree.'],
    ['Well,', 'uh-', 'uh,', 'no.'],
  ])
    checkFillers(timed(words), [])
  const answer = timed(['请回答。', '嗯，', '可以了。'])
  answer[0].speaker = 'B'
  checkFillers(answer, [])
  const deletedContinuation = timed(['上一句。', '嗯，', '想想。'])
  deletedContinuation[2].deleted = true
  checkFillers(deletedContinuation, [])
  checkFillers(timed(['我想', '嗯，', '再去一次。', 'Um,', 'yes.']), ['嗯，', 'Um,'])
})

test('long unlabelled gaps wait for review and shorter protected tails remain untouched', () => {
  const tokens = timed(['One', 'two', 'three', 'four'], { 1: 5, 2: 5.5, 3: 2 })
  tokens[5].protected = true
  const rows = roughItems(tokens, [{ start: 2, end: 4, reason: 'tail' }])
  assert.deepEqual(
    rows.map(({ start, kind, reviewFirst }) => [start, kind, !!reviewFirst]),
    [
      [1, 'gap', false],
      [3, 'gap', true],
    ],
  )
  const proposed = edit(initial(tokens), roughAction(rows.filter((r) => !r.reviewFirst)))
  assert.equal(proposed.tokens[1].keep, 0.3)
  assert.equal(proposed.tokens[3].keep, undefined)
  assert.equal(proposed.tokens[5].keep, undefined)
  const duration = tokens.at(-1)!.end
  assert.ok(Math.abs(buildPlan(proposed.tokens, duration).total - (duration - 4.7)) < 1e-6)
})

test('an untranscribed asset must never become a filler, discarded take or adjacent speech', () => {
  const t = timed(['yes', 'um', 'actually', 'fine'])
  t[1].mediaOnly = true
  assert.equal(selectedFiller(t, 1, new Set(['um'])), false)
  assert.deepEqual(roughItems(t, [{ start: 0, end: 2, reason: 'do not cross the clip' }]), [])
  const x = timed(['hello everyone', 'hello everyone', 'go on'])
  x[1].breakBefore = true
  assert.deepEqual(localRetakes(x), [])
})
