import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Headphones,
  ListChecks,
  LoaderCircle,
  MessageCircle,
  Pause,
  Play,
  Repeat2,
  Sparkles,
} from 'lucide-react'
import { Modal } from './Modal'
import {
  buildPlan,
  edit,
  editedAt,
  fmt,
  needsSpace,
  sourceAt,
  type Edit,
  type History,
  type Plan,
  type Token,
} from './edl'
import { readKey, message } from './Dialogs'
import { tr } from './i18n'
import { roughAction, roughItems, type RoughItem } from './rough'
import { usePlayer } from './player'
import type { Track } from './project'
import type { Suggestion } from './ai'

export type RoughOptions = { threshold: number; keep: number; fillers: string[] }
type Props = {
  options: RoughOptions
  current: Plan
  history: History
  track: Track
  demo: boolean
  initialSuggestions: Suggestion[]
  close: () => void
  apply: (action: Edit, count: number) => void
}
const PAGE_SIZE = 12
type ReviewFilter = 'all' | 'listen' | RoughItem['kind']

function context(tokens: Token[], index: number, direction: -1 | 1) {
  let body = ''
  for (let n = 1; n <= 5; n++) {
    const t = tokens[index + n * direction]
    if (!t || t.deleted || t.protected || t.kind !== 'word' || t.speaker !== tokens[index].speaker) break
    const [left, right] = direction < 0 ? [t.text, body] : [body, t.text]
    body = left + (needsSpace(left, right) ? ' ' : '') + right
    if (body.length > 25) break
  }
  if (body.length <= 25) return body
  return direction < 0 ? '…' + body.slice(-25) : body.slice(0, 25) + '…'
}

function excerpt(row: RoughItem, tokens: Token[], keep: number) {
  const t = tokens[row.start]
  if (row.kind === 'gap')
    return tr('停顿 ', 'Gap ') + (t.keep ?? t.end - t.start).toFixed(2) + ' s → ' + keep + ' s'
  return tokens
    .slice(row.start, row.end + 1)
    .filter((w) => w.kind === 'word')
    .reduce((s, w) => s + (needsSpace(s, w.text) ? ' ' : '') + w.text, '')
}
export function RoughDialog({
  options,
  current,
  history,
  track,
  demo,
  initialSuggestions,
  close,
  apply,
}: Props) {
  const { tokens } = history
  const [suggestions, setSuggestions] = useState(initialSuggestions)
  const rows = useMemo(() => roughItems(tokens, suggestions, options), [tokens, suggestions, options])
  const [omitted, setOmitted] = useState(() => new Set(rows.filter((r) => r.reviewFirst).map((r) => r.id)))
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [review, setReview] = useState(false)
  const [page, setPage] = useState(0)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [analyzed, setAnalyzed] = useState(false)
  const [before, setBefore] = useState(false)
  const [started, setStarted] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const proposal = useMemo(() => {
    const selected = rows.filter((r) => !omitted.has(r.id))
    const action = roughAction(selected, options.keep)
    const next = edit(history, action)
    return { selected, action, plan: next === history ? current : buildPlan(next.tokens, track.duration) }
  }, [rows, omitted, history, current, track.duration, options.keep])
  const { plan, action, selected } = proposal
  const playback = before ? current : plan
  // This player shares only the immutable source with the editor. Closing the
  // dialog cancels its reads without moving the main playhead or creating a draft.
  const p = usePlayer(track.buffer, playback, setError)
  const progress = editedAt(playback, p.source)
  const count = selected.length
  const busy = !!status
  const changed = plan.total < current.total - 1e-7 && plan.total > 0 && count > 0
  const groups = [
    { key: 'repeat', name: tr('重复表达与重录', 'Repeats & retakes'), icon: Repeat2 },
    { key: 'filler', name: tr('语气词', 'Filler words'), icon: MessageCircle },
    { key: 'gap', name: tr('长停顿', 'Long gaps'), icon: Clock3 },
  ] as const
  const percent = current.total ? Math.round(100 * (1 - plan.total / current.total)) : 0
  const listen = rows.filter((r) => r.reviewFirst)
  const filtered =
    filter === 'all' ? rows : filter === 'listen' ? listen : rows.filter((r) => r.kind === filter)
  const allSelected = filtered.every((r) => !omitted.has(r.id))
  const steps = Math.ceil(filtered.length / PAGE_SIZE)
  const hasKey = !!readKey().trim()
  function choose(items: RoughItem[], include: boolean) {
    p.pause()
    setBefore(false)
    setOmitted((prev) => {
      const next = new Set(prev)
      for (const row of items)
        if (include) next.delete(row.id)
        else next.add(row.id)
      return next
    })
  }
  function jump(row: RoughItem) {
    setStarted(true)
    setBefore(false)
    const position = editedAt(plan, tokens[row.start].start)
    p.play(sourceAt(plan, Math.max(0, position - 1.6)), 1, plan)
  }
  function flip(original: boolean) {
    if (before === original) return
    setBefore(original)
    p.changePlan(original ? current : plan)
  }
  async function analyze() {
    const key = readKey().trim()
    if (controller.current || !key) return
    p.pause()
    setError('')
    setStatus(tr('正在查找重录…', 'Checking retakes…'))
    const ac = (controller.current = new AbortController())
    try {
      const ai = await import('./ai')
      ac.signal.throwIfAborted()
      const hits = await ai.detectRetakes(tokens, key, ac.signal, (s) => {
        if (!ac.signal.aborted) setStatus(s)
      })
      ac.signal.throwIfAborted()
      // A previous rejection must survive new, overlapping cloud proposals.
      const excluded = new Set<number>()
      for (const r of rows) if (omitted.has(r.id)) for (let i = r.start; i <= r.end; i++) excluded.add(i)
      const merged = [...suggestions, ...hits]
      const next = roughItems(tokens, merged, options)
      setOmitted(
        new Set(
          next
            .filter((r) => {
              for (let i = r.start; i <= r.end; i++) if (excluded.has(i)) return true
              return false
            })
            .map((r) => r.id),
        ),
      )
      setSuggestions(merged)
      setAnalyzed(true)
      setFilter('all')
      setPage(0)
      setBefore(false)
    } catch (e) {
      if (!ac.signal.aborted) setError(message(e))
    } finally {
      controller.current = null
      if (!ac.signal.aborted) setStatus('')
    }
  }
  const summary = demo
    ? tr('本地分析 · 免密钥示例', 'Local scan · Demo presets')
    : analyzed || suggestions.some((s) => !s.local)
      ? tr('本地分析 + Gemini 建议', 'Local scan + Gemini suggestions')
      : tr('本地分析 · 未上传文稿', 'Local scan · No upload')
  return (
    <Modal className="rough-dialog" title={tr('AI Rough Cut · 一键智能粗剪', 'AI Rough Cut')} close={close}>
      <div className="rough-summary">
        <div className="rough-time">
          <div>
            {tr('原始时长', 'Original')}
            <strong>{fmt(track.duration, true)}</strong>
          </div>
          <ArrowRight size={22} />
          <div>
            {tr('预计剪辑后时长', 'Estimated duration')}
            <strong>{fmt(plan.total, true)}</strong>
          </div>
          <b>
            {percent > 0
              ? '−' + percent + '%'
              : tr('省 ', 'Save ') + Math.max(0, current.total - plan.total).toFixed(1) + ' s'}
          </b>
        </div>
        <div className="rough-line">
          <span style={{ width: (100 * plan.total) / track.duration + '%' }} />
        </div>
        <div className="rough-sub">
          <span>{summary}</span>
          <span>
            {tr('当前 ', 'Current ')}
            {fmt(current.total, true)} · {tr('再省 ', 'Save ')}
            {(current.total - plan.total).toFixed(1)} s
          </span>
        </div>
      </div>
      <div className="rough-categories">
        {groups.map(({ key, name, icon: Icon }) => {
          const group = rows.filter((r) => r.kind === key)
          const n = group.filter((r) => !omitted.has(r.id)).length
          return (
            <button
              key={key}
              disabled={!group.length || busy}
              aria-pressed={n === 0 ? false : n === group.length ? true : 'mixed'}
              onClick={() => choose(group, n !== group.length)}
            >
              <Icon size={17} />
              <span>{name}</span>
              <strong>{n === group.length ? n : n + '/' + group.length}</strong>
              <i>{n > 0 && (n === group.length ? <Check size={13} /> : '−')}</i>
            </button>
          )
        })}
      </div>
      <div className="rough-hint">
        {rows.length
          ? tr(
              '停顿超过 ' + options.threshold + ' 秒时保留 ' + options.keep + ' 秒。可按类别或逐项取消。',
              'Gaps over ' +
                options.threshold +
                ' s keep ' +
                options.keep +
                ' s. Deselect a category or review individual edits.',
            )
          : tr(
              '没有找到可粗剪的片段。可调整停顿阈值或语气词选择。',
              'No matching edits. Adjust the gap threshold or filler selection.',
            )}
      </div>
      {track.partial && (
        <div className="rough-protected">
          {tr(
            `仅分析前 ${fmt(track.partial.seconds)}，剩余素材完整保留。`,
            `Only the first ${fmt(track.partial.seconds)} was analyzed. The rest stays intact.`,
          )}
        </div>
      )}
      {listen.length > 0 && (
        <div className="rough-caution">
          <span>
            {tr(
              `${listen.length} 段超过 5 秒的空白默认保留，可能含人声或音乐。`,
              `Kept ${listen.length} gaps over 5 s by default. These may include speech or music.`,
            )}
          </span>
          <button
            onClick={() => {
              setFilter('listen')
              setPage(0)
              setReview(true)
            }}
          >
            {tr('逐段检查', 'Check gaps')}
          </button>
        </div>
      )}
      {!demo &&
        hasKey &&
        !analyzed &&
        tokens.some((t) => t.kind === 'word' && !t.deleted && !t.protected) && (
          <div className="rough-cloud">
            {busy ? (
              <span role="status">
                <LoaderCircle className="spin" size={16} />
                {status}
              </span>
            ) : (
              <>
                <small>
                  {tr(
                    '仅向 Google 发送保留文字与编号，可能计费。',
                    'Send kept text and IDs to Google. Charges may apply.',
                  )}
                </small>
                <button onClick={analyze}>
                  <Sparkles size={14} />
                  {tr('用 Gemini 补查重录', 'Check with Gemini')}
                </button>
              </>
            )}
          </div>
        )}
      {review && rows.length > 0 && (
        <section className="rough-review">
          <div className="rough-pages">
            <b>
              {tr('已选 ', 'Selected ')}
              {count}/{rows.length}
            </b>
            <select
              aria-label={tr('筛选修改', 'Filter edits')}
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as ReviewFilter)
                setPage(0)
              }}
            >
              <option value="all">{tr('全部修改', 'All edits')}</option>
              {groups.map(
                (g) =>
                  rows.some((r) => r.kind === g.key) && (
                    <option key={g.key} value={g.key}>
                      {g.name}
                    </option>
                  ),
              )}
              {listen.length > 0 && <option value="listen">{tr('超过 5 秒', 'Over 5 s')}</option>}
            </select>
            <button disabled={busy} onClick={() => choose(filtered, !allSelected)}>
              {filter === 'all'
                ? allSelected
                  ? tr('全不选', 'Deselect all')
                  : tr('全选', 'Select all')
                : allSelected
                  ? tr('取消此类', 'Clear group')
                  : tr('选择此类', 'Select group')}
            </button>
            {steps > 1 && (
              <>
                <button
                  aria-label={tr('上一页', 'Previous')}
                  disabled={!page}
                  onClick={() => setPage(page - 1)}
                >
                  <ChevronLeft size={16} />
                </button>
                {page + 1}/{steps}
                <button
                  disabled={page + 1 >= steps}
                  aria-label={tr('下一页', 'Next')}
                  onClick={() => setPage(page + 1)}
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}
          </div>
          <div className="rough-list" key={filter + page}>
            {filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((r) => {
              const text = excerpt(r, tokens, options.keep)
              return (
                <div key={r.id} className={omitted.has(r.id) ? 'skipped' : ''}>
                  <label>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={!omitted.has(r.id)}
                      onChange={(e) => choose([r], e.target.checked)}
                    />
                    <span>
                      <strong>
                        <span aria-hidden="true">{context(tokens, r.start, -1)}</span>
                        <span className="rough-mark">{text}</span>
                        <span aria-hidden="true">{context(tokens, r.end, 1)}</span>
                      </strong>
                      <small>
                        {groups.find((g) => g.key === r.kind)?.name} · {r.reason}
                      </small>
                    </span>
                  </label>
                  <button
                    disabled={busy}
                    aria-label={tr('试听此处 ', 'Play here ') + fmt(tokens[r.start].start, true)}
                    onClick={() => jump(r)}
                  >
                    <Play size={13} />
                    {fmt(tokens[r.start].start, true)}
                  </button>
                </div>
              )
            })}
          </div>
        </section>
      )}
      {started && (
        <div className="rough-play">
          <div>
            <button disabled={busy} aria-pressed={before} onClick={() => flip(true)}>
              {tr('剪前', 'Before')}
            </button>
            <button disabled={busy} aria-pressed={!before} onClick={() => flip(false)}>
              {tr('剪后', 'After')}
            </button>
          </div>
          <input
            disabled={busy}
            aria-label={tr('试听进度', 'Preview position')}
            type="range"
            min={0}
            max={playback.total}
            step={0.01}
            value={progress}
            onChange={(e) => p.seek(sourceAt(playback, +e.target.value))}
          />
          <time>{fmt(progress, true)}</time>
        </div>
      )}
      {error && (
        <p role="alert" className="rough-error">
          {error}
        </p>
      )}
      <div className="rough-actions">
        <button
          className="btn"
          disabled={!playback.total || busy}
          onClick={() => {
            setStarted(true)
            p.toggle()
          }}
        >
          {p.playing ? <Pause size={15} /> : <Headphones size={16} />}
          {p.playing ? tr('暂停试听', 'Pause') : tr('试听剪辑效果', 'Preview cut')}
        </button>
        <button
          className="btn"
          aria-expanded={review}
          disabled={!rows.length}
          onClick={() => setReview(!review)}
        >
          <ListChecks size={16} />
          {review ? tr('收起修改', 'Hide edits') : tr('检查修改', 'Review edits')}
        </button>
        <button
          className="btn primary"
          disabled={!changed || busy}
          onClick={() => {
            p.pause()
            apply(action, count)
          }}
        >
          <Check size={16} />
          {count < rows.length ? tr('应用已选', 'Apply selected') : tr('全部应用', 'Apply all')}
        </button>
      </div>
    </Modal>
  )
}
