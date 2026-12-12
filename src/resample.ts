export const PAD = 24
/** Polyphase windowed sinc. Compute phase from absolute frame positions so seeking
 *  into a paged 44.1 kHz source doesn't reset the 44.1 -> 24 kHz resampling clock. */
export function converter(fromRate: number, toRate: number) {
  const ratio = fromRate / toRate
  const phases = 256
  const cutoff = 0.93 * Math.min(1, 1 / ratio)
  const table = Array.from({ length: phases + 1 }, (_, p) => {
    const w = new Float32Array(2 * PAD)
    let sum = 0
    for (let i = 0; i < w.length; i++) {
      const x = i - PAD + 1 - p / phases
      w[i] =
        (x === 0 ? cutoff : Math.sin(Math.PI * cutoff * x) / (Math.PI * x)) *
        (0.5 + 0.5 * Math.cos((Math.PI * x) / PAD))
      sum += w[i]
    }
    for (let i = 0; i < w.length; i++) w[i] /= sum
    return w
  })
  return (data: Float32Array, inputStart: number, start: number, end: number) => {
    const out = new Float32Array(end - start)
    for (let i = 0; i < out.length; i++) {
      const pos = (start + i) * ratio - inputStart
      const k = Math.floor(pos)
      const h = table[Math.round((pos - k) * phases)]
      let value = 0
      for (let j = 0; j < h.length; j++) value += data[k - PAD + 1 + j] * h[j]
      out[i] = value
    }
    return out
  }
}
