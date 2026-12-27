// Contas de som, usadas pelos dois workers
export class FFT { // qualquer tamanho com fatores pequenos (400 e 1280 aqui)
  constructor(n) {
    this.n = n
    this.c = new Float64Array(n)
    this.s = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      this.c[i] = Math.cos(2 * Math.PI * i / n)
      this.s[i] = -Math.sin(2 * Math.PI * i / n)
    }
    this.f = []
    for (let p = 2, m = n; m > 1;) if (m % p === 0) { this.f.push(p); m /= p } else p++
    this.R = new Float64Array(n)
    this.I = new Float64Array(n)
    this.tr = new Float64Array(8)
    this.ti = new Float64Array(8)
  }
  run(re, im) { this.a = re; this.b = im; this.rec(this.n, 0, 1, 0, 0) }
  rec(n, off, st, out, d) {
    const { R, I, c, s, tr, ti, n: N } = this
    if (n === 1) { R[out] = this.a[off]; I[out] = this.b[off]; return }
    const p = this.f[d], m = n / p, k1 = N / n, kp = N / p
    for (let q = 0; q < p; q++) this.rec(m, off + q * st, st * p, out + q * m, d + 1)
    for (let k = 0; k < m; k++) {
      for (let q = 0; q < p; q++) {
        const j = out + q * m + k, w = q * k * k1 % N
        tr[q] = R[j] * c[w] - I[j] * s[w]
        ti[q] = R[j] * s[w] + I[j] * c[w]
      }
      for (let r = 0; r < p; r++) {
        let x = 0, y = 0
        for (let q = 0; q < p; q++) {
          const w = q * r * kp % N
          x += tr[q] * c[w] - ti[q] * s[w]
          y += tr[q] * s[w] + ti[q] * c[w]
        }
        R[out + r * m + k] = x
        I[out + r * m + k] = y
      }
    }
  }
}

export const hann = n => Float64Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n))
const F400 = new FFT(400), H400 = hann(400)

export function melBank(n) { // filtros Slaney, 0 a 8 kHz, 201 faixas
  const L = Math.log(6.4) / 27
  const h2m = f => f >= 1000 ? 15 + Math.log(f / 1000) / L : 3 * f / 200
  const m2h = m => m >= 15 ? 1000 * Math.exp(L * (m - 15)) : 200 * m / 3
  const e = Array.from({ length: n + 2 }, (_, i) => m2h(h2m(8000) * i / (n + 1)))
  return Array.from({ length: n }, (_, i) => {
    const w = []
    for (let k = 0; k < 201; k++) {
      const f = k * 40, v = Math.min((f - e[i]) / (e[i + 1] - e[i]), (e[i + 2] - f) / (e[i + 2] - e[i + 1]))
      if (v > 0) w.push([k, v * 2 / (e[i + 2] - e[i])])
    }
    return w
  })
}

export function logMel(x, bank, frames, floor) { // -> [mel][quadro], achatado
  const n = bank.length, out = new Float32Array(n * frames)
  const re = new Float64Array(400), im = new Float64Array(400), P = new Float64Array(201)
  for (let t = 0; t < frames; t++) {
    for (let i = 0; i < 400; i++) re[i] = (x[t * 160 + i] || 0) * H400[i]
    F400.run(re, im)
    for (let k = 0; k < 201; k++) P[k] = F400.R[k] ** 2 + F400.I[k] ** 2
    for (let m = 0; m < n; m++) {
      let s = 0
      for (const [k, w] of bank[m]) s += w * P[k]
      out[m * frames + t] = Math.log10(Math.max(s, floor))
    }
  }
  return out
}
