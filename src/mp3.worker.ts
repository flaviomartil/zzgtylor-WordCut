import { mp3Codec } from './mp3-codec'
let encode: ReturnType<typeof mp3Codec> | undefined
self.onmessage = (
  event: MessageEvent<{ sampleRate: number; channels: number; block: Float32Array[] | null }>,
) => {
  const { sampleRate, channels, block } = event.data
  encode ??= mp3Codec(sampleRate, channels)
  const bytes = encode(block)
  self.postMessage(bytes, { transfer: [bytes.buffer] })
}
