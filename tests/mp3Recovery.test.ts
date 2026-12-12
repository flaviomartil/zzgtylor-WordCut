import assert from 'node:assert/strict'
import { test } from 'node:test'
import 'fake-indexeddb/auto'
import { buildPlan, edit, initial, tokenize } from '../src/edl'
import { fingerprint, openDocument, projectData, type Track } from '../src/project'
import { draftRevision, listDrafts, loadDraft, saveDraft } from '../src/drafts'
import { completeHistory, partialTokens, readPartial } from '../src/partial'

const file = new File(['original MP3 bytes'], 'interview.mp3', { type: 'audio/mpeg' })
const hash = await fingerprint(file)
const words = [
  { text: 'First', start: 0, end: 1, speaker: 'A' },
  { text: 'Last', start: 2, end: 4, speaker: 'B' },
]
function track(duration: number): Track {
  return {
    name: file.name,
    title: 'Interview',
    hash,
    file,
    duration,
    demo: false,
    mp3: true,
    buffer: {
      sampleRate: 48000,
      numberOfChannels: 1,
      length: duration * 48000,
      duration,
      peaks: new Float32Array(),
      read: async () => [],
    },
  }
}
function open(id: string, duration: number) {
  return loadDraft(id, undefined, undefined, async (source) => ({ ...track(duration), file: source }))
}
function history(duration: number) {
  const start = initial(tokenize(words, duration))
  const named = edit(start, { type: 'rename', from: 'B', to: 'Guest' })
  const shortened = edit(named, { type: 'shorten', indices: [1, 3], keep: 0.3 })
  return edit(shortened, { type: 'toggle', indices: [0] })
}

test('shorter MP3 v2 JSON keeps its original cuts and never reuses a terminal cut for new audio', () => {
  for (const saved of [4, 4.2, 6]) {
    const h = history(saved)
    for (const before of [h, edit(h, { type: 'toggle', indices: [h.tokens.length - 1] })]) {
      for (const actual of [saved + 0.07, saved + 10, saved + 700]) {
        const doc = JSON.parse(projectData(track(saved), before.tokens))
        assert.equal(doc.version, 2)
        const t = track(actual)
        const { tokens } = openDocument(doc, t)
        assert.deepEqual(tokens.slice(0, -1), before.tokens)
        const guard = tokens.at(-1)!
        assert.equal(guard.start, saved)
        assert.equal(guard.end, actual)
        assert.ok(guard.protected)
        assert.equal(guard.keep, undefined)
        assert.equal(guard.deleted, false)
        const plan = buildPlan(tokens, actual)
        assert.deepEqual(plan.cuts, buildPlan(before.tokens, saved).cuts)
        assert.equal(plan.clips.at(-1)?.end, actual)
        const exported = JSON.parse(projectData(t, tokens))
        if (saved === 6 || actual - saved < 120) assert.equal(exported.version, 4)
        const tail = exported.tokens.at(-1)
        tail.protected = false
        tail.deleted = true
        tail.keep = 0.02
        assert.deepEqual(openDocument(exported, t).tokens, tokens)
      }
    }
  }
})

test('MP3 recovery refuses a different source, invalid geometry or a forged recovery marker', () => {
  const doc = JSON.parse(projectData(track(6), history(6).tokens))
  assert.throws(() => openDocument(doc, { ...track(9), hash: 'different' }))
  assert.throws(() => openDocument(doc, { ...track(9), mp3: false }))
  assert.throws(() => openDocument(doc, track(2.5)))
  assert.throws(() => projectData({ ...track(6), hash: '' }, history(6).tokens))
  const t = track(9)
  const fresh = JSON.parse(projectData(t, openDocument(doc, t).tokens))
  for (const protectedFrom of [undefined, '6', 4, 5.5, 9, 15]) {
    fresh.audio.protectedFrom = protectedFrom
    assert.throws(() => openDocument(fresh, t))
  }
  doc.tokens[1].end = 5
  assert.throws(() => openDocument(doc, t))
})

test('a migrated MP3 draft preserves older edits and undo/redo, with an atomic write only after editing', async () => {
  const old = history(6)
  const pending = edit(edit(old, { type: 'rename', from: 'Guest', to: 'Robin' }), { type: 'undo' })
  await saveDraft('recover', 0, track(6), pending)
  const opened = await open('recover', 7)
  assert.equal(draftRevision(opened.history), 1)
  assert.equal((await listDrafts()).find((r) => r.id === 'recover')?.duration, 6)
  assert.deepEqual(opened.history.tokens.slice(0, -1), old.tokens)
  assert.ok(opened.tokens.at(-1)?.protected)
  assert.equal(edit(opened.history, { type: 'redo' }).tokens.at(-1)?.speaker, 'Robin')
  await saveDraft('recover', 1, opened.track, opened.history)
  const restored = await open('recover', 7)
  assert.equal(draftRevision(restored.history), 2)
  assert.deepEqual(restored.history, opened.history)
  let state = restored.history
  for (let i = 0; i < 3; i++) state = edit(state, { type: 'undo' })
  assert.equal(state.tokens.at(-1)?.speaker, 'B')
  assert.equal(buildPlan(state.tokens, 7).total, 7)
  assert.ok(state.tokens.at(-1)?.protected)
  for (let i = 0; i < 3; i++) state = edit(state, { type: 'redo' })
  assert.deepEqual(state, restored.history)
  await assert.rejects(saveDraft('recover', 1, track(6), pending))
})

test('a previously locked MP3 tail extends once, even if it had no editable trailing gap', async () => {
  const h = history(200)
  const doc = JSON.parse(projectData(track(200), h.tokens))
  await saveDraft('locked', 0, track(200), h)
  const opened = await open('locked', 240)
  assert.equal(opened.tokens.length, h.tokens.length)
  assert.deepEqual(opened.tokens.at(-1), { ...h.tokens.at(-1), end: 240 })
  assert.deepEqual(openDocument(doc, track(240)).tokens, opened.tokens)
  await saveDraft('locked', 1, opened.track, opened.history)
  assert.deepEqual((await open('locked', 240)).history, opened.history)
})

test('a duration mismatch forces byte verification and failed migrations leave the original draft intact', async () => {
  const stored = { ...track(6), hash: 'a'.repeat(64) }
  await saveDraft('bad-hash', 0, stored, history(6))
  await assert.rejects(
    loadDraft('bad-hash', undefined, undefined, async () => ({ ...track(10), hash: stored.hash })),
  )
  await saveDraft('cut-overrun', 0, track(6), history(6))
  await assert.rejects(open('cut-overrun', 3), /MP3/)
  assert.deepEqual((await open('cut-overrun', 6)).history, history(6))
  const shorter = await open('cut-overrun', 5)
  assert.equal(shorter.tokens.at(-1)?.keep, 0.3)
  assert.equal(shorter.tokens.at(-1)?.end, 5)
})

test('old v3 trial can resume after MP3 verification and preserves an explicitly selected model', async () => {
  const partial = { seconds: 60, language: 'auto', model: 'base' } as const
  const t = { ...track(80), partial }
  const h = initial(partialTokens(words, t.duration, 60))
  const doc = JSON.parse(projectData(t, h.tokens))
  const migrated = openDocument(doc, track(155))
  assert.deepEqual(migrated.partial, partial)
  assert.equal(migrated.tokens.at(-1)?.end, 155)
  await saveDraft('preview', 0, t, h)
  const reopened = await open('preview', 155)
  assert.deepEqual(reopened.track.partial, partial)
  assert.deepEqual(reopened.tokens, migrated.tokens)
  const full = completeHistory(reopened.history, [{ ...words[0], start: 61, end: 154 }], 155, 60)
  await saveDraft('preview', 1, { ...reopened.track, partial: undefined }, full)
  assert.deepEqual((await open('preview', 155)).history, full)
  assert.throws(() => readPartial({ ...partial, model: 'untrusted' }, 155))
})
