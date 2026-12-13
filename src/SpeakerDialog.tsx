import { useEffect, useMemo, useRef, useState } from 'react'
import { Play, Square, Plus, AudioLines } from 'lucide-react'
import { Modal } from './Modal'
import { message, ErrorNote } from './Dialogs'
import { tr } from './i18n'
import { buildPlan, fmt, type Arrangement } from './edl'
import { usePlayer } from './player'
import { previewPlan } from './repair'
import type { AudioSource } from './source'
import { applySpeakers, defaultSpeaker, detectSpeakers, speakerNames, type SpeakerTurn } from './speakers'

export function SpeakerDialog({
  doc,
  buffer,
  close,
  apply,
}: {
  doc: Arrangement
  buffer: AudioSource
  close: () => void
  apply: (doc: Arrangement) => void
}) {
  const { tokens } = doc
  const [amount, setAmount] = useState(0)
  const [ratio, setRatio] = useState<number | null>(null)
  const [turns, setTurns] = useState<SpeakerTurn[]>([])
  const [labels, setLabels] = useState<string[]>([])
  const [limit, setLimit] = useState(40)
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState(-1)
  const plan = useMemo(() => buildPlan([], buffer.duration), [buffer])
  const p = usePlayer(buffer, plan, setError)
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])
  const pending = ratio !== null
  async function run() {
    if (running.current) return
    p.pause()
    setError('')
    setRatio(0)
    const ctrl = (running.current = new AbortController())
    try {
      const list = await detectSpeakers(buffer, tokens, amount, ctrl.signal, setRatio)
      ctrl.signal.throwIfAborted()
      const names = speakerNames(tokens, list)
      setTurns(list)
      setLabels(names)
      setLimit(40)
    } catch (e) {
      if (!ctrl.signal.aborted) setError(message(e))
    } finally {
      running.current = null
      if (!ctrl.signal.aborted) setRatio(null)
    }
  }
  function add() {
    let i = labels.length
    while (labels.includes(defaultSpeaker(i))) i++
    setLabels([...labels, defaultSpeaker(i)])
  }
  function listen(index: number) {
    if (p.playing && playing === index) {
      p.pause()
      return
    }
    setPlaying(index)
    setError('')
    const t = turns[index]
    p.play(t.start, 1, previewPlan(plan, t.start, t.end))
  }
  function accept() {
    try {
      apply({ ...doc, tokens: applySpeakers(tokens, turns, labels) })
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <Modal
      title={tr('区分说话人', 'Identify speakers')}
      className="studio-panel speaker-dialog"
      close={close}
    >
      <p className="studio-hint">
        {tr(
          '本机分析音高与音色，不上传音频。实验功能，短句、相似声线和噪声容易混淆。重叠发言与已删内容保持原标签。',
          'Experimental local analysis of pitch and timbre. No audio upload. Check short turns, similar voices and noisy passages. Overlaps and cuts keep their labels.',
        )}
      </p>
      <div className="studio-row">
        <label className="studio-field">
          {tr('预计人数', 'Speaker count')}
          <select disabled={pending} value={amount} onChange={(e) => setAmount(Number(e.target.value))}>
            <option value={0}>{tr('自动', 'Auto')}</option>
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </label>
        <button disabled={pending} className={'btn' + (turns.length ? '' : ' primary')} onClick={run}>
          <AudioLines size={16} />
          {turns.length ? tr('重新识别', 'Detect again') : tr('自动区分', 'Detect speakers')}
        </button>
      </div>
      {pending && (
        <p role="status" className="studio-hint">
          {tr('正在本地分析 ', 'Analyzing locally ')}
          {Math.round(100 * ratio)}%
        </p>
      )}
      {turns.length > 0 && (
        <>
          <div className="speaker-fields">
            {labels.map((name, i) => (
              <label key={i}>
                <span style={{ background: tint(i) }}>{i + 1}</span>
                <input
                  aria-label={tr('说话人名称 ', 'Speaker name ') + (i + 1)}
                  maxLength={80}
                  value={name}
                  onChange={(e) => setLabels(labels.map((v, j) => (i === j ? e.target.value : v)))}
                />
              </label>
            ))}
            {labels.length < 6 && (
              <button className="link" onClick={add}>
                <Plus size={15} />
                {tr('新增一人', 'Add a speaker')}
              </button>
            )}
          </div>
          <p role="status" className="studio-hint">
            {tr(
              '共 ' + turns.length + ' 段，点击播放后可逐段更改归属。',
              turns.length + ' passages. Listen and correct individual labels.',
            )}{' '}
            {tr('标记的片段请重点复核。', 'Review flagged passages closely.')}
          </p>
          <ol className="passage-list">
            {turns.slice(0, limit).map((t, i) => {
              const active = playing === i && p.playing
              return (
                <li key={i} className={active ? 'listening' : ''}>
                  <button
                    className="icon"
                    onClick={() => listen(i)}
                    aria-pressed={active}
                    aria-label={
                      (active ? tr('停止试听第 ', 'Stop passage ') : tr('试听第 ', 'Play passage ')) +
                      (i + 1) +
                      tr(' 段', '')
                    }
                  >
                    {active ? <Square size={15} /> : <Play size={15} />}
                  </button>
                  <div>
                    <small>
                      {fmt(t.start, true)}
                      {t.uncertain && <em>{tr('请复核', 'Review')}</em>}
                    </small>
                    <p>{t.text}</p>
                  </div>
                  <select
                    aria-label={tr('第 ' + (i + 1) + ' 段说话人', 'Speaker for passage ' + (i + 1))}
                    style={{ borderLeft: '4px solid ' + tint(t.group) }}
                    value={t.group ?? ''}
                    onChange={(e) => {
                      const group = e.target.value === '' ? null : Number(e.target.value)
                      setTurns(turns.map((r, j) => (i === j ? { ...r, group, uncertain: false } : r)))
                    }}
                  >
                    <option value="">{tr('保留原标签', 'Keep original')}</option>
                    {labels.map((name, j) => (
                      <option key={j} value={j}>
                        {name || defaultSpeaker(j)}
                      </option>
                    ))}
                  </select>
                </li>
              )
            })}
            {limit < turns.length && (
              <li>
                <button className="link" onClick={() => setLimit(limit + 40)}>
                  {tr('查看更多', 'Show more')}
                </button>
              </li>
            )}
          </ol>
        </>
      )}
      <ErrorNote error={error} />
      <div className="actions">
        <button className="btn" onClick={close}>
          {tr('取消', 'Cancel')}
        </button>
        {turns.length > 0 && (
          <button className="btn primary" disabled={pending} onClick={accept}>
            {tr('应用说话人', 'Apply speakers')}
          </button>
        )}
      </div>
    </Modal>
  )
}
function tint(i: number | null) {
  return i === null ? '#a3a3b8' : ['#6850e8', '#137e79', '#b64e24', '#9d4387', '#506896', '#6a7440'][i]
}
