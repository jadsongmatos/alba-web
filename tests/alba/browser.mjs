// Um navegador de mentira: Worker, AudioContext, microfone e WebGPU, só o que o motor usa. Quem testa fala pelos workers
import { vi } from 'vitest'

export function fakeBrowser() {
  const b = { workers: [], contexts: [], asked: 0, tracks: [], microphone: null, resume: async () => {} }
  class Node {
    constructor(ctx, name) {
      this.name = name
      this.sent = []
      this.port = { postMessage: m => this.sent.push(m) }
      ctx.nodes.push(this)
    }
    connect(to) { return to }
  }
  vi.stubGlobal('Worker', class {
    constructor(url) {
      this.kind = /brain/.test(url) ? 'brain' : 'ear'
      this.sent = []
      b.workers.push(this)
    }
    postMessage(m) { this.sent.push(m) }
    terminate() { this.dead = true }
    say(...all) { for (const data of all) if (!this.dead) this.onmessage({ data }) }
    asked(t) { return this.sent.filter(m => m.t === t) }
  })
  vi.stubGlobal('AudioContext', class {
    state = 'running'
    nodes = []
    audioWorklet = { addModule: async url => { this.module = url } }
    constructor({ sampleRate }) { this.sampleRate = sampleRate; b.contexts.push(this) }
    resume() { return b.resume() }
    async close() { this.state = 'closed' }
    createMediaStreamSource() { return new Node(this, 'fonte') }
  })
  vi.stubGlobal('AudioWorkletNode', Node)
  vi.stubGlobal('GainNode', Node)
  vi.stubGlobal('AnalyserNode', class extends Node {
    constructor(ctx, { fftSize }) { super(ctx, 'medidor'); this.fftSize = fftSize; this.at = ctx.sampleRate === 16000 ? .05 : .1 }
    getFloatTimeDomainData(x) { x.fill(this.at) }
    getByteTimeDomainData(x) { x.fill(128 + 128 * this.at) }
    getByteFrequencyData(x) { x.fill(7) }
  })
  vi.stubGlobal('location', { protocol: 'https:', search: '' })
  vi.stubGlobal('document', { baseURI: 'https://site/alba-web/' })
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('top', globalThis)
  vi.stubGlobal('navigator', {
    gpu: {}, storage: { persist: async () => true },
    mediaDevices: {
      async getUserMedia() {
        b.asked++
        if (b.microphone) throw new DOMException('', b.microphone)
        const track = { enabled: true, stop() { this.stopped = true } }
        b.tracks.push(track)
        return { getTracks: () => [track] }
      },
    },
  })
  const last = kind => b.workers.filter(w => w.kind === kind).at(-1)
  return Object.defineProperties(b, Object.getOwnPropertyDescriptors({ // assign leria os get agora
    get ear() { return last('ear') },
    get brain() { return last('brain') },
    get out() { return b.contexts.at(-1).nodes.find(n => n.name === 'voz') },
    load() { b.brain.say({ t: 'alive' }, { t: 'ready', half: true, wbits: 4 }); b.ear.say({ t: 'alive' }, { t: 'ready' }) },
    /** n blocos de 32 ms do microfone, com esta probabilidade de voz */
    frames(n, p) { for (let i = 0; i < n; i++) b.ear.say({ t: 'frame', p, rms: p / 10, pcm: new Float32Array(512).fill(p) }) },
    /** o ouvido responde à última pergunta */
    turn(s) { b.ear.say({ t: 'turn', k: b.ear.asked('turn').at(-1).k, s }) },
    /** o alto-falante conta quanto já tocou */
    played(n) { b.out.port.onmessage({ data: { played: n, queued: b.out.sent.filter(m => m.t === 'pcm').reduce((s, m) => s + m.pcm.length, 0), rms: .1, end: false } }) },
  }))
}
