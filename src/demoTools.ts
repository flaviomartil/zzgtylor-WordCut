import type { Suggestion } from './ai'
import { editedAt, fmt, type Plan, type Token } from './edl'
import type { Track } from './project'
import { tr } from './i18n'
import english from './demo-en.json'
import chinese from './demo.json'

type Chapter = [word: number, zh: string, en: string]
type Preset = { suggestions: Suggestion[]; notes: string }

// Anchors address the original word arrays. Pauses add token indices, and cuts
// change the clock, so neither token indices nor output times can be hardcoded.
const chapters: Record<'en' | 'zh', Chapter[]> = {
  en: [
    [0, '为什么提前两站下车', 'Why Sam gets off two stops early'],
    [32, '面包店门口排队的猫', 'The cat in the bakery queue'],
    [50, '午后阳光里的小板凳', 'A warm seat in the afternoon sun'],
  ],
  zh: [
    [0, '下班路上，提前两站下车', 'Two extra stops on foot'],
    [28, '跟着葱油香找到小店', 'Following the smell of scallion pancakes'],
    [57, '每天准时排队的橘猫', 'The ginger cat that queues up every day'],
    [111, '为桂花香绕远的回家路', 'A childhood detour for the scent of osmanthus'],
    [141, '相约明天一起走回家', 'Plans to walk home together'],
  ],
}

export function demoTools(
  track: Pick<Track, 'demo' | 'demoLang'>,
  tokens: Token[],
  plan: Plan,
  hasKey: boolean,
): Preset | null {
  const lang = track.demoLang
  if (hasKey || !track.demo || !lang) return null
  const script = lang === 'en' ? english : chinese
  const words = tokens.flatMap((token, i) => (token.kind === 'word' ? [i] : []))
  // A user may have imported a different transcript over the sample audio.
  if (
    words.length !== script.length ||
    words.some((idx, n) => {
      const t = tokens[idx]
      return t.text !== script[n].text || Math.abs(t.start - script[n].start) > 0.001
    })
  )
    return null

  const suggestions: Suggestion[] = []
  function mark(first: number, last: number, reason: string) {
    const start = words[first],
      end = words[last]
    if (tokens.slice(start, end + 1).some((t) => t.deleted || t.protected || t.kind !== 'word')) return
    suggestions.push({ start, end, reason })
  }
  if (lang === 'en') {
    mark(27, 31, tr('重录提示，下一句是新录的一遍。', 'Restart cue before the new take.'))
  } else {
    // This dialogue has hesitations, but no explicit retake.
    mark(128, 128, tr('回忆前的迟疑，可按节奏删去。', 'A hesitation before the memory.'))
    mark(18, 18, tr('提问前的语气词，可以试听后决定。', 'A filler before the question.'))
  }

  const sections = chapters[lang]
  const lines: string[] = []
  let lastTime = -1
  for (const [i, [first, zh, en]] of sections.entries()) {
    const next = sections[i + 1]?.[0] ?? words.length
    const index = words.slice(first, next).find((idx) => !tokens[idx].deleted && !tokens[idx].protected)
    if (index === undefined) continue
    const time = lines.length ? Math.floor(editedAt(plan, tokens[index].start) + 1e-7) : 0
    if (time <= lastTime || time >= plan.total) continue
    lines.push(fmt(time) + ' ' + tr(zh, en))
    lastTime = time
  }
  return { suggestions, notes: lines.join('\n') }
}
