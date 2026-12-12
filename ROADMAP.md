# WordCut roadmap · 公开路线图

[Try WordCut](https://zzgtylor.github.io/WordCut/) · [Open issues](https://github.com/zzgtylor/WordCut/issues) · [First contributions](https://github.com/zzgtylor/WordCut/labels/good%20first%20issue) · [Help wanted](https://github.com/zzgtylor/WordCut/labels/help%20wanted)

## Available in 0.3

- **AI Rough Cut.** Select repeats, fillers and long pauses together, listen before applying, review individual decisions and undo the batch in one step. Local rules work without a key. If you opt into Gemini, it checks retained text for retakes.
- **Reproducible edits.** [Listen to a human reader](https://zzgtylor.github.io/WordCut/voice/) and [watch a cut rebuilt from XML](https://zzgtylor.github.io/WordCut/examples/). Both include downloadable inputs, outputs and edit information.
- **Large-file checks.** [One-, three- and eight-hour WAV runs](./docs/benchmarks.md) cover disk-backed decoding, hashing, seeking, project replay and streaming output in Node. The inputs are generated tones with scripted timings.

## Next · establish reliability

We will publish a result with the tested version, input description, steps and observed limits alongside each claim. A passing synthetic check does not close a field test.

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

Prioritize failures that lose edits or corrupt timing. Then use the listening and relinking reports to decide whether to add adjustable splice handles, variable-frame-rate guidance or additional timeline adapters. No delivery dates are promised.

## 中文

当前版支持先听粗剪、逐项勾选、一次应用与撤销。接下来先验证真实转写、长时间浏览器会话、剪辑软件回链、盲听和误删率。上表列出了已有证据与待验证的范围。想参与可以从第 5、6、7 项开始，欢迎中文反馈。请勿在公开讨论中提交密钥、私人录音或含删减内容的工程。
