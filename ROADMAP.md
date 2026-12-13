# WordCut roadmap · 公开路线图

[Try WordCut](https://zzgtylor.github.io/WordCut/) · [Open issues](https://github.com/zzgtylor/WordCut/issues) · [First contributions](https://github.com/zzgtylor/WordCut/labels/good%20first%20issue) · [Help wanted](https://github.com/zzgtylor/WordCut/labels/help%20wanted)

## [Studio preview · document editing](./docs/studio-preview.md)

The Studio preview adds local CPU mode, audible-gap checks, selective transcription, looped fine trimming, waveform cuts, original stereo rendering for long files, a media clipboard, paragraph reordering, speaker grouping, subtitle import, glossary corrections, styled MP4 subtitles, highlights and multi-source editing. Try the preview with a copy of a real project. Check cut boundaries, speaker labels, reconnecting files and the final rendered result before wider release.

## [Version 0.4.2 — Reliability Update](./docs/v0.4.2.md)

- Protect short answers, negations, shared speech and uncertain gaps. Preserve audio outside picture boundaries and recover compatible drafts after decoder changes.
- New imports default to Whisper Base. Correct a word without moving its timestamps. [Compare the two local models on the same recording](./docs/v0.4.2.md#evidence-and-limits).

## [Version 0.4.1](./docs/v0.4.1.md)

- MP3 frame indexing, protected recovery of missing tails, clean clipboard text, individual review of gaps over five seconds and safeguards for unsaved work.
- Model transfer progress, background verification during preview, resumable local jobs, Whisper Base and simplified Chinese, synchronized picture preview, and MP4 codec and size checks.

## Available in 0.4

- **[Local transcription](./README.md#local-transcription)** runs Whisper Tiny or Base on the device. Start with the first minute and continue without losing edits. Until then, the rest of the recording stays locked and intact.
- **[AI Rough Cut](./README.md#try-ai-rough-cut)** can open as soon as transcription finishes. Review repeats, fillers and long pauses, listen to each join and undo the batch in one step. Checking for retakes with Gemini is optional.
- **[Direct MP4 export](./README.md#export-a-finished-mp4)** renders H.264 video and AAC audio in compatible browsers. XML handoff is still available.
- **Reproducible edits.** [Listen to a human reader](https://zzgtylor.github.io/WordCut/voice/) and [watch a cut rebuilt from XML](https://zzgtylor.github.io/WordCut/examples/). Both include downloadable inputs, outputs and edit information.
- **Large-file checks.** [One-, three- and eight-hour WAV runs](./docs/benchmarks.md) cover disk-backed decoding, hashing, seeking, project replay and streaming output in Node. The inputs are generated tones with scripted timings.

## Next · establish reliability

For each result, report the tested version, source, steps and observed limits. Two checks matter especially for this release.

1. **Local recognition.** Try the same short English and Mandarin recording on WebGPU and WebAssembly. Compare first-run and cached startup times, names, word boundaries and the join at 60 seconds after resuming.
2. **Direct video export.** Compare a portrait phone clip and a constant-rate camera clip. Check rotation and sync at the first and last cuts. Record browser, OS, codec support and whether a large export saved to disk.

| Question | Evidence so far | What would close the gap |
| --- | --- | --- |
| Does transcription reach the last word? | Response fixtures and a 120-second tail guard | [#1](https://github.com/zzgtylor/WordCut/issues/1) Live Gemini samples in English and Mandarin with independent end-time checks |
| Can a creator finish a long session? | Three [disk-backed runs](./docs/benchmarks.md) | [#2](https://github.com/zzgtylor/WordCut/issues/2) Browser memory traces, last-minute seeks, draft recovery and export on compressed input |
| Does a timeline survive relinking? | [559 decoded frames checked](./docs/case-study.md) after FFmpeg reconstruction | [#3](https://github.com/zzgtylor/WordCut/issues/3) Final Cut Pro, Resolve and Premiere import reports with first and last frame numbers |
| Do the joins sound natural? | [One human speech cut](./docs/listening.md) and numerical overlap checks | [#4](https://github.com/zzgtylor/WordCut/issues/4) Blind comparisons of consonants, breaths and ambient sound |
| Can Rough Cut distinguish repetition from emphasis? | [Local unit tests](./tests/rough.test.ts) and synthetic stress test | [#8](https://github.com/zzgtylor/WordCut/issues/8) Labeled human examples and false positives separated by detection method |

## Small contributions welcome now

- [#5 · Filler words](https://github.com/zzgtylor/WordCut/issues/5) Protect meaningful uses of Chinese connectors with regression examples.
- [#6 · Import guide](https://github.com/zzgtylor/WordCut/issues/6) Help a new user pair a local recording with word timings in English or Chinese.
- [#7 · Captions](https://github.com/zzgtylor/WordCut/issues/7) Check line breaks around mixed scripts, emoji and punctuation.

## Later · guided by those results

Prioritize failures that lose edits or corrupt timing. Use the listening and relinking reports to refine trim controls, variable-frame-rate guidance and timeline adapters. No delivery dates are promised.

## 中文

[工作室预览版](./docs/studio-preview.md#中文)新增 12 项文稿剪辑工具，支持波形选区与长录音立体声导出。可直接[打开字剪](https://zzgtylor.github.io/WordCut/)试用。验证重点包括未转写的人声、真实访谈中的说话人区分、多素材重排和成片同步。

0.4.2 增加重叠发言与识别冲突保护、逐词校正、音视频时长校验和草稿恢复。0.4.1 加强了 MP3 尾段、复制、长停顿和自动保存保护。默认在本机转写，可以先试剪一分钟，再继续转写并保留修改。转写后可直接检查粗剪建议，支持的浏览器还能导出 MP4。接下来重点验证本地转写准确率、续转边界、手机竖屏素材和导出后的音画同步，同时继续跟踪真实 Gemini 转写、长时间会话、剪辑软件回链、盲听和误删率。上表列出了已有证据与待验证的范围。想参与可以从第 5、6、7 项开始，欢迎中文反馈。请勿在公开讨论中提交密钥、私人录音或含删减内容的工程。
