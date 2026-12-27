// Ouvido: Silero VAD + Smart Turn, na CPU, sem esperar a GPU. Separado do worker para ser testado fora do navegador
import { logMel, melBank } from './dsp.js'

export function createEar({ ort, load, vadUrl, post }) {
  let vad, turn, state, ctx = new Float32Array(64), busy = Promise.resolve()
  const bank80 = melBank(80), sr = () => new ort.Tensor('int64', BigInt64Array.of(16000n), [])
  const once = f => busy = busy.then(f).catch(e => post({ t: 'err', m: 'ouvido: ' + (e.message || e) }))

  async function hear(x) {
    const i = new Float32Array(576)
    i.set(ctx)
    i.set(x, 64)
    ctx = x.slice(-64)
    const r = await vad.run({ input: new ort.Tensor('float32', i, [1, 576]), state, sr: sr() })
    state = r.stateN
    let e = 0
    for (const v of x) e += v * v
    post({ t: 'frame', p: r.output.data[0], rms: Math.sqrt(e / x.length), pcm: x }, [x.buffer])
  }

  async function done({ pcm, k }) { // terminou de falar? últimos 8 s, com zeros antes
    const N = 128000, x = new Float32Array(N)
    x.set(pcm.subarray(-N), N - Math.min(N, pcm.length))
    let m = 0, v = 0
    for (const a of x) m += a
    m /= N
    for (const a of x) v += (a - m) ** 2
    const g = 1 / Math.sqrt(v / N + 1e-7), y = new Float32Array(N + 400)
    for (let i = 0; i < N + 400; i++) {
      let j = i - 200
      if (j < 0) j = -j
      if (j >= N) j = 2 * N - 2 - j
      y[i] = (x[j] - m) * g
    }
    const f = logMel(y, bank80, 800, 1e-10)
    let top = -1e9
    for (const a of f) if (a > top) top = a
    for (let i = 0; i < f.length; i++) f[i] = (Math.max(f[i], top - 8) + 4) / 4
    const r = await turn.run({ input_features: new ort.Tensor('float32', f, [1, 80, 800]) })
    post({ t: 'turn', k, s: r.logits.data[0] })
  }

  return async function onmessage(d) {
    if (d.t === 'load') try {
      ort.env.wasm.numThreads = 1
      ort.env.logLevel = 'error'
      const mk = bytes => ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] })
      const r = await fetch(vadUrl) // vem com a página
      if (!r.ok) throw Error(`${r.status} ao baixar ${vadUrl}`)
      vad = await mk(new Uint8Array(await r.arrayBuffer()))
      turn = await mk(await load(d.turn, 0, () => {}))
      state = new ort.Tensor('float32', new Float32Array(256), [2, 1, 128])
      post({ t: 'ready' })
    } catch (e) { post({ t: 'fail', m: String(e.message || e) }) }
    if (d.t === 'mic') d.port.onmessage = e => once(() => hear(e.data))
    if (d.t === 'turn') once(() => done(d))
  }
}
