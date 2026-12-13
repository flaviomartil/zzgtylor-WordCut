import { converter, PAD } from './resample'
import type { AudioSource } from './source'
import { tr } from './i18n'

// An unsupervised, on-device baseline. Analyze bounded snippets, then
// discard the samples. The persisted project contains only display labels.
const rate = 8000,
  size = 256,
  frame = 352,
  bands = 20
const windowFn = Float64Array.from(
  { length: size },
  (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (size - 1)),
)
const cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size))
const sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size))
const mel = (hz: number) => Math.log(1 + hz / 700)
const bank = Array.from({ length: size / 2 }, (_, k) => {
  const pos = ((bands + 1) * mel((k * rate) / size)) / mel(rate / 2) - 1
  return { n: Math.floor(pos), t: pos - Math.floor(pos) }
})
const dct = Array.from({ length: 10 }, (_, k) =>
  Float64Array.from({ length: bands }, (_, n) => Math.cos((Math.PI * (k + 1) * (n + 0.5)) / bands) / bands),
)

// Short-time mel cepstrum. Discard the DC coefficient so recording gain
// doesn't by itself create separate speaker groups.
function spectrum(x: Float32Array, at: number) {
  const r = new Float64Array(size),
    im = new Float64Array(size)
  for (let i = 0, j = 0; i < size; i++) {
    r[j] = x[at + i] * windowFn[i]
    let bit = size >> 1
    while (j & bit) {
      j ^= bit
      bit >>= 1
    }
    j ^= bit
  }
  for (let block = 2; block <= size; block *= 2) {
    const half = block / 2
    for (let offset = 0; offset < size; offset += block)
      for (let k = 0; k < half; k++) {
        const a = offset + k,
          b = a + half,
          w = (k * size) / block
        const u = r[b] * cos[w] + im[b] * sin[w],
          v = im[b] * cos[w] - r[b] * sin[w]
        r[b] = r[a] - u
        im[b] = im[a] - v
        r[a] += u
        im[a] += v
      }
  }
  const energy = new Float64Array(bands)
  let total = 0
  for (let k = 1; k < size / 2; k++) {
    const p = r[k] ** 2 + im[k] ** 2
    total += p
    const { n, t } = bank[k]
    if (n >= 0 && n < bands) energy[n] += p * (1 - t)
    if (n + 1 >= 0 && n + 1 < bands) energy[n + 1] += p * t
  }
  for (let n = 0; n < bands; n++) energy[n] = Math.log(energy[n] + total * 1e-5 + 1e-12)
  return dct.map((weights) => weights.reduce((s, w, i) => s + w * energy[i], 0))
}

// First strong minimum of the cumulative mean-normalized difference
// (YIN). Reject unvoiced frames instead of forcing a pitch estimate.
function pitch(x: Float32Array, at: number) {
  const maxLag = 122
  let sum = 0,
    best = 1,
    lag = 0
  const d = new Float64Array(maxLag + 1)
  for (let j = 1; j <= maxLag; j++) {
    let v = 0
    for (let i = at; i < at + frame - maxLag; i++) {
      const n = x[i] - x[i + j]
      v += n * n
    }
    sum += v
    d[j] = sum > 0 ? (v * j) / sum : 1
    if (j >= 20 && d[j] < best) {
      best = d[j]
      lag = j
    }
    if (lag && best < 0.16 && d[j] > best) break
  }
  if (best > 0.31 || lag < 21 || lag >= maxLag) return null
  const curvature = d[lag - 1] - 2 * d[lag] + d[lag + 1]
  const offset = curvature > 0 ? (0.5 * (d[lag - 1] - d[lag + 1])) / curvature : 0
  return Math.log2(rate / (lag + offset) / 155)
}

function median(values: number[]) {
  values.sort((a, b) => a - b)
  return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2
}
export type Observation = { vector: number[]; weight: number; weak: boolean }
export function analyzer(source: AudioSource) {
  const convert = source.sampleRate === rate ? null : converter(source.sampleRate, rate)
  return async (start: number, end: number, signal?: AbortSignal): Promise<Observation | null> => {
    const length = Math.min(
      4.6,
      end - start,
      Math.max(0.1, 800000 / source.numberOfChannels / source.sampleRate),
    )
    const mid = (start + end) / 2
    const a = Math.max(0, Math.round(Math.max(start, mid - length / 2) * source.sampleRate))
    const b = Math.min(source.length, Math.round(Math.min(end, mid + length / 2) * source.sampleRate))
    if (b <= a) return null
    signal?.throwIfAborted()
    const planes = await source.read(a, b)
    signal?.throwIfAborted()
    if (planes.length !== source.numberOfChannels || planes.some((p) => p.length !== b - a))
      throw new Error(tr('音频数据不完整。', 'Incomplete audio data.'))
    // Pick the strongest plane to avoid phase cancellation on stereo files.
    let channel = planes[0],
      strongest = 0
    for (const p of planes) {
      let energy = 0
      for (let i = 0; i < p.length; i += 7) energy += p[i] ** 2
      if (energy > strongest) {
        strongest = energy
        channel = p
      }
    }
    let data = channel
    if (convert) {
      const padded = new Float32Array(channel.length + PAD * 2)
      padded.set(channel, PAD)
      data = convert(padded, -PAD, 0, Math.round((channel.length * rate) / source.sampleRate))
    }
    const frames: { i: number; level: number }[] = []
    let peak = 0
    for (let i = 0; i + frame <= data.length; i += Math.round(rate * 0.054)) {
      let sum = 0,
        sq = 0
      for (let j = i; j < i + frame; j++) {
        sum += data[j]
        sq += data[j] * data[j]
      }
      const level = sq / frame - (sum / frame) ** 2
      peak = Math.max(peak, level)
      frames.push({ i, level })
    }
    const pitches: number[] = [],
      coeffs: number[][] = []
    for (const { i, level } of frames) {
      if (level < Math.max(peak * 0.008, 1e-6)) continue
      const f = pitch(data, i)
      if (f === null) continue
      pitches.push(f)
      coeffs.push(spectrum(data, i + 48))
    }
    if (!pitches.length) return null
    const vector = [2.2 * median(pitches), ...dct.map((_, n) => 0.55 * median(coeffs.map((row) => row[n])))]
    return { vector, weight: Math.min(1, pitches.length / 12), weak: pitches.length < 4 }
  }
}
