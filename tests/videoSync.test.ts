import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPlan, tokenize } from '../src/edl'
import { followAudio, previewCue } from '../src/videoSync'

const tokens = tokenize(
  [
    { text: 'Before', speaker: 'A', start: 0, end: 1 },
    { text: 'Cut', speaker: 'A', start: 1, end: 3 },
    { text: 'After', speaker: 'A', start: 3, end: 4 },
    { text: 'End', speaker: 'A', start: 4, end: 5 },
  ],
  5,
)
tokens[1].deleted = true
tokens[3].deleted = true
const plan = buildPlan(tokens, 5)

test('preview maps skipped source words, original mode, the final cut and an empty plan', () => {
  assert.equal(previewCue(plan, 2)?.target, 3)
  assert.equal(previewCue(plan, 3.25)?.target, 3.25)
  assert.equal(previewCue(buildPlan(tokens, 5, true), 2)?.target, 2)
  assert.equal(previewCue(plan, 5)?.target, 3.999)
  assert.equal(
    previewCue(
      buildPlan(
        tokens.map((t) => ({ ...t, deleted: true })),
        5,
      ),
      2,
    ),
    null,
  )
})

function player() {
  return {
    paused: true,
    seeking: false,
    currentTime: 0,
    playbackRate: 1,
    async play() {
      this.paused = false
    },
    pause() {
      this.paused = true
    },
  }
}

test('picture follows rate changes and every cut, tolerating small clock jitter during normal play', async () => {
  const video = player()
  const sync = followAudio(video)
  sync.update(previewCue(plan, 0.6)!, true, 1)
  await Promise.resolve()
  assert.equal(video.currentTime, 0.6)
  assert.equal(video.paused, false)
  video.currentTime = 0.8
  sync.update(previewCue(plan, 0.82)!, true, 1.5)
  assert.equal(video.currentTime, 0.8)
  assert.equal(video.playbackRate, 1.5)
  video.seeking = true
  sync.update(previewCue(plan, 3.01)!, true, 1.5)
  assert.equal(video.currentTime, 3.01)
  sync.update(previewCue(plan, 3.02)!, false, 1.5)
  assert.equal(video.currentTime, 3.02)
  assert.equal(video.paused, true)
})

test('a stalled audio clock pauses video before it can run through a cut', async () => {
  const video = player()
  const sync = followAudio(video)
  sync.update(previewCue(plan, 0.98)!, true, 1)
  assert.equal(video.paused, false)
  await new Promise((resolve) => setTimeout(resolve, 35))
  assert.equal(video.paused, true)
  sync.update(previewCue(plan, 3)!, true, 1)
  assert.equal(video.currentTime, 3)
  assert.equal(video.paused, false)
  sync.pause()
})

test('autoplay denial falls back to silent frame seeks without retrying play every frame', async () => {
  const video = player()
  let calls = 0
  video.play = async () => {
    calls++
    throw new DOMException('Denied', 'NotAllowedError')
  }
  const sync = followAudio(video)
  sync.update(previewCue(plan, 0.1)!, true, 1)
  await Promise.resolve()
  sync.update(previewCue(plan, 0.2)!, true, 1)
  sync.update(previewCue(plan, 0.3)!, true, 1)
  assert.equal(video.paused, true)
  assert.equal(video.currentTime, 0.3)
  assert.equal(calls, 1)
  sync.pause()
})
