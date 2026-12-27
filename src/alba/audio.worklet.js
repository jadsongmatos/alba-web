// Microfone e alto-falante. Vai para a página como está, sem empacotar
registerProcessor('mic', class extends AudioWorkletProcessor { // blocos de 32 ms a 16 kHz
  constructor() {
    super()
    this.b = new Float32Array(512)
    this.n = 0
    this.port.onmessage = e => this.out = e.data
  }
  process([i]) {
    const x = i[0]
    if (x && this.out) for (const v of x) {
      this.b[this.n++] = v
      if (this.n === 512) { this.out.postMessage(this.b); this.b = new Float32Array(512); this.n = 0 }
    }
    return true
  }
})
registerProcessor('voz', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.q = []
    this.at = 0
    this.played = 0
    this.queued = 0
    this.g = 1
    this.to = 1
    this.rate = 0
    this.end = false
    this.e = 0
    this.c = 0
    this.port.onmessage = ({ data: d }) => {
      if (d.t === 'pcm') { if (this.end) this.reset(); this.q.push(d.pcm); this.queued += d.pcm.length }
      if (d.t === 'gain') { this.to = d.g; this.rate = Math.abs(d.g - this.g) / (d.s * sampleRate) }
      if (d.t === 'stop') { this.to = 0; this.rate = Math.max(this.g, .01) / (d.s * sampleRate); this.end = true }
      if (d.t === 'new') this.reset()
    }
  }
  reset() { this.q = []; this.at = 0; this.played = 0; this.queued = 0; this.g = this.to = 1; this.end = false }
  process(_, [o]) {
    const y = o[0]
    for (let i = 0; i < y.length; i++) {
      if (this.g !== this.to) this.g = this.g < this.to ? Math.min(this.to, this.g + this.rate) : Math.max(this.to, this.g - this.rate)
      if (this.end && this.g === 0) { this.q = []; break }
      if (!this.q.length) break
      y[i] = this.q[0][this.at++] * this.g
      this.e += y[i] ** 2
      this.played++
      if (this.at >= this.q[0].length) { this.q.shift(); this.at = 0 }
    }
    for (let k = 1; k < o.length; k++) o[k].set(y)
    if ((this.c += y.length) >= 768) {
      this.port.postMessage({ played: this.played, queued: this.queued, rms: Math.sqrt(this.e / this.c), end: this.end })
      this.c = 0
      this.e = 0
    }
    return true
  }
})
