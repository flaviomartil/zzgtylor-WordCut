import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { Play, Repeat2, Square, Scissors, ChevronLeft, ChevronRight } from 'lucide-react'
import type { AudioSource } from './source'
import { buildPlan, editedAt, fmt, type Arrangement, type Range } from './edl'
import { waveRegions, cutWave, nearestRegion, waveMinimum, type WaveRegion } from './wave'
import { previewPlan } from './repair'
import { Modal } from './Modal'
import { ErrorNote, message } from './Dialogs'
import { tr } from './i18n'
import { usePlayer } from './player'

const ms = (s: number) => Math.round(s * 1000) / 1000
const ceilMs = (s: number) => Math.ceil((s - 1e-8) * 1000) / 1000
const floorMs = (s: number) => Math.floor((s + 1e-8) * 1000) / 1000
// A 20 ms interval can shrink to 19 ms if both edges are rounded inwards.
function needsExactEdges(region: Range) {
  return floorMs(region.end) - ceilMs(region.start) < waveMinimum - 1e-7
}
function intervalLabel(r: Range) {
  if (r.end - r.start < 0.1) {
    const digits = needsExactEdges(r) ? 8 : 3
    return Number(r.start.toFixed(digits)) + ' – ' + Number(r.end.toFixed(digits)) + ' s'
  }
  return fmt(r.start, true) + ' – ' + fmt(r.end, true)
}
function waveform(channels: Float32Array[], start: number, end: number) {
  const bars = new Float32Array(270)
  for (const samples of channels) {
    for (let i = start; i < end; i++) {
      const at = Math.floor(((i - start) * bars.length) / (end - start))
      bars[at] = Math.max(bars[at], Math.abs(samples[i]))
    }
  }
  const scale = 43 / Math.max(0.02, ...bars)
  let d = ''
  bars.forEach((p, i) => {
    const y = Math.max(1, Math.round(p * scale))
    d += 'M' + (2 * i + 1) + ',' + (50 - y) + 'v' + 2 * y
  })
  return d
}

function RegionWave({
  region,
  buffer,
  selection,
  change,
}: {
  region: WaveRegion
  buffer: AudioSource
  selection?: Range
  change: (s: number, e: number) => void
}) {
  const [path, setPath] = useState('')
  const drag = useRef<number | null>(null)
  useEffect(() => {
    let current = true
    const { start, end } = region
    const { peaks, duration, sampleRate } = buffer
    const overview = () =>
      setPath(
        waveform(
          [peaks],
          Math.floor((start / duration) * peaks.length),
          Math.min(peaks.length, Math.ceil((end / duration) * peaks.length)),
        ),
      )
    overview()
    // Read real samples when the overview lacks resolution. Never decode
    // a whole long unlabelled take to draw a single dialog.
    const low = Math.round(sampleRate * start),
      high = Math.min(buffer.length, Math.round(sampleRate * end))
    const detailed = (high - low) * buffer.numberOfChannels <= 2500000
    if (detailed)
      void buffer
        .read(low, high)
        .then((ch) => {
          if (current) setPath(waveform(ch, 0, high - low))
        })
        .catch(() => {})
    const off = detailed ? undefined : buffer.onPeaks?.(overview)
    return () => {
      current = false
      off?.()
    }
  }, [buffer, region])
  const len = region.end - region.start
  const time = (ev: PointerEvent<SVGSVGElement>) => {
    const box = ev.currentTarget.getBoundingClientRect()
    const ratio = (ev.clientX - box.left) / box.width
    if (ratio <= 0) return region.start
    if (ratio >= 1) return region.end
    return Math.max(region.start, Math.min(region.end, ms(region.start + len * ratio)))
  }
  const x = (at: number) => (540 * (at - region.start)) / len
  const label = (t: number) => (needsExactEdges(region) ? String(t) : t.toFixed(3))
  function move(ev: PointerEvent<SVGSVGElement>) {
    if (!ev.isPrimary || drag.current === null) return
    const now = time(ev)
    if (now !== drag.current) change(Math.min(drag.current, now), Math.max(drag.current, now))
  }
  return (
    <>
      <svg
        aria-hidden="true"
        className="range-plot"
        viewBox="0 0 540 100"
        preserveAspectRatio="none"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = time(e)
        }}
        onPointerMove={move}
        onPointerUp={(e) => {
          if (e.isPrimary) {
            move(e)
            drag.current = null
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
      >
        <path d={path} stroke="#7558d4" strokeWidth={1.35} />
        {selection && (
          <g>
            <rect
              x={x(selection.start)}
              width={x(selection.end) - x(selection.start)}
              y={0}
              height={100}
              fill="#fb6953"
              opacity={0.22}
            />
            {[selection.start, selection.end].map((at, i) => (
              <path key={i} d={'M' + x(at) + ',0v100'} stroke="#c94235" strokeWidth={2.3} />
            ))}
          </g>
        )}
      </svg>
      <div className="range-times">
        <span>{label(region.start)} s</span>
        <span>{label(region.end)} s</span>
      </div>
    </>
  )
}

type Props = {
  doc: Arrangement
  buffer: AudioSource
  at: number
  close: () => void
  apply: (d: Arrangement, index: number) => void
}
export function WaveDialog(props: Props) {
  const regions = useMemo(() => waveRegions(props.doc), [props.doc])
  const [index, setIndex] = useState(() => nearestRegion(regions, props.at))
  const region = regions[index]
  return (
    <Modal title={tr('波形剪辑', 'Waveform cut')} close={props.close} className="studio-panel range-dialog">
      {region ? (
        <RangeEditor {...props} key={index} regions={regions} index={index} choose={setIndex} />
      ) : (
        <>
          <p className="studio-hint">
            {tr(
              '当前没有可剪的无字区间。已对齐的语句请在文稿里删除，已缩短的停顿可先恢复。',
              'No unlabelled interval is available. Cut aligned words in the transcript or restore a shortened gap.',
            )}
          </p>
          <div className="actions">
            <button className="btn" onClick={props.close}>
              {tr('返回', 'Back')}
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}
function RangeEditor({
  doc,
  buffer,
  at,
  close,
  apply,
  index,
  choose,
  regions,
}: Props & { index: number; choose: (i: number) => void; regions: WaveRegion[] }) {
  const region = regions[index]
  const span = region.end - region.start
  const width = Math.min(0.5, span)
  const target = at >= region.start && at <= region.end ? at : region.start + Math.min(1, span / 2)
  const lo = Math.min(region.end - width, Math.max(region.start, target - width / 2))
  const exact = needsExactEdges(region)
  const min = exact ? region.start : ceilMs(region.start)
  const max = exact ? region.end : floorMs(region.end)
  const [from, setFrom] = useState(() => String(exact ? min : ceilMs(lo)))
  const [to, setTo] = useState(() => String(exact ? max : floorMs(lo + width)))
  const start = from === '' ? NaN : Number(from),
    end = to === '' ? NaN : Number(to)
  const [error, setError] = useState('')
  const [loop, setLoop] = useState(false)
  const source = useMemo(() => buildPlan([], buffer.duration, true), [buffer])
  const player = usePlayer(buffer, source, setError)
  const { choice, warning } = useMemo(() => {
    try {
      if (start < region.start - 1e-7 || end > region.end + 1e-7)
        throw new Error(tr('请将起点和终点放在上方区间内。', 'Stay within the displayed interval.'))
      return { choice: cutWave(doc, start, end), warning: '' }
    } catch (e) {
      return { choice: null, warning: message(e) }
    }
  }, [start, end, doc, region])
  function reset() {
    if (player.playing) player.pause()
    setError('')
  }
  function listen(join: boolean) {
    if (!choice) return
    if (player.playing && loop === join) {
      player.pause()
      return
    }
    setLoop(join)
    setError('')
    const center = editedAt(choice.plan, start)
    const preview = join
      ? previewPlan(choice.plan, center - 1.2, center + 1.2)
      : previewPlan(source, start, end)
    if (preview.total) player.play(preview.clips[0].start, 1, preview, join)
  }
  const playing = player.playing && !loop,
    repeating = player.playing && loop
  // Keep the option list bounded even for an hours-long interview.
  const offset = Math.max(0, Math.min(index - 25, regions.length - 51))
  const label = tr('无字区间', 'Unlabelled interval')
  return (
    <>
      <p className="studio-hint">
        {tr(
          '在波形上拖选要去掉的声音，或输入起止秒数。红色部分将被剪掉，请先试听，避免遗漏人声。',
          'Drag on the waveform or enter start and end times. Listen before cutting the red section. It may contain speech.',
        )}
      </p>
      <div className="range-nav">
        <button
          className="icon"
          aria-label={tr('上一区间', 'Previous interval')}
          disabled={!index}
          onClick={() => choose(index - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        <select aria-label={label} value={index} onChange={(e) => choose(Number(e.target.value))}>
          {regions.slice(offset, offset + 51).map((r, i) => (
            <option key={i + offset} value={i + offset}>
              {i + offset + 1} / {regions.length} · {intervalLabel(r)}
              {r.marker ? ' · ' + tr('素材', 'Clip') : ''}
            </option>
          ))}
        </select>
        <button
          className="icon"
          aria-label={tr('下一区间', 'Next interval')}
          disabled={index === regions.length - 1}
          onClick={() => choose(index + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
      <RegionWave
        buffer={buffer}
        region={region}
        selection={choice ? { start, end } : undefined}
        change={(a, b) => {
          reset()
          setFrom(String(exact ? a : ceilMs(a)))
          setTo(String(exact ? b : floorMs(b)))
        }}
      />
      <div className="range-fields">
        {([true, false] as const).map((isStart) => (
          <label key={String(isStart)} className="studio-field">
            {isStart ? tr('起点（秒）', 'Start (seconds)') : tr('终点（秒）', 'End (seconds)')}
            <input
              type="number"
              inputMode="decimal"
              step={exact ? 'any' : '.001'}
              min={min}
              max={max}
              value={isStart ? from : to}
              onChange={(e) => {
                reset()
                ;(isStart ? setFrom : setTo)(e.target.value)
              }}
            />
          </label>
        ))}
      </div>
      <div className="range-listen">
        <button className="btn" disabled={!choice} onClick={() => listen(false)}>
          {playing ? <Square size={15} /> : <Play size={15} />}
          {playing ? tr('停止试听', 'Stop listening') : tr('试听选区原音', 'Play selected audio')}
        </button>
        <button className="btn" disabled={!choice} onClick={() => listen(true)}>
          {repeating ? <Square size={15} /> : <Repeat2 size={15} />}
          {repeating ? tr('停止循环', 'Stop loop') : tr('循环听剪后效果', 'Loop edited join')}
        </button>
      </div>
      {choice && (
        <p className="trim-total">
          {tr('移除 ', 'Removing ')}
          {(end - start).toFixed(3)} s · {tr('剪后总时长 ', 'Edited duration ')}
          {choice.plan.total.toFixed(3)} s
        </p>
      )}
      <ErrorNote error={warning || error} />
      <div className="actions">
        <button className="btn" onClick={close}>
          {tr('取消', 'Cancel')}
        </button>
        <button
          className="btn primary"
          disabled={!choice}
          onClick={() => {
            if (!choice) return
            try {
              apply(choice.document, choice.index)
            } catch (e) {
              setError(message(e))
            }
          }}
        >
          <Scissors size={16} />
          {tr('剪掉选区', 'Cut selected audio')}
        </button>
      </div>
    </>
  )
}
