import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenize, initial, edit, buildPlan, gapStatus } from '../src/edl'
import * as intake from '../src/intake'
import type { AudioSource } from '../src/source'

test('SRT import keeps whole cues, line breaks, nested markup text and millisecond positions', () => {
  const w = intake.parseCaptions(
    '\uFEFF1\r\n00:00:00,000 --> 00:00:01,250\r\n<i>Hello</i> &amp; welcome\r\nback!\r\n\r\n2\r\n00:00:01,400 --> 00:00:02,080\r\n世界',
    2,
  )
  assert.deepEqual(
    w.map((x) => [x.start, x.end, x.text]),
    [
      [0, 1.25, 'Hello & welcome back!'],
      [1.4, 2, '世界'],
    ],
  )
})
test('VTT header, metadata, styles, optional cue ids, positioning and voices survive as plain text', () => {
  const w = intake.parseCaptions(
    'WEBVTT - test\nKind: captions\n\nSTYLE\n::cue {color:red}\n\nNOTE foo\ncomment\n\nid42\n00:01.200 --> 00:03.200 align:middle\n<v Alice>Hello <00:02.000>there</v>\n\n00:02.600 --> 00:05.123\n<v Bob>Hi',
    6,
  )
  assert.deepEqual(
    w.map((x) => [x.start, x.end, x.speaker, x.text]),
    [
      [1.2, 3.2, 'Alice', 'Hello there'],
      [2.6, 5.123, 'Bob', 'Hi'],
    ],
  )
  assert.ok(
    tokenize(w, 6)
      .filter((t) => t.kind === 'word')
      .every((t) => t.protected),
  )
})
test('invalid, reversed, out of order, empty and mismatched cues fail without silently dropping lines', () => {
  for (const v of [
    '',
    '00:00:01,000 --> 00:00:00,000\nNo',
    '00:01.000 --> 00:09.001\nNo',
    '00:00.000 --> 00:01.000\nWord\n\nbroken',
    '00:00.000 --> 00:01.000\n<i></i>',
    '00:00:78.500 --> 00:00:79.000\nX',
    '00:01.100 --> 00:01.500\n1\n\n00:00.500 --> 00:00.900\n2',
  ])
    assert.throws(() => intake.parseCaptions(v, 2), /字幕|cue|caption/i)
})

function audio(): AudioSource {
  return {
    sampleRate: 8000,
    numberOfChannels: 2,
    length: 80000,
    duration: 10,
    peaks: new Float32Array(),
    async read(start, end) {
      assert.ok(end - start <= 16000)
      const voice = Float32Array.from({ length: end - start }, (_, i) => {
        const s = (start + i) / 8000
        return s > 1.4 && s < 2.5
          ? 0.08 * (0.6 + Math.sin(s * 20) * 0.3) * Math.sin(2 * Math.PI * 172 * s)
          : s > 4.1 && s < 4.12
            ? 0.25
            : 0
      })
      return [voice, voice.map((v) => -v)]
    },
  }
}
const script = () =>
  tokenize(
    [0, 3, 6, 9].map((start, i) => ({ text: 'W' + i, speaker: 'A', start, end: start + 1 })),
    10,
  )
test('an energetic unlabelled gap needs review even in opposite-phase stereo, silence and a click stay eligible', async () => {
  const tokens = script(),
    next = await intake.inspectGaps(tokens, audio())
  assert.equal(tokens[1].reviewBefore, undefined)
  assert.equal(next[1].audible, true)
  assert.deepEqual(
    [1, 3, 5].map((i) => gapStatus(next[i], 0.8, 0.2)),
    ['review', 'ready', 'ready'],
  )
  assert.deepEqual(
    buildPlan(edit(initial(next), { type: 'shorten', indices: [1], keep: 0.2 }).tokens, 10).cuts,
    [],
  )
})
test('failed audio inspection is conservative, respects cancellation and skips locked/unprocessed material', async () => {
  const t = script()
  t[3].protected = true
  const x = audio()
  x.read = async () => {
    throw Error('decode')
  }
  const checked = await intake.inspectGaps(t, x)
  assert.equal(checked[1].reviewBefore, true)
  assert.equal(checked[3].reviewBefore, undefined)
  const a = new AbortController()
  a.abort()
  await assert.rejects(intake.inspectGaps(t, x, a.signal), { name: 'AbortError' })
})

import { captions } from '../src/exports'
test('round-trip WordCut speaker labels without duplicating them or swallowing subtitle sound effects', () => {
  const t = tokenize(
    [
      { speaker: 'Alice', text: 'Hi!', start: 0, end: 1 },
      { speaker: '陈 & 莫', text: '你好。', start: 1, end: 2 },
    ],
    2,
  )
  for (const format of ['srt', 'vtt'] as const) {
    const file = captions(t, buildPlan(t, 2), format)
    const reopened = tokenize(intake.parseCaptions(file, 2), 2)
    assert.deepEqual(reopened, t)
    assert.equal(captions(reopened, buildPlan(reopened, 2), format), file)
  }
  for (const cue of ['[Music]', '[音乐] 她开口了', '[Laughter] Hi!', '[APPLAUSE] Thanks.']) {
    const [s] = intake.parseCaptions('00:00.000 --> 00:01.000\n' + cue, 2)
    assert.equal(s.text, cue)
  }
  const [voice] = intake.parseCaptions('WEBVTT\n\n00:00.000 --> 00:01.000\n<v Ann>[John] hello', 2)
  assert.equal(voice.speaker, 'Ann')
  assert.equal(voice.text, '[John] hello')
})
