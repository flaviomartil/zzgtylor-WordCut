import { useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { Modal } from './Modal'
import { tr } from './i18n'

type Props = {
  error: string
  close: () => void
  retry: () => void
  discard: () => void
  backup: () => void
  canBackup: boolean
}
export function SaveGuard({ error, close, retry, discard, backup, canBackup }: Props) {
  const [confirm, setConfirm] = useState(false)
  return (
    <Modal
      title={error ? tr('当前修改尚未保存', 'Unsaved changes') : tr('正在保存修改', 'Saving changes')}
      close={close}
    >
      {error ? (
        <>
          <p className="warning" role="alert">
            {error}
          </p>
          {confirm ? (
            <p className="privacy">
              {tr(
                '切换项目会丢失本次未保存的修改，确定仍要继续吗？',
                'Switching projects will lose the unsaved changes. Continue anyway?',
              )}
            </p>
          ) : (
            <p className="privacy">
              {tr(
                '取消切换可继续编辑。备份后请保留原片，JSON 含已删文字。',
                'Cancel to keep editing. Keep the original with your backup. JSON includes deleted words.',
              )}
            </p>
          )}
        </>
      ) : (
        <p className="privacy" role="status">
          <LoaderCircle className="spin" size={16} />
          {tr('保存完成后将继续切换。', 'The switch will continue once the latest edit is saved.')}
        </p>
      )}
      <div className="actions guard-actions">
        <button className="btn" onClick={close}>
          {tr('取消切换', 'Cancel switch')}
        </button>
        {error &&
          (confirm ? (
            <button className="btn discard" onClick={discard}>
              {tr('确认放弃修改', 'Discard changes')}
            </button>
          ) : (
            <>
              {canBackup && (
                <button className="btn" onClick={backup}>
                  {tr('导出 JSON 备份', 'Back up JSON')}
                </button>
              )}
              <button className="btn primary" onClick={retry}>
                {tr('重试保存', 'Retry save')}
              </button>
              <button className="danger" onClick={() => setConfirm(true)}>
                {tr('放弃修改并切换…', 'Switch without saving…')}
              </button>
            </>
          ))}
      </div>
    </Modal>
  )
}
