# Contributing to WordCut

Start with the [English demo](https://zzgtylor.github.io/WordCut/) or the Chinese sample under **Import**. Both work without an API key.

## A useful first contribution

- **Try a timeline round trip.** Cut a phrase in a short test clip you own, export FCPXML or FCP 7 XML and relink the original. Compare a cut near the beginning and one near the end. Report the editor version, frame rate and any drift in frames.
- **Check the edit by ear.** Find a clipped consonant, click or awkward pause. Give the exact words and time in a bundled example. Compare the preview to an exported WAV.
- **Improve a language.** Give two short invented sentences where the same word is a hesitation in one and meaningful in the other. Ambiguous words should stay opt-in.

[Open an issue](https://github.com/zzgtylor/WordCut/issues/new) with steps, expected behavior, actual behavior and browser version. Public issues are searchable. Use synthetic examples. Omit keys, personal paths, raw recordings and project JSON, which can include deleted speech.

## Send a patch

Use Node.js 22.12+ or 24 and npm. Fork and clone the repository, then run these commands from its root.

```sh
npm ci
npm run dev
```

Keep changes focused. Add a regression test for timing or export fixes and update both UI languages when changing visible copy. Run the following before opening a pull request.

```sh
npm test
npm run build
```

Describe what changed and how you verified it. For UI work, a screenshot of the bundled demo helps. Keep generated files, credentials and private media out of commits.

## 中文贡献说明

欢迎用中文提交问题或补丁。可以从一次时间轴导入测试、一个吞字的剪口、一个容易误删的词开始。请附上复现步骤、浏览器或剪辑软件版本、预期与实际效果。优先使用内置示例，切勿上传密钥、私人音视频或包含已删台词的项目文件。修改界面时请同步中英文文案，提交前运行测试和构建。
