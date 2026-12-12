export type Language = 'zh' | 'en'
function detect(): Language {
  try {
    const value = localStorage.getItem('wordcut:language')
    if (value === 'en' || value === 'zh') return value
  } catch {
    /* Storage may be disabled by the browser. */
  }
  return typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !navigator.language ||
    navigator.language.toLowerCase().startsWith('zh')
    ? 'zh'
    : 'en'
}
let lang: Language = detect()
export const language = () => lang
export const tr = (zh: string, en: string) => (lang === 'zh' ? zh : en)
export function setLanguage(next: Language, persist = true) {
  lang = next
  if (typeof document !== 'undefined') {
    document.documentElement.lang = tr('zh-CN', 'en')
    document.title = tr('WordCut 字剪 · 文稿剪辑台', 'WordCut · Transcript editor')
  }
  if (!persist) return
  try {
    localStorage.setItem('wordcut:language', lang)
  } catch {
    /* session only */
  }
}
