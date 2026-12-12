import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AudioSource } from '../src/source'
import { encodeMp3 } from '../src/mp3'

function tone(sampleRate: number, numberOfChannels: number): AudioSource {
  const length = sampleRate * 2 + 1279
  return {
    sampleRate,
    numberOfChannels,
    length,
    duration: length / sampleRate,
    peaks: new Float32Array(),
    async read(a, b) {
      return Array.from({ length: numberOfChannels }, (_, channel) =>
        Float32Array.from(
          { length: b - a },
          (_, i) => 0.4 * Math.sin((2 * Math.PI * (channel + 1) * 500 * (a + i)) / sampleRate),
        ),
      )
    },
  }
}
for (const [rate, channels] of [
  [24000, 1],
  [44100, 2],
  [48000, 2],
]) {
  test('128 kbps MP3 has gapless frame metadata at ' + rate + ' Hz', async () => {
    const source = tone(rate, channels)
    const intervals = [
      { start: 0, end: 0.5 },
      { start: 1, end: source.duration },
    ]
    const file = await encodeMp3(source, intervals)
    assert.equal(file.type, 'audio/mpeg')
    const bytes = Buffer.from(await file.arrayBuffer())
    assert.equal(bytes[0], 255)
    const info = bytes.indexOf('Info')
    assert.equal(info, rate === 24000 ? 13 : 36)
    const frameCount = bytes.readUInt32BE(info + 8)
    assert.equal(bytes.readUInt32BE(info + 12), bytes.length)
    assert.equal(bytes[info + 140], 128)
    const packed = bytes.readUIntBE(info + 141, 3)
    const spf = rate === 24000 ? 576 : 1152
    const delay = packed >>> 12,
      padding = packed & 4095
    assert.equal(frameCount * spf - delay - padding, source.length - rate / 2)
    let decoded = 0
    let at = Math.floor((16000 * spf) / rate)
    while (at < bytes.length) {
      assert.equal(bytes[at], 0xff)
      assert.equal(bytes[at + 2] >>> 4, rate === 24000 ? 12 : 9)
      at += Math.floor((16000 * spf) / rate) + ((bytes[at + 2] >>> 1) & 1)
      decoded++
    }
    assert.equal(at, bytes.length)
    assert.equal(decoded, frameCount)
  })
}

test('MP3 streaming, cancellation and invalid channel count', async () => {
  const src = tone(24000, 1)
  const ranges = [{ start: 0, end: src.duration }]
  const progress: number[] = []
  const chunks: Uint8Array[] = []
  let closed = false
  const stream = new WritableStream<Uint8Array>({
    write(data) {
      chunks.push(data)
    },
    close() {
      closed = true
    },
  })
  const file = await encodeMp3(src, ranges, (p) => progress.push(p), undefined, stream)
  assert.equal(file.size, 0)
  assert.equal(closed, true)
  assert.equal(stream.locked, false)
  assert.ok(Buffer.concat(chunks).length > 32000)
  assert.equal(progress[0], 0)
  assert.equal(progress.at(-1), 1)
  await assert.rejects(encodeMp3(src, ranges, undefined, AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(encodeMp3(tone(24000, 3), ranges), /MP3/)
})
