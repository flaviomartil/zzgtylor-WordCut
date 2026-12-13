import { useState, useEffect, useRef } from 'react'
import {
  Upload,
  Music2,
  Laptop,
  Sparkles,
  Timer,
  FileJson,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  CircleAlert,
  ChevronRight,
  ExternalLink,
  Headphones,
  LoaderCircle,
} from 'lucide-react'
import { type Track, openDocument } from './project'
import { type Token, type History, tokenize } from './edl'
import { tr, language, type Language } from './i18n'
import { type LocalModel, modelMB, isModelCached } from './localModel'
import { recognitionText } from './recognitionText'
import { diskAvailable, movieAdvice, useVideoCheck } from './videoCheck'
import { partialTokens } from './partial'
import { Modal } from './Modal'
import demoWords from './demo.json'
import demoEnglish from './demo-en.json'
export type Project = {
  track: Track
  tokens: Token[]
  history?: History
  draftId?: string
  unsaved?: boolean
  previewRough?: boolean
}
export type DialogName =
  | 'guard'
  | 'import'
  | 'export'
  | 'key'
  | 'correct'
  | 'rename'
  | 'help'
  | 'speaker'
  | 'drafts'
  | 'retakes'
  | 'notes'
  | 'tail'
  | 'continue'
  | 'rough'
const KEY = 'wordcut:gemini-key'
export const readKey = () => {
  try {
    return localStorage.getItem(KEY) || ''
  } catch {
    return ''
  }
}
export function storeKey(value: string) {
  try {
    if (value) localStorage.setItem(KEY, value.trim())
    else localStorage.removeItem(KEY)
  } catch {
    throw new Error(
      tr(
        '无法访问本地存储，请在浏览器中允许此站点保存数据。',
        'Local storage is unavailable. Allow this site to save data in your browser.',
      ),
    )
  }
}
export const message = (e: unknown) =>
  e instanceof SyntaxError
    ? tr('JSON 格式有误，请检查文件内容。', 'Invalid JSON. Please check your file.')
    : e instanceof Error
      ? e.message
      : tr('操作失败，请重试。', 'Something went wrong. Please try again.')
export function ErrorNote({ error }: { error: string }) {
  return error ? (
    <p className="error" role="alert">
      <CircleAlert size={17} />
      {error}
    </p>
  ) : null
}
export function KeyInput({ value, change }: { value: string; change: (v: string) => void }) {
  const [reveal, setReveal] = useState(false)
  return (
    <div>
      <div className="key-label">
        <label htmlFor="key">Google AI Studio API Key</label>
        <a className="link" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
          {tr('获取密钥', 'Get a key')} <ExternalLink size={13} />
        </a>
      </div>
      <div className="key-input">
        <KeyRound size={17} />
        <input
          id="key"
          type={reveal ? 'text' : 'password'}
          value={value}
          onChange={(e) => change(e.target.value)}
          placeholder={tr('粘贴你的 API Key', 'Paste your API key')}
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="button"
          aria-label={reveal ? tr('隐藏密钥', 'Hide API key') : tr('显示密钥', 'Show API key')}
          className="icon"
          onClick={() => setReveal(!reveal)}
        >
          {reveal ? <EyeOff /> : <Eye />}
        </button>
      </div>
    </div>
  )
}
export function KeyDialog({ close, saved }: { close: () => void; saved: () => void }) {
  const [key, setKey] = useState(readKey)
  const [error, setError] = useState('')
  function save(value: string) {
    try {
      storeKey(value)
      saved()
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <Modal title={tr('API 密钥', 'API key')} close={close}>
      <KeyInput value={key} change={setKey} />
      <p className="privacy">
        <LockKeyhole size={16} />
        {tr(
          '密钥保存在此浏览器的 localStorage 中，只在你使用 Google 转写和 AI 功能时发送给 Google。请在可信设备和站点上使用。',
          'Your key stays in this browser’s localStorage and is sent to Google when you use transcription or AI tools. Only save keys on devices and sites you trust.',
        )}
      </p>
      <ErrorNote error={error} />
      <div className="actions">
        {readKey() && (
          <button className="danger" onClick={() => save('')}>
            {tr('清除密钥', 'Remove key')}
          </button>
        )}
        <button className="btn" onClick={close}>
          {tr('取消', 'Cancel')}
        </button>
        <button className="btn primary" disabled={!key.trim()} onClick={() => save(key)}>
          {tr('保存密钥', 'Save key')}
        </button>
      </div>
    </Modal>
  )
}
export function Rename({
  name,
  close,
  save,
  correction = false,
  speaker = false,
  others = [],
}: {
  name: string
  close: () => void
  save: (v: string) => void
  correction?: boolean
  speaker?: boolean
  others?: string[]
}) {
  const [value, setValue] = useState(name)
  const clash = speaker && name !== value.trim() && others.includes(value.trim())
  return (
    <Modal
      title={
        correction
          ? tr('校正文字', 'Correct word')
          : speaker
            ? tr('修改说话人', 'Rename speaker')
            : tr('重命名项目', 'Rename project')
      }
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (value.trim() && !clash) save(value.trim())
        }}
      >
        <input
          className="name-field"
          autoFocus
          aria-label={
            correction
              ? tr('校正后的文字', 'Corrected text')
              : speaker
                ? tr('说话人名称', 'Speaker name')
                : tr('项目名称', 'Project name')
          }
          onFocus={(e) => e.target.select()}
          maxLength={speaker ? 48 : 120}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {correction && (
          <p className="privacy">
            {tr(
              '只更新文稿和字幕，保留原声、画面和时间戳。',
              'Changes the transcript and captions. Audio, video and timing stay the same.',
            )}
          </p>
        )}
        {speaker && (
          <p className="privacy">
            {tr(
              '所有相同说话人的段落、净稿和字幕将同步更新。',
              'This changes all of their paragraphs, captions and transcript exports.',
            )}
          </p>
        )}
        {clash && <ErrorNote error={tr('已有同名说话人，请换个名称。', 'This name is already in use.')} />}
        <div className="actions">
          <button className="btn" type="button" onClick={close}>
            {tr('取消', 'Cancel')}
          </button>
          <button className="btn primary" disabled={!value.trim() || clash}>
            {tr('保存', 'Save')}
          </button>
        </div>
      </form>
    </Modal>
  )
}
export function Help({ close }: { close: () => void }) {
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  const shortcuts = [
    [tr('播放 / 暂停', 'Play / pause'), 'Space'],
    [tr('删除 / 恢复选区', 'Cut / restore'), 'Backspace'],
    [tr('撤销', 'Undo'), mod + ' + Z'],
    [tr('重做', 'Redo'), mod + ' + Shift + Z'],
    [tr('查找文稿', 'Find text'), mod + ' + F'],
    [tr('全选文稿', 'Select all'), mod + ' + A'],
    [tr('扩展选区', 'Extend selection'), 'Shift + ← / →'],
    [tr('后退 / 前进 5 秒', 'Skip 5 seconds'), '← / →'],
    [tr('清除选区', 'Clear selection'), 'Esc'],
  ]
  return (
    <Modal title={tr('操作与快捷键', 'Keyboard shortcuts')} close={close}>
      <p className="lede">
        {tr(
          '点词或时间戳定位。拖选文字和停顿，按退格键剪去或恢复。点说话人姓名可改名。下方波形对应原始音轨。',
          'Click a word or a timestamp to seek. Drag across words and pauses, then press Backspace to cut or restore. Click a speaker to rename them. The waveform follows source time.',
        )}
      </p>
      <div className="shortcuts">
        {shortcuts.map(([t, k]) => (
          <div key={t}>
            {t}
            <kbd>{k}</kbd>
          </div>
        ))}
      </div>
      <div className="help-footer">
        <a className="link" href="./NOTICE.txt" target="_blank" rel="noreferrer">
          {tr('开源许可', 'Licenses')}
        </a>
        <span>WordCut · v0.4.2</span>
      </div>
    </Modal>
  )
}
export async function loadDemo(lang: Language = language(), signal?: AbortSignal): Promise<Project> {
  const name = lang === 'en' ? 'demo-en.mp3' : 'demo.mp3'
  const [{ makeTrack }, res] = await Promise.all([import('./media'), fetch('./' + name, { signal })])
  if (!res.ok) throw new Error(tr('示例音频加载失败。', 'Could not load sample audio.'))
  const track = await makeTrack(new File([await res.blob()], name, { type: 'audio/mpeg' }), true, signal)
  track.demoLang = lang
  track.title = lang === 'en' ? 'City Walks · Two Stops Early' : '城市漫游 · 下班后的两站路'
  return { track, tokens: tokenize(lang === 'en' ? demoEnglish : demoWords, track.duration) }
}
export function saveAs(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const el = document.createElement('a')
  el.href = url
  el.download = name
  document.body.append(el)
  el.click()
  el.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}
export const safeName = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) || 'WordCut'
const isJson = (f: File) => /\.json$/i.test(f.name)
export function ImportDialog({
  close,
  files,
  load,
  hasEdits,
  current,
}: {
  close: () => void
  files: File[]
  load: (p: Project, notice?: string) => void
  hasEdits: boolean
  current?: Track
}) {
  const [media, setMedia] = useState<File | undefined>(files.find((f) => !isJson(f)))
  const [data, setData] = useState<File | undefined>(files.find(isJson))
  const [mode, setMode] = useState<'device' | 'gemini' | 'json'>(data ? 'json' : 'device')
  const [spoken, setSpoken] = useState<'auto' | 'zh' | 'en'>('auto')
  const [model, setModel] = useState<LocalModel>('base')
  const [cached, setCached] = useState<LocalModel>()
  const { check, loading: checking, failed } = useVideoCheck(media)
  const estimate = check
    ? movieAdvice(check.video, check.seconds, diskAvailable(), check.codecs)
    : undefined
  useEffect(() => {
    let active = true
    void isModelCached(model).then((hit) => {
      if (active) setCached(hit ? model : undefined)
    })
    return () => {
      active = false
    }
  }, [model])
  const [rough, setRough] = useState(true)
  const [key, setKey] = useState(readKey)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [over, setOver] = useState(false)
  const ab = useRef<AbortController | null>(null)
  const sound = useRef<HTMLInputElement>(null),
    json = useRef<HTMLInputElement>(null)
  useEffect(() => () => ab.current?.abort(), [])
  function accept(list: File[]) {
    if (ab.current) return
    setError('')
    const audio = list.find((f) => !isJson(f)),
      doc = list.find(isJson)
    if (audio) setMedia(audio)
    if (doc) {
      setData(doc)
      setMode('json')
    }
  }
  function cancel() {
    ab.current?.abort()
    ab.current = null
    setStatus('')
  }
  async function start(demo?: Language, trial = false) {
    if (ab.current) return
    const controller = (ab.current = new AbortController()),
      signal = controller.signal
    let track: Track | undefined
    let used = false
    const progress = (s: string) => {
      if (!signal.aborted) setStatus(s)
    }
    const warnings: string[] = []
    function commit(p: Project) {
      signal.throwIfAborted()
      used = true
      load(p, warnings.join(' '))
    }
    try {
      setError('')
      progress(tr('正在读取媒体…', 'Reading media…'))
      if (demo) {
        const proj = await loadDemo(demo, signal)
        track = proj.track
        commit(proj)
        return
      }
      const { makeTrack, transcriptionAudio } = await import('./media')
      signal.throwIfAborted()
      if (mode === 'json' && data) {
        const doc = JSON.parse(await data.text())
        if (media) track = await makeTrack(media, false, signal, progress)
        else if (current && (doc?.audio?.sha256 === current.hash || Array.isArray(doc))) track = current
        else if (['demo.mp3', 'demo-en.mp3'].includes(doc?.audio?.name))
          track = (await loadDemo(doc.audio.name === 'demo-en.mp3' ? 'en' : 'zh', signal)).track
        if (!track)
          throw new Error(
            tr(
              '请同时选择匹配的原始音频或视频。',
              'Choose the matching source audio or video along with this project.',
            ),
          )
        const opened = openDocument(doc, track)
        commit({
          track: { ...track, title: opened.title, partial: opened.partial },
          tokens: opened.tokens,
          unsaved: true,
        })
      } else if (media && mode === 'device') {
        track = await makeTrack(media, false, signal, progress, undefined, trial)
        const seconds = trial && track.duration > 60 ? 60 : undefined
        const { transcribeLocal } = await import('./localAsr')
        signal.throwIfAborted()
        const raw = await transcribeLocal(track.buffer, {
          signal,
          language: spoken,
          model,
          mediaHash: track.pendingHash ?? track.hash,
          maxSeconds: seconds,
          onProgress: progress,
        })
        const words = await recognitionText(raw, spoken, (message) => warnings.push(message))
        if (seconds) track.partial = { seconds, language: spoken, model }
        const tokens = seconds
          ? partialTokens(words, track.duration, seconds)
          : tokenize(words, track.duration)
        commit({ track, tokens, unsaved: true, previewRough: rough })
      } else if (media && key.trim() && mode === 'gemini') {
        storeKey(key)
        track = await makeTrack(media, false, signal, progress)
        const file = await transcriptionAudio(track, signal, progress)
        signal.throwIfAborted()
        const { transcribe } = await import('./gemini')
        const words = await transcribe(file, key, progress, signal, track.duration, (s) => warnings.push(s))
        commit({ track, tokens: tokenize(words, track.duration), unsaved: true, previewRough: rough })
      }
    } catch (e) {
      if (!signal.aborted) setError([message(e), ...warnings].join(' '))
    } finally {
      if (!used) {
        controller.abort()
        if (track && track !== current) track.buffer.dispose?.()
      }
      if (ab.current === controller) {
        ab.current = null
        setStatus('')
      }
    }
  }
  return (
    <Modal
      className="import-dialog"
      title={tr('导入音频或视频', 'Import media')}
      close={() => {
        cancel()
        close()
      }}
    >
      <div className="tabs">
        {(['device', 'gemini', 'json'] as const).map((option) => (
          <button
            key={option}
            disabled={!!status}
            aria-pressed={mode === option}
            onClick={() => {
              setError('')
              setMode(option)
            }}
          >
            {option === 'device' ? (
              <>
                <Laptop size={15} />
                {tr('本地转写', 'On device')}
              </>
            ) : option === 'gemini' ? (
              'Gemini'
            ) : (
              tr('项目 / JSON', 'Project / JSON')
            )}
          </button>
        ))}
      </div>
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          accept([...e.dataTransfer.files])
        }}
        onDragLeave={() => setOver(false)}
      >
        <button
          className={'drop' + (over ? ' over' : '')}
          disabled={!!status}
          onClick={() => sound.current?.click()}
        >
          {media ? <Music2 size={25} /> : <Upload size={25} />}
          <strong>
            {media ? media.name : tr('拖入文件，或点击选择', 'Drop a file or click to browse')}
          </strong>
          <small>
            {media
              ? (media.size / 1048576).toFixed(2) + ' MB · ' + tr('更换文件', 'Change file')
              : 'MP4 · MOV · MP3 · WAV · M4A · FLAC'}
          </small>
        </button>
        <input
          hidden
          type="file"
          accept="audio/*,video/mp4,video/quicktime,.mp4,.mov,.wav,.m4a,.flac,.mp3,.ogg,.aac,.webm,.opus"
          ref={sound}
          onChange={(e) => {
            accept([...(e.target.files || [])])
            e.target.value = ''
          }}
        />
        <input
          hidden
          type="file"
          accept=".json,application/json"
          ref={json}
          onChange={(e) => {
            accept([...(e.target.files || [])])
            e.target.value = ''
          }}
        />
        {checking && (
          <p className="video-estimate">{tr('正在检查视频导出能力…', 'Checking video export…')}</p>
        )}
        {failed && (
          <p className="video-estimate">
            {tr(
              '暂时无法预估成片大小，导出时将再次检查。',
              'File size estimate unavailable. Export will check again.',
            )}
          </p>
        )}
        {estimate && (
          <p className={'video-estimate' + (estimate.message ? ' caution' : '')}>
            {check &&
              check.seconds > 0 &&
              tr(
                '原时长按默认尺寸导出约 ' + Math.ceil(estimate.rows[0].mb) + ' MB。',
                'At full length, about ' + Math.ceil(estimate.rows[0].mb) + ' MB at default size. ',
              )}
            {estimate.message ||
              (diskAvailable()
                ? tr('大文件可直接保存到磁盘。', 'Large files can save directly to disk.')
                : tr('内存下载上限 400 MB。', '400 MB download limit.'))}
          </p>
        )}
        {mode === 'device' ? (
          <>
            <div className="local-engine">
              <div>
                <label>
                  {tr('模型', 'Model')}
                  <select
                    value={model}
                    aria-label={tr('本地模型', 'Local model')}
                    disabled={!!status}
                    onChange={(e) => setModel(e.target.value as LocalModel)}
                  >
                    <option value="tiny">{tr('Tiny · 快速', 'Tiny · Fast')}</option>
                    <option value="base">{tr('Base · 精细', 'Base · Detailed')}</option>
                  </select>
                </label>
                <span>{cached === model ? tr('已缓存', 'Cached') : tr('免密钥', 'No key')}</span>
              </div>
              <label>
                {tr('录音语言', 'Speech')}
                <select
                  disabled={!!status}
                  value={spoken}
                  onChange={(e) => setSpoken(e.target.value as typeof spoken)}
                >
                  <option value="auto">{tr('自动识别', 'Auto-detect')}</option>
                  <option value="zh">{tr('中文 · 简体', 'Chinese · Simplified')}</option>
                  <option value="en">{tr('英语', 'English')}</option>
                </select>
              </label>
            </div>
            <p className="privacy">
              <LockKeyhole size={16} />
              <span>
                {tr('素材不上传。', 'Media stays local. ')}
                {cached === model
                  ? tr('Whisper 已缓存。', 'Whisper is cached. ')
                  : tr(
                      `首次加载 Whisper 约 ${modelMB(model)} MB，将尽量缓存。`,
                      `Whisper downloads about ${modelMB(model)} MB on first use and caches when possible. `,
                    )}
                {model === 'base' &&
                  tr(
                    'Base 优先保证准确度，速度较慢。请复核人名和专业词。',
                    'Base favors accuracy over speed. Check names and technical terms. ',
                  )}
                {tr('逐词时间为估计值。', 'Word timings are approximate.')}
              </span>
            </p>
          </>
        ) : mode === 'json' ? (
          <>
            <button className="choose" disabled={!!status} onClick={() => json.current?.click()}>
              <FileJson size={19} />
              {data ? data.name : tr('选择 EDL 项目或逐词 JSON 文件', 'Choose an EDL or timestamped JSON')}
              <ChevronRight size={16} />
            </button>
            <p className="privacy">
              {tr(
                '只在本机读取。选择原始媒体和对应的 JSON，或直接用当前录音。支持按词排列的数组，每项包含 text、start、end，时间单位为秒。',
                'Everything stays local. Choose the original media and its JSON, or use the current recording. Word arrays with text, start and end in seconds are supported.',
              )}
            </p>
          </>
        ) : (
          <>
            <KeyInput value={key} change={setKey} />
            <p className="privacy">
              <LockKeyhole size={16} />
              {tr(
                '密钥保存在此浏览器。确认转写后，音轨直传 Google，视频画面留在本地。可能计费，免费层数据可能用于改进产品。结束后会请求删除远端文件。',
                'Your key stays in this browser. Transcription sends the audio track to Google. Video frames stay local. Charges may apply and free-tier data may be used to improve products. WordCut requests file deletion afterwards.',
              )}
            </p>
          </>
        )}
      </div>
      {mode !== 'json' && (
        <label className="auto-rough">
          <input
            type="checkbox"
            checked={rough}
            disabled={!!status}
            onChange={(e) => setRough(e.target.checked)}
          />
          {tr('转写后预览智能粗剪', 'Preview rough cut after transcription')}
          <Sparkles size={15} />
        </label>
      )}
      <p className="local-save">
        {tr(
          '原文件与剪辑记录会自动保存到浏览器草稿箱。',
          'This browser saves your original file and edits in Drafts.',
        )}
        {mode === 'device' &&
          tr(
            ' 长转写中断后，用相同模型和语言重新导入原片可接续。',
            ' Reimport the same file with matching language and model to resume a long job.',
          )}
      </p>
      {hasEdits && (
        <p className="warning">
          {tr(
            '当前剪辑尚未保存，打开新项目之前请先导出 JSON。',
            'Unsaved edits may be lost. Export your current project as JSON before switching.',
          )}
        </p>
      )}
      <ErrorNote error={error} />
      {status ? (
        <div className="actions progress" role="status">
          <LoaderCircle className="spin" size={19} />
          {status}
          <button className="btn" onClick={cancel}>
            {tr('取消', 'Cancel')}
          </button>
        </div>
      ) : (
        <div className="actions import-actions">
          <div className="demo-links">
            <Headphones size={16} />
            <button className="link" onClick={() => start('zh')}>
              {tr('中文示例', '中文')}
            </button>
            <button className="link" onClick={() => start('en')}>
              {tr('英文示例', 'EN demo')}
            </button>
          </div>
          {mode === 'device' && (
            <button
              className="btn"
              disabled={!media}
              onClick={() => start(undefined, true)}
              title={tr(
                '只转写前 60 秒，可以稍后继续。短素材会完整转写。',
                'Transcribe the first minute and continue later. Shorter files are transcribed in full.',
              )}
            >
              <Timer size={15} />
              {tr('试剪前 60 秒', 'Try 60 s')}
            </button>
          )}
          <button
            className="btn primary"
            disabled={mode === 'json' ? !data : !media || (mode === 'gemini' && !key.trim())}
            onClick={() => start()}
          >
            {mode === 'json'
              ? tr('打开项目', 'Open project')
              : mode === 'device'
                ? tr('本地转写', 'Transcribe locally')
                : tr('上传并转写', 'Upload & transcribe')}
          </button>
        </div>
      )}
    </Modal>
  )
}
