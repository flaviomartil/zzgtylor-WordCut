import { editedAt, needsSpace, type Plan, type Token } from './edl'
import { tr } from './i18n'
import type { Track } from './project'

type Subtitle = 'srt' | 'vtt'
type Timeline = 'fcpxml' | 'xml'
type Options = { fps?: number; path?: string }
type Cue = { speaker: string; text: string; start: number; end: number }

function clean(s: string) {
  // Remove invalid XML characters and prevent a forged extra cue via newlines.
  return s
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

function escapeText(s: string) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function xml(s: string) {
  return escapeText(clean(s)).replaceAll('"', '&quot;').replaceAll("'", '&apos;')
}

const two = (n: number) => String(n).padStart(2, '0')
function timestamp(ms: number, format: Subtitle) {
  const time = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    .map(two)
    .join(':')
  return time + (format === 'srt' ? ',' : '.') + String(ms % 1000).padStart(3, '0')
}

// Approximate double-width glyphs in CJK without splitting a word or an emoji.
function width(value: string) {
  let size = 0
  for (const glyph of value)
    size += /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}、。！？：；，]/u.test(
      glyph,
    )
      ? 2
      : 1
  return size
}

function cues(tokens: Token[], plan: Plan) {
  const out: Cue[] = []
  const lastMs = Math.round(plan.total * 1000)
  const toMs = (time: number) => Math.max(0, Math.min(lastMs, Math.round(editedAt(plan, time) * 1000)))
  let current: Cue | undefined
  let columns = 0
  for (const t of tokens) {
    if (t.deleted || t.kind !== 'word') continue
    const body = clean(t.text)
    if (!body) continue
    const start = toMs(t.start)
    const end = toMs(t.end)
    if (end <= start) continue
    const speaker = clean(t.speaker)
    const size = width(body)
    const space = current && needsSpace(current.text, body) ? ' ' : ''
    // All gap tests are in the edited clock, including pauses shortened by the user.
    if (
      !current ||
      speaker !== current.speaker ||
      start < current.end ||
      start - current.end >= 500 ||
      end - current.start > 6000 ||
      columns + space.length + size > 70
    ) {
      current = { speaker, text: body, start, end }
      columns = size
      out.push(current)
    } else {
      current.text += space + body
      current.end = Math.max(current.end, end)
      columns += size + space.length
    }
    if (/[。！？!?…\.]["'”’」』）》)]*$/u.test(body) || (columns >= 30 && /[，、,;；:：]$/u.test(body)))
      current = undefined
  }
  return out
}

/** Both subtitle types carry visible speaker labels, even in players lacking WebVTT voice styling. */
export function captions(tokens: Token[], plan: Plan, format: Subtitle): string {
  const rows = cues(tokens, plan)
  if (!rows.length)
    throw new Error(
      tr(
        '没有可导出的字幕，请恢复部分发言。',
        'Restore at least one spoken word before exporting captions.',
      ),
    )
  const blocks = rows.map((cue, i) => {
    const when = timestamp(cue.start, format) + ' --> ' + timestamp(cue.end, format)
    const body = (cue.speaker ? '[' + cue.speaker + '] ' : '') + cue.text
    return (format === 'srt' ? String(i + 1) + '\n' : '') + when + '\n' + escapeText(body)
  })
  return (format === 'vtt' ? 'WEBVTT\n\n' : '') + blocks.join('\n\n') + '\n\n'
}

// https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/FinalCutPro_XML/FrameRate/FrameRate.html
export const timelineRates = [23.976, 24, 25, 29.97, 30, 47.952, 48, 50, 59.94, 60, 100, 119.88, 120]
type Rate = { base: number; numerator: number; denominator: number }
function rateFor(value: number): Rate {
  const base = Math.round(value)
  const ntsc = [24, 30, 48, 60, 120].includes(base) && Math.abs(value - (base * 1000) / 1001) < 0.006
  if (!Number.isFinite(value) || base < 1 || base > 240 || (!ntsc && Math.abs(value - base) > 0.005)) {
    throw new Error(tr('请选择与原片匹配的固定帧率。', 'Select a constant frame rate matching the source.'))
  }
  return { base, numerator: ntsc ? base * 1000 : base, denominator: ntsc ? 1001 : 1 }
}

// Browsers supply File.name but omit the actual filesystem path. With no path
// specified, emit an offline file URL and let the editor relink the original.
function mediaUrl(fileName: string, path?: string) {
  const invalid = () =>
    new Error(
      tr(
        '请填写原片的绝对路径或留空，导入后重新链接。',
        'Enter an absolute local source path or leave it blank and relink after import.',
      ),
    )
  let local = path?.trim() || '/' + fileName.split(/[\\/]/).at(-1)
  if (/^file:/i.test(local)) {
    try {
      const url = new URL(local)
      if (url.host || url.search || url.hash) throw invalid()
      local = decodeURIComponent(url.pathname)
    } catch {
      throw invalid()
    }
  }
  if (/^[a-z]:[\\/]/i.test(local)) local = '/' + local.replaceAll('\\', '/')
  if (
    !local.startsWith('/') ||
    local.startsWith('//') ||
    local.endsWith('/') ||
    /[\u0000-\u001f]/.test(local)
  )
    throw invalid()
  const parts = local.split('/')
  if (parts.some((part) => part === '..' || part === '.')) throw invalid()
  return (
    'file://' +
    parts.map((part, i) => (i === 1 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part))).join('/')
  )
}

type Segment = { offset: number; source: number; length: number }
export function frameEdits(plan: Plan, duration: number, rate: Rate) {
  const frame = (seconds: number) => Math.round((seconds * rate.numerator) / rate.denominator)
  const sourceLength = frame(duration)
  const length = frame(plan.total)
  if (!plan.clips.length || length < 1 || length > sourceLength)
    throw new Error(
      tr(
        '没有足够的内容生成时间轴，请至少保留一帧。',
        'Keep at least one frame before exporting a timeline.',
      ),
    )
  let offset = 0
  let sourceEnd = 0
  const segments: Segment[] = []
  // Round cumulative boundaries only. Rounding each clip's length independently
  // can make the NLE and subtitle clock drift by seconds after hundreds of cuts.
  for (let i = 0; i < plan.clips.length; i++) {
    const clip = plan.clips[i]
    const end = i + 1 < plan.clips.length ? frame(plan.clips[i + 1].offset) : length
    const count = end - offset
    if (count <= 0) continue
    // Avoid repeating source frames at a sub-frame gap. Reserve sufficient
    // frames for subsequent clips when a final cut touches the end of the file.
    const source = Math.max(sourceEnd, Math.min(frame(clip.start), sourceLength - (length - offset)))
    const prev = segments.at(-1)
    if (prev && source === sourceEnd) prev.length += count
    else segments.push({ offset, source, length: count })
    sourceEnd = source + count
    offset = end
  }
  return { sourceLength, length, segments }
}

function describe(track: Track, plan: Plan, options: Options) {
  const rate = rateFor(options.fps ?? track.video?.fps ?? 30)
  const sound = track.audio ?? track.buffer
  const edits = frameEdits(plan, track.duration, rate)
  // These XML dialects only reference original footage. They don't include
  // the black frames that MP4 can synthesize for audio-only sections.
  if (track.picture) {
    const fps = rate.numerator / rate.denominator
    const first = Math.round(track.picture.start * fps)
    const end = Math.round(track.picture.end * fps)
    if (edits.segments.some((s) => s.source < first || s.source + s.length > end))
      throw new Error(
        tr(
          '所选片段包含没有画面的音频，XML 无法补黑帧。请导出 MP4 或音频，或剪掉这些片段。',
          'The edit includes audio without picture. XML cannot add black frames. Export MP4 or audio, or trim those sections.',
        ),
      )
  }
  return {
    rate,
    ...edits,
    video: !!track.video,
    width: track.video?.width ?? 1920,
    height: track.video?.height ?? 1080,
    channels: sound.numberOfChannels,
    hz: sound.sampleRate,
    url: xml(mediaUrl(track.name, options.path)),
    title: xml(track.title),
    name: xml(track.name),
  }
}
type Description = ReturnType<typeof describe>

// https://developer.apple.com/documentation/professional-video-applications/describing-final-cut-pro-items-in-fcpxml
function fcpxml(m: Description) {
  const time = (frames: number) => {
    const n = frames * m.rate.denominator,
      d = m.rate.numerator
    return n % d === 0 ? String(n / d) + 's' : n + '/' + d + 's'
  }
  const format = m.video ? 'r1' : 'r3'
  const clips = m.segments.map(
    ({ offset, source, length }) =>
      `        <asset-clip ref="r2" name="${m.name}" offset="${time(offset)}" start="${time(source)}" duration="${time(length)}" audioRole="dialogue"/>`,
  )
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '<fcpxml version="1.10">',
    '  <resources>',
    `    <format id="r1" frameDuration="${time(1)}" width="${m.width}" height="${m.height}" fieldOrder="progressive"/>`,
    ...(m.video ? [] : ['    <format id="r3" name="FFFrameRateUndefined"/>']),
    `    <asset id="r2" name="${m.name}" start="0s" duration="${time(m.sourceLength)}" hasVideo="${Number(m.video)}" format="${format}" hasAudio="1" audioSources="1" audioChannels="${m.channels}" audioRate="${m.hz}">`,
    `      <media-rep kind="original-media" src="${m.url}"/>`,
    '    </asset>',
    '  </resources>',
    `  <project name="${m.title}">`,
    `    <sequence format="r1" duration="${time(m.length)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">`,
    '      <spine>',
    ...clips,
    '      </spine>',
    '    </sequence>',
    '  </project>',
    '</fcpxml>',
    '',
  ].join('\n')
}

// Premiere imports legacy FCP 7 XML, which is a different dialect from .fcpxml.
// Keep all video/audio edit points linked and reference one shared media file.
function xmeml(m: Description) {
  const ntsc = m.rate.denominator === 1001 ? 'TRUE' : 'FALSE'
  const rate = `<rate><timebase>${m.rate.base}</timebase><ntsc>${ntsc}</ntsc></rate>`
  const tc = `<timecode>${rate}<frame>0</frame><displayformat>NDF</displayformat></timecode>`
  const video = `<samplecharacteristics>${rate}<width>${m.width}</width><height>${m.height}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics>`
  const audio = `<samplecharacteristics><depth>16</depth><samplerate>${m.hz}</samplerate></samplecharacteristics>`
  const path = m.url.replace('file:///', 'file://localhost/')
  const file = [
    `<file id="file-1"><name>${m.name}</name><pathurl>${path}</pathurl>`,
    `${rate}<duration>${m.sourceLength}</duration>${tc}<media>`,
    m.video ? `<video>${video}</video>` : '',
    `<audio>${audio}<channelcount>${m.channels}</channelcount></audio></media></file>`,
  ].join('')
  const sources = Array.from({ length: m.channels }, (_, i) => ({ kind: 'audio', index: i + 1 }))
  if (m.video) sources.unshift({ kind: 'video', index: 1 })
  function lane(n: number) {
    const { kind, index } = sources[n]
    const rows = m.segments.map((s, i) => {
      const id = (k: number) => 'clipitem-' + (k * m.segments.length + i + 1)
      const links =
        sources.length === 1
          ? []
          : sources.map((src, k) => {
              const pair = m.channels === 2 && src.kind === 'audio' ? '<groupindex>1</groupindex>' : ''
              return `          <link><linkclipref>${id(k)}</linkclipref><mediatype>${src.kind}</mediatype><trackindex>${src.index}</trackindex><clipindex>${i + 1}</clipindex>${pair}</link>`
            })
      return [
        `        <clipitem id="${id(n)}">`,
        `          <name>${m.name}</name><enabled>TRUE</enabled><duration>${m.sourceLength}</duration>${rate}`,
        `          <start>${s.offset}</start><end>${s.offset + s.length}</end><in>${s.source}</in><out>${s.source + s.length}</out>`,
        '          ' + (n === 0 && i === 0 ? file : '<file id="file-1"/>'),
        `          <sourcetrack><mediatype>${kind}</mediatype><trackindex>${index}</trackindex></sourcetrack>`,
        ...links,
        '        </clipitem>',
      ].join('\n')
    })
    return ['      <track>', ...rows, '      </track>'].join('\n')
  }
  const tracks = sources.map((_, n) => lane(n))
  const picture = m.video ? tracks.shift() : ''
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE xmeml>',
    '<xmeml version="5">',
    '  <sequence id="sequence-1">',
    `    <name>${m.title}</name><duration>${m.length}</duration>${rate}${tc}`,
    '    <media>',
    ...(picture ? [`    <video><format>${video}</format>`, picture, '    </video>'] : []),
    `    <audio><format>${audio}</format>`,
    ...tracks,
    '    </audio>',
    '    </media>',
    '  </sequence>',
    '</xmeml>',
    '',
  ].join('\n')
}

export function timelineXml(track: Track, plan: Plan, format: Timeline, options: Options = {}): string {
  const meta = describe(track, plan, options)
  return format === 'fcpxml' ? fcpxml(meta) : xmeml(meta)
}
