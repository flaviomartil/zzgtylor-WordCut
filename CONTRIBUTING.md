# Contributing to WordCut

Start with the [English demo](https://zzgtylor.github.io/WordCut/) or the Chinese sample under **Import**. Both work without an API key. To test on-device transcription, download the [short reading](./public/voice/before.wav) and import the WAV on its own.

## A useful first contribution

- **Test a local export.** Import [the example video](./public/examples/before.mp4) with [its word timings](./public/examples/words.json). Follow the [manual cut](./docs/case-study.md#repeat-the-edit), export MP4 and compare the frame counters. Include your browser version, resolution and any visible drift.
- **Try a timeline round trip.** Cut a phrase in a short test clip you own, export FCPXML or FCP 7 XML and relink the original. Compare a cut near the beginning and one near the end. Report the editor version, frame rate and any drift in frames.
- **Check the edit by ear.** Find a clipped consonant, click or awkward pause. Give the exact words and time in a bundled example. Compare the preview to an exported WAV.
- **Improve a language.** Give two short invented sentences where the same word is a hesitation in one and meaningful in the other. Ambiguous words should stay opt-in.

[Open an issue](https://github.com/zzgtylor/WordCut/issues/new) with steps, expected behavior, actual behavior and browser version. Public issues are searchable. Use synthetic examples. Omit keys, personal paths, raw recordings and project JSON, which can include deleted speech.

## Send a patch

Use Node.js 24 and npm. The first run of the development server or build downloads and verifies the local Whisper files. Fork and clone the repository, then run these commands from its root.

```sh
npm ci
npm run dev
```

Keep changes focused. Add a regression test for timing or export fixes and update both UI languages when changing visible copy. Run the following before opening a pull request.

```sh
npm test
npm run build
```

For an end-to-end check after the build, run `npm run test:browser` with stable Chrome installed and port 4198 available. To use Chrome for Testing, point `WORDCUT_CHROME` to the browser executable. The tests use bundled media and need no API key.

Describe what changed and how you verified it. For UI work, a screenshot of the bundled demo helps. Keep generated files, credentials and private media out of commits.

## 中文贡献说明

欢迎用中文提交问题或补丁。可以用示例试一次本地转写、MP4 导出或时间轴回链，也可以提供一个吞字的剪口或容易误删的词。请附上复现步骤、浏览器或剪辑软件版本、预期与实际效果。优先使用内置示例，切勿上传密钥、私人音视频或包含已删台词的项目文件。修改界面时请同步中英文文案，提交前运行测试和构建。
