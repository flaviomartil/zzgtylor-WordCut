import type { AudioSource } from './source'
import type { Word } from './edl'
import { converter, PAD } from './resample'

export type AsrWindow = { start: number; end: number; from: number; to: number }
export type Chunk = { text: string; timestamp: [number, number | null] }

// Each model call is at most 30 s. Overlap is context for matching a common
// boundary word. A preview never reads the rest of the source for context.
export function* windows(start: number, end: number): Generator<AsrWindow> {
  for (let from = start; from < end;) {
    // The preview may stop mid-word. Give a resumed call the same left
    // context as a normal window. mergeWindow discards pre-boundary words.
    const left = Math.max(0, from - 2)
    const to = end - left <= 30 ? end : from + 20
    yield { start: left, end: Math.min(end, to + 2), from, to }
    from = to
  }
}

// Limit additional scratch space even when a source has many channels.
export async function readMono(source: AudioSource, window: AsrWindow, signal?: AbortSignal) {
  const first = Math.round(window.start * source.sampleRate)
  const end = Math.min(source.length, Math.round(window.end * source.sampleRate))
  const step = Math.min(2 * source.sampleRate, Math.floor(1048576 / source.numberOfChannels))
  const mono = new Float32Array(Math.max(0, end - first))
  for (let i = first; i < end; i += step) {
    signal?.throwIfAborted()
    const channels = await source.read(i, Math.min(end, i + step))
    signal?.throwIfAborted()
    for (const data of channels) {
      for (let j = 0; j < data.length; j++) mono[i - first + j] += data[j] / channels.length
    }
  }
  return mono
}

export function whisperSamples(input: Float32Array, sampleRate: number) {
  if (sampleRate === 16000) return input
  const padded = new Float32Array(input.length + 2 * PAD)
  padded.set(input, PAD)
  return converter(sampleRate, 16000)(padded, -PAD, 0, Math.round((input.length * 16000) / sampleRate))
}

function joinText(a: string, b: string) {
  return /[\p{Script=Latin}\d,!.?]$/u.test(a) && /^[\p{Script=Latin}\d]/u.test(b) ? a + ' ' + b : a + b
}

// Whisper's 20 ms alignment grid occasionally assigns two pieces the same tick.
// Keep them in one selectable unit, without inventing an extra audio interval.
export function alignedWords(chunks: Chunk[], window: AsrWindow, speaker: string): Word[] {
  const words: Word[] = []
  let pending = ''
  for (const { text: raw, timestamp } of chunks) {
    const text = raw.trim()
    if (!text || !timestamp) continue
    const [begin, finish] = timestamp
    if (!Number.isFinite(begin) || begin < 0 || begin >= window.end - window.start) continue
    const prev = words.at(-1)
    if (/^\p{P}+$/u.test(text) && prev) {
      prev.text += text
      continue
    }
    if (finish === null || !Number.isFinite(finish) || finish < begin) continue
    const start = Math.max(prev?.end ?? window.start, window.start + begin)
    const end = Math.min(window.end, window.start + finish)
    pending = joinText(pending, text)
    if (end > start) {
      words.push({ text: pending, start, end, speaker })
      pending = ''
    }
  }
  if (pending && words.length) words[words.length - 1].text = joinText(words.at(-1)!.text, pending)
  return words
}

const mid = (w: Word) => (w.start + w.end) / 2
const key = (w: Word) => w.text.toLowerCase().replace(/[\p{P}\s]/gu, '')

/** Replace only the overlap of the previous window, never scan the whole transcript.
 * A matching word near the boundary avoids doubling or dropping a word whose
 * timestamp shifted between calls. Otherwise use the nominal half-open split. */
export function mergeWindow(out: Word[], words: Word[], at: number) {
  let stop = out.length,
    start = 0
  while (stop && mid(out[stop - 1]) >= at) stop--
  while (start < words.length && mid(words[start]) < at) start++
  let best = Infinity
  for (let i = out.length - 1; i >= 0 && mid(out[i]) >= at - 1.5; i--) {
    const text = key(out[i])
    if (!text) continue
    for (let j = 0; j < words.length && mid(words[j]) <= at + 1.5; j++) {
      const delta = Math.abs(mid(out[i]) - mid(words[j]))
      const score = delta + Math.abs(mid(out[i]) - at)
      if (delta > 0.35 || score >= best || text !== key(words[j])) continue
      best = score
      stop = i + 1
      start = j + 1
    }
  }
  out.length = stop
  for (const word of words.slice(start)) {
    const begin = Math.max(out.at(-1)?.end ?? at, word.start)
    if (word.end > begin) out.push({ ...word, start: begin })
  }
}

// A short retake is normal. A single motif repeated through most of a
// window is a common Whisper failure. Re-decode it in two smaller pieces.
export function decodingLoop(text: string) {
  const compact = text.toLowerCase().replace(/[\p{P}\s]/gu, '')
  for (const [repeat] of compact.matchAll(/(.{1,24}?)\1{4,}/gu)) {
    if (repeat.length >= Math.max(24, compact.length / 3)) return true
  }
  return false
}

export function quietSplit(samples: Float32Array) {
  const center = Math.floor(samples.length / 2)
  const radius = Math.min(16000, Math.floor(center / 3))
  let best = Infinity,
    split = center
  // Prefer a low-energy 40 ms section within one second of the middle.
  for (let i = center - radius; i + 640 <= center + radius; i += 320) {
    let energy = 0
    for (let j = i; j < i + 640; j++) energy += samples[j] ** 2
    if (energy < best) {
      best = energy
      split = i + 320
    }
  }
  return split
}

// Whisper sometimes stops decoding early or places the last few words in
// its padded 30 s input. A sustained, active tail merits one smaller-window
// retry. This is only a retry heuristic, never a reason to cut the source.
export function activeTail(samples: Float32Array, words: Chunk[]) {
  let end = 0
  for (const {
    timestamp: [a, b],
  } of words) {
    if (b !== null && b > a && b * 16000 <= samples.length + 16000) end = Math.max(end, b)
  }
  const last = Math.ceil(end * 16000)
  if (samples.length - last < 4 * 16000) return false
  let active = 0
  for (let i = last + 4000; i + 320 <= samples.length; i += 320) {
    let energy = 0
    for (let j = i; j < i + 320; j++) energy += samples[j] ** 2
    // At least 800 ms above -40 dBFS, excluding the edge of the last word.
    if (energy > 0.0001 * 320 && ++active >= 40) return true
  }
  return false
}
