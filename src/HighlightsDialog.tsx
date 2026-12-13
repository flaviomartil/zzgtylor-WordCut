import { useMemo, useState, useRef, useEffect } from 'react'
import { Sparkles, Headphones, Square, LocateFixed, Download } from 'lucide-react'
import { Modal } from './Modal'
import { ErrorNote, message, readKey, KeyInput } from './Dialogs'
import { ExportDialog } from './ExportDialog'
import { buildPlan, fmt, type Arrangement, type Plan } from './edl'
import type { Track } from './project'
import { tr } from './i18n'
import { usePlayer } from './player'
import { previewPlan } from './repair'
import { renderTrack, validateArrangement } from './sequence'
import { recommend, extractHighlights, type Highlight } from './highlights'

export function HighlightsDialog({
  doc,
  track,
  assets,
  plan,
  close,
  select,
  apply,
  done,
}: {
  doc: Arrangement
  track: Track
  assets: Track[]
  plan: Plan
  close: () => void
  select: (clip: Highlight) => void
  apply: (doc: Arrangement) => void
  done: () => void
}) {
  const [duration, changeDuration] = useState(30)
  const local = useMemo(() => recommend(doc.tokens, plan, duration), [doc, plan, duration])
  const [ranked, setRanked] = useState<Highlight[] | null>(null)
  const [chosen, setChosen] = useState(new Set<number>())
  const [error, setError] = useState('')
  const [key, setKey] = useState(readKey)
  const [status, setStatus] = useState('')
  const [listening, setListening] = useState(-1)
  const [extract, setExtract] = useState<{ track: Track; doc: Arrangement } | null>(null)
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])
  const p = usePlayer(track.buffer, plan, setError)
  const list = ranked ?? local
  const selected = list.filter((c) => chosen.has(c.first))
  const locked = doc.tokens.some((t) => t.protected)
  function reset() {
    p.pause()
    setError('')
    setRanked(null)
    setChosen(new Set())
  }
  async function rerank() {
    if (!key.trim() || running.current) return
    const ctrl = (running.current = new AbortController())
    reset()
    setStatus(tr('正在准备候选片段…', 'Preparing candidates…'))
    try {
      const { chooseHighlights } = await import('./ai')
      const picks = await chooseHighlights(local, key.trim(), ctrl.signal, (text) => {
        if (!ctrl.signal.aborted) setStatus(text)
      })
      ctrl.signal.throwIfAborted()
      if (!picks.length)
        throw new Error(
          tr(
            'Gemini 没有选出匹配的片段，仍显示本地推荐。',
            'Gemini returned no matching clips. Local results are still available.',
          ),
        )
      setRanked(picks)
    } catch (e) {
      if (!ctrl.signal.aborted) setError(message(e))
    } finally {
      running.current = null
      if (!ctrl.signal.aborted) setStatus('')
    }
  }
  function listen(clip: Highlight) {
    if (listening === clip.first && p.playing) {
      p.pause()
      return
    }
    setListening(clip.first)
    const preview = previewPlan(plan, clip.start, clip.end)
    p.play(preview.clips[0].start, 1, preview)
  }
  function useClips(download: boolean) {
    p.pause()
    try {
      const clip = extractHighlights(doc, selected)
      validateArrangement(
        clip,
        assets.map((a) => a.duration),
      )
      if (download) {
        const source = renderTrack(assets, clip.sequence)
        setExtract({
          doc: clip,
          track: { ...source, title: track.title + tr(' · 精彩片段', ' · Highlights') },
        })
      } else apply(clip)
    } catch (e) {
      setError(message(e))
    }
  }
  if (extract)
    return (
      <ExportDialog
        track={extract.track}
        tokens={extract.doc.tokens}
        plan={buildPlan(extract.doc.tokens, extract.track.duration)}
        sample={false}
        close={() => setExtract(null)}
        done={done}
      />
    )
  return (
    <Modal
      title={tr('提取精彩片段', 'Find highlights')}
      close={close}
      className="studio-panel highlights-dialog"
    >
      <div className="studio-row">
        <strong className="rank-label">
          <Sparkles size={16} />
          {ranked ? tr('Gemini 复选', 'Gemini picks') : tr('本地推荐 · 无需密钥', 'Local picks · No key')}
        </strong>
        <label className="studio-field">
          {tr('目标时长', 'Target length')}
          <select
            value={duration}
            disabled={!!status}
            onChange={(e) => {
              reset()
              changeDuration(Number(e.target.value))
            }}
          >
            {[10, 15, 30, 60].map((n) => (
              <option key={n} value={n}>
                ≈ {n} s
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="studio-hint">
        {tr(
          '按剪后文稿提取，尽量保留完整语句。可选多段按原顺序导出，当前工程不变。',
          'Suggestions follow the edited script and sentence boundaries. Export one or more in source order without changing this project.',
        )}
      </p>
      {list.length ? (
        <ol className="highlight-list">
          {list.map((item, idx) => {
            const active = listening === item.first && p.playing
            return (
              <li key={item.first} className={chosen.has(item.first) ? 'chosen' : ''}>
                <label>
                  <input
                    type="checkbox"
                    disabled={!!status}
                    checked={chosen.has(item.first)}
                    onChange={() =>
                      setChosen((old) => {
                        const next = new Set(old)
                        if (next.has(item.first)) next.delete(item.first)
                        else next.add(item.first)
                        return next
                      })
                    }
                  />
                  <span>
                    <b>
                      {idx + 1} · {fmt(item.start, true)} – {fmt(item.end, true)}{' '}
                      <small>{(item.end - item.start).toFixed(1)} s</small>
                    </b>
                    <span className="highlight-text">{item.text}</span>
                  </span>
                </label>
                <div className="highlight-foot">
                  <small>{item.reason}</small>
                  <button aria-pressed={active} className="link" onClick={() => listen(item)}>
                    {active ? <Square size={14} /> : <Headphones size={14} />}
                    {active ? tr('停止', 'Stop') : tr('试听', 'Listen')}
                  </button>
                  <button className="link" onClick={() => select(item)}>
                    <LocateFixed size={14} />
                    {tr('定位', 'Locate')}
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="review-copy">
          {tr(
            '暂无可用片段。请先转写音频，或检查待复核区间。',
            'No suitable passages. Transcribe audio or review the flagged regions first.',
          )}
        </p>
      )}
      {ranked && (
        <button className="link" onClick={reset}>
          {tr('返回本地推荐', 'Back to local picks')}
        </button>
      )}
      {!ranked && local.length > 0 && (
        <details className="cloud-option">
          <summary>{tr('可选 · 用 Gemini 复选', 'Optional · Rerank with Gemini')}</summary>
          <p className="studio-hint">
            {tr(
              '点击下方按钮后才会将这批候选文稿和编号发送给 Google。不会上传音频和视频。可能产生 API 费用。',
              'Only the button below sends candidate text and IDs to Google. Media stays on device. API charges may apply.',
            )}
          </p>
          <KeyInput value={key} change={setKey} />
          <button className="btn" disabled={!key.trim() || !!status} onClick={rerank}>
            {tr('发送候选文稿并复选', 'Send quotes for review')}
          </button>
        </details>
      )}
      {status && (
        <p role="status" className="studio-hint">
          {status}
        </p>
      )}
      <ErrorNote error={error} />
      {locked && (
        <p className="studio-hint">
          {tr(
            '原工程包含锁定音频，可单独导出所选片段。',
            'This project contains locked audio. You can export a separate clip.',
          )}
        </p>
      )}
      <div className="highlight-choice" aria-live="polite">
        {selected.length > 0 && (
          <>
            {tr('已选 ' + selected.length + ' 段', selected.length + ' selected')} ·{' '}
            {selected.reduce((s, c) => s + c.end - c.start, 0).toFixed(1)} s
            {!locked &&
              tr(
                ' · 仅保留会替换当前剪辑，可撤销。',
                ' · Keep selection replaces the edit. Undo restores it.',
              )}
          </>
        )}
      </div>
      <div className="actions">
        <button className="btn" onClick={close}>
          {tr('取消', 'Cancel')}
        </button>
        {!locked && (
          <button className="btn" disabled={!selected.length || !!status} onClick={() => useClips(false)}>
            {tr('仅保留所选', 'Keep selection')}
          </button>
        )}
        <button
          className="btn primary"
          disabled={!selected.length || !!status}
          onClick={() => useClips(true)}
        >
          <Download size={15} />
          {tr('单独导出', 'Export selection')}
        </button>
      </div>
    </Modal>
  )
}
