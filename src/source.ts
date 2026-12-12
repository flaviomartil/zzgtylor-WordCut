/** A seekable, bounded-memory PCM reader. All indices are in source frames. */
export interface AudioSource {
  sampleRate: number
  numberOfChannels: number
  length: number
  duration: number
  read(startFrame: number, endFrame: number): Promise<Float32Array[]>
  peaks: Float32Array
  dispose?: () => void
  onPeaks?: (fn: () => void) => () => void
}
