import { transcript, type Token } from './edl'
import { tr } from './i18n'

// The selection uses source indices, even when deleted spans are not rendered.
export function selectedText(tokens: Token[], a: number, b: number) {
  return transcript(tokens.slice(Math.min(a, b), Math.max(a, b) + 1))
}
export const noCopy = () => tr('没有可复制的保留文字', 'No retained words to copy')
export const copied = () => tr('选区文字已复制', 'Selection copied')

export async function copySelection(text: string, report: (s: string, ok: boolean) => void) {
  if (!text) return report(noCopy(), false)
  try {
    await navigator.clipboard.writeText(text)
    report(copied(), true)
  } catch {
    report(tr('浏览器未允许访问剪贴板', 'Clipboard permission denied'), false)
  }
}
