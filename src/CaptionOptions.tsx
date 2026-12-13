import { useEffect, useRef, useState } from 'react'
import { tr } from './i18n'
import { paintCaption, activeCues, type CaptionStyle } from './captionStyle'
import { sourceAt, type Plan } from './edl'
import type { Cue } from './exports'
import type { Track } from './project'
import { mappedCue } from './videoSync'
import { videoSettings } from './videoSettings'

export function CaptionOptions({
  track,
  plan,
  rows,
  burn,
  setBurn,
  style,
  setStyle,
  busy,
}: {
  track: Track
  plan: Plan
  rows: Cue[]
  burn: boolean
  setBurn: (v: boolean) => void
  style: CaptionStyle
  setStyle: (v: CaptionStyle) => void
  busy: boolean
}) {
  const target = useRef<HTMLCanvasElement>(null)
  const [sample, setSample] = useState(0)
  const row = rows[sample] ?? rows[0]
  const ms = (row.start + row.end) / 2
  const text = activeCues(rows, ms, style.names)
  useEffect(() => {
    const canvas = target.current
    if (!canvas || !burn) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const size = videoSettings(track.video!, 480)
    canvas.width = size.width
    canvas.height = size.height
    const draw = (video?: HTMLVideoElement) => {
      const w = canvas.width,
        h = canvas.height
      ctx.fillStyle = '#232334'
      ctx.fillRect(0, 0, w, h)
      if (video && video.videoWidth) {
        const k = Math.min(w / video.videoWidth, h / video.videoHeight)
        const width = video.videoWidth * k,
          height = video.videoHeight * k
        ctx.drawImage(video, (w - width) / 2, (h - height) / 2, width, height)
      }
      paintCaption(ctx, text, style)
    }
    draw()
    const cue = mappedCue(track, plan, sourceAt(plan, ms / 1000))
    if (!cue || cue.audioOnly) return
    const v = document.createElement('video')
    const url = URL.createObjectURL((track.assets?.[cue.asset] ?? track).file)
    v.muted = true
    v.playsInline = true
    v.onloadedmetadata = () => {
      v.currentTime = cue.target
    }
    v.onseeked = () => draw(v)
    v.src = url
    return () => {
      v.onloadedmetadata = v.onseeked = null
      v.removeAttribute('src')
      v.load()
      URL.revokeObjectURL(url)
    }
  }, [burn, ms, track, plan, text, style])
  function control(field: 'size' | 'theme' | 'position', label: string, options: Record<string, string>) {
    return (
      <label>
        {label}
        <select
          aria-label={label}
          value={style[field]}
          onChange={(e) => setStyle({ ...style, [field]: e.target.value })}
        >
          {Object.entries(options).map(([id, value]) => (
            <option key={id} value={id}>
              {value}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <fieldset className="burn-options" disabled={busy}>
      <legend>
        <label>
          <input
            type="checkbox"
            disabled={busy}
            checked={burn}
            onChange={(e) => setBurn(e.target.checked)}
          />
          {tr('将字幕烧录到 MP4', 'Burn captions into MP4')}
        </label>
      </legend>
      {burn && (
        <>
          <div className="caption-preview">
            <canvas ref={target} aria-label={text} role="img" />
            {rows.length > 1 && (
              <input
                type="range"
                min={0}
                max={rows.length - 1}
                value={sample}
                onChange={(e) => setSample(+e.target.value)}
                aria-label={tr('预览其他字幕', 'Preview caption')}
              />
            )}
          </div>
          <div className="caption-controls">
            {control('theme', tr('字幕样式', 'Caption style'), {
              ink: tr('半透明底', 'Soft box'),
              outline: tr('白字描边', 'Outline'),
              gold: tr('金色描边', 'Gold'),
            })}
            {control('size', tr('字号', 'Caption size'), {
              small: tr('小', 'Small'),
              medium: tr('中', 'Medium'),
              large: tr('大', 'Large'),
            })}
            {control('position', tr('位置', 'Caption position'), {
              top: tr('上方', 'Top'),
              middle: tr('中央', 'Middle'),
              bottom: tr('下方', 'Bottom'),
            })}
            <label>
              <input
                type="checkbox"
                checked={style.names}
                onChange={(e) => setStyle({ ...style, names: e.target.checked })}
              />
              {tr('显示说话人姓名', 'Show speaker names')}
            </label>
          </div>
        </>
      )}
    </fieldset>
  )
}
