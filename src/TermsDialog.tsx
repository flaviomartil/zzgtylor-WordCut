import { useMemo, useState, useDeferredValue } from 'react'
import { ArrowRight, BookCheck } from 'lucide-react'
import { tr } from './i18n'
import { Modal } from './Modal'
import { message, ErrorNote } from './Dialogs'
import { fmt, type Arrangement } from './edl'
import { parseTerms, applyTerms, suggestTerms, loadTerms, saveTerms } from './terms'

export function TermsDialog({
  doc,
  close,
  apply,
}: {
  doc: Arrangement
  close: () => void
  apply: (d: Arrangement, idx: number) => void
}) {
  const { tokens } = doc
  const [text, setText] = useState(() => loadTerms())
  const draft = useDeferredValue(text)
  const [skip, setSkip] = useState(new Set<number>())
  const [limit, setLimit] = useState(50)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const data = useMemo(() => {
    try {
      const rules = parseTerms(draft)
      return { changes: suggestTerms(tokens, rules), error: '' }
    } catch (e) {
      return { changes: [], error: message(e) }
    }
  }, [draft, tokens])
  const { changes } = data
  const selection = changes.filter((c) => !skip.has(c.first))
  function save() {
    try {
      saveTerms(text)
      setSaved(true)
      setError('')
    } catch (e) {
      setError(message(e))
    }
  }
  function accept() {
    if (!selection.length || draft !== text) return
    try {
      apply({ ...doc, tokens: applyTerms(tokens, selection) }, selection[0].first)
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <Modal
      title={tr('自定义词库与批量校正', 'Glossary and corrections')}
      close={close}
      className="studio-panel terms-dialog"
    >
      <p className="studio-hint">
        {tr(
          '每行一组，按最长词组优先匹配，不区分英文大小写。只改文稿和字幕。跨词替换会合并选中的词，保留整段时间。',
          'One pair per line. Longer matches come first, ignoring case. Corrections only change text and captions. Matched phrases share their original time span.',
        )}
      </p>
      <label className="term-label">
        {tr('替换词对', 'Replacement pairs')}
        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setSkip(new Set())
            setSaved(false)
            setError('')
            setLimit(50)
          }}
          spellCheck={false}
          rows={3}
          placeholder={tr('字减 => 字剪\nword cut => WordCut', 'word cut => WordCut\nlayton => Leighton')}
        />
      </label>
      <div className="studio-row local-terms">
        <small role="status">
          {saved
            ? tr('词库已保存在此浏览器。', 'Saved in this browser.')
            : tr('词库仅在点击保存后留在此浏览器。', 'Save to reuse in this browser.')}
        </small>
        <button className="link" disabled={!!data.error || draft !== text} onClick={save}>
          <BookCheck size={15} />
          {tr('保存词库', 'Save glossary')}
        </button>
      </div>
      <ErrorNote error={data.error || error} />
      {changes.length > 0 ? (
        <>
          <div className="studio-row correction-top">
            <strong>
              {tr(
                '将校正 ' + selection.reduce((sum, c) => sum + c.count, 0) + ' 处',
                selection.reduce((sum, c) => sum + c.count, 0) + ' replacements',
              )}
            </strong>
            <button
              className="link"
              onClick={() => setSkip(skip.size ? new Set() : new Set(changes.map((c) => c.first)))}
            >
              {skip.size ? tr('全选', 'Select all') : tr('全部取消', 'Deselect all')}
            </button>
          </div>
          <div className="term-list">
            {changes.slice(0, limit).map((c) => (
              <label key={c.first}>
                <input
                  type="checkbox"
                  checked={!skip.has(c.first)}
                  onChange={() =>
                    setSkip((old) => {
                      const s = new Set(old)
                      if (s.has(c.first)) s.delete(c.first)
                      else s.add(c.first)
                      return s
                    })
                  }
                />
                <time>{fmt(tokens[c.first].start, true)}</time>
                <span>{c.from}</span>
                <ArrowRight size={14} />
                <strong>{c.to}</strong>
              </label>
            ))}
            {changes.length > limit && (
              <button className="link" onClick={() => setLimit(limit + 50)}>
                {tr('查看更多', 'Show more')}
              </button>
            )}
          </div>
        </>
      ) : (
        !data.error && (
          <p className="review-copy">
            {draft.trim()
              ? tr('保留的文稿里没有需要替换的内容。', 'No matches in retained speech.')
              : tr(
                  '输入词对即可预览。删除所有行并保存可清空本机词库。',
                  'Enter pairs to preview. Save an empty list to clear the glossary.',
                )}
          </p>
        )
      )}
      <div className="actions">
        <button className="btn" onClick={close}>
          {tr('取消', 'Cancel')}
        </button>
        <button className="btn primary" disabled={!selection.length || draft !== text} onClick={accept}>
          {tr('应用校正', 'Apply corrections')}
        </button>
      </div>
    </Modal>
  )
}
