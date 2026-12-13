import { useState } from 'react'
import { Headphones, Square } from 'lucide-react'
import { usePlayer } from './player'
import { type Plan } from './edl'
import { tr } from './i18n'
import type { AudioSource } from './source'
import { ErrorNote } from './Dialogs'

export function Audition({ buffer, plan, label }: { buffer: AudioSource; plan: Plan; label: string }) {
  const [error, setError] = useState('')
  const p = usePlayer(buffer, plan, setError)
  return (
    <>
      <button
        className="btn audition"
        disabled={plan.total <= 0}
        onClick={() => {
          if (p.playing) p.pause()
          else {
            setError('')
            p.play(plan.clips[0].start)
          }
        }}
      >
        {p.playing ? <Square size={15} /> : <Headphones size={15} />}
        {p.playing ? tr('停止试听', 'Stop listening') : label}
      </button>
      <ErrorNote error={error} />
    </>
  )
}
