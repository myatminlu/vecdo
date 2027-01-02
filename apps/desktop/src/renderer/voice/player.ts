import { VOICE_ANSWER_RATE } from '@vecdo/protocol'

// The voice that answers in Talk, from the pieces that the engine sends on. They come faster than they are played.

export interface Player {
  /** A piece of the voice, as `sound` of `VoiceEvent` has it, after all that came before. */
  play(data: string): void
  /** It says nothing more, also not what came already. */
  hush(): void
  close(): void
}

export type OpenPlayer = () => Player

/** Before the first piece, in seconds, so that the next ones are there before it has ended. */
const LEAD = 0.08

export const openPlayer: OpenPlayer = () => {
  const context = new AudioContext({ sampleRate: VOICE_ANSWER_RATE })
  const playing = new Set<AudioBufferSourceNode>()
  /** When all that came until now is played, in the time of the context. */
  let until = 0
  const hush = () => {
    for (const source of playing) source.stop()
    playing.clear()
    until = 0
  }
  return {
    play(data) {
      const samples = samplesOf(data)
      if (samples.length === 0 || context.state === 'closed') return
      const buffer = context.createBuffer(1, samples.length, VOICE_ANSWER_RATE)
      buffer.copyToChannel(samples, 0)
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      source.onended = () => playing.delete(source)
      if (until < context.currentTime) until = context.currentTime + LEAD
      source.start(until)
      until += buffer.duration
      playing.add(source)
    },
    hush,
    close() {
      hush()
      if (context.state !== 'closed') void context.close()
    },
  }
}

/** Whole numbers of 16 bits in base64 as what the browser plays, from -1 to 1. */
export function samplesOf(data: string): Float32Array<ArrayBuffer> {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  const whole = new DataView(bytes.buffer)
  return Float32Array.from({ length: bytes.length >> 1 }, (_, at) => whole.getInt16(at * 2, true) / 32_768)
}
