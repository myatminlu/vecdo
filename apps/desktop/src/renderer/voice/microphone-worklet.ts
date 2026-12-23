// Runs in the thread of the sound: cuts what the microphone hears into the pieces that the engine takes, 100 ms each, as
// whole numbers of 16 bits. The context runs at `VOICE_RATE` already, so nothing is resampled here.

// What the thread of the sound has, which the types of the window do not know.
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void

/** 100 ms at 16,000 samples a second. */
const PIECE = 1_600

/** A piece, and how loud it is, from 0 to 1. */
export interface Piece {
  samples: ArrayBuffer
  loud: number
}

class Microphone extends AudioWorkletProcessor {
  #samples = new Int16Array(PIECE)
  #at = 0
  #sum = 0

  /** Called with each 128 samples. `true`: it goes on, also while the microphone gives nothing. */
  process([input]: Float32Array[][]): boolean {
    for (const sample of input?.[0] ?? []) {
      const kept = Math.max(-1, Math.min(1, sample))
      this.#sum += kept * kept
      this.#samples[this.#at++] = Math.round(kept * 32_767)
      if (this.#at < PIECE) continue
      const piece: Piece = { samples: this.#samples.buffer, loud: Math.sqrt(this.#sum / PIECE) }
      this.port.postMessage(piece, [piece.samples])
      this.#samples = new Int16Array(PIECE)
      this.#at = 0
      this.#sum = 0
    }
    return true
  }
}

registerProcessor('vecdo-microphone', Microphone)
