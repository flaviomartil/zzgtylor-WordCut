import type { Word } from './edl'
import type { LocalLanguage } from './localAsr'
import { tr } from './i18n'

// Only the explicit Chinese option normalizes script. Auto mode preserves
// the original spelling, including Japanese kanji and traditional characters.
export async function recognitionText(
  words: Word[],
  language: LocalLanguage,
  warn?: (message: string) => void,
) {
  if (language !== 'zh') return words
  try {
    const { Converter } = await import('opencc-js/t2cn')
    const convert = Converter({ from: 't', to: 'cn' })
    return words.map((word) => ({ ...word, text: convert(word.text) }))
  } catch {
    // A disconnected tab may lose access to the optional dictionary after
    // a long recognition run. The timed transcript is still usable.
    warn?.(
      tr(
        '简体转换暂不可用，已保留原始识别结果。',
        'Simplified Chinese conversion unavailable. The original transcript was kept.',
      ),
    )
    return words
  }
}
