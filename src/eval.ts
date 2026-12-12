import english from './eval-en.json'
import chinese from './eval.json'
import { tokenize, type Token, type Word } from './edl'

export interface Span {
  start: number
  end: number
  label: string
}
export interface EvalCase {
  lang: 'en' | 'zh'
  tokens: Token[]
  keep: Span[]
  cut: Span[]
}
export interface Report {
  source: string
  lang: 'en' | 'zh'
  proposals: number
  correct: number
  falsePositives: number
  missed: number
}

const EN_DURATION = 18
const ZH_DURATION = 22

function load(words: readonly Word[], duration: number): Token[] {
  return tokenize(words, duration)
}

const en = load(english, EN_DURATION)
const zh = load(chinese, ZH_DURATION)

export const evalCases: Record<'en' | 'zh', EvalCase> = {
  en: {
    lang: 'en',
    tokens: en,
    keep: [
      { start: 5, end: 9, label: 'next speaker echoes the question' },
      { start: 29, end: 30, label: 'emphatic repetition' },
      { start: 34, end: 34, label: 'quoted speech' },
    ],
    cut: [
      { start: 16, end: 20, label: 'genuine restart / false start' },
      { start: 38, end: 38, label: 'stutter' },
    ],
  },
  zh: {
    lang: 'zh',
    tokens: zh,
    keep: [
      { start: 3, end: 5, label: '下一位说话人重复提问' },
      { start: 22, end: 23, label: '强调性重复' },
      { start: 26, end: 26, label: '引用的说话' },
    ],
    cut: [
      { start: 13, end: 17, label: '真正的重录 / 说错重来' },
      { start: 30, end: 30, label: '口吃' },
    ],
  },
}

function overlaps(a: Span, b: { start: number; end: number }) {
  return a.start <= b.end && b.start <= a.end
}

/**
 * Compare one suggestion source's proposals against the labeled spans and return
 * a report. Demo presets and model results are measured separately and are never
 * combined into a single figure.
 */
export function measure(
  source: string,
  lang: 'en' | 'zh',
  proposals: readonly { start: number; end: number }[],
): Report {
  const c = evalCases[lang]
  let correct = 0
  let falsePositives = 0
  const coveredCut = new Set<number>()
  for (const proposal of proposals) {
    const hitsCut = c.cut.some((s) => overlaps(s, proposal))
    const hitsKeep = c.keep.some((s) => overlaps(s, proposal))
    if (hitsCut && !hitsKeep) {
      correct += 1
      c.cut.forEach((s, i) => {
        if (overlaps(s, proposal)) coveredCut.add(i)
      })
    } else {
      falsePositives += 1
    }
  }
  return {
    source,
    lang,
    proposals: proposals.length,
    correct,
    falsePositives,
    missed: c.cut.length - coveredCut.size,
  }
}
