import { env, pipeline, Tensor, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import { whisperSamples, quietSplit, activeTail, decodingLoop, type Chunk } from './localAsrAudio'
import type { AsrRequest, AsrResponse } from './localAsr'

const send = (msg: AsrResponse) => self.postMessage(msg)
let engine: AutomaticSpeechRecognitionPipeline
let language: string, fallback: string

async function load(args: Extract<AsrRequest, { type: 'load' }>) {
  const base = new URL(args.base)
  if (base.origin !== self.location.origin) throw new Error('origin')
  env.allowLocalModels = true
  env.allowRemoteModels = false
  env.localModelPath = new URL('./models/5332fcc3/', base).href
  // Both cache keys must refer to this revision on this origin.
  env.remoteHost = env.localModelPath
  env.remotePathTemplate = '{model}/'
  try {
    env.useBrowserCache = typeof caches !== 'undefined'
  } catch {
    env.useBrowserCache = false
  }
  const wasm = env.backends.onnx.wasm!
  wasm.wasmPaths = new URL('./ort/', base).href
  wasm.numThreads = 1
  type Adapter = {
    isFallbackAdapter?: boolean
    info?: { isFallbackAdapter?: boolean; architecture?: string; description?: string }
  }
  const nav = navigator as Navigator & { gpu?: { requestAdapter(): Promise<Adapter | null> } }
  const adapter = args.tryGpu && (await nav.gpu?.requestAdapter().catch(() => null))
  // Software GPU adapters do not accelerate inference and can take longer
  // to compile a single graph than the CPU needs for a full preview.
  const software =
    adapter &&
    (adapter.isFallbackAdapter ||
      adapter.info?.isFallbackAdapter ||
      /swiftshader|llvmpipe/i.test([adapter.info?.architecture, adapter.info?.description].join(' ')))
  const device = adapter && !software ? 'webgpu' : 'wasm'
  const loaded = new Map<string, number>()
  let last = 0
  send({ type: 'loading', device, bytes: 0 })
  engine = await pipeline<'automatic-speech-recognition'>(
    'automatic-speech-recognition',
    'Xenova/whisper-tiny',
    {
      local_files_only: true,
      dtype: 'q8',
      device,
      progress_callback(event) {
        if (event.status !== 'progress') return
        loaded.set(event.file, event.loaded)
        const bytes = [...loaded.values()].reduce((a, b) => a + b, 0)
        if (bytes - last < 200000) return
        send({ type: 'loading', device, bytes })
        last = bytes
      },
    },
  )
  language = args.language
  fallback = args.fallback
}

// Transformers.js 3.x defaults to English if the language is omitted.
// Ask multilingual Whisper for just its first language token instead.
async function detect(samples: Float32Array) {
  const { input_features } = await engine.processor(samples)
  const options = {
    inputs: input_features,
    decoder_input_ids: [engine.model.generation_config!.decoder_start_token_id],
    max_new_tokens: 1,
  }
  const generated = await engine.model.generate(options)
  input_features.dispose()
  if (!(generated instanceof Tensor)) return fallback
  const token = engine.tokenizer.decode(generated.tolist()[0].slice(1))
  generated.dispose()
  return /^<\|([a-z]{2,3})\|>$/.exec(token)?.[1] ?? fallback
}

async function recognize(samples: Float32Array, retry = true): Promise<Chunk[]> {
  if (samples.length < 1600 || !samples.some((x) => Math.abs(x) > 0.0001)) return []
  if (language === 'auto') language = await detect(samples)
  const output = await engine(samples, {
    language,
    task: 'transcribe',
    return_timestamps: 'word',
    repetition_penalty: 1.03,
  })
  if (Array.isArray(output) || (!output.chunks?.length && output.text.trim())) throw new Error('timings')
  const loop = decodingLoop(output.text)
  const chunks = output.chunks ?? []
  if (!loop && (!retry || !activeTail(samples, chunks))) return chunks
  if (!retry) throw new Error('loop')
  const split = quietSplit(samples)
  const first = await recognize(samples.subarray(0, split), false)
  const second = await recognize(samples.subarray(split), false)
  const offset = split / 16000
  for (const piece of first) {
    if (piece.timestamp[1] !== null) piece.timestamp[1] = Math.min(offset, piece.timestamp[1])
  }
  for (const piece of second) {
    piece.timestamp[0] += offset
    if (piece.timestamp[1] !== null) piece.timestamp[1] += offset
  }
  const recovered = first.concat(second)
  if (!loop && activeTail(samples, recovered) && recovered.length <= chunks.length) return chunks
  return recovered
}

self.onmessage = async ({ data }: MessageEvent<AsrRequest>) => {
  try {
    if (data.type === 'load') {
      await load(data)
      send({ type: 'result', chunks: [] })
      return
    }
    const chunks = await recognize(whisperSamples(data.pcm, data.rate))
    send({ type: 'result', chunks })
  } catch {
    send({ type: 'error' })
  }
}
