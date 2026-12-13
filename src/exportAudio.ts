import type { AudioSource } from './source'
import type { Track } from './project'
import { renderTrack } from './sequence'

function active(track: Track) {
  const files = track.assets ?? [track]
  return track.sequence ? [...new Set(track.sequence.map((s) => files[s.asset]))] : [files[0]]
}

/** Inspect metadata without starting a decoder or allocating PCM. */
export function qualityFor(track: Track) {
  const sources = active(track)
  if (!sources.some((t) => t.buffer.original)) return
  const formats = sources.map((t) => t.buffer.original ?? t.buffer)
  return {
    sampleRate: Math.max(...formats.map((f) => f.sampleRate)),
    numberOfChannels: Math.max(...formats.map((f) => f.numberOfChannels)),
  }
}

/** Long tracks have a paged monitor mix. Open a separate paged reader
 * on the original stream only for the export. Never dispose the editor. */
export function renderAudio(track: Track) {
  const files = track.assets ?? [track]
  const selected = new Set(active(track))
  const opened = new Map<AudioSource, AudioSource>()
  const close = () => {
    for (const buffer of opened.values()) buffer.dispose?.()
    opened.clear()
  }
  try {
    const originals = files.map((t) => {
      if (!selected.has(t) || !t.buffer.original) return t
      let buffer = opened.get(t.buffer)
      if (!buffer) {
        buffer = t.buffer.original.open()
        opened.set(t.buffer, buffer)
      }
      return { ...t, buffer }
    })
    const buffer = opened.size ? renderTrack(originals, track.sequence).buffer : track.buffer
    return { buffer, close }
  } catch (error) {
    close()
    throw error
  }
}
