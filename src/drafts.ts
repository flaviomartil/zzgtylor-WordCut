import { validateArrangement, sequenceLength, fromTrack } from './sequence'
import { applySplice, TAIL_LIMIT, type History, type Patch, type Token } from './edl'
import { tr, type Language } from './i18n'
import { fingerprint, validCorrection, type Track } from './project'
import { correctDuration, DECODER_DRIFT, isMp3, scriptDuration, unsafeRecovery } from './mp3Recovery'
import { checkPartial, readPartial, type PartialTranscript } from './partial'

type SourceInfo = {
  name: string
  hash: string
  type: string
  bytes: number
  lastModified: number
  duration: number
  demo: boolean
}
export interface DraftProject {
  extras?: Track[]
  draftId: string
  track: Track
  history: History
  tokens: Token[]
}
export interface DraftSummary {
  sources?: SourceInfo[]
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
  scriptEnd?: number
  protectedFrom?: number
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
// just the mutable flags, speaker references, text corrections and the undo/redo log.
function snapshot({ tokens, undo, redo, sequence }: History) {
  const deleted = new Uint8Array(tokens.length),
    speakers = new Uint32Array(tokens.length)
  const names = new Map<string, number>(),
    corrections: [number, string][] = [],
    gaps: [number, number][] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!names.has(t.speaker)) names.set(t.speaker, names.size)
    speakers[i] = names.get(t.speaker)!
    deleted[i] = Number(t.deleted)
    if (t.keep !== undefined) gaps.push([i, t.keep])
    if (t.kind === 'word' && t.originalText !== undefined) corrections.push([i, t.text])
  }
  return { deleted, speakers, names: [...names.keys()], gaps, corrections, undo, redo, sequence }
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
    (state.corrections !== undefined && !Array.isArray(state.corrections)) ||
    !Array.isArray(state.gaps)
  )
    throw damaged()
  const partial = readPartial(meta.partial, meta.duration)
  // A short interjection may lie entirely inside a longer protected word.
  // Keep checking against the furthest active end, not just the last start.
  let furthest: Token | undefined
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i],
      speaker = state.names[state.speakers[i]]
    if (
      !t ||
      typeof speaker !== 'string' ||
      !Number.isFinite(t.start) ||
      !Number.isFinite(t.end) ||
      t.start < (tokens[i - 1]?.start ?? 0) ||
      (furthest &&
        t.start < furthest.end - 1e-7 &&
        !(t.kind === 'word' && furthest.kind === 'word' && t.protected && furthest.protected)) ||
      t.end <= t.start ||
      t.end > meta.duration + (i === tokens.length - 1 ? DECODER_DRIFT : 1e-7) ||
      (t.kind !== 'pause' && t.kind !== 'word') ||
      typeof t.text !== 'string'
    )
      throw damaged()
    if (
      i === tokens.length - 1 &&
      t.kind === 'pause' &&
      (partial || (!state.sequence && t.end - t.start > TAIL_LIMIT + 1e-7))
    )
      t.protected = true
    if (!furthest || t.end > furthest.end) furthest = t
    t.speaker = speaker
    t.deleted = !t.protected && !!state.deleted[i]
  }
  if (partial) checkPartial(tokens, meta.duration, partial.seconds)
  for (const [i, text] of state.corrections ?? []) {
    const t = tokens[i]
    if (
      !Number.isInteger(i) ||
      t?.kind !== 'word' ||
      t.originalText !== undefined ||
      // A structured replacement can correct a whole subtitle cue even
      // when the spelling change is only one word in a long sentence.
      !validCorrection(text, meta.sources ? Infinity : 120)
    )
      throw damaged()
    t.originalText = t.text
    t.text = text
  }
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
        (i) =>
          Number.isInteger(i) &&
          tokens[i] &&
          (p.type === 'rename' || p.type === 'correct' || !tokens[i].protected),
      ) &&
      (p.type === 'toggle' ||
        (p.type === 'rough' && validRough(p)) ||
        (p.type === 'correct' &&
          p.indices.length === 1 &&
          tokens[p.indices[0]].kind === 'word' &&
          typeof p.from === 'string' &&
          !!p.from.trim() &&
          validCorrection(p.to)) ||
        (p.type === 'rename' && typeof p.from === 'string' && typeof p.to === 'string') ||
        (p.type === 'shorten' &&
          Number.isFinite(p.keep) &&
          Array.isArray(p.prior) &&
          p.prior.length === p.indices.length))
    )
  }
  const { undo, redo } = state
  if (!Array.isArray(undo) || !Array.isArray(redo)) throw damaged()
  const current = tokens
  const lengths = meta.sources?.map((s) => s.duration) ?? [meta.duration]
  function check(sequence: History['sequence']) {
    validateArrangement(sequence ? { tokens, sequence } : fromTrack(tokens, lengths[0]), lengths)
  }
  // A structural undo changes token indices. Validate preceding operations
  // against the script at that step, not against the current arrangement.
  function verifyStack(stack: Patch[], backwards: boolean) {
    tokens = current
    let sequence = state.sequence
    for (let i = stack.length - 1; i >= 0; i--) {
      const patch = stack[i]
      if (patch?.type === 'splice') {
        if (
          !meta.sources ||
          !Array.isArray(patch.before) ||
          !Array.isArray(patch.after) ||
          !Number.isInteger(patch.at) ||
          patch.at < 0 ||
          patch.at + (backwards ? patch.after : patch.before).length > tokens.length ||
          JSON.stringify(sequence) !== JSON.stringify(backwards ? patch.next : patch.previous)
        )
          throw damaged()
        const outgoing = backwards ? patch.after : patch.before
        for (let j = 0; j < outgoing.length; j++) {
          const a = outgoing[j],
            b = tokens[patch.at + j]
          if (
            !a ||
            a.kind !== b.kind ||
            a.start !== b.start ||
            a.end !== b.end ||
            !!a.protected !== !!b.protected ||
            (a.protected && (a.deleted || a.keep !== undefined))
          )
            throw damaged()
        }
        tokens = applySplice(tokens, patch, backwards)
        sequence = backwards ? patch.previous : patch.next
        check(sequence)
      } else if (!valid(patch)) throw damaged()
    }
  }
  if (state.sequence && (!meta.sources || Math.abs(sequenceLength(state.sequence) - meta.duration) > 1e-6))
    throw damaged()
  if (meta.sources) check(state.sequence)
  verifyStack(undo, true)
  verifyStack(redo, false)
  const history: History = {
    tokens: current,
    undo,
    redo,
    ...(state.sequence ? { sequence: state.sequence } : {}),
  }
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
  const structured =
    !!history.sequence ||
    !!track.assets ||
    [...history.undo, ...history.redo].some((p) => p.type === 'splice')
  const assets = track.assets ?? [track]
  if (structured) {
    if (partial || assets.some((t) => !t.hash || !t.file.size)) throw damaged()
    validateArrangement(
      history.sequence
        ? { tokens: history.tokens, sequence: history.sequence }
        : fromTrack(history.tokens, assets[0].duration),
      assets.map((t) => t.duration),
    )
    if (history.sequence && Math.abs(sequenceLength(history.sequence) - track.duration) > 1e-6)
      throw damaged()
  }
  const stores = revision && !structured ? ['drafts', 'edits', 'scripts'] : STORES
  return transact('readwrite', stores, ({ read, store }, result) => {
    const index = store('drafts')
    read(index.get(id), (old?: DraftSummary) => {
      const boundary = old?.partial?.seconds
      const completed = boundary !== undefined && !partial
      const tail = history.tokens.at(-1)!
      if (
        old &&
        !structured &&
        !old.sources &&
        !isMp3(track) &&
        Math.abs(old.duration - track.duration) > DECODER_DRIFT
      )
        throw new DraftError(unsafeRecovery(false).message)
      const corrected = old && (old.duration !== track.duration || old.scriptEnd !== tail.end)
      const removedGuard =
        old?.protectedFrom !== undefined &&
        old.count === history.tokens.length + 1 &&
        !isMp3(track) &&
        track.duration <= old.protectedFrom &&
        old.duration - track.duration <= DECODER_DRIFT
      const appended =
        corrected &&
        history.tokens.length === old.count + 1 &&
        tail.kind === 'pause' &&
        tail.protected &&
        (tail.start === old.duration ||
          (old.scriptEnd === undefined &&
            !isMp3(track) &&
            Math.abs(tail.start - old.duration) <= DECODER_DRIFT)) &&
        tail.end === track.duration
      if (
        (old?.revision ?? 0) !== revision ||
        (old && old.hash !== hash) ||
        (old &&
          !completed &&
          ((!structured &&
            !old.sources &&
            old.count !== history.tokens.length &&
            !appended &&
            !removedGuard) ||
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
      if (structured) {
        // Additional blobs belong to this draft. Keep them across undo/redo,
        // reference the primary blob by its existing shared hash as before.
        const media = store('media')
        for (let i = 1; i < assets.length; i++) {
          if (old?.sources?.[i]?.hash === assets[i].hash) continue
          const f = assets[i].file
          media.put(f.slice(0, f.size, f.type), [id, i])
        }
        for (let i = assets.length; i < (old?.sources?.length ?? 0); i++) media.delete([id, i])
      }
      if (!old || completed || corrected || structured || old.sources) {
        store('scripts').put(
          history.tokens.map(
            ({
              start,
              end,
              text,
              originalText,
              kind,
              protected: guard,
              reviewBefore,
              audible,
              breakBefore,
              mediaOnly,
              leadIn,
              waveCut,
              trim,
            }) => ({
              start,
              end,
              text: originalText ?? text,
              ...(breakBefore ? { breakBefore: true } : {}),
              ...(mediaOnly ? { mediaOnly: true } : {}),
              ...(waveCut ? { waveCut: true } : {}),
              ...(trim ? { trim } : {}),
              ...(leadIn ? { leadIn } : {}),
              kind,
              ...(guard ? { protected: true } : {}),
              ...(kind === 'pause' && reviewBefore ? { reviewBefore: true } : {}),
              ...(kind === 'pause' && audible ? { audible: true } : {}),
            }),
          ),
          id,
        )
      }
      const now = Date.now()
      const meta: DraftSummary = {
        id,
        revision: revision + 1,
        ...(structured
          ? {
              sources: assets.map((t) => ({
                name: t.name,
                hash: t.hash,
                type: t.file.type,
                bytes: t.file.size,
                lastModified: t.file.lastModified,
                duration: t.duration,
                demo: t.demo,
              })),
            }
          : {}),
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
        scriptEnd: tail.end,
        protectedFrom: tail.kind === 'pause' && tail.protected ? tail.start : undefined,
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
      for (let i = 1; i < (row.sources?.length ?? 0); i++) store('media').delete([id, i])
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
  const { row, blob, script, edits, extraBlobs } = await transact<{
    extraBlobs: Blob[]
    row: DraftSummary
    blob: Blob
    script: Token[]
    edits: Snapshot
  }>('readonly', STORES, ({ store, read }, result) => {
    read(store('drafts').get(id), (row?: DraftSummary) => {
      if (!row) throw conflict()
      const script = store('scripts').get(id)
      const edits = store('edits').get(id)
      const related = row.sources?.slice(1).map((_, i) => store('media').get([id, i + 1])) ?? []
      // IndexedDB executes requests in queue order. No Blob bytes are copied to JS.
      read(store('media').get(row.hash), (blob: Blob) =>
        result({
          row,
          blob,
          script: script.result,
          edits: edits.result,
          extraBlobs: related.map((r) => r.result),
        }),
      )
    })
  })
  signal?.throwIfAborted()
  if (!blob || blob.size !== row.bytes) throw damaged()
  let history = unpack(script, edits, row)
  const file = new File([blob], row.name, { type: row.type, lastModified: row.lastModified })
  const makeTrack = decode ?? (await import('./media')).makeTrack
  let track: Track
  const extras: Track[] = []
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
    const mp3 = isMp3(track)
    if (row.sources) {
      if (
        !row.sources.length ||
        row.sources[0].hash !== track.hash ||
        Math.abs(row.sources[0].duration - track.duration) > 0.1
      )
        throw damaged()
      for (let i = 0; i < extraBlobs.length; i++) {
        signal?.throwIfAborted()
        const source = row.sources[i + 1],
          extra = extraBlobs[i]
        if (!extra || extra.size !== source.bytes) throw damaged()
        const file = new File([extra], source.name, {
          type: source.type,
          lastModified: source.lastModified,
        })
        const decoded = await makeTrack(file, source.demo, signal, onStatus, source.hash)
        extras.push(decoded)
        if (decoded.hash !== source.hash || Math.abs(decoded.duration - source.duration) > 0.1)
          throw damaged()
      }
    } else
      try {
        const saved = scriptDuration(script.at(-1), row.duration, track.duration, mp3)
        if (saved !== track.duration) {
          // Recheck immutable bytes before migrating edits. Persist only on
          // the next explicit change, under the ordinary revision check.
          if (row.partial && row.partial.seconds >= track.duration) throw unsafeRecovery(mp3)
          onStatus?.(tr('重新核对原片…', 'Rechecking the source media…'))
          if ((await fingerprint(file, signal)) !== row.hash) throw damaged()
          history = correctDuration(history, saved, track.duration, mp3)
          restored.set(history, row.revision)
        }
      } catch (error) {
        signal?.throwIfAborted()
        if (error instanceof DraftError) throw error
        throw new DraftError(unsafeRecovery(mp3).message)
      }
    // Touching the recent list is optional. Even if storage is full, the
    // read-only retry must still check for a concurrent save or deletion.
    const verify = (update: boolean) =>
      transact<void>(update ? 'readwrite' : 'readonly', ['drafts'], ({ store, read }, done) => {
        const index = store('drafts')
        read(index.get(id), (latest?: DraftSummary) => {
          signal?.throwIfAborted()
          if (latest?.revision !== row.revision) throw conflict()
          if (update) index.put({ ...latest, opened: Date.now() })
          done()
        })
      })
    try {
      await verify(touch)
    } catch (error) {
      signal?.throwIfAborted()
      if (!touch || error instanceof DraftError) throw error
      await verify(false)
    }
    signal?.throwIfAborted()
    const partial = readPartial(row.partial, track.duration)
    return {
      track: { ...track, title: row.title, demoLang: row.demoLang, partial },
      history,
      tokens: history.tokens,
      draftId: id,
      ...(extras.length ? { extras } : {}),
    }
  } catch (error) {
    track.buffer.dispose?.()
    for (const t of extras) t.buffer.dispose?.()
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
