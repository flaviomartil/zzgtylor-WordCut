import { TAIL_LIMIT, type History, type Patch, type Token } from './edl'
import { tr, type Language } from './i18n'
import { fingerprint, type Track } from './project'
import { correctMp3, isMp3, unsafeRecovery } from './mp3Recovery'
import { checkPartial, readPartial, type PartialTranscript } from './partial'

export interface DraftProject {
  draftId: string
  track: Track
  history: History
  tokens: Token[]
}
export interface DraftSummary {
  id: string
  revision: number
  title: string
  name: string
  duration: number
  updated: number
  opened: number
  hash: string
  type: string
  bytes: number
  lastModified: number
  demo: boolean
  demoLang?: Language
  partial?: PartialTranscript
  count: number
}

const STORES = ['drafts', 'media', 'scripts', 'edits']
const restored = new WeakMap<History, number>()

export function draftRevision(history: History) {
  return restored.get(history)
}

class DraftError extends Error {}
function conflict() {
  return new DraftError(
    tr(
      '另一标签页修改或删除了这个草稿。为避免覆盖，请导出 JSON 项目。',
      'Another tab changed or deleted this draft. Export the project as JSON to keep your edits.',
    ),
  )
}
function damaged() {
  return new DraftError(
    tr(
      '草稿数据不完整。请使用原始文件和备份的 JSON 恢复。',
      'Draft data is incomplete. Restore from the original file and a JSON backup.',
    ),
  )
}

export function draftMessage(error: unknown) {
  if (error instanceof DraftError) return error.message
  if (error && typeof error === 'object' && 'name' in error && error.name === 'QuotaExceededError')
    return tr(
      '本机存储空间不足，草稿未保存。请导出 JSON 项目或释放空间。',
      'Not enough space to save the draft. Export the project as JSON or free up space.',
    )
  return tr(
    '无法访问本机草稿。请检查浏览器存储权限和可用空间，并导出 JSON 项目备份。',
    'Local drafts are unavailable. Check browser storage permissions and free space, and back up the project as JSON.',
  )
}

// Transactions commit atomically. Close connections between operations so an idle tab
// cannot indefinitely block an IndexedDB schema upgrade in another tab.
function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('wordcut-drafts', 1)
    let blocked = false
    req.onupgradeneeded = () => {
      const db = req.result
      db.createObjectStore('drafts', { keyPath: 'id' }).createIndex('byHash', 'hash')
      for (const name of STORES.slice(1)) db.createObjectStore(name)
    }
    req.onblocked = () => {
      blocked = true
      reject(
        new DraftError(tr('请关闭其他 WordCut 标签页后重试。', 'Close other WordCut tabs and try again.')),
      )
    }
    req.onsuccess = () => (blocked ? req.result.close() : resolve(req.result))
    req.onerror = () => reject(req.error)
  })
}

type Access = {
  store: (name: string) => IDBObjectStore
  read: <V>(request: IDBRequest<V>, then: (value: V) => void) => void
}
async function transact<T>(
  mode: IDBTransactionMode,
  stores: string[],
  run: (access: Access, result: (value: T) => void) => void,
): Promise<T> {
  const db = await connect()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode)
      let result: T, problem: unknown
      function guard(fn: () => void) {
        try {
          fn()
        } catch (error) {
          problem = error
          tx.abort()
        }
      }
      const access: Access = {
        store: (name) => tx.objectStore(name),
        read: (req, then) => {
          req.onsuccess = () => guard(() => then(req.result))
        },
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(problem ?? tx.error)
      guard(() =>
        run(access, (value) => {
          result = value
        }),
      )
    })
  } finally {
    db.close()
  }
}

// Completing a preview or correcting an old duration can replace word geometry. Ordinary edits rewrite
// just the mutable flags, speaker references and the undo/redo log.
function snapshot({ tokens, undo, redo }: History) {
  const deleted = new Uint8Array(tokens.length),
    speakers = new Uint32Array(tokens.length)
  const names = new Map<string, number>(),
    gaps: [number, number][] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!names.has(t.speaker)) names.set(t.speaker, names.size)
    speakers[i] = names.get(t.speaker)!
    deleted[i] = Number(t.deleted)
    if (t.keep !== undefined) gaps.push([i, t.keep])
  }
  return { deleted, speakers, names: [...names.keys()], gaps, undo, redo }
}
type Snapshot = ReturnType<typeof snapshot>
function unpack(tokens: Token[], state: Snapshot, meta: DraftSummary): History {
  if (
    !state ||
    !tokens?.length ||
    tokens.length !== meta.count ||
    state.deleted.length !== tokens.length ||
    state.speakers.length !== tokens.length ||
    !Array.isArray(state.names) ||
    !Array.isArray(state.gaps)
  )
    throw damaged()
  const partial = readPartial(meta.partial, meta.duration)
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i],
      speaker = state.names[state.speakers[i]]
    if (
      !t ||
      typeof speaker !== 'string' ||
      !Number.isFinite(t.start) ||
      !Number.isFinite(t.end) ||
      t.start < (tokens[i - 1]?.end ?? 0) ||
      t.end <= t.start ||
      t.end > meta.duration + 0.05 ||
      (t.kind !== 'pause' && t.kind !== 'word') ||
      typeof t.text !== 'string'
    )
      throw damaged()
    if (i === tokens.length - 1 && t.kind === 'pause' && (partial || t.end - t.start > TAIL_LIMIT + 1e-7))
      t.protected = true
    t.speaker = speaker
    t.deleted = !t.protected && !!state.deleted[i]
  }
  if (partial) checkPartial(tokens, meta.duration, partial.seconds)
  for (const [i, keep] of state.gaps) {
    const t = tokens[i]
    if (t?.kind !== 'pause' || !Number.isFinite(keep) || keep <= 0 || keep >= t.end - t.start)
      throw damaged()
    if (!t.protected) t.keep = keep
  }
  function validRough(p: Extract<Patch, { type: 'rough' }>) {
    if (
      !Array.isArray(p.gaps) ||
      !Array.isArray(p.prior) ||
      p.gaps.length !== p.prior.length ||
      !Number.isFinite(p.keep) ||
      p.keep <= 0
    )
      return false
    const unique = new Set([...p.indices, ...p.gaps])
    if (unique.size !== p.indices.length + p.gaps.length) return false
    return p.gaps.every((i, j) => {
      const t = tokens[i]
      const prior = p.prior[j]
      return (
        Number.isInteger(i) &&
        t?.kind === 'pause' &&
        !t.protected &&
        p.keep < t.end - t.start &&
        (prior === null || (Number.isFinite(prior) && prior > p.keep && prior < t.end - t.start))
      )
    })
  }
  function valid(p: Patch) {
    return (
      p &&
      Array.isArray(p.indices) &&
      p.indices.every(
        (i) => Number.isInteger(i) && tokens[i] && (p.type === 'rename' || !tokens[i].protected),
      ) &&
      (p.type === 'toggle' ||
        (p.type === 'rough' && validRough(p)) ||
        (p.type === 'rename' && typeof p.from === 'string' && typeof p.to === 'string') ||
        (p.type === 'shorten' &&
          Number.isFinite(p.keep) &&
          Array.isArray(p.prior) &&
          p.prior.length === p.indices.length))
    )
  }
  const { undo, redo } = state
  if (!Array.isArray(undo) || !Array.isArray(redo) || !undo.every(valid) || !redo.every(valid))
    throw damaged()
  const history = { tokens, undo, redo }
  restored.set(history, meta.revision)
  return history
}

export async function saveDraft(
  id: string,
  revision: number,
  track: Track,
  history: History,
): Promise<number> {
  const { file, hash } = track
  if (!file?.size || !hash || !history.tokens.length) throw damaged()
  const partial = readPartial(track.partial, track.duration)
  if (partial) checkPartial(history.tokens, track.duration, partial.seconds)
  const current = snapshot(history)
  const stores = revision ? ['drafts', 'edits', 'scripts'] : STORES
  return transact('readwrite', stores, ({ read, store }, result) => {
    const index = store('drafts')
    read(index.get(id), (old?: DraftSummary) => {
      const boundary = old?.partial?.seconds
      const completed = boundary !== undefined && !partial
      const corrected = old && old.duration !== track.duration && isMp3(track)
      const tail = history.tokens.at(-1)!
      const appended =
        corrected &&
        history.tokens.length === old.count + 1 &&
        tail.kind === 'pause' &&
        tail.protected &&
        tail.start === old.duration &&
        tail.end === track.duration
      if (
        (old?.revision ?? 0) !== revision ||
        (old && old.hash !== hash) ||
        (old &&
          !completed &&
          ((old.count !== history.tokens.length && !appended) ||
            old.partial?.seconds !== partial?.seconds ||
            old.partial?.language !== partial?.language ||
            old.partial?.model !== partial?.model))
      )
        throw conflict()
      if (completed && !history.tokens.some((t) => t.kind === 'word' && t.end > boundary)) throw damaged()
      if (!old) {
        const media = store('media')
        read(media.getKey(hash), (key) => {
          if (key === undefined) media.add(file.slice(0, file.size, file.type), hash)
        })
      }
      // A single word can replace the preview lock without changing the count.
      // Replace the script, edits and marker atomically, retaining the same Blob.
      if (!old || completed || corrected || (partial && track.duration !== old.duration)) {
        store('scripts').put(
          history.tokens.map(({ start, end, text, kind, protected: guard }) => ({
            start,
            end,
            text,
            kind,
            ...(guard ? { protected: true } : {}),
          })),
          id,
        )
      }
      const now = Date.now()
      const meta: DraftSummary = {
        id,
        revision: revision + 1,
        title: track.title,
        name: track.name,
        duration: track.duration,
        hash,
        updated: now,
        opened: now,
        bytes: file.size,
        type: file.type,
        lastModified: file.lastModified,
        demo: track.demo,
        demoLang: track.demoLang,
        partial,
        count: history.tokens.length,
      }
      store('edits').put(current, id)
      index.put(meta)
      result(meta.revision)
    })
  })
}

export async function listDrafts(): Promise<DraftSummary[]> {
  return transact('readonly', ['drafts'], ({ store, read }, result) => {
    read(store('drafts').getAll(), (rows: DraftSummary[]) =>
      result(rows.sort((a, b) => b.opened - a.opened || b.updated - a.updated)),
    )
  })
}
export function deleteDraft(id: string, revision: number) {
  return transact<void>('readwrite', STORES, ({ store, read }, done) => {
    const index = store('drafts')
    read(index.get(id), (row?: DraftSummary) => {
      if (!row || row.revision !== revision) throw conflict()
      index.delete(id)
      store('edits').delete(id)
      store('scripts').delete(id)
      read(index.index('byHash').count(row.hash), (count) => {
        if (!count) store('media').delete(row.hash)
        done()
      })
    })
  })
}

type Decode = (
  file: File,
  demo: boolean,
  signal?: AbortSignal,
  onStatus?: (s: string) => void,
  cachedHash?: string,
) => Promise<Track>
export async function loadDraft(
  id: string,
  signal?: AbortSignal,
  onStatus?: (s: string) => void,
  decode?: Decode,
  touch = true,
): Promise<DraftProject> {
  signal?.throwIfAborted()
  const { row, blob, script, edits } = await transact<{
    row: DraftSummary
    blob: Blob
    script: Token[]
    edits: Snapshot
  }>('readonly', STORES, ({ store, read }, result) => {
    read(store('drafts').get(id), (row?: DraftSummary) => {
      if (!row) throw conflict()
      const script = store('scripts').get(id)
      const edits = store('edits').get(id)
      // IndexedDB executes requests in queue order. No Blob bytes are copied to JS.
      read(store('media').get(row.hash), (blob: Blob) =>
        result({ row, blob, script: script.result, edits: edits.result }),
      )
    })
  })
  signal?.throwIfAborted()
  if (!blob || blob.size !== row.bytes) throw damaged()
  let history = unpack(script, edits, row)
  const file = new File([blob], row.name, { type: row.type, lastModified: row.lastModified })
  const makeTrack = decode ?? (await import('./media')).makeTrack
  let track: Track
  try {
    track = await makeTrack(file, row.demo, signal, onStatus, row.hash)
  } catch {
    signal?.throwIfAborted()
    throw new DraftError(
      tr(
        '此浏览器无法解码草稿中的媒体，原草稿仍保留在本机。',
        'This browser could not decode the saved media. Your draft is still stored locally.',
      ),
    )
  }
  try {
    signal?.throwIfAborted()
    if (track.hash !== row.hash) throw damaged()
    if (track.duration !== row.duration && isMp3(track)) {
      // A cached digest alone is not sufficient for a duration migration.
      // Recheck the actual bytes once. Save new geometry only on the next
      // explicit edit, under the same revision check as ordinary writes.
      onStatus?.(tr('重新核对 MP3 原片…', 'Rechecking the MP3 source…'))
      if ((await fingerprint(file, signal)) !== row.hash) throw damaged()
      try {
        if (row.partial && row.partial.seconds >= track.duration) throw unsafeRecovery()
        history = correctMp3(history, row.duration, track.duration)
        restored.set(history, row.revision)
      } catch {
        throw new DraftError(unsafeRecovery().message)
      }
    } else if (Math.abs(track.duration - row.duration) > 0.1) throw damaged()
    // Refuse a stale restore if another tab changed this draft during media decoding.
    // On startup the latest draft is already first. Reading it must also
    // work when another tab or a large import has exhausted the quota.
    await transact<void>(touch ? 'readwrite' : 'readonly', ['drafts'], ({ store, read }, done) => {
      const index = store('drafts')
      read(index.get(id), (latest?: DraftSummary) => {
        signal?.throwIfAborted()
        if (latest?.revision !== row.revision) throw conflict()
        if (touch) index.put({ ...latest, opened: Date.now() })
        done()
      })
    })
    signal?.throwIfAborted()
    const partial = readPartial(row.partial, track.duration)
    if (partial) history.tokens.at(-1)!.end = track.duration
    return {
      track: { ...track, title: row.title, demoLang: row.demoLang, partial },
      history,
      tokens: history.tokens,
      draftId: id,
    }
  } catch (error) {
    track.buffer.dispose?.()
    throw error
  }
}

export async function latestDraft(
  signal?: AbortSignal,
  onStatus?: (s: string) => void,
  decode?: Decode,
): Promise<DraftProject | null> {
  try {
    const [latest] = await listDrafts()
    return latest ? await loadDraft(latest.id, signal, onStatus, decode, false) : null
  } catch (error) {
    signal?.throwIfAborted()
    throw new DraftError(draftMessage(error))
  }
}
