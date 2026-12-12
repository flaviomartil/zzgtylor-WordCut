import { digestBlob } from './mediaHash'

self.onmessage = async ({ data }: MessageEvent<Blob>) => {
  try {
    const result = await digestBlob(data, undefined, (progress) => self.postMessage({ progress }))
    self.postMessage({ result })
  } catch {
    self.postMessage({ error: true })
  }
}
