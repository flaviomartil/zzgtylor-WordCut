import type { Suggestion } from './ai'
import { defaultFillers, fillerKey, fillerWords, type Edit, type Token } from './edl'
import { tr } from './i18n'

export type RoughItem = Suggestion & { id: string; kind: 'repeat' | 'filler' | 'gap' }
type Options = { threshold: number; keep: number; fillers: readonly string[] }
const epsilon = 1e-7

// Local matching is deliberately narrow. A matching prefix alone could be a list
// or a rhetorical device. Only cut a full adjacent duplicate or an explicit reset.
const resetCue = /(?:\blet me (?:start over|try that again)|我重(?:新)?说一遍|我重新来一遍)$/u

function repeatedPhrases(tokens: readonly Token[]): Suggestion[] {
  const keys = tokens.map((t) =>
    t.kind === 'word' && !t.deleted && !t.protected && t.text.length <= 128
      ? t.text.toLowerCase().replace(/^\p{P}+|\p{P}+$/gu, '')
      : '',
  )
  const found: Suggestion[] = []
  // Bound the search by phrase length, not by recording length. Never join two
  // separate speakers, search across prior cuts or silently consume a long pause.
  for (let start = 0; start < keys.length; start++) {
    if (!keys[start]) continue
    const speaker = tokens[start].speaker
    for (let end = start; end < Math.min(start + 24, keys.length); end++) {
      if (!keys[end] || tokens[end].speaker !== speaker) break
      if (end - start < 2) continue
      let next = end + 1
      const gap = tokens[next]
      if (gap?.kind === 'pause') {
        if (gap.deleted || gap.protected || gap.keep !== undefined || gap.end - gap.start > 2) break
        next++
      }
      if (keys[next] !== keys[start]) continue
      let length = 0
      while (
        start + length <= end &&
        keys[next + length] === keys[start + length] &&
        tokens[next + length].speaker === speaker
      )
        length++
      if (length < 3 || new Set(keys.slice(start, start + length)).size < 2) continue
      const identical = start + length > end
      if (identical) {
        // Exclamations and rhetorical questions are often intentional repetitions.
        if (/[!?！？]["”’）)]?$/u.test(tokens[end].text)) continue
      } else {
        const tail = keys.slice(start + length, end + 1).join(' ')
        if (!resetCue.test(tail) && !resetCue.test(tail.replaceAll(' ', ''))) continue
      }
      found.push({
        start,
        end,
        reason: identical
          ? tr(
              '同一说话人连续说了两遍，保留后一遍。',
              'Same speaker repeats this phrase. Keep the second take.',
            )
          : tr(
              '说话人提示重录，随后用相同的开头重说。',
              'A restart cue is followed by the same opening words.',
            ),
      })
      start = end
      break
    }
  }
  return found
}

export function roughItems(
  tokens: readonly Token[],
  suggestions: readonly Suggestion[] = [],
  { threshold = 0.8, keep = 0.3, fillers = defaultFillers }: Partial<Options> = {},
): RoughItem[] {
  const items: RoughItem[] = []
  const claimed = new Uint8Array(tokens.length)
  let remaining = tokens.reduce((n, t) => n + Number(t.kind === 'word' && !t.deleted && !t.protected), 0)
  function add(kind: RoughItem['kind'], start: number, end: number, reason: string) {
    items.push({ id: `${kind}-${start}-${end}`, kind, start, end, reason })
    claimed.fill(1, start, end + 1)
  }

  // A broad discarded take accounts for any filler or shorter cue inside it.
  // Review, selection counts, preview and apply all use these disjoint ranges.
  const candidates = [...suggestions, ...repeatedPhrases(tokens)]
  candidates.sort((a, b) => a.start - b.start || b.end - a.end)
  for (const { start, end, reason } of candidates) {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start > end ||
      end - start > 120 ||
      tokens[start]?.kind !== 'word' ||
      tokens[end]?.kind !== 'word' ||
      tokens[end].end - tokens[start].start > 35
    )
      continue
    const range = tokens.slice(start, end + 1)
    if (
      range.some(
        (t, i) =>
          claimed[start + i] ||
          t.deleted ||
          t.protected ||
          t.keep !== undefined ||
          t.speaker !== tokens[start].speaker ||
          (t.kind === 'pause' && t.end - t.start > 5),
      )
    )
      continue
    const words = range.filter((t) => t.kind === 'word')
    if (words.length >= remaining || words.every((t) => fillerWords.includes(fillerKey(t)))) continue
    add('repeat', start, end, reason)
    remaining -= words.length
  }

  const enabled = new Set(fillers)
  tokens.forEach((t, i) => {
    if (claimed[i] || t.protected || t.deleted) return
    if (t.kind === 'pause') {
      const duration = t.keep ?? t.end - t.start
      if (keep > 0 && duration > Math.max(threshold, keep) + epsilon)
        add('gap', i, i, tr(`保留 ${keep} 秒环境声。`, `Keep ${keep} s of room tone.`))
    } else if (remaining > 1 && enabled.has(fillerKey(t))) {
      add('filler', i, i, tr('匹配已勾选的语气词。', 'Matches a selected filler word.'))
      remaining--
    }
  })
  return items.sort((a, b) => a.start - b.start)
}

export function roughAction(items: readonly RoughItem[], keep = 0.3): Edit {
  const indices: number[] = [],
    gaps: number[] = []
  for (const { kind, start, end } of items) {
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start ||
      end - start > 120
    )
      continue
    if (kind === 'gap') gaps.push(start)
    else for (let i = start; i <= end; i++) indices.push(i)
  }
  return { type: 'rough', indices, gaps, keep }
}
