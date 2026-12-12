import type { Word } from './edl'
import { mergeWindow, windows, type AsrWindow } from './localAsrAudio'
import models from './localModels.json'
import type { LocalModel } from './localModel'

const KEEP_MS = 7 * 24 * 60 * 60 * 1000
const MAX_JOBS = 8
const DB = 'wordcut-local-asr'
type Job = { id: string; owner: string; updated: number }
type Part = AsrWindow & {
  words: Word[]
  detectedLanguage?: string
}

// Store a window's own words, including both overlap margins. On reload the
// same boundary alignment runs as in uninterrupted inference. No PCM is saved.
function validPart(part: Part, window?: AsrWindow): boolean {
  if (
    !window ||
    !part ||
    part.start !== window.start ||
    part.end !== window.end ||
    part.from !== window.from ||
    part.to !== window.to ||
    !Array.isArray(part.words) ||
    (part.detectedLanguage !== undefined && !/^[a-z]{2,3}$/.test(part.detectedLanguage))
  )
    return false
  let last = window.start
  for (const word of part.words) {
    if (
      !word ||
      typeof word.text !== 'string' ||
      !word.text.trim() ||
      !(
        Number.isFinite(word.start) &&
        Number.isFinite(word.end) &&
        word.start >= last &&
        word.end > word.start &&
        word.end <= window.end
      )
    )
      return false
    last = word.end
  }
  return true
}

// Checkpoints are best effort. Blocked databases must never prevent inference.
function connect() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    let closed = false
    const fail = () => {
      closed = true
      clearTimeout(timeout)
      reject(new Error('Checkpoint storage unavailable'))
    }
    const timeout = setTimeout(fail, 3000)
    request.onblocked = request.onerror = fail
    request.onupgradeneeded = () => {
      request.result.createObjectStore('jobs', { keyPath: 'id' })
      request.result.createObjectStore('parts')
    }
    request.onsuccess = () => {
      clearTimeout(timeout)
      if (closed) request.result.close()
      else resolve(request.result)
    }
  })
}

async function atomic(run: (jobs: IDBObjectStore, parts: IDBObjectStore) => void) {
  const db = await connect()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['jobs', 'parts'], 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      run(tx.objectStore('jobs'), tx.objectStore('parts'))
    })
  } finally {
    db.close()
  }
}

/** An interrupted job is keyed to the exact original, range, recognition
 * settings and model revision. Only a contiguous, verified prefix can resume. */
export async function openCheckpoint(
  hash: string,
  language: string,
  model: LocalModel,
  start: number,
  end: number,
  speaker: string,
) {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('Invalid media fingerprint')
  const id = JSON.stringify([1, hash, language, model, models.models[model].revision, start, end])
  const owner = crypto.getRandomValues(new Uint32Array(4)).join('-')
  const range = (key: string) => IDBKeyRange.bound([key, 0], [key, Infinity])
  const words: Word[] = []
  let from = start
  let detectedLanguage: string | undefined
  await atomic((jobs, parts) => {
    const request = jobs.getAll()
    request.onsuccess = () => {
      const now = Date.now()
      const records: Job[] = request.result
      const recent = records.filter((j) => j.updated > now - KEEP_MS)
      const keep = new Set(
        recent
          .filter((j) => j.id !== id)
          .sort((a, b) => b.updated - a.updated)
          .slice(0, MAX_JOBS - 1)
          .map((j) => j.id),
      )
      for (const job of records) {
        if (job.id === id ? job.updated > now - KEEP_MS : keep.has(job.id)) continue
        parts.delete(range(job.id))
        jobs.delete(job.id)
      }
      jobs.put({ id, owner, updated: now })
      const cursor = parts.openCursor(range(id))
      const slices = windows(start, end)
      cursor.onsuccess = () => {
        const current = cursor.result
        if (!current) return
        const part: Part = current.value
        const expected = slices.next()
        if (
          expected.done ||
          !validPart(part, expected.value) ||
          (current.key as IDBValidKey[])[1] !== part.from ||
          (detectedLanguage && detectedLanguage !== part.detectedLanguage)
        ) {
          // A missing or corrupt row invalidates everything after it.
          parts.delete(IDBKeyRange.bound(current.key, [id, Infinity]))
          return
        }
        for (const word of part.words) word.speaker = speaker
        mergeWindow(words, part.words, part.from)
        from = part.to
        detectedLanguage = part.detectedLanguage
        current.continue()
      }
    }
  })

  // A second tab may have resumed or completed this job. The older writer
  // may finish its local work, but cannot append to or clear the newer job.
  async function commit(part?: Part) {
    let active = false
    await atomic((jobs, parts) => {
      const request = jobs.get(id)
      request.onsuccess = () => {
        if (request.result?.owner !== owner) return
        active = true
        if (part) {
          parts.put(part, [id, part.from])
          jobs.put({ id, owner, updated: Date.now() })
        } else {
          parts.delete(range(id))
          jobs.delete(id)
        }
      }
    })
    return active
  }

  return {
    from,
    words,
    detectedLanguage,
    save: (window: AsrWindow, words: Word[], detectedLanguage?: string) =>
      commit({ ...window, words, detectedLanguage }),
    clear: () => commit(),
  }
}
