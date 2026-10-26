// Renderer side push-to-talk capture (PRD 9.3). getUserMedia, then 16 kHz mono 16 bit PCM, handed
// to the main process which wraps it in a WAV. The microphone exists only between start() and the
// end of the clip: the tracks are stopped the moment recording ends (PRD 14). Nothing is streamed.
import { SilenceDetector, downsample, floatTo16, rms, TARGET_RATE, type DetectorVerdict } from './audio'

export type ClipResult = { pcm: Int16Array; reason: DetectorVerdict | 'manual'; spoke: boolean }

export class Recorder {
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private processor: ScriptProcessorNode | null = null
  private chunks: Float32Array[] = []
  private detector: SilenceDetector | null = null
  private stopping = false

  constructor(
    private readonly onDone: (result: ClipResult) => void,
    private readonly onLevel: (level: number) => void = () => undefined
  ) {}

  get active(): boolean {
    return this.stream !== null
  }

  async start(): Promise<void> {
    if (this.stream) return
    this.stopping = false
    this.chunks = []
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    })
    this.context = new AudioContext()
    const source = this.context.createMediaStreamSource(this.stream)
    // ScriptProcessor is deprecated but synchronous and dependency free; for a clip of a few
    // seconds it is the simplest correct tool here.
    this.processor = this.context.createScriptProcessor(4096, 1, 1)
    this.detector = new SilenceDetector({ sampleRate: this.context.sampleRate })
    this.processor.onaudioprocess = (event) => {
      const frame = new Float32Array(event.inputBuffer.getChannelData(0))
      this.chunks.push(frame)
      this.onLevel(Math.min(1, rms(frame) * 6))
      const verdict = this.detector?.push(frame) ?? 'continue'
      if (verdict !== 'continue') void this.stop(verdict)
    }
    source.connect(this.processor)
    this.processor.connect(this.context.destination)
  }

  async stop(reason: DetectorVerdict | 'manual' = 'manual'): Promise<void> {
    if (!this.stream || this.stopping) return
    this.stopping = true
    const rate = this.context?.sampleRate ?? TARGET_RATE
    const spoke = this.detector?.spoke ?? false
    this.release()
    const total = this.chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    const merged = new Float32Array(total)
    let offset = 0
    for (const chunk of this.chunks) {
      merged.set(chunk, offset)
      offset += chunk.length
    }
    this.chunks = []
    this.onLevel(0)
    this.onDone({ pcm: floatTo16(downsample(merged, rate, TARGET_RATE)), reason, spoke })
  }

  cancel(): void {
    this.release()
    this.chunks = []
    this.onLevel(0)
  }

  private release(): void {
    if (this.processor) this.processor.onaudioprocess = null
    this.processor?.disconnect()
    for (const track of this.stream?.getTracks() ?? []) track.stop()
    void this.context?.close()
    this.processor = null
    this.stream = null
    this.context = null
  }
}
