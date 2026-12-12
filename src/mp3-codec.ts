import { Mp3Encoder } from '@breezystack/lamejs'
import { pcm16 } from './mix'

/** One continuous encoder per file. Flushing between blocks would insert padding. */
export function mp3Codec(sampleRate: number, channels: number) {
  const encoder = new Mp3Encoder(channels, sampleRate, 128)
  return (block: Float32Array[] | null) => {
    if (!block) return new Uint8Array(encoder.flush())
    const left = Int16Array.from(block[0], pcm16)
    const right = channels === 2 ? Int16Array.from(block[1], pcm16) : undefined
    // Some builds of lamejs return a signed byte view.
    return new Uint8Array(encoder.encodeBuffer(left, right))
  }
}
