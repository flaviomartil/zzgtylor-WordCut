import type { Word } from './edl'
import { language, tr, type Language } from './i18n'
import { alignedWords, mergeWindow, readMono, windows, type Chunk } from './localAsrAudio'
import type { AudioSource } from './source'

export type LocalLanguage = 'auto' | Language
export type LocalAsrOptions = {
  language?: LocalLanguage
  signal?: AbortSignal
  startSeconds?: number
  /** Length, measured from startSeconds. */
  maxSeconds?: number
  onProgress?: (text: string) => void
}

type Device = 'webgpu' | 'wasm'
export type AsrRequest =
  | { type: 'load'; base: string; tryGpu: boolean; language: LocalLanguage; fallback: Language }
  | { type: 'run'; pcm: Float32Array; rate: number }
export type AsrResponse =
  | { type: 'loading'; device: Device; bytes: number }
  | { type: 'result'; chunks: Chunk[] }
  | { type: 'error' }

function localError(loading: boolean) {
  return new Error(
    loading
      ? tr(
          '无法加载本地 Whisper。请检查网络连接后重试，或导入逐词 JSON。媒体未上传。',
          'Could not load local Whisper. Check your connection and retry or import timed JSON. No media was uploaded.',
        )
      : tr(
          '本地转写失败。请尝试较短的录音，或导入逐词 JSON。媒体未上传。',
          'Local transcription failed. Try a shorter recording or import timed JSON. No media was uploaded.',
        ),
  )
}

/** Sequential local inference. Only a bounded mono window enters the worker.
 * Termination also cancels in-flight model downloads or synchronous WASM inference. */
export async function transcribeLocal(source: AudioSource, options: LocalAsrOptions = {}): Promise<Word[]> {
  const { signal, startSeconds = 0, maxSeconds = Infinity, onProgress } = options
  signal?.throwIfAborted()
  const end = Math.min(source.duration, startSeconds + maxSeconds)
  if (!(Number.isFinite(end) && startSeconds >= 0 && startSeconds < end)) throw localError(false)
  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined')
    throw new Error(
      tr('请使用支持 WebAssembly 的现代浏览器。', 'Use a modern browser with WebAssembly support.'),
    )

  let worker: Worker | undefined
  let gpu = true
  const words: Word[] = []
  const speaker = tr('说话人 1', 'Speaker 1')

  function request(task: Worker, data: AsrRequest) {
    let timer: ReturnType<typeof setTimeout>
    let abort: (() => void) | undefined
    return new Promise<Chunk[]>((resolve, reject) => {
      abort = () => reject(signal?.reason)
      const fail = () => reject(localError(data.type === 'load'))
      const resetTimeout = () => {
        clearTimeout(timer)
        timer = setTimeout(fail, gpu ? 120000 : 300000)
      }
      signal?.throwIfAborted()
      signal?.addEventListener('abort', abort, { once: true })
      task.onmessage = ({ data: msg }: MessageEvent<AsrResponse>) => {
        if (msg.type === 'error') fail()
        else if (msg.type === 'result') resolve(msg.chunks)
        else {
          gpu = msg.device === 'webgpu'
          resetTimeout()
          const mb = (msg.bytes / 1e6).toFixed(1)
          onProgress?.(tr(`正在加载本地 Whisper · ${mb} MB`, `Loading local Whisper · ${mb} MB`))
        }
      }
      task.onerror = (event) => {
        event.preventDefault()
        fail()
      }
      task.onmessageerror = fail
      resetTimeout()
      // Do not transfer the caller's PCM, which may be needed again after GPU loss.
      task.postMessage(data)
    }).finally(() => {
      clearTimeout(timer)
      if (abort) signal?.removeEventListener('abort', abort)
      task.onmessage = task.onmessageerror = task.onerror = null
    })
  }

  async function load() {
    worker = new Worker(new URL('./localAsr.worker.ts', import.meta.url), { type: 'module' })
    await request(worker, {
      type: 'load',
      base: document.baseURI,
      tryGpu: gpu,
      language: options.language ?? 'auto',
      fallback: language(),
    })
  }

  try {
    onProgress?.(tr('正在准备本地 Whisper…', 'Preparing local Whisper…'))
    for (const window of windows(startSeconds, end)) {
      const pcm = await readMono(source, window, signal)
      for (;;) {
        signal?.throwIfAborted()
        try {
          if (!worker) await load()
          const device = gpu ? 'WebGPU' : 'WASM'
          const percent = Math.floor((100 * (window.from - startSeconds)) / (end - startSeconds))
          onProgress?.(
            tr(`本地转写 · ${device} · ${percent}%`, `Transcribing locally · ${device} · ${percent}%`),
          )
          const chunks = await request(worker!, { type: 'run', pcm, rate: source.sampleRate })
          mergeWindow(words, alignedWords(chunks, window, speaker), window.from)
          break
        } catch (error) {
          signal?.throwIfAborted()
          if (!gpu) throw error
          // A new worker gives WASM a clean runtime even if the GPU device
          // failed during inference. Retry just this window, keeping earlier words.
          worker?.terminate()
          worker = undefined
          gpu = false
          onProgress?.(
            tr('WebGPU 不可用，切换至本地 WASM…', 'WebGPU unavailable. Switching to local WASM…'),
          )
        }
      }
    }
    signal?.throwIfAborted()
    onProgress?.(tr('本地转写 · 100%', 'Transcribed locally · 100%'))
    return words
  } finally {
    worker?.terminate()
  }
}
