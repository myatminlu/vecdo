import { VOICE_RATE } from '@vecdo/protocol'
import { base64Of } from '../composer/attachments.ts'
import type { Piece } from './microphone-worklet.ts'
import worklet from './microphone-worklet.ts?worker&url'

// The microphone of this computer, which only the window can open. What it hears goes to the engine and is kept nowhere.

export interface Microphone {
  /** Hears nothing until it is on again. It stays open. */
  mute(muted: boolean): void
  close(): void
}

/** Opens the microphone. `heard` gets 100 ms of sound each time, as `voice.sound` takes it, with how loud it is. */
export type OpenMicrophone = (parts: {
  heard: (data: string, loud: number) => void
  /** It is gone, like when the headset was taken away. */
  gone: () => void
}) => Promise<Microphone>

export const openMicrophone: OpenMicrophone = async ({ heard, gone }) => {
  const stream = await navigator.mediaDevices.getUserMedia({
    // Without its own voice from the speakers, as the docs of Google set it.
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  // The browser makes the rate that the engine takes out of the one of the microphone.
  const context = new AudioContext({ sampleRate: VOICE_RATE })
  const close = () => {
    for (const track of stream.getTracks()) track.stop()
    if (context.state !== 'closed') void context.close()
  }
  try {
    await context.audioWorklet.addModule(worklet)
    const node = new AudioWorkletNode(context, 'vecdo-microphone', {
      ...{ numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' },
    })
    node.port.onmessage = ({ data }: MessageEvent<Piece>) => heard(base64Of(new Uint8Array(data.samples)), data.loud)
    context.createMediaStreamSource(stream).connect(node)
    // Only what ends by itself says so, never `close`.
    for (const track of stream.getTracks()) track.addEventListener('ended', gone, { once: true })
    if (context.state === 'suspended') await context.resume()
  } catch (error) {
    close()
    throw error
  }
  const mute = (muted: boolean) => {
    for (const track of stream.getTracks()) track.enabled = !muted
  }
  return { mute, close }
}
