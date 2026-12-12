import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AudioSample,
  CustomAudioDecoder,
  InputAudioTrack,
  registerDecoder,
  type EncodedPacket,
} from 'mediabunny'
import { makeTrack } from '../src/media'

// Exercise the real MP3 demuxer and paged import in Node without requiring
// WebCodecs. Only decoding is stubbed. Mark the last packet in the fake PCM.
registerDecoder(
  class extends CustomAudioDecoder {
    static supports(codec: string) {
      return codec === 'mp3'
    }
    init() {}
    flush() {}
    close() {}
    decode(packet: EncodedPacket) {
      this.onSample(
        new AudioSample({
          timestamp: packet.timestamp,
          sampleRate: 44100,
          numberOfChannels: 2,
          format: 'f32-planar',
          data: new Float32Array(2 * 1152).fill(packet.data.at(-1) === 42 ? 0.25 : 0),
        }),
      )
    }
  },
)

function frame(small: boolean) {
  // MPEG-1 Layer III, 44.1 kHz stereo, no padding, 64 or 192 kbps.
  const bytes = Buffer.alloc(Math.floor((144000 * (small ? 64 : 192)) / 44100))
  bytes.set([0xff, 0xfb, small ? 0x50 : 0xb0, 0])
  return bytes
}
function recording(mode: 'vbr' | 'xing' | 'cbr', count: number) {
  const large = frame(false),
    small = frame(true)
  const parts = Array.from({ length: count }, (_, i) => (i && mode !== 'cbr' ? small : large))
  parts[count - 1] = Buffer.from(parts[count - 1])
  parts[count - 1][parts[count - 1].length - 1] = 42
  if (mode === 'xing') {
    const tag = frame(false)
    tag.write('Xing', 36)
    tag.writeUInt32BE(1, 40)
    tag.writeUInt32BE(count, 44)
    parts.unshift(tag)
  }
  // Detect MP3 from the file contents, not its name.
  const file = new File([Buffer.concat(parts)], 'audio.bin')
  file.arrayBuffer = async () => {
    throw new Error('Unexpected whole-file read')
  }
  return file
}

for (const mode of ['vbr', 'xing', 'cbr'] as const) {
  test('MP3 import finds the actual last frame in ' + mode, async () => {
    const count = 12000
    const track = await makeTrack(recording(mode, count))
    try {
      assert.equal(track.mp3, true)
      assert.equal(track.duration, (count * 1152) / 44100)
      assert.equal(track.buffer.length, count * 1152)
      const [last] = await track.buffer.read(track.buffer.length - 1, track.buffer.length)
      assert.equal(last[0], 0.25)
    } finally {
      track.buffer.dispose?.()
    }
  })
}

test('cancelling MP3 frame verification stops import before hashing', async () => {
  const controller = new AbortController()
  await assert.rejects(
    makeTrack(recording('vbr', 12000), false, controller.signal, (status) => {
      if (status.includes('MP3')) controller.abort()
    }),
    { name: 'AbortError' },
  )
})

test('a failed MP3 scan never falls back to an estimate from the first frame', async (t) => {
  t.mock.method(InputAudioTrack.prototype, 'computeDuration', async () => {
    throw new Error('Read failure')
  })
  await assert.rejects(makeTrack(recording('vbr', 12000)), /MP3.*WAV/)
})
