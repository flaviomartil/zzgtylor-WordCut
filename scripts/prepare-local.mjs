// Fetch public model assets at build time. The shipped app only reads its own
// static files. Do not change the path prefix without also invalidating old caches.
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile, rm, copyFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const root = fileURLToPath(new URL('../', import.meta.url))
const revision = '5332fcc35e32a33b86612b9a57a89be7906102b1'
const model = 'Xenova/whisper-tiny'
const files = {
  'config.json': '2b2e4e519084e0ea028b19b153f95202735a971870d6844aa26e559edd292e94',
  'generation_config.json': '68ac791fcb4999461a313472125042934656240ba1cba7d1c2627fcbb19ac24c',
  'preprocessor_config.json': 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
  'tokenizer.json': '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
  'tokenizer_config.json': '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
  'onnx/decoder_model_merged_quantized.onnx':
    '6c0c125986b007d2e3734bec84c18bda0152071b90b87fadac6d7764499927a0',
  'onnx/encoder_model_quantized.onnx': 'fd9d995b9dcb0520f0dbf6cf68651af639fc385f594d9d876e69ca2802dc438e',
}
const digest = (data) => createHash('sha256').update(data).digest('hex')
async function prepare([name, sha]) {
  const dest = join(root, 'public/models', revision.slice(0, 8), model, name)
  const existing = await readFile(dest).catch(() => null)
  if (existing && digest(existing) === sha) return
  await mkdir(dirname(dest), { recursive: true })
  const tmp = dest + '.' + process.pid + '.tmp'
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(
        'https://huggingface.co/' + model + '/resolve/' + revision + '/' + name,
        { signal: AbortSignal.timeout(120000) },
      )
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const data = Buffer.from(await response.arrayBuffer())
      if (digest(data) !== sha) throw new Error('SHA-256 mismatch')
      await writeFile(tmp, data)
      await rename(tmp, dest)
      return
    } catch (error) {
      await rm(tmp, { force: true })
      if (attempt >= 2)
        throw new Error('Failed to prepare ' + name + ' for local transcription', { cause: error })
      await delay(1000 * (attempt + 1))
    }
  }
}
const ort = join(root, 'public/ort')
await mkdir(ort, { recursive: true })
for (const extension of ['mjs', 'wasm']) {
  const name = 'ort-wasm-simd-threaded.jsep.' + extension
  await copyFile(join(root, 'node_modules/@huggingface/transformers/dist', name), join(ort, name))
}
await Promise.all(Object.entries(files).map(prepare))
console.log('Verified Whisper Tiny q8 ' + revision.slice(0, 8) + ' and prepared local ONNX Runtime.')
