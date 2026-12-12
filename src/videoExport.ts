import {
  Input,
  MP4,
  QTFF,
  WEBM,
  MATROSKA,
  BlobSource,
  VideoSampleSink,
  Output,
  Mp4OutputFormat,
  StreamTarget,
  type StreamTargetChunk,
  AudioSample,
  AudioSampleSource,
  VideoSampleSource,
  Quality,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny'
import { createMixer } from './mix'
import { tr } from './i18n'
import type { Plan } from './edl'
import type { Track } from './project'
import {
  AUDIO_BITRATE,
  DOWNLOAD_LIMIT_MB,
  videoSettings,
  videoClock,
  type Resolution,
} from './videoSettings'

class MovieError extends Error {}
const unsupported = () =>
  new MovieError(
    tr(
      '此浏览器无法解码原片或编码当前尺寸的 H.264 视频。请尝试较低分辨率、新版桌面 Chrome 或导出 XML 时间轴。',
      'This browser cannot decode the video or encode H.264 at this size. Try a smaller resolution, recent desktop Chrome, or an XML timeline.',
    ),
  )

/** A regular (non-fragmented) MP4 appends the media then patches its size
 * near the beginning. Preserve random writes without a second full byte buffer. */
export function movieDownload() {
  const parts: Blob[] = []
  let size = 0
  return {
    write({ data, position }: StreamTargetChunk) {
      const end = position + data.byteLength
      if (end > DOWNLOAD_LIMIT_MB * 1e6)
        throw new MovieError(
          tr(
            '视频过大，请降低分辨率或在新版桌面 Chrome 独立标签页中直接保存到磁盘。',
            'The video is too large to download. Reduce resolution or save directly to disk in a standalone desktop Chrome tab.',
          ),
        )
      if (position > size) throw new Error('Unexpected gap in MP4 output')
      if (position === size) parts.push(new Blob([data]))
      else {
        const previous = new Blob(parts)
        parts.length = 0
        parts.push(previous.slice(0, position), new Blob([data]), previous.slice(end))
      }
      size = Math.max(size, end)
    },
    blob: () => new Blob(parts, { type: 'video/mp4' }),
  }
}

/** Encode from the immutable source and the same mixed PCM heard in preview.
 * Only a short queue of frames is live. The outer writer commits after both
 * encoders and the MP4 index have finished, never on cancellation. */
export async function encodeMp4(
  track: Track,
  plan: Plan,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
  stream?: WritableStream<StreamTargetChunk>,
  resolution: Resolution = 1080,
): Promise<Blob> {
  const writer = stream?.getWriter()
  const download = movieDownload()
  let input: Input | undefined
  let output: Output | undefined
  let writeError: unknown
  const cancel = () => {
    input?.dispose()
    if (output?.state === 'started') void output.cancel().catch(() => {})
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    signal?.throwIfAborted()
    if (!track.video)
      throw new MovieError(tr('请先导入带画面的视频。', 'Import a video with a picture track first.'))
    if (!plan.total || !plan.clips.length)
      throw new MovieError(tr('请保留至少一帧画面。', 'Keep at least one video frame.'))
    onProgress?.(0)
    const settings = videoSettings(track.video, resolution)
    const { width, height, bitrate, fps } = settings
    const quality = new Quality({ bitrate })
    const audioQuality = new Quality({ bitrate: AUDIO_BITRATE })
    const mix = createMixer(track.buffer, plan.clips)
    const numberOfChannels = Math.min(2, mix.numberOfChannels)
    const { sampleRate } = mix
    input = new Input({
      formats: [MP4, QTFF, WEBM, MATROSKA],
      source: new BlobSource(track.file, { maxCacheSize: 8 * 1024 ** 2 }),
    })
    const video = await input.getPrimaryVideoTrack()
    if (
      !video ||
      !(await video.canDecode()) ||
      !(await canEncodeVideo('avc', { width, height, quality, frameRate: fps, latencyMode: 'quality' }))
    )
      throw unsupported()
    const audioOptions = { numberOfChannels, sampleRate, quality: audioQuality }
    if (!(await canEncodeAudio('aac', audioOptions))) {
      const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
      registerAacEncoder()
      if (!(await canEncodeAudio('aac', audioOptions))) throw unsupported()
    }
    signal?.throwIfAborted()
    const origin = Math.max(0, await video.getFirstTimestamp())
    const clock = videoClock(plan, track.duration, settings, origin)
    const needsTransform =
      (await video.getRotation()) !== 0 ||
      (await video.getFlip()) ||
      width !== (await video.getCodedWidth()) ||
      height !== (await video.getCodedHeight())
    const picture = new VideoSampleSource({
      codec: 'avc',
      quality,
      latencyMode: 'quality',
      sizeChangeBehavior: 'contain',
      transform: needsTransform ? { width, height } : undefined,
    })
    const sound = new AudioSampleSource({
      codec: 'aac',
      quality: audioQuality,
      transform: numberOfChannels !== mix.numberOfChannels ? { numberOfChannels } : undefined,
    })
    const target = new StreamTarget(
      new WritableStream<StreamTargetChunk>({
        async write(chunk) {
          signal?.throwIfAborted()
          try {
            if (writer) await writer.write(chunk)
            else download.write(chunk)
          } catch (e) {
            writeError = e
            throw e
          }
        },
      }),
      { chunked: true, chunkSize: 1024 ** 2 },
    )
    output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target })
    output.addVideoTrack(picture, { frameRate: fps })
    output.addAudioTrack(sound)
    signal?.throwIfAborted()
    await output.start()

    // Interleave PCM and frames to bound muxer queues. The last audio block
    // always ends at the exact sample count, not the rounded video frame count.
    let cursor = 0
    async function addAudio(until: number) {
      while (cursor < Math.min(until, mix.length)) {
        const end = Math.min(mix.length, cursor + 8192)
        const planes = await mix.read(cursor, end, signal)
        const data = new Float32Array((end - cursor) * planes.length)
        planes.forEach((plane, i) => data.set(plane, i * (end - cursor)))
        const sample = new AudioSample({
          data,
          numberOfChannels: planes.length,
          sampleRate,
          format: 'f32-planar',
          timestamp: cursor / sampleRate,
        })
        try {
          await sound.add(sample)
        } finally {
          sample.close()
        }
        cursor = end
      }
    }
    let frames = 0
    let lastUpdate = performance.now()
    const sink = new VideoSampleSink(video)
    for await (const frame of sink.samplesAtTimestamps(clock.timestamps())) {
      if (!frame) throw unsupported()
      try {
        signal?.throwIfAborted()
        frame.setTimestamp(frames / fps)
        frame.setDuration(1 / fps)
        await picture.add(frame)
      } finally {
        frame.close()
      }
      frames++
      await addAudio(Math.ceil((frames * sampleRate) / fps))
      if (performance.now() - lastUpdate >= 100) {
        onProgress?.((0.99 * frames) / clock.length)
        lastUpdate = performance.now()
      }
    }
    signal?.throwIfAborted()
    if (frames !== clock.length) throw unsupported()
    await addAudio(mix.length)
    await output.finalize()
    signal?.throwIfAborted()
    if (writeError) throw writeError
    await writer?.close()
    onProgress?.(1)
    return download.blob()
  } catch (error) {
    if (output && output.state !== 'finalized') await output.cancel().catch(() => {})
    await writer?.abort(error).catch(() => {})
    signal?.throwIfAborted()
    if (writeError instanceof MovieError) throw writeError
    if (writeError)
      throw new MovieError(
        tr(
          '保存视频失败，请检查剩余空间和写入权限。',
          'Could not save video. Check free space and write access.',
        ),
      )
    if (error instanceof MovieError) throw error
    throw new MovieError(
      tr(
        'MP4 编码失败。请检查原片和磁盘空间，尝试较低分辨率或导出 XML 时间轴。',
        'MP4 encoding failed. Check the original media and disk space, try a smaller resolution, or export an XML timeline.',
      ),
      { cause: error },
    )
  } finally {
    signal?.removeEventListener('abort', cancel)
    writer?.releaseLock()
    input?.dispose()
  }
}
