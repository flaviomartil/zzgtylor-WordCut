import { lastBefore } from './edl'
import type { Cue } from './exports'

export type CaptionStyle = {
  size: 'small' | 'medium' | 'large'
  position: 'top' | 'middle' | 'bottom'
  theme: 'ink' | 'outline' | 'gold'
  names: boolean
}
export const defaultStyle: CaptionStyle = { size: 'medium', position: 'bottom', theme: 'ink', names: false }
export type BurnIn = { style: CaptionStyle; rows: Cue[] }

const ends = new WeakMap<Cue[], number[]>()
/** An interjection can finish before the underlying speaker does. */
export function activeCues(rows: Cue[], ms: number, names: boolean) {
  let max = ends.get(rows)
  if (!max) {
    let peak = 0
    max = rows.map((r) => (peak = Math.max(peak, r.end)))
    ends.set(rows, max)
  }
  const list: string[] = []
  for (let i = lastBefore(rows, (r) => r.start <= ms); i >= 0 && max[i] > ms; i--) {
    const c = rows[i]
    if (c.end > ms) list.push((names && c.speaker ? '[' + c.speaker + '] ' : '') + c.text)
  }
  return list.reverse().join('\n')
}
export function linesForCaption(text: string, width: number, measure: (s: string) => number) {
  const lines: string[] = []
  for (const line of text.split('\n')) {
    let current = ''
    for (const part of line.trim().split(/(\s+)/u)) {
      if (!part) continue
      if (measure(current + part) <= width) {
        current += part
        continue
      }
      if (current.trim()) {
        lines.push(current.trim())
        current = ''
      }
      if (!part.trim()) continue
      if (measure(part) <= width) {
        current = part
        continue
      }
      for (const glyph of part) {
        if (current && measure(current + glyph) > width) {
          lines.push(current)
          current = ''
        }
        current += glyph
      }
    }
    if (current.trim()) lines.push(current.trim())
  }
  return lines
}
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/** Same layout engine for the export preview and the encoded frame. */
export function paintCaption(ctx: Context, text: string, style: CaptionStyle) {
  if (!text) return
  const { width: w, height: h } = ctx.canvas
  ctx.save()
  const scale = { small: 0.042, medium: 0.058, large: 0.077 }[style.size]
  let size = Math.max(7, Math.round(Math.min(w, h) * scale))
  const measure = (s: string) => ctx.measureText(s).width
  let lines: string[] = []
  do {
    ctx.font = '700 ' + size + 'px system-ui, "PingFang SC", sans-serif'
    lines = linesForCaption(text, w * 0.9, measure)
    if (lines.length * size * 1.35 < h * 0.8 || size <= 5) break
    size = Math.max(5, Math.floor(size * 0.88))
  } while (true)
  const row = size * 1.34
  const total = lines.length * row
  const y =
    style.position === 'top' ? h * 0.08 : style.position === 'middle' ? (h - total) * 0.5 : h * 0.92 - total
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  lines.forEach((line, i) => {
    const cy = y + (i + 0.5) * row
    if (style.theme === 'ink') {
      const width = measure(line) + size * 0.8
      ctx.fillStyle = 'rgba(10,11,20,.8)'
      ctx.fillRect((w - width) * 0.5, cy - row * 0.5, width, row + 0.25)
    } else {
      ctx.lineWidth = Math.max(1.5, size * 0.13)
      ctx.strokeStyle = '#100d19'
      ctx.strokeText(line, w * 0.5, cy)
    }
    ctx.fillStyle = style.theme === 'gold' ? '#ffde59' : 'white'
    ctx.fillText(line, w * 0.5, cy)
  })
  ctx.restore()
}
