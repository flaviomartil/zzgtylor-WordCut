# Long WAV checks

WordCut processed one-, three- and eight-hour PCM files on disk, from incremental hashing to a streamed WAV export. The inputs contain generated tones and scripted word timings. These checks address audio I/O, edit timing and splice math. A listening panel, a browser memory trace and a transcription accuracy test answer different questions.

## Reproduce

From the repository root with Node.js 24 and npm, run one duration at a time. The script writes temporary input and output files, checks them and removes them in a `finally` block. It exits with an error if any assertion fails. No API key, additional codec or network access is needed after installation.

```sh
npm ci
node --import tsx scripts/benchmark.mjs 1
node --import tsx scripts/benchmark.mjs 3
node --import tsx scripts/benchmark.mjs 8
```

Allow at least 1 GiB, 3 GiB or 5 GiB of free temporary disk space, respectively. On Linux or macOS, set `TMPDIR` to an existing local disk directory if the default temporary volume is small or memory-backed. On Windows, use `TEMP`. Keep large files out of your checkout.

## Measured runs

Each row is one run on Linux x86-64, Node.js 24.24.0, Intel Xeon Platinum 8573C. Jobs overlapped on shared hardware. Device performance will vary.

| Input | Input bytes | Timed words | Edited duration | Output bytes | Internal joins | Max absolute error |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 h · 48 kHz stereo | 691,200,044 | 9,720 | 53:28.8 | 154,022,444 | 719 | 0.00052451 |
| 3 h · 44.1 kHz stereo | 1,905,120,044 | 29,160 | 2:40:26.4 | 462,067,244 | 2,159 | 0.00052451 |
| 8 h · 48 kHz mono | 2,764,800,044 | 77,760 | 7:07:50.4 | 1,232,179,244 | 5,759 | 0.00053235 |

| Input | Prepare | Render | Total | Peak process RSS |
| --- | ---: | ---: | ---: | ---: |
| 1 h | 5.72 s | 20.41 s | 27.59 s | 187 MiB |
| 3 h | 19.12 s | 62.65 s | 85.70 s | 233 MiB |
| 8 h | 30.72 s | 127.20 s | 164.87 s | 248 MiB |

Preparation includes opening, hashing, five seeks, project serialization, reopening the edit list against the same track and computing the plan. Render time covers the streaming WAV write. Total time includes fixture generation and output verification. RSS includes Node, the TypeScript loader, fixture generation and verification. The OS file cache is separate.

## What passes

1. [The script](../scripts/benchmark.mjs) writes every sample of a 16-bit RIFF/WAV file. A 17-second cycle of tones changes frequency each second and uses distinct channels. The eight-hour test uses mono so the source fits within the RIFF size limit.
2. [Media import](../src/media.ts) uses a disk-backed Blob, the paged PCM decoder and 24 kHz mono output. The streaming SHA-256 must match an independent hash computed while generating the input. Five out-of-order reads, including page boundaries, must agree with the source equations.
3. Each ten seconds contains 27 scripted words. The [editor](../src/edl.ts) deletes one word, leaving 30 ms of available lead-in, and shortens one pause to 300 ms. [Saving and reopening](../src/project.ts) must preserve all token fields. Each cycle must contribute exactly 213,920 output frames on average.
4. [WAV export](../src/wav.ts) must write the expected byte count and header to a file stream and return an empty Blob. The final gap ends at the recording boundary, so there is one fewer internal join than cuts.
5. For every internal join, the script reads all 720 frames spanning 15 ms before and after the cut. It compares the samples with the known source tones weighted by cosine and sine. The largest absolute error must stay below 0.005 of full scale, allowing for input quantization, resampling and output quantization. The reference uses the plan’s clip positions and a separate signal calculation.

## Local rough-cut stress check

```sh
node --import tsx scripts/benchmark.rough.mjs
```

This separate [transcript-only check](../scripts/benchmark.rough.mjs) places 77,274 timed words on an eight-hour clock, leaving the last three minutes untranscribed. Each turn deliberately repeats an identical three-word phrase and includes one filler.

The local detector returned 2,862 repeats, 2,862 fillers and 2,861 gaps. The script applied all 8,585 suggestions in a single history step, verified that the protected tail remained in the plan, reran detection with zero additional matches, and checked that undo and redo restored the complete token arrays. This is a regression check on a predictable pattern. Natural conversations need independent review for false positives.

## Still to verify

- **Browser behavior.** Repeat with compressed media in desktop browsers, including waveform scanning, simultaneous playback, IndexedDB restore and sustained writes to the browser file system. These runs use Node’s hash fallback and a file stream.
- **Real speech.** Measure alignment and tail coverage from a live Gemini request with consented material. The scripted tokens do not measure recognition accuracy, diarization or retake detection.
- **Listening and picture sync.** Audition consonants, room tone and overlapping talkers against the original. Check the first and last cuts after relinking an actual camera source in each target editor. Tone errors alone cannot establish how natural a cut sounds.
