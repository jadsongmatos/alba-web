import worklet from './audio.worklet.js?url&no-inline'

const SIZE = 1024
const fresh = (fill = 0, n = SIZE) => new Uint8Array(n).fill(fill)

/** Microfone (16 kHz) e alto-falante (24 kHz) de uma conversa. onOut recebe o andamento do que está tocando */
export async function openAudio(signal: AbortSignal, onOut: (m: unknown) => void) {
  const micCtx = new AudioContext({ sampleRate: 16000 }), outCtx = new AudioContext({ sampleRate: 24000 })
  const close = () => { for (const c of [micCtx, outCtx]) if (c.state !== 'closed') c.close().catch(() => {}) }
  signal.addEventListener('abort', close, { once: true }) // também solta um resume() que o navegador deixou esperando
  await Promise.all([micCtx.audioWorklet.addModule(worklet), outCtx.audioWorklet.addModule(worklet), micCtx.resume(), outCtx.resume()])

  const heard = new AnalyserNode(micCtx, { fftSize: SIZE }), spoken = new AnalyserNode(outCtx, { fftSize: SIZE })
  const out = new AudioWorkletNode(outCtx, 'voz'), soft = new AudioWorkletNode(outCtx, 'voz')
  out.connect(outCtx.destination)
  out.connect(spoken)
  soft.connect(outCtx.destination)
  out.port.onmessage = e => onOut(e.data)

  const buf = new Float32Array(SIZE)
  // volume de 0 a 1; a raiz dele é a altura que a página original desenha
  const level = (a: AnalyserNode) => {
    a.getFloatTimeDomainData(buf)
    let e = 0
    for (const v of buf) e += v * v
    return Math.min(1, 4 * Math.sqrt(e / SIZE))
  }
  const waves = (a: AnalyserNode) => { const x = fresh(); a.getByteTimeDomainData(x); return x }
  const bands = (a: AnalyserNode) => { const x = fresh(0, SIZE / 2); a.getByteFrequencyData(x); return x }

  return {
    out: (m: unknown) => out.port.postMessage(m),
    soft: (m: unknown) => soft.port.postMessage(m),
    /** Liga o microfone; devolve a porta por onde saem os blocos de 32 ms */
    listen(stream: MediaStream) {
      const source = micCtx.createMediaStreamSource(stream), mic = new AudioWorkletNode(micCtx, 'mic'), pipe = new MessageChannel()
      mic.port.postMessage(pipe.port1, [pipe.port1])
      source.connect(heard)
      source.connect(mic).connect(new GainNode(micCtx, { gain: 0 })).connect(micCtx.destination)
      return pipe.port2
    },
    inputLevel: () => level(heard),
    outputLevel: () => level(spoken),
    inputWave: () => waves(heard),
    outputWave: () => waves(spoken),
    inputBands: () => bands(heard),
    outputBands: () => bands(spoken),
    close,
  }
}
export type Audio = Awaited<ReturnType<typeof openAudio>>

/** Toca duas notas pelo mesmo caminho da voz. Separa "o aparelho está mudo" de "a voz não foi gerada" */
export async function testSound() {
  const ctx = new AudioContext({ sampleRate: 24000 })
  try {
    await Promise.all([ctx.audioWorklet.addModule(worklet), ctx.resume()])
    const out = new AudioWorkletNode(ctx, 'voz'), n = 24000 * .7 | 0
    out.connect(ctx.destination)
    const pcm = Float32Array.from({ length: n }, (_, i) => .25 * Math.sin(2 * Math.PI * (i < n / 2 ? 523 : 784) * i / 24000) * Math.sin(Math.PI * (2 * i / n % 1)))
    await new Promise<void>(done => {
      out.port.onmessage = ({ data: d }) => { if (d.queued && d.played >= d.queued) done() }
      out.port.postMessage({ t: 'pcm', pcm })
    })
  } finally { await ctx.close() }
}
export const flatWave = () => fresh(128)
export const flatBands = () => fresh(0, SIZE / 2)
