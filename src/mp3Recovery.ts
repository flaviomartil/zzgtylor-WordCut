import { MIN_PAUSE, TAIL_LIMIT, type History, type Patch, type Token } from './edl'
import { tr } from './i18n'
import type { Track } from './project'

export function isMp3(track: Track) {
  // New imports record the detected format, old projects may only know the filename.
  return !track.video && (track.mp3 ?? (/\.mp3$/i.test(track.name) || track.file?.type === 'audio/mpeg'))
}

export function unsafeRecovery() {
  return new Error(
    tr(
      'MP3 时长已校正，但旧剪点无法安全匹配。原项目未改动，请保留备份并核对原音。',
      'The MP3 duration changed and the saved cuts cannot be matched safely. The original project is unchanged. Keep a backup and check the recording.',
    ),
  )
}

/** A normal tail (>120 s following the last word) already round-trips through
 * tokenize. An extra boundary, even a fraction of a second long, needs v4. */
export function recoveredBoundary(tokens: readonly Token[]) {
  const tail = tokens.at(-1)
  const prev = tokens.at(-2)
  if (!tail?.protected || tail.kind !== 'pause') return
  if (prev?.kind === 'word' && prev.end === tail.start && tail.end - tail.start > TAIL_LIMIT + 1e-7) return
  return tail.start
}

/** Append, never merge into an edited pause. Expanding that pause would
 * silently apply its old delete/shorten decision to newly discovered audio. */
export function extendMp3(tokens: Token[], boundary: number, duration: number) {
  const last = tokens.at(-1)
  if (!last || !(boundary > 0 && boundary < duration) || last.end > boundary) throw unsafeRecovery()
  if (last.protected) return [...tokens.slice(0, -1), { ...last, end: duration }]
  const tail: Token = {
    kind: 'pause',
    text: '',
    speaker: last.speaker,
    start: boundary,
    end: duration,
    protected: true,
    deleted: false,
  }
  return [...tokens, tail]
}

/** Caller must first validate the original media digest and saved geometry.
 * Never scale word times. All existing indices remain stable for undo/redo. */
export function correctMp3(history: History, saved: number, actual: number): History {
  const { tokens, undo, redo } = history
  const last = tokens.at(-1)
  const lastIndex = tokens.length - 1
  if (
    !last ||
    !Number.isFinite(saved) ||
    saved <= 0 ||
    !Number.isFinite(actual) ||
    actual <= 0 ||
    last.end > saved ||
    (last.kind === 'pause' ? last.end !== saved : saved - last.end > MIN_PAUSE + 1e-7)
  )
    throw unsafeRecovery()
  if (actual > saved) {
    const next = extendMp3(tokens, saved, actual)
    if (next.length === tokens.length) return { ...history, tokens: next }
    function rename(patch: Patch): Patch {
      return patch.type === 'rename' && patch.indices.includes(lastIndex)
        ? { ...patch, indices: [...patch.indices, lastIndex + 1] }
        : patch
    }
    return { tokens: next, undo: undo.map(rename), redo: redo.map(rename) }
  }

  // Old bitrate estimates can also exceed EOF. Only trim a terminal pause
  // when neither its current nor a historical edit would become impossible.
  if (last.kind === 'word') {
    if (last.end <= actual) return history
    // Allow the same tiny timestamp tolerance as the JSON reader.
    if (last.start >= actual || last.end - actual > 0.03) throw unsafeRecovery()
  } else {
    const span = actual - last.start
    if (span <= 0 || (!last.protected && span <= MIN_PAUSE + 1e-7) || (last.keep ?? 0) >= span)
      throw unsafeRecovery()
    for (const patch of [...undo, ...redo]) {
      if (patch.type !== 'rough' && patch.type !== 'shorten') continue
      const index = (patch.type === 'rough' ? patch.gaps : patch.indices).indexOf(lastIndex)
      if (index >= 0 && (patch.keep >= span || (patch.prior[index] ?? 0) >= span)) throw unsafeRecovery()
    }
  }
  return { ...history, tokens: [...tokens.slice(0, -1), { ...last, end: actual }] }
}
