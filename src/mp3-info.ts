/**
 * lamejs disables Xing by default. For constant 128 kbps encoding we know the
 * output frame count and byte size up front, so even a forward-only stream can
 * carry Info/LAME encoder delay and padding for gapless decoders.
 * See https://ffmpeg.org/doxygen/trunk/mp3dec_8c_source.html (mp3_parse_info_tag).
 */
export function mp3Info(first: Uint8Array, rate: number, channels: number, samples: number) {
  const spf = rate <= 24000 ? 576 : 1152
  const delay = 576
  const frames = Math.ceil((samples + delay + 576) / spf)
  const padding = frames * spf - samples - delay
  const bytesPerSecond = 128000 / 8
  const frameBytes = Math.floor((spf * bytesPerSecond) / rate)
  // The first frame has no padding byte. Subsequent slots advance the
  // fractional accumulator in the same order as the 44.1 kHz CBR encoder.
  const fraction = (spf * bytesPerSecond) % rate
  const size = frameBytes * (frames + 1) + Math.ceil(((frames - 1) * fraction) / rate)
  const data = new Uint8Array(frameBytes)
  const view = new DataView(data.buffer)
  const offset = 4 + (spf === 576 ? (channels === 1 ? 9 : 17) : channels === 1 ? 17 : 32)
  data.set(first.subarray(0, 4))
  data[2] &= 0xfd
  data.set(new TextEncoder().encode('Info'), offset)
  view.setUint32(offset + 4, 15)
  view.setUint32(offset + 8, frames)
  view.setUint32(offset + 12, size)
  for (let i = 0; i < 100; i++) data[offset + 16 + i] = Math.floor((i * 256) / 100)
  const tag = offset + 120
  data.set(new TextEncoder().encode('LAME3.98r'), tag)
  data[tag + 9] = 1 // CBR
  data[tag + 20] = 128
  data[tag + 21] = delay >>> 4
  data[tag + 22] = ((delay & 15) << 4) | (padding >>> 8)
  data[tag + 23] = padding & 255
  view.setUint32(tag + 28, size)
  let crc = 0
  for (let i = 0; i < tag + 34; i++) {
    crc ^= data[i]
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xa001 : 0)
  }
  view.setUint16(tag + 34, crc)
  return data
}
