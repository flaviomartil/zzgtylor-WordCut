import { useRef, useState, useMemo } from 'react'
import {
  AudioLines,
  Music,
  FileJson,
  FileText,
  Captions,
  Clapperboard,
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

type FilePicker = (options: {
  suggestedName: string
  types: { description: string; accept: Record<string, string[]> }[]
}) => Promise<{ createWritable: () => Promise<WritableStream<Uint8Array>> }>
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
}: {
  track: Track
  tokens: Token[]
  plan: Plan
  close: () => void
  done: (p: boolean) => void
  sample: boolean
  openNotes: () => void
}) {
  const [kind, setKind] = useState(plan.total ? (track.video ? 'fcpxml' : 'wav') : 'json')
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [fps, setFps] = useState(nearest(track.video?.fps))
  const [path, setPath] = useState('')
  const ref = useRef<AbortController | null>(null)
  const busy = progress !== null
  const xml = kind === 'fcpxml' || kind === 'xml'
  const audio = kind === 'wav' || kind === 'mp3'
  const text = useMemo(() => transcript(tokens), [tokens])
  const mb =
    kind === 'wav'
      ? (plan.total * track.buffer.sampleRate * track.buffer.numberOfChannels * 2) / 1e6
      : plan.total * 0.016
  const groups = [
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
    if (kind === 'notes') {
      openNotes()
      return
    }
    const ac = (ref.current = new AbortController())
    const filename = safeName(track.title) + (kind === 'json' ? '.wordcut.json' : '.' + kind)
    setError('')
    setProgress(0)
    try {
      let blob: Blob
      if (audio) {
        const picker = (window as Window & { showSaveFilePicker?: FilePicker }).showSaveFilePicker
        const streamLarge = mb > 96 && window.self === window.top && picker
        if (mb > 400 && !streamLarge)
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
                  accept: { [kind === 'wav' ? 'audio/wav' : 'audio/mpeg']: ['.' + kind] },
                },
              ],
            })
          : null
        const encode =
          kind === 'wav' ? (await import('./wav')).encodeWav : (await import('./mp3')).encodeMp3
        ac.signal.throwIfAborted()
        const fileStream = await handle?.createWritable()
        blob = await encode(track.buffer, plan.clips, setProgress, ac.signal, fileStream)
        ac.signal.throwIfAborted()
        if (fileStream) {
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
      <div className="export-grid">
        {groups.map(([type, Icon, label, desc]) => (
          <button
            key={type}
            aria-pressed={kind === type}
            className="export-tile"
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
      {xml ? (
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
                  '包含已删文字和剪辑决策，不含原文件与密钥。下次请配合原文件导入。',
                  'Includes deleted text and edits. Keep the original media for reopening. API keys are excluded.',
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
      <ErrorNote error={error} />
      {busy && <progress max={1} value={progress} />}
      <div className="actions">
        <button className="btn" onClick={cancel}>
          {tr('取消', 'Cancel')}
        </button>
        <button className="btn primary" disabled={disabled(kind)} onClick={download}>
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
