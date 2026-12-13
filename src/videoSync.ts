import { splitPlan } from './sequence'
import { editedAt, lastBefore, type Clip, type Plan } from './edl'
import type { Player } from './player'
import type { Track } from './project'

export type PreviewClock = Pick<Player, 'source' | 'playing' | 'rate'>

export function hasPicture(time: number, range: Track['picture']) {
  return !range || (time >= range.start && time < range.end)
}

// Match the player's right-continuous edited clock even while paused. Selecting
// a removed word then switching to Original should reveal its original frame.
export function previewCue(plan: Plan, source: number, picture?: Track['picture']) {
  const time = editedAt(plan, source)
  const clip = plan.clips[lastBefore(plan.clips, (item) => item.offset <= time)]
  if (!clip) return null
  const at = Math.min(clip.end, clip.start + (time - clip.offset))
  // The right edge is exclusive, including after deleting the end of a video.
  const target = at >= clip.end ? Math.max(clip.start, clip.end - 0.001) : at
  return { clip, target, audioOnly: !hasPicture(target, picture) }
}

type Video = Pick<
  HTMLVideoElement,
  'currentTime' | 'playbackRate' | 'paused' | 'seeking' | 'play' | 'pause'
>

// Audio is authoritative. Native video playback handles the frames between
// playhead updates. Re-seek on every EDL boundary, including very short cuts.
// Never let an independent media clock keep running through a wait for PCM.
export function followAudio(video: Video) {
  let lastClip: Clip | undefined
  let stop: ReturnType<typeof setTimeout> | undefined
  let request = 0
  let pending = false
  let framesOnly = false

  function pause() {
    clearTimeout(stop)
    request++
    pending = false
    if (!video.paused) video.pause()
  }

  function update(
    { clip, target, audioOnly }: NonNullable<ReturnType<typeof previewCue>>,
    playing: boolean,
    rate: number,
  ) {
    if (audioOnly) return pause()
    clearTimeout(stop)
    const jump = lastClip !== clip
    lastClip = clip
    if (!playing) pause()
    if (video.playbackRate !== rate) video.playbackRate = rate
    const drift = Math.abs(video.currentTime - target)
    const exact = !playing || jump || (video.paused && !pending)
    if (exact ? drift > 0.0001 : !video.seeking && drift > 0.065) video.currentTime = target
    if (!playing || framesOnly) return
    const remaining = clip.end - Math.max(target, video.currentTime)
    if (remaining <= 0) return pause()
    // A suspended audio context (or a slow read) may not emit a new position.
    // Stop at the cut, or after a few missing player updates, whichever is first.
    stop = setTimeout(pause, Math.min(150, (remaining * 1000) / rate))
    if (!video.paused || pending) return
    pending = true
    const id = ++request
    void video.play().then(
      () => {
        if (request === id) pending = false
      },
      (e) => {
        if (request !== id) return
        pending = false
        // Muted autoplay may still be disabled. Paused seeks continue to
        // follow audio even then. AbortError is normal during rapid seeks.
        if (e?.name !== 'AbortError') framesOnly = true
      },
    )
  }
  return { update, pause }
}

const cache = new WeakMap<Plan, { sequence: Track['sequence']; pieces: ReturnType<typeof splitPlan> }>()
export function mappedCue(track: Track, plan: Plan, source: number) {
  if (!track.sequence || !track.assets) {
    const cue = previewCue(plan, source, track.picture)
    return cue ? { ...cue, asset: 0 } : null
  }
  let value = cache.get(plan)
  if (!value || value.sequence !== track.sequence) {
    value = { sequence: track.sequence, pieces: splitPlan(track.sequence, plan) }
    cache.set(plan, value)
  }
  const time = editedAt(plan, source)
  const clip = value.pieces[lastBefore(value.pieces, (p) => p.offset <= time + 1e-8)]
  if (!clip) return null
  const t = track.assets[clip.asset]
  const position = clip.start + Math.max(0, time - clip.offset)
  const target = position >= clip.end ? Math.max(clip.start, clip.end - 0.001) : position
  return { clip, target, asset: clip.asset, audioOnly: !t.video || !hasPicture(target, t.picture) }
}
