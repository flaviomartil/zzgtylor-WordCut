import { useEffect, useMemo, useReducer, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  KeyRound,
  Upload,
  Download,
  Pencil,
  X,
  LoaderCircle,
  FolderClock,
  HardDrive,
  CircleAlert,
  LockKeyhole,
  Globe2,
} from 'lucide-react'
import { Transcript, bounds, span, type Sel } from './Transcript'
import { Timeline } from './Timeline'
import { Tools } from './Tools'
import { RoughDialog, type RoughOptions } from './RoughDialog'

import { ContinueDialog } from './ContinueDialog'
import { localRetakes } from './rough'
import { defaultFillers, initial, edit, buildPlan, lastBefore, transcript, fmt } from './edl'
import {
  KeyDialog,
  Help,
  Rename,
  ImportDialog,
  readKey,
  loadDemo,
  type Project,
  type DialogName,
} from './Dialogs'
import { usePlayer } from './player'
import './style.css'
import './v2.css'
import './rough.css'
import './onDevice.css'
import { tr, language, setLanguage, type Language } from './i18n'
import { ExportDialog } from './ExportDialog'
import { Modal } from './Modal'
import { AiDialog } from './AiDialog'
import { demoTools } from './demoTools'
import type { Suggestion } from './ai'
import { DraftDialog } from './DraftDialog'
import { latestDraft } from './drafts'
import { useDrafts } from './useDrafts'
import type { Track } from './project'
setLanguage(language(), false)

function Logo() {
  return (
    <div className="logo">
      <img src="./brand.svg" width={34} height={34} alt="" />
      WordCut
    </div>
  )
}
function Editor({
  project,
  load,
  notice,
}: {
  project: Project
  load: (p: Project, s?: string) => void
  notice: string
}) {
  const [track, setTrack] = useState(project.track)
  const [history, dispatch] = useReducer(edit, project, (p) => p.history ?? initial(p.tokens))
  const [locale, setLocale] = useState(language)
  const [speaker, setSpeaker] = useState('')
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [roughOptions, setRoughOptions] = useState<RoughOptions | undefined>(() =>
    project.previewRough ? { threshold: 0.8, keep: 0.3, fillers: [...defaultFillers] } : undefined,
  )
  function startRough(options: RoughOptions) {
    setHighlights(null)
    setToast('')
    setRoughOptions(options)
    open('rough')
  }
  const [notes, setNotes] = useState<string | null>(null)
  const [jump, setJump] = useState<{ idx: number } | null>(null)
  const { tokens } = history
  const [sel, setSel] = useState<Sel | null>(null)
  const [show, setShow] = useState(true)
  const [original, setOriginal] = useState(false)
  const [mobileTools, setMobileTools] = useState(false)
  const [toast, setToast] = useState(notice)
  const tail = tokens.at(-1)?.protected ? tokens.at(-1) : undefined
  const [modal, setModal] = useState<DialogName | null>(
    tail && !track.partial ? 'tail' : project.previewRough ? 'rough' : null,
  )
  const [drop, setDrop] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [dirty, setDirty] = useState(!!project.unsaved)
  const drafts = useDrafts(track, history, project.draftId, dirty)
  const pending = (dirty || !track.demo) && drafts.status !== 'saved'
  const [highlights, setHighlights] = useState<Set<number> | null>(null)
  const [hasKey, setHasKey] = useState(() => !!readKey())
  const timer = useRef<number | undefined>(undefined)
  function notify(s: string) {
    window.clearTimeout(timer.current)
    setToast(s)
    timer.current = window.setTimeout(() => setToast(''), s.length > 30 ? 7500 : 2600)
  }
  useEffect(() => {
    if (notice) notify(notice)
    return () => clearTimeout(timer.current)
  }, [])
  useEffect(() => {
    if (!pending) return
    const prevent = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [pending])
  const edited = useMemo(() => buildPlan(tokens, track.duration), [tokens, track.duration])
  const preset = useMemo(
    () => demoTools(track, tokens, edited, hasKey),
    [track, tokens, edited, hasKey, locale],
  )
  const uncut = useMemo(
    () => buildPlan(project.tokens, track.duration, true),
    [project.tokens, track.duration],
  )
  const p = usePlayer(track.buffer, original ? uncut : edited, notify)
  const current = Math.max(
    0,
    lastBefore(tokens, (t) => t.start <= p.source),
  )
  const [a, b] = sel ? bounds(sel) : [-1, -1]
  const [loadingDemo, setLoadingDemo] = useState(false)
  async function switchLanguage(next: Language) {
    if (loadingDemo) return
    setLanguage(next)
    setLocale(next)
    setToast('')
    if (track.demo && drafts.status === 'idle' && !dirty && track.demoLang !== next) {
      setLoadingDemo(true)
      p.pause()
      try {
        load(await loadDemo(next))
      } catch {
        notify(tr('切换示例失败，请重新载入。', 'Unable to load sample. Try again.'))
      } finally {
        setLoadingDemo(false)
      }
    }
  }
  useEffect(() => {
    setNotes(null)
  }, [tokens, locale, hasKey])
  function presentSuggestions(list: Suggestion[], sample = false) {
    setSuggestions(list)
    if (list.length) {
      review(list[0], 'jump')
      notify(
        sample
          ? tr('示例标记已显示，采纳后才会剪掉。', 'Demo suggestion · Accept to cut.')
          : tr(
              '找到 ' + list.length + ' 处建议，点击虚线文字可查看',
              list.length +
                (list.length === 1 ? ' suggestion.' : ' suggestions.') +
                ' Select an underlined phrase to review.',
            ),
      )
    } else {
      setSel(null)
      notify(
        sample
          ? tr('示例标记的内容已剪去。', 'The marked demo passage is already cut.')
          : tr('未找到明显的重录片段', 'No clear retakes found.'),
      )
    }
  }
  function open(dialog: DialogName) {
    p.pause()
    setMobileTools(false)
    if (dialog === 'retakes' && preset) {
      presentSuggestions(preset.suggestions, true)
      return
    }
    if (dialog === 'retakes' && !readKey()) {
      presentSuggestions(localRetakes(tokens))
      return
    }
    setModal(dialog)
  }
  function close() {
    setModal(null)
    setFiles([])
    setHasKey(!!readKey())
  }
  function shorten(indices: number[], keep: number) {
    setHighlights(null)
    p.pause()
    setSel(null)
    setDirty(true)
    dispatch({ type: 'shorten', indices, keep })
    notify(
      keep
        ? tr(
            '已缩短 ' + indices.length + ' 处停顿，保留 ' + keep + ' 秒',
            'Shortened ' + indices.length + ' gaps to ' + keep + ' s',
          )
        : tr('已恢复原始停顿', 'Original gaps restored'),
    )
  }
  function review(s: Suggestion, action: 'jump' | 'apply' | 'dismiss') {
    if (action === 'jump') {
      p.pause()
      p.seek(tokens[s.start].start)
      setJump({ idx: s.start })
      setSel({ anchor: s.start, edge: s.end })
      return
    }
    if (action === 'dismiss') setSel(null)
    if (action === 'apply')
      change(span(s.start, s.end).filter((i) => !tokens[i].deleted && !tokens[i].protected))
    setSuggestions((prev) => prev.filter((v) => v !== s))
  }
  function change(indices: number[], batch = false) {
    indices = indices.filter((i) => !tokens[i].protected)
    if (!indices.length) {
      if (track.partial)
        notify(tr('尾段已锁定，请先继续转写。', 'Continue transcription to edit the protected tail.'))
      else if (tail) open('tail')
      return
    }
    const ids = new Set(indices)
    setSuggestions((prev) => prev.filter((s) => !span(s.start, s.end).some((i) => ids.has(i))))
    p.pause()
    dispatch({ type: 'toggle', indices })
    setSel(null)
    setDirty(true)
    if (batch)
      notify(
        tr(
          '已剪去 ' + indices.length + ' 处，可随时撤销',
          indices.length + ' cuts applied. Undo at any time.',
        ),
      )
  }
  const apply = () => {
    if (sel) change(span(a, b).filter((i) => show || !tokens[i].deleted))
  }
  function travel(type: 'undo' | 'redo') {
    if (!history[type].length) return
    p.pause()
    setHighlights(null)
    setSel(null)
    setDirty(true)
    dispatch({ type })
    setSuggestions([])
    notify(type === 'undo' ? tr('已撤销', 'Undone') : tr('已重做', 'Redone'))
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (modal || e.isComposing) return
      const el = e.target as HTMLElement
      if (e.key === 'Escape') {
        setMobileTools(false)
        setHighlights(null)
        setSel(null)
        setToast('')
        return
      }
      if (el instanceof HTMLInputElement && el.type !== 'range') return
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (mod && k === 's') {
        e.preventDefault()
        open('export')
      } else if (mod && k === 'z') {
        e.preventDefault()
        travel(e.shiftKey ? 'redo' : 'undo')
      } else if (mod && k === 'y') {
        e.preventDefault()
        travel('redo')
      } else if (mod && k === 'a') {
        e.preventDefault()
        setSel({ anchor: 0, edge: tokens.length - 1 })
      } else if (mod && k === 'c' && sel) {
        const s = transcript(tokens.slice(a, b + 1).map((t) => ({ ...t, deleted: false })))
        if (s && navigator.clipboard) {
          e.preventDefault()
          void navigator.clipboard
            .writeText(s)
            .then(() => notify(tr('选区文字已复制', 'Selection copied')))
            .catch(() => notify(tr('浏览器未允许访问剪贴板', 'Clipboard permission denied')))
        }
      } else if (e.code === 'Space' && !mod) {
        e.preventDefault()
        if (!e.repeat) {
          setSel(null)
          p.toggle()
        }
      } else if (k === 'backspace' || k === 'delete') {
        e.preventDefault()
        if (sel) apply()
        else if (!e.repeat)
          notify(tr('先在文稿中划选要剪掉的文字或停顿', 'Select words or a pause to cut first.'))
      } else if ((k === 'arrowleft' || k === 'arrowright') && !(el instanceof HTMLInputElement)) {
        e.preventDefault()
        const dir = k === 'arrowleft' ? -1 : 1
        if (e.shiftKey) {
          p.pause()
          const edge = Math.max(0, Math.min(tokens.length - 1, (sel?.edge ?? current) + dir))
          setSel({ anchor: sel?.anchor ?? current, edge })
        } else {
          setSel(null)
          p.jump(5 * dir)
        }
      } else if (k === '?' && !mod) {
        open('help')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    if (modal) return
    const over = (e: DragEvent) => {
      e.preventDefault()
      if (e.dataTransfer?.types.includes('Files')) setDrop(true)
    }
    const handle = (e: DragEvent) => {
      e.preventDefault()
      setDrop(false)
      if (e.dataTransfer?.files.length) {
        setFiles([...e.dataTransfer.files])
        open('import')
      }
    }
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDrop(false)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', handle)
    window.addEventListener('dragleave', leave)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', handle)
      window.removeEventListener('dragleave', leave)
    }
  })
  const preview = {
    ...p,
    toggle: () => {
      setSel(null)
      p.toggle()
    },
    seek: (x: number) => {
      setSel(null)
      p.seek(x)
    },
    jump: (d: number) => {
      setSel(null)
      p.jump(d)
    },
  }
  const statusText =
    drafts.status === 'saving'
      ? tr('正在保存', 'Saving…')
      : drafts.status === 'saved'
        ? tr('已保存', 'Saved')
        : drafts.status === 'error'
          ? tr('保存失败', 'Save failed')
          : tr('草稿箱', 'Drafts')
  return (
    <div className="studio" data-locale={locale}>
      <header>
        <div className="identity">
          <Logo />
          <i className="sep" />
          <button
            className="project-title"
            aria-label={tr('重命名项目', 'Rename project')}
            title={track.title + tr(' · 点击重命名', ' · Click to rename')}
            onClick={() => open('rename')}
          >
            <span>{track.title}</span>
            <Pencil size={14} />
          </button>
          {track.demo && (
            <span className="example" title={tr('双人合成语音示例', 'Synthetic dialogue sample')}>
              {tr('示例', 'Demo')}
            </span>
          )}
        </div>
        <nav>
          <button
            className="lang"
            aria-label={tr('切换至英语', 'Switch to Chinese')}
            disabled={loadingDemo}
            onClick={() => switchLanguage(locale === 'en' ? 'zh' : 'en')}
          >
            <Globe2 size={16} />
            <span className={locale === 'en' ? 'chosen' : ''}>EN</span>
            <i>/</i>
            <span className={locale === 'zh' ? 'chosen' : ''}>中文</span>
          </button>
          <button
            className={'text-btn draft-btn ' + drafts.status}
            aria-label={tr('草稿箱', 'Drafts')}
            title={drafts.error || tr('打开本机草稿箱', 'Open local drafts')}
            onClick={() => open('drafts')}
          >
            {drafts.status === 'error' ? (
              <CircleAlert size={17} />
            ) : drafts.status === 'saved' ? (
              <HardDrive size={17} />
            ) : drafts.status === 'saving' ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <FolderClock size={17} />
            )}
            <span>{statusText}</span>
          </button>
          <button
            className={'text-btn key-btn' + (hasKey ? ' configured' : '')}
            aria-label={tr('API 密钥', 'API key')}
            onClick={() => open('key')}
          >
            <KeyRound size={17} />
            <span>{tr('API 密钥', 'API key')}</span>
          </button>
          <i className="sep" />
          <button className="btn" aria-label={tr('导入', 'Import')} onClick={() => open('import')}>
            <Upload size={17} />
            <span>{track.demo ? tr('导入 · 免密钥', 'Import · No key') : tr('导入', 'Import')}</span>
          </button>
          <button className="btn primary" onClick={() => open('export')}>
            <Download size={17} />
            {tr('导出', 'Export')}
          </button>
        </nav>
      </header>
      {drafts.error && (
        <div className="warning-bar" role="alert">
          <CircleAlert size={16} />
          {drafts.error}
          <button onClick={() => open('export')}>{tr('导出备份', 'Export backup')}</button>
        </div>
      )}
      {track.partial ? (
        <div className="warning-bar preview-banner">
          <LockKeyhole size={16} />
          <span>
            {tr(
              '试剪前 ' + track.partial.seconds + ' 秒 · 其余内容已锁定保留',
              'First ' + track.partial.seconds + ' s preview · Remaining media protected',
            )}
          </span>
          <button onClick={() => open('continue')}>{tr('继续转写', 'Continue transcription')}</button>
        </div>
      ) : (
        tail && (
          <div className="warning-bar">
            <LockKeyhole size={16} />
            {tr(
              '末尾 ' + fmt(tail.end - tail.start) + ' 未转写，已锁定保护',
              'Last ' + fmt(tail.end - tail.start) + ' is untranscribed and protected',
            )}
            <button
              onClick={() => {
                setSel(null)
                p.seek(tail.start)
                setJump({ idx: tokens.length - 1 })
              }}
            >
              {tr('定位试听', 'Go to tail')}
            </button>
          </div>
        )
      )}
      <div className="workspace">
        <Transcript
          locale={locale}
          rename={(name) => {
            setSpeaker(name)
            open('speaker')
          }}
          jump={jump}
          suggestions={suggestions}
          review={review}
          resetGap={(i) => shorten([i], 0)}
          preview={highlights}
          {...{ history, current, sel, setSel, apply, travel, show, setShow }}
          demo={track.demo}
          playing={p.playing}
          seek={p.seek}
          pause={p.pause}
          openTools={() => setMobileTools(true)}
          openHelp={() => open('help')}
        />
        <Tools
          rough={startRough}
          localRetakes={!hasKey && !preset}
          shorten={shorten}
          ai={open}
          sample={!!preset}
          suggestions={suggestions}
          review={review}
          preview={setHighlights}
          tokens={tokens}
          duration={track.duration}
          edited={edited}
          clear={(indices) => change(indices, true)}
          opened={mobileTools}
          close={() => {
            setHighlights(null)
            setMobileTools(false)
          }}
        />
      </div>
      <Timeline
        buffer={track.buffer}
        p={preview}
        edited={edited}
        original={original}
        swap={() => {
          setOriginal(!original)
          p.changePlan(original ? edited : uncut)
        }}
        selection={sel ? { start: tokens[a].start, end: tokens[b].end } : undefined}
      />
      {toast && (
        <div className="toast" role="status">
          {toast}
          <button aria-label={tr('关闭提示', 'Dismiss notification')} onClick={() => setToast('')}>
            <X size={15} />
          </button>
        </div>
      )}
      {drop && (
        <div className="drag-mask">
          <Upload size={42} />
          {tr('松开鼠标，导入音频、视频或项目文件', 'Drop media or a project file here')}
        </div>
      )}
      {modal === 'continue' && track.partial && (
        <ContinueDialog
          history={history}
          track={track}
          close={close}
          finish={(next) => {
            setTrack({ ...track, partial: undefined })
            dispatch({ type: 'complete', history: next })
            setDirty(true)
            setSel(null)
            setJump(null)
            setHighlights(null)
            setSuggestions([])
            if (next.tokens.at(-1)?.protected) setModal('tail')
            else {
              close()
              notify(tr('全文转写完成，已保留试剪记录', 'Full transcript ready. Your edits are preserved.'))
            }
          }}
        />
      )}
      {modal === 'tail' && tail && (
        <Modal title={tr('转写可能提前结束', 'Transcription may be incomplete')} close={close}>
          <p className="ai-info">
            {tr(
              '最后一个词在 ' +
                fmt(tail.start) +
                ' 结束。剩余 ' +
                fmt(tail.end - tail.start) +
                ' 可能仍含录音，已保留并锁定，不会被批量缩短或删除。请试听或重新转写这部分。',
              'The last word ends at ' +
                fmt(tail.start) +
                '. The remaining ' +
                fmt(tail.end - tail.start) +
                ' may contain speech. This section is locked against cuts and gap shortening. Listen to it or transcribe it separately.',
            )}
          </p>
          <div className="actions">
            <button className="btn" onClick={close}>
              {tr('知道了', 'Got it')}
            </button>
            <button
              className="btn primary"
              onClick={() => {
                close()
                p.seek(tail.start)
                setJump({ idx: tokens.length - 1 })
              }}
            >
              {tr('定位尾段', 'Go to tail')}
            </button>
          </div>
        </Modal>
      )}
      {modal === 'rough' && roughOptions && (
        <RoughDialog
          options={roughOptions}
          current={edited}
          history={history}
          track={track}
          demo={!!preset}
          initialSuggestions={preset?.suggestions ?? suggestions}
          close={close}
          apply={(action, count) => {
            p.pause()
            setSel(null)
            setOriginal(false)
            setSuggestions([])
            setDirty(true)
            dispatch(action)
            close()
            notify(tr(`已应用 ${count} 处粗剪，可一次撤销`, `Applied ${count} changes. Undo in one step.`))
          }}
        />
      )}
      {modal === 'drafts' && <DraftDialog currentId={drafts.id} close={close} load={load} />}
      {(modal === 'retakes' || modal === 'notes') && (
        <AiDialog
          mode={modal}
          close={close}
          title={track.title}
          plan={edited}
          tokens={tokens}
          sample={!!preset}
          cached={notes ?? preset?.notes ?? null}
          onNotes={setNotes}
          accept={(list) => {
            close()
            presentSuggestions(list)
          }}
        />
      )}
      {modal === 'speaker' && (
        <Rename
          name={speaker}
          speaker
          others={[...new Set(tokens.map((t) => t.speaker))]}
          close={close}
          save={(to) => {
            if (to !== speaker) {
              dispatch({ type: 'rename', from: speaker, to })
              setDirty(true)
            }
            close()
          }}
        />
      )}
      {modal === 'key' && (
        <KeyDialog
          close={close}
          saved={() => {
            close()
            notify(
              readKey()
                ? tr('密钥已保存到本机', 'API key saved locally')
                : tr('已清除本机密钥', 'Local API key removed'),
            )
          }}
        />
      )}
      {modal === 'help' && <Help close={close} />}
      {modal === 'rename' && (
        <Rename
          name={track.title}
          close={close}
          save={(title) => {
            setTrack({ ...track, title })
            setDirty(true)
            close()
          }}
        />
      )}
      {modal === 'import' && (
        <ImportDialog close={close} files={files} load={load} hasEdits={pending} current={track} />
      )}
      {modal === 'export' && (
        <ExportDialog
          track={track}
          tokens={tokens}
          plan={edited}
          sample={!!preset}
          openNotes={() => open('notes')}
          close={close}
          done={(saved) => {
            if (saved) setDirty(false)
            close()
            notify(tr('已生成导出文件', 'Export ready'))
          }}
        />
      )}
    </div>
  )
}
function App() {
  const latest = useRef<Track | undefined>(undefined)
  const [project, setProject] = useState<Project | null>(null)
  const [error, setError] = useState(false)
  const [version, setVersion] = useState(0)
  const [notice, setNotice] = useState('')
  function load(project: Project, toast = '') {
    if (latest.current && latest.current.buffer !== project.track.buffer) latest.current.buffer.dispose?.()
    latest.current = project.track
    setVersion((v) => v + 1)
    setNotice(toast)
    setProject(project)
  }
  useEffect(() => {
    void (async () => {
      let warning = ''
      try {
        const draft = await latestDraft()
        if (draft) {
          load(draft)
          return
        }
      } catch (e) {
        warning =
          e instanceof Error ? e.message : tr('无法恢复上次草稿。', 'Could not reopen the last draft.')
      }
      try {
        load(await loadDemo(), warning)
      } catch {
        setError(true)
      }
    })()
  }, [])
  if (!project)
    return (
      <div className="loading">
        <Logo />
        {error ? (
          <>
            <p>
              {tr(
                '示例音频加载失败，可以直接导入自己的录音。',
                'Could not load the demo. You can import your own media.',
              )}
            </p>
            <ImportDialog close={() => location.reload()} load={load} hasEdits={false} files={[]} />
          </>
        ) : (
          <LoaderCircle className="spin" />
        )}
      </div>
    )
  return <Editor key={version} project={project} load={load} notice={notice} />
}
createRoot(document.getElementById('root')!).render(<App />)
