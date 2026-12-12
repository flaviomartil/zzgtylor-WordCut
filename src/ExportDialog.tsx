import { useRef, useState, useMemo } from 'react'
import {
  AudioLines,
  Music,
  FileJson,
  FileText,
  Captions,
  Clapperboard,
  Video,
  Film,
  ListMusic,
  Download,
  Check,
} from 'lucide-react'
import { tr } from './i18n'
import { Modal } from './Modal'
import { ErrorNote, message, safeName, saveAs } from './Dialogs'
import { projectData, type Track } from './project'
import { transcript, fmt, type Plan, type Token } from './edl'
import { timelineXml, captions, timelineRates } from './exports'
import { videoSettings, DOWNLOAD_LIMIT_MB, AUDIO_BITRATE, type Resolution } from './videoSettings'
import { diskAvailable, movieAdvice, useVideoCheck } from './videoCheck'
import './videoExport.css'

type FilePicker = (options: {
  suggestedName: string
  types: { description: string; accept: Record<string, string[]> }[]
}) => Promise<FileSystemFileHandle>
const rates = timelineRates
function nearest(fps = 30) {
  return rates.reduce((a, b) => (Math.abs(b - fps) < Math.abs(a - fps) ? b : a))
}
export function ExportDialog({
  track,
  tokens,
  plan,
  close,
  done,
  sample,
  openNotes,
  backup = false,
}: {
  track: Track
  tokens: Token[]
  plan: Plan
  close: () => void
  done: (p: boolean) => void
  sample: boolean
  openNotes: () => void
  backup?: boolean
}) {
  const [kind, setKind] = useState(!backup && plan.total ? (track.video ? 'mp4' : 'wav') : 'json')
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [fps, setFps] = useState(nearest(track.video?.fps))
  const { check, loading, failed } = useVideoCheck(track.video && track.file, track.video, track.duration)
  const advice = track.video && movieAdvice(track.video, plan.total, diskAvailable(), check?.codecs)
  const [choice, setResolution] = useState<Resolution>()
  const resolution = choice ?? advice?.best?.value ?? 1080
  const [path, setPath] = useState('')
  const ref = useRef<AbortController | null>(null)
  const busy = progress !== null
  const xml = kind === 'fcpxml' || kind === 'xml'
  const audio = kind === 'wav' || kind === 'mp3'
  const text = useMemo(() => transcript(tokens), [tokens])
  const movie = kind === 'mp4' && track.video
  const settings = movie && videoSettings(movie, resolution)
  const resolutions = advice?.rows ?? []
  const incompatible = !!movie && !!check && !check.codecs.includes(resolution)
  const mb = settings
    ? ((settings.bitrate + AUDIO_BITRATE) * plan.total) / 8e6
    : kind === 'wav'
      ? (plan.total * track.buffer.sampleRate * track.buffer.numberOfChannels * 2) / 1e6
      : plan.total * 0.016
  const tooLarge = (audio || movie) && mb > DOWNLOAD_LIMIT_MB && !diskAvailable()
  const unavailable =
    tooLarge || incompatible || (movie && loading) || (kind === 'json' && !!track.pendingHash)
  const groups = [
    ...(track.video ? [['mp4', Video, 'MP4', tr('剪辑后的视频', 'Edited video')] as const] : []),
    ['wav', AudioLines, 'WAV', '16-bit PCM'],
    ['mp3', Music, 'MP3', '128 kbps'],
    ['srt', Captions, 'SRT', tr('剪辑版字幕', 'SubRip')],
    ['vtt', Captions, 'WebVTT', tr('网页字幕', 'Web captions')],
    ['fcpxml', Clapperboard, 'FCPXML', 'Final Cut Pro · Resolve'],
    ['xml', Film, 'XML', 'Premiere · FCP 7'],
    ['txt', FileText, 'TXT', tr('纯文字稿', 'Transcript')],
    ['json', FileJson, 'JSON', tr('剪辑项目', 'EDL project')],
    [
      'notes',
      ListMusic,
      tr('播客章节', 'Show notes'),
      sample ? tr('预置示例', 'Demo chapters') : tr('AI 生成时间戳目录', 'AI chapters'),
    ],
  ] as const
  function cancel() {
    ref.current?.abort()
    close()
  }
  async function download() {
    if (unavailable) return
    if (kind === 'notes') {
      openNotes()
      return
    }
    const ac = (ref.current = new AbortController())
    const filename =
      safeName(track.title) +
      (kind === 'json' ? '.wordcut.json' : movie || audio ? '-edited.' + kind : '.' + kind)
    setError('')
    setProgress(0)
    try {
      let blob: Blob
      if (audio || movie) {
        const picker = (window as Window & { showSaveFilePicker?: FilePicker }).showSaveFilePicker
        const streamLarge = mb > 96 && window.self === window.top && picker
        if (mb > DOWNLOAD_LIMIT_MB && !streamLarge)
          throw new Error(
            tr(
              '文件过大，请在支持直接写入磁盘的新版 Chrome 独立标签页中导出。',
              'For a file this large, open in a standalone Chrome tab with direct file saving.',
            ),
          )
        const handle = streamLarge
          ? await streamLarge.call(window, {
              suggestedName: filename,
              types: [
                {
                  description: kind.toUpperCase(),
                  accept: {
                    [movie ? 'video/mp4' : kind === 'wav' ? 'audio/wav' : 'audio/mpeg']: ['.' + kind],
                  },
                },
              ],
            })
          : null
        if (handle && handle.name.normalize().toLowerCase() === track.name.normalize().toLowerCase())
          throw new Error(
            tr(
              '请用新文件名保存，避免覆盖原片。',
              'Use a different filename to protect the original media.',
            ),
          )
        if (movie) {
          const { encodeMp4 } = await import('./videoExport')
          ac.signal.throwIfAborted()
          blob = await encodeMp4(
            track,
            plan,
            setProgress,
            ac.signal,
            await handle?.createWritable(),
            resolution,
          )
        } else {
          const encode =
            kind === 'wav' ? (await import('./wav')).encodeWav : (await import('./mp3')).encodeMp3
          ac.signal.throwIfAborted()
          blob = await encode(
            track.buffer,
            plan.clips,
            setProgress,
            ac.signal,
            await handle?.createWritable(),
          )
        }
        ac.signal.throwIfAborted()
        if (handle) {
          done(false)
          return
        }
      } else if (xml) {
        const out = timelineXml(track, plan, kind === 'xml' ? 'xml' : 'fcpxml', {
          fps,
          path: path.trim() || undefined,
        })
        blob = new Blob([out], { type: 'application/xml;charset=utf-8' })
      } else if (kind === 'srt' || kind === 'vtt') {
        const out = captions(tokens, plan, kind)
        blob = new Blob([out], {
          type: kind === 'srt' ? 'application/x-subrip;charset=utf-8' : 'text/vtt;charset=utf-8',
        })
      } else if (kind === 'json')
        blob = new Blob([projectData(track, tokens)], { type: 'application/json' })
      else blob = new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' })
      if (!blob.size) throw new Error(tr('没有可导出的内容。', 'Nothing to export.'))
      saveAs(blob, filename)
      done(kind === 'json')
    } catch (e) {
      if (!ac.signal.aborted) {
        if (!(e instanceof DOMException && e.name === 'AbortError')) setError(message(e))
        setProgress(null)
      }
    }
  }
  const disabled = (v: string) =>
    busy || (!plan.total && v !== 'json') || (!text && ['srt', 'vtt', 'txt', 'notes'].includes(v))
  return (
    <Modal title={tr('导出', 'Export')} close={cancel} className="export-panel">
      <div className="export-info">
        <span>{track.title}</span>
        <time>{fmt(plan.total, true)}</time>
      </div>
      {track.partial && (
        <p className="warning export-partial">
          {tr(
            `仅前 ${track.partial.seconds} 秒已转写。导出的媒体将保留未转写的尾段，字幕只含已转写部分。`,
            `Only the first ${track.partial.seconds} seconds are transcribed. Media exports include the untranscribed section. Captions cover only transcribed speech.`,
          )}
        </p>
      )}
      <div className="export-grid">
        {groups.map(([type, Icon, label, desc]) => (
          <button
            key={type}
            aria-pressed={kind === type}
            className={type === 'mp4' ? 'export-tile export-video' : 'export-tile'}
            disabled={disabled(type)}
            onClick={() => {
              setKind(type)
              setError('')
            }}
          >
            <Icon size={19} />
            <span>
              <strong>{label}</strong>
              <small>{desc}</small>
            </span>
            {type === kind && <Check size={15} />}
          </button>
        ))}
      </div>
      {settings ? (
        <div className="xml-settings movie-settings">
          <div>
            <label htmlFor="resolution">{tr('画面尺寸', 'Resolution')}</label>
            <select
              id="resolution"
              value={resolution}
              disabled={busy || resolutions.length < 2}
              onChange={(e) =>
                setResolution(
                  e.target.value === 'source' ? 'source' : (Number(e.target.value) as Resolution),
                )
              }
            >
              {resolutions.map(({ value, width, height }) => (
                <option key={value} value={value} disabled={!!check && !check.codecs.includes(value)}>
                  {width} × {height}
                  {value === 'source' ? tr('（原片）', ' (source)') : ''}
                </option>
              ))}
            </select>
            <span>{Math.round(settings.fps * 100) / 100} fps</span>
          </div>
          <p className="privacy">
            {tr(
              '本地编码 H.264 + AAC，保留剪口淡化。字幕需单独导出。预计 ',
              'H.264 + AAC encoded locally with audio crossfades. Export subtitles separately. Approx. ',
            ) +
              mb.toFixed(1) +
              ' MB'}
          </p>
        </div>
      ) : xml ? (
        <div className="xml-settings">
          <div>
            <label htmlFor="fps">{tr('时间轴帧率', 'Timeline frame rate')}</label>
            <select id="fps" value={fps} disabled={busy} onChange={(e) => setFps(Number(e.target.value))}>
              {rates.map((r) => (
                <option key={r} value={r}>
                  {r} fps
                </option>
              ))}
            </select>
          </div>
          <label htmlFor="path">{tr('原片完整路径（可选）', 'Original file path (optional)')}</label>
          <input
            id="path"
            className="name-field"
            value={path}
            disabled={busy}
            placeholder={'/Users/me/Movies/' + track.name}
            onChange={(e) => setPath(e.target.value)}
          />
          <p className="privacy">
            {tr(
              '剪点对齐到帧。未填写路径时，请在剪辑软件中重新链接原片。仅导出剪点，不含音频淡化。',
              'Cuts snap to frame boundaries. Relink the original in your editor if the path is blank. XML carries cuts only, without rendered audio fades.',
            )}
          </p>
        </div>
      ) : (
        <p className="privacy">
          {audio
            ? tr(
                '按原速导出剪辑版，含交叉淡化。预计 ',
                'Your edit at original speed, with crossfades. Approx. ',
              ) +
              mb.toFixed(1) +
              ' MB'
            : kind === 'json'
              ? tr(
                  '备份含已删文字，请勿当作净稿分享。请保留原片，恢复时需与 JSON 一起导入。密钥不在备份内。',
                  'Backups include deleted text. Do not share as a clean transcript. Keep the original media with this JSON. Keys are excluded.',
                )
              : kind === 'notes'
                ? sample
                  ? tr(
                      '打开按剪辑版对齐的示例章节，无需密钥。',
                      'Open preset chapters timed to this edit. No key needed.',
                    )
                  : tr(
                      '下一步确认后，将使用保留的文稿生成章节。',
                      'Review before sending the remaining text to Gemini.',
                    )
                : tr('按说话人分段，使用剪辑后的时间轴。', 'Uses speaker names and the edited timeline.')}
        </p>
      )}
      {movie && loading && (
        <p className="privacy" role="status">
          {tr('正在检查视频编解码器…', 'Checking video codecs…')}
        </p>
      )}
      {movie && failed && (
        <p className="warning">
          {tr('预检失败，导出时将再次验证编解码器。', 'Preflight failed. Export will check codecs again.')}
        </p>
      )}
      {movie && !loading && advice?.message && !choice && <p className="warning">{advice.message}</p>}
      {tooLarge && (!movie || advice?.best || choice) && (
        <p className="warning" role="alert">
          {tr(
            '预计超过内存下载上限 400 MB。请在桌面 Chrome 独立标签页中直接写盘。',
            'Estimate exceeds the 400 MB download limit. Use a desktop Chrome tab with direct disk saving.',
          )}
          {movie && advice?.best && (
            <button className="link" onClick={() => setResolution(advice.best!.value)}>
              {tr('改用 ', 'Use ')}
              {advice.best.width} × {advice.best.height}
            </button>
          )}
        </p>
      )}
      {kind === 'json' && track.pendingHash && (
        <p className="warning">{tr('请先完成原片校验。', 'Finish file verification first.')}</p>
      )}
      <ErrorNote error={error} />
      {busy && <progress max={1} value={progress} />}
      <div className="actions">
        <button className="btn" onClick={cancel}>
          {tr('取消', 'Cancel')}
        </button>
        <button className="btn primary" disabled={disabled(kind) || !!unavailable} onClick={download}>
          <Download size={17} />
          {busy
            ? Math.round(progress * 100) + '%'
            : kind === 'notes'
              ? tr('查看章节', 'Show notes')
              : tr('导出 ', 'Export ') + kind.toUpperCase()}
        </button>
      </div>
    </Modal>
  )
}
