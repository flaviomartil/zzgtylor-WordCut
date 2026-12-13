import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { groupImports, readGroups, resolveAssets } from '../src/materials'
import { join, renderTrack } from '../src/sequence'
import { openDocument, projectData } from '../src/project'
import { defaultStyle, paintCaption } from '../src/captionStyle'

async function sources() {
  const wav = async (name: string) =>
    new File([await readFile('public/voice/' + name + '.wav')], name + '.wav', { type: 'audio/wav' })
  return { first: await wav('before'), second: await wav('after') }
}
const cue = new File(['1\n00:00:00,000 --> 00:00:02,000\n[Host] First sentence.\n'], 'before.srt')
const web = new File(['WEBVTT\n\n00:00:00.000 --> 00:00:03.000\n<v Guest>Second sentence.\n'], 'after.vtt')
const signal = new AbortController().signal
test('multiple real recordings pair by name and reopen from an out-of-order backup by content', async () => {
  const { first, second } = await sources()
  const batch = groupImports([web, first, cue, second])
  const status: string[] = []
  const result = await readGroups(batch, 0, signal, (s) => status.push(s))
  try {
    assert.ok(status.some((s) => s.startsWith('2 / 2')))
    const doc = join(result.clips)
    assert.deepEqual(
      doc.tokens.filter((t) => t.kind === 'word').map((t) => [t.text, t.speaker]),
      [
        ['First sentence.', 'Host'],
        ['Second sentence.', 'Guest'],
      ],
    )
    assert.ok(doc.tokens.some((t) => t.audible))
    const track = renderTrack(result.sources, doc.sequence)
    const data = JSON.parse(projectData(track, doc.tokens))
    const renamed = new File([first], 'renamed.wav', { type: 'audio/wav' })
    const matched = await resolveAssets(data.assets, [second, web, renamed], [], signal)
    try {
      assert.deepEqual(
        matched.map((t) => t.name),
        ['renamed.wav', 'after.wav'],
      )
      const opened = openDocument(data, matched[0], matched.slice(1))
      assert.deepEqual(opened.tokens, doc.tokens)
      assert.deepEqual(opened.sequence, doc.sequence)
    } finally {
      matched.forEach((t) => t.buffer.dispose?.())
    }
  } finally {
    result.sources.forEach((t) => t.buffer.dispose?.())
  }
})
test('appending a sidecar and an untimed clip keeps their independent source IDs and rejects incomplete batches', async () => {
  const { first, second } = await sources()
  const words = new File(
    [JSON.stringify([{ text: 'Start', start: 0, end: 1, speaker: 'A' }])],
    'before.json',
  )
  const groups = groupImports([first, words, second])
  const result = await readGroups(groups, 4, signal, () => {})
  try {
    assert.deepEqual(
      result.clips.map((c) => c.sequence[0].asset),
      [4, 5],
    )
    assert.equal(result.clips[0].tokens[0].text, 'Start')
    assert.equal(result.clips[1].tokens[0].mediaOnly, true)
  } finally {
    result.sources.forEach((t) => t.buffer.dispose?.())
  }
  await assert.rejects(
    readGroups(groups, 0, AbortSignal.abort(), () => {}),
    { name: 'AbortError' },
  )
  await assert.rejects(
    readGroups(
      [
        { file: first, data: cue },
        { file: second, data: new File(['{}'], 'after.json') },
      ],
      0,
      signal,
      () => {},
    ),
  )
  await assert.rejects(resolveAssets([{ sha256: 'x', name: 'test' }], [], [], signal))
})
test('burn-in paints the same wrapped Unicode lines in three positions and restores the drawing state', () => {
  for (const [position, theme] of [
    ['top', 'ink'],
    ['middle', 'outline'],
    ['bottom', 'gold'],
  ] as const) {
    let saved = 0,
      outlines = 0,
      boxes = 0
    const rows: { text: string; y: number; color: string }[] = []
    const context = {
      canvas: { width: 720, height: 1280 },
      font: '',
      fillStyle: '',
      save() {
        saved++
      },
      restore() {
        saved--
      },
      measureText(s: string) {
        return { width: Array.from(s).length * Number(this.font.match(/(\d+)px/)![1]) * 0.9 }
      },
      fillText(text: string, x: number, y: number) {
        assert.equal(x, 360)
        rows.push({ text, y, color: this.fillStyle })
      },
      fillRect(x: number, y: number, w: number, h: number) {
        assert.ok(x >= 0 && y >= 0 && x + w <= 720 && y + h <= 1280)
        boxes++
      },
      strokeText() {
        outlines++
      },
    }
    const sentence = '[林夏] 今天我们试着把文稿里的一段话移动到视频开头。🎧'
    const ctx = context as unknown as CanvasRenderingContext2D
    paintCaption(ctx, '', defaultStyle)
    assert.equal(rows.length, 0)
    paintCaption(ctx, sentence, { ...defaultStyle, theme, position, size: 'large' })
    assert.equal(saved, 0)
    assert.ok(rows.length >= 2)
    assert.equal(
      rows
        .map((r) => r.text)
        .join('')
        .replace(/\s/g, ''),
      sentence.replace(/\s/g, ''),
    )
    assert.equal(rows[0].color, theme === 'gold' ? '#ffde59' : 'white')
    assert.equal(boxes, theme === 'ink' ? rows.length : 0)
    assert.equal(outlines, theme === 'ink' ? 0 : rows.length)
    const center = (rows[0].y + rows.at(-1)!.y) / 2
    assert.ok(position === 'top' ? center < 400 : position === 'middle' ? center === 640 : center > 880)
  }
})
