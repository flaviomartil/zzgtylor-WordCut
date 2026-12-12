import { useRef, useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { tr } from './i18n'
export function Modal({
  title,
  close,
  children,
  className,
}: {
  title: string
  close: () => void
  children: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    const field = el.querySelector<HTMLInputElement>('.name-field')
    if (field) {
      field.focus()
      field.select()
    }
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="dialog-inside">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon" onClick={close} aria-label={tr('关闭', 'Close')}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
