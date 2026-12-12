import { strict as assert } from 'node:assert'
import { test, beforeEach } from 'node:test'
import 'fake-indexeddb/auto'
import { edit, initial, tokenize } from '../src/edl'
import {
  deleteDraft,
  draftMessage,
  draftRevision,
  latestDraft,
  listDrafts,
  loadDraft,
  saveDraft,
} from '../src/drafts'
import { draftWriter } from '../src/useDrafts'
import type { Track } from '../src/project'
import { setLanguage } from '../src/i18n'

const file = new File(['voice data'], 'interview.mov', { type: 'video/quicktime', lastModified: 123456 })
function track(): Track {
  return {
    file,
    name: file.name,
    title: 'Interview',
    hash: 'fake-hash',
    duration: 5,
    demo: false,
    buffer: {
      sampleRate: 24000,
      numberOfChannels: 1,
      length: 120000,
      duration: 5,
      read: async () => [],
      peaks: new Float32Array(),
    },
  }
}
function history() {
  const tokens = tokenize(
    [
      { start: 0, end: 1, text: 'a', speaker: 'A' },
      { start: 2, end: 5, text: 'b', speaker: 'B' },
    ],
    5,
  )
  return initial(tokens)
}
async function decode(
  source: File,
  demo: boolean,
  _signal?: AbortSignal,
  _onStatus?: (s: string) => void,
  cachedHash?: string,
) {
  assert.equal(cachedHash, track().hash)
  assert.equal(source.name, file.name)
  assert.equal(source.type, file.type)
  assert.equal(source.lastModified, file.lastModified)
  assert.equal(await source.text(), 'voice data')
  return { ...track(), file: source, demo }
}
function open(id: string) {
  return loadDraft(id, undefined, undefined, decode)
}

async function rawStore(name: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('wordcut-drafts', 1)
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const data = db.transaction([name], 'readonly').objectStore(name).getAll()
      data.onsuccess = () => resolve(data.result)
      data.onerror = () => reject(data.error)
      db.close()
    }
  })
}

beforeEach(async () => {
  setLanguage('zh')
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('wordcut-drafts')
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Open IndexedDB connection leaked.'))
  })
})

test('empty draft library does not fabricate a project', async () => {
  assert.equal(await latestDraft(), null)
})

test('restores File, speaker names, shortened pauses, mixed edits, and both stacks', async () => {
  const first = edit(history(), { type: 'rename', from: 'A', to: 'Sam' })
  const second = edit(first, { type: 'shorten', indices: [1], keep: 0.27 })
  const third = edit(second, { type: 'toggle', indices: [2] })
  const fourth = edit(third, { type: 'undo' })
  const t = { ...track(), demo: true, demoLang: 'en' as const }
  assert.equal(await saveDraft('one', 0, t, first), 1)
  assert.equal(await saveDraft('one', 1, { ...t, title: 'Renamed' }, fourth), 2)
  const recovered = await latestDraft(undefined, undefined, decode)
  assert.ok(recovered)
  assert.equal(recovered.draftId, 'one')
  assert.equal(recovered.track.title, 'Renamed')
  assert.equal(recovered.track.demoLang, 'en')
  assert.deepEqual(recovered.history, fourth)
  assert.equal(draftRevision(recovered.history), 2)
  assert.deepEqual(edit(recovered.history, { type: 'redo' }), third)
  const undid = edit(recovered.history, { type: 'undo' })
  assert.deepEqual(undid.tokens, first.tokens)
  assert.deepEqual(edit(undid, { type: 'undo' }).tokens, history().tokens)
})

test('media deduplicates across drafts, remains until last reference, and is excluded from listing', async () => {
  await saveDraft('A', 0, track(), history())
  await saveDraft('B', 0, track(), history())
  const rows = await listDrafts()
  assert.equal(rows.length, 2)
  assert.ok(rows.every((row) => !('file' in row) && !('tokens' in row) && !('undo' in row)))
  assert.equal((await rawStore('media')).length, 1)
  await deleteDraft('A', 1)
  assert.equal((await rawStore('media')).length, 1)
  assert.equal((await open('B')).track.name, file.name)
  await deleteDraft('B', 1)
  for (const key of ['drafts', 'media', 'scripts', 'edits']) assert.deepEqual(await rawStore(key), [])
})

test('never stores the whole Track, keys, decoded PCM or other unrelated state', async () => {
  const t = { ...track(), apiKey: 'not-for-storage' }
  const h = { ...history(), key: 'not-for-storage' }
  await saveDraft('clean', 0, t, h)
  for (const key of ['drafts', 'scripts', 'edits'])
    assert.doesNotMatch(JSON.stringify(await rawStore(key)), /not-for-storage|peaks|buffer/)
})

test('optimistic writes prevent stale saves, stale deletes, and resurrection after deletion', async () => {
  await saveDraft('same', 0, track(), history())
  await saveDraft('same', 1, { ...track(), title: 'Newer' }, history())
  await assert.rejects(saveDraft('same', 1, track(), history()), /另一标签页/)
  await assert.rejects(deleteDraft('same', 1), /另一标签页/)
  assert.equal((await open('same')).track.title, 'Newer')
  await deleteDraft('same', 2)
  await assert.rejects(saveDraft('same', 2, track(), history()), /另一标签页/)
  assert.equal(await latestDraft(), null)
})

test('in-flight decode cannot replace a newer project and releases the reader', async () => {
  await saveDraft('edit', 0, track(), history())
  let disposed = false
  await assert.rejects(
    loadDraft('edit', undefined, undefined, async () => {
      await saveDraft('edit', 1, { ...track(), title: 'Updated' }, history())
      const t = track()
      t.buffer.dispose = () => {
        disposed = true
      }
      return t
    }),
    /另一标签页/,
  )
  assert.equal(disposed, true)
  assert.equal((await open('edit')).track.title, 'Updated')
})

test('writer coalesces edits during first save, never commits an older title over the latest', async () => {
  const final = edit(history(), { type: 'shorten', indices: [1], keep: 0.3 })
  await new Promise<void>((resolve, reject) => {
    const write = draftWriter('rush', 0, (value) => {
      if (value.status === 'saved') resolve()
      else if (value.status === 'error') reject(new Error(value.error))
    })
    write(track(), history())
    write({ ...track(), title: 'Second' }, history())
    write({ ...track(), title: 'Last' }, final)
  })
  const project = await open('rush')
  assert.equal(project.track.title, 'Last')
  assert.deepEqual(project.history, final)
  assert.equal(draftRevision(project.history), 2)
})

test('a failed media write aborts all stores and offers a localized backup message', async () => {
  const t = track()
  const quota = new DOMException('raw provider details', 'QuotaExceededError')
  t.file = new File(['mock'], 'mock.mov')
  t.file.slice = () => {
    throw quota
  }
  await assert.rejects(saveDraft('broken', 0, t, history()), { name: 'QuotaExceededError' })
  assert.equal(await latestDraft(), null)
  assert.deepEqual(await rawStore('scripts'), [])
  assert.deepEqual(await rawStore('edits'), [])
  assert.match(draftMessage(quota), /空间不足/)
  setLanguage('en')
  assert.match(draftMessage(quota), /space/)
  assert.doesNotMatch(draftMessage(new Error('raw provider details')), /provider details/)
})

test('untranscribed protected tail stays intact after restoring edits', async () => {
  const h = initial(tokenize([{ start: 0, end: 1, text: 'a', speaker: 'host' }], 200))
  const edited = edit(h, { type: 'toggle', indices: [0, 1] })
  const t = { ...track(), duration: 200 }
  await saveDraft('tail', 0, t, edited)
  const restored = await loadDraft('tail', undefined, undefined, async () => t)
  assert.deepEqual(restored.history, edited)
  assert.equal(restored.tokens.at(-1)?.protected, true)
  assert.equal(restored.tokens.at(-1)?.deleted, false)
})

test('reopens real WAV bytes from IndexedDB without re-transcription or a second full hash', async () => {
  const { encodeWav } = await import('../src/wav')
  const { makeTrack } = await import('../src/media')
  const base = track().buffer
  base.read = async (from, to) => [new Float32Array(to - from).fill(0.3)]
  const wav = await encodeWav(base, [{ start: 0, end: 5 }])
  const t = await makeTrack(new File([wav], 'demo.wav', { type: 'audio/wav' }))
  const original = await t.buffer.read(0, 128)
  await saveDraft('wav', 0, t, history())
  t.buffer.dispose?.()
  const reopened = await latestDraft()
  assert.ok(reopened)
  try {
    assert.equal(reopened.track.file.size, wav.size)
    assert.equal(reopened.track.hash, t.hash)
    assert.equal(reopened.track.duration, t.duration)
    assert.deepEqual(await reopened.track.buffer.read(0, 128), original)
  } finally {
    reopened.track.buffer.dispose?.()
  }
})
