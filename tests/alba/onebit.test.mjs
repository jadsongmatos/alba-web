// 1 bit + LoRA na página: os bytes de cada matriz, o que fica guardado, a retomada e o carregamento, com placa, rede e cache de mentira
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { variantInfo } from '../../src/alba'
import { createBrain } from '../../src/alba/brain.js'
import { own } from '../../src/alba/download.js'
import { openDecoder, pack, toFloat16 } from '../../src/alba/onebit/convert.js'
import { G, graph, layout, R } from '../../src/alba/onebit/format.js'
import { erase, look, published } from '../../src/alba/onebit/store.js'
import { OWN } from '../../src/alba/variants.js'
import { fromFloat16 } from '../../src/loops/parts'
import { quantiza, reconstroi } from '../../src/loops/quantize'
import { random } from './world.mjs'

vi.mock('../../src/loops/quantize', async original => ({ ...(await original()), quantiza: vi.fn() }))
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('os bytes de uma matriz', () => {
  const back = code => fromFloat16(Uint16Array.of(code))[0]
  test('float16: ida e volta de todos os números, o mais próximo e o empate para o par', () => {
    const codes = Uint16Array.from({ length: 65536 }, (_, i) => i).filter(c => (c >> 10 & 31) < 31 || !(c & 1023))
    expect(Uint16Array.from(fromFloat16(codes), toFloat16)).toEqual(codes)
    const r = random(3)
    for (let i = 0; i < 20000; i++) {
      const x = Math.fround((r() - .5) * 2 ** (r() * 45 - 28)), c = toFloat16(x), off = Math.abs(back(c) - x)
      if (Math.abs(x) < 65504) for (const near of [c - 1, c + 1]) if ((near & 0x7fff) <= 0x7bff && near >= 0) expect(Math.abs(back(near) - x)).toBeGreaterThanOrEqual(off)
    }
    for (const c of [0x3c00, 0x0001, 0x03ff, 0x1234]) expect([toFloat16((back(c) + back(c + 1)) / 2), toFloat16(-(back(c) + back(c + 1)) / 2)]).toEqual([c + (c & 1), 0x8000 | c + (c & 1)])
    expect([65520, 1e9, -1e9, 2 ** -26].map(toFloat16)).toEqual([0x7c00, 0x7c00, 0xfc00, 0])
  })

  /** O caminho de volta, escrito a partir de format.js, sem olhar pack() */
  function unpack(bytes, K, N, M) {
    const { signs, scales, U, V, size } = layout(K, N, M), half = ([at, n]) => fromFloat16(new Uint16Array(bytes.slice(at, at + n).buffer)), [a, u, v] = [scales, U, V].map(half), W = new Float32Array(K * N)
    expect([bytes.length, signs[0]]).toEqual([size, 0])
    for (let k = 0; k < K; k++) for (let n = 0; n < N; n++) {
      let s = 0
      for (let m = 0; m < M; m++) {
        const scale = a[(m * N + n) * K / G + Math.floor(k / G)]
        s += bytes[(m * N + n) * K / 8 + (k >> 3)] >> (k & 7) & 1 ? scale : -scale
      }
      for (let j = 0; j < R; j++) s += u[k * R + j] * v[j * N + n]
      W[k * N + n] = s
    }
    return W
  }
  test.each([[1, 128, 64], [2, 256, 68], [3, 384, 132]])('com %i base(s), %i x %i: os bytes refazem a mesma matriz que reconstroi()', (M, K, N) => {
    const r = random(M), n64 = Math.ceil(N / 64) * 64, reals = (n, top) => fromFloat16(Uint16Array.from({ length: n }, () => toFloat16((r() - .5) * top)))
    const q = { K, N, M, G, r: R, bits: Uint32Array.from({ length: K / 32 * M * n64 }, () => r() * 2 ** 32), alfa: reals(K / G * M * n64, .1).map(Math.abs), U: reals(K * R, .1), V: reals(R * N, 1) }
    expect(unpack(pack(q), K, N, M)).toEqual(reconstroi(q)) // os números já cabem em float16: igual até o último bit
  })
})

/* ---------- o que este aparelho guarda, com três matrizes pequenas ---------- */
const BASE = 'https://pesos/resolve/abc123/', PAGE = 'https://site/alba-web/#conversa', K = 128, N = 64, BYTES = 2 * K * N, SIZE = layout(K, N, 3).size
const LIST = {
  source: ['onnx/cheio', 'onnx/cheio_1'],
  parts: [['0.mlp.gate_proj', K, N, 0, 1000], ['0.conv.in_proj', K, N, 0, 1000 + BYTES], ['1.attn.q_proj', K, N, 1, 0]],
  rest: { 16: { file: 'onnx/quatro16', size: 152, segments: [[10, 100], [400, 52]] }, 32: { file: 'onnx/quatro32', size: 7, segments: [[3, 7]] } },
}
let files, disk, asked, gpu, net, site // site: o que ele publica já convertido com 3 bases, por nome

class Store {
  kept = new Map()
  async match(url) { const x = this.kept.get(url); return x && new Response(x.bytes, { headers: x.headers }) }
  async put(url, r) { if (disk.full) throw new DOMException('Unexpected internal error.', 'UnknownError'); this.kept.set(url, { bytes: new Uint8Array(await r.arrayBuffer()), headers: [...r.headers] }) }
  async keys() { return [...this.kept.keys()].map(url => ({ url })) }
  async delete(url) { return this.kept.delete(url) }
}
const mine = () => [...disk.stores.get('alba-1bit-1').kept]
/** O laço de mentira: três passes, e um resultado que depende da matriz inteira. broken(número da chamada) pode lançar um erro */
let broken
const mean = W => W.reduce((s, x) => s + Math.abs(x), 0) / W.length
const loop = async (device, W, K, N, { M, G, r, aoPassar }) => {
  const call = vi.mocked(quantiza).mock.calls.length
  gpu.log.push(`laço ${call}`)
  for (let pass = 1; pass <= 3; pass++) { await new Promise(ok => setTimeout(ok, 5)); if (pass === 2) broken?.(call); aoPassar(pass, 20, .5 / pass, 5) }
  gpu.log.push(`fim ${call}`)
  return { K, N, M, bits: new Uint32Array(K / 32 * M * 64), alfa: new Float32Array(K / G * M * 64).fill(mean(W)), U: new Float32Array(K * r), V: new Float32Array(r * N), erros: [.5, .25, .5 / 3] }
}
/** O que o laço de mentira faz de uma matriz, já nos bytes de format.js */
const expected = ([, , , from, start], M) => {
  const W = fromFloat16(new Uint16Array(files[BASE + LIST.source[from]].slice(start, start + BYTES).buffer))
  return pack({ K, N, M, bits: new Uint32Array(K / 32 * M * 64), alfa: new Float32Array(M * 64).fill(mean(W)), U: new Float32Array(K * R), V: new Float32Array(R * N) })
}

beforeEach(() => {
  const r = random(8), bytes = n => Uint8Array.from({ length: n }, (_, i) => i & 1 ? r() * 64 : r() * 256) // o byte alto, menor que 64: float16 pequenos
  files = { [BASE + 'onnx/cheio']: bytes(1000 + 2 * BYTES + 9), [BASE + 'onnx/cheio_1']: bytes(BYTES + 5), [BASE + 'onnx/quatro16']: bytes(600), [BASE + 'onnx/quatro32']: bytes(20) }
  asked = []
  net = { fails: 0, now: 0, most: 0 }
  site = {}
  broken = null
  gpu = { log: [], open: 0 }
  disk = { full: false, stores: new Map() }
  vi.mocked(quantiza).mockReset().mockImplementation(loop)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('GPUDevice', class { createShaderModule(d) { return d } })
  vi.stubGlobal('caches', {
    open: async name => { if (!disk.stores.has(name)) disk.stores.set(name, new Store()); return disk.stores.get(name) },
    has: async name => disk.stores.has(name), delete: async name => disk.stores.delete(name),
  })
  vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({
    async requestDevice() {
      let fall
      const lost = new Promise(ok => { fall = ok })
      gpu.open++
      return (gpu.device = { lost, fall, destroy() { gpu.open--; fall({}) } })
    },
  }) } })
  vi.stubGlobal('fetch', async (url, { headers, signal } = {}) => {
    const range = headers?.Range
    asked.push(range ? `${String(url).slice(BASE.length)} ${range.slice(6)}` : String(url))
    if (/cheio/.test(url)) gpu.log.push(`baixa ${matrices().length}`)
    const name = /\/1bit\/m3\/(.+)/.exec(url)?.[1]
    if (name in site) { // um valor de cada vez que se pede; o último vale daí em diante
      net.most = Math.max(net.most, ++net.now)
      await new Promise(ok => setTimeout(ok, 2))
      net.now--
      const all = [site[name]].flat(), x = all[Math.min(all.length, siteAsked(name)) - 1]
      if (x === 'rede') throw new TypeError('network error')
      return new Response(x, { status: typeof x === 'number' ? x : 200, ...(typeof x === 'number' && { body: null }) })
    }
    if (!range) return new Response(Uint8Array.of(7)) // e o que o site não tem: responde outra coisa, como o servidor de desenvolvimento
    if (net.fails > 0) { net.fails--; throw new TypeError('network error') }
    const [from, to] = range.match(/\d+/g).map(Number)
    await new Promise(ok => setTimeout(ok, 1))
    signal?.throwIfAborted()
    return new Response(files[url].slice(from, to + 1), { status: 206 })
  })
})

async function run({ M = 3, half = true, list = LIST } = {}) {
  const steps = [], ready = []
  let read = 0
  const out = await openDecoder({ list, M, half, base: BASE, page: PAGE, onStep: s => steps.push(s), onBytes: (n, r) => { read += n; if (r) ready.push(r) } }).catch(error => ({ error: error.message }))
  return { ...out, steps, ready, read, converted: vi.mocked(quantiza).mock.calls.length }
}
const matrices = () => asked.filter(a => a.startsWith('onnx/cheio'))
const siteAsked = name => asked.filter(a => a === `https://site/alba-web/1bit/m3/${name}`).length
const REST16 = () => { const f = files[BASE + 'onnx/quatro16']; return Uint8Array.of(...f.slice(10, 110), ...f.slice(400, 452)) }

describe('converter e guardar', () => {
  test('da primeira vez baixa, converte e guarda; da segunda, só lê', async () => {
    const one = await run()
    expect(asked[0]).toBe('https://site/alba-web/1bit/decoder-16-m3.onnx') // ao lado da página, e não do worker
    expect(matrices()).toEqual([`onnx/cheio 1000-${999 + BYTES}`, `onnx/cheio ${1000 + BYTES}-${999 + 2 * BYTES}`, `onnx/cheio_1 0-${BYTES - 1}`])
    expect(one.model).toEqual(Uint8Array.of(7))
    expect(one.data.map(d => d.path)).toEqual(['resto', 'laco/0.mlp.gate_proj', 'laco/0.conv.in_proj', 'laco/1.attn.q_proj'])
    expect(one.data[0].data).toEqual(REST16())
    LIST.parts.forEach((part, i) => expect(one.data[i + 1].data).toEqual(expected(part, 3)))
    // G, r e a parada do próprio laço: passes e queda ficam como estão em quantize.js
    expect(vi.mocked(quantiza).mock.calls.map(([d, W, k, n, { aoPassar, ...o }]) => [d === gpu.device, W.length, k, n, o])).toEqual(Array(3).fill([true, K * N, K, N, { M: 3, G, r: R, loraAntes: true }]))
    expect(gpu.open).toBe(0) // a placa é solta no fim
    expect(one.read).toBe(152 + 3 * layout(K, N, 3).size)

    asked = []
    const two = await run()
    expect([two.data, two.steps, two.converted, asked]).toEqual([one.data, [], 3, ['https://site/alba-web/1bit/decoder-16-m3.onnx']])
    // outras bases, ou o cache de 32 bits: só o que muda é feito
    asked = []
    expect((await run({ half: false })).data[0].data).toEqual(files[BASE + 'onnx/quatro32'].slice(3, 10))
    expect(asked).toEqual(['https://site/alba-web/1bit/decoder-32-m3.onnx', 'onnx/quatro32 3-9'])
    expect((await run({ M: 1 })).converted).toBe(6)
  })

  test('baixa a matriz seguinte enquanto a placa trabalha, e nunca uma terceira', async () => {
    await run()
    const at = what => gpu.log.indexOf(what)
    expect(gpu.log).toHaveLength(9)
    for (const i of [1, 2]) expect(at(`baixa ${i + 1}`)).toBeLessThan(at(`fim ${i}`))
    expect(at('baixa 3')).toBeGreaterThan(at('fim 1'))
  })

  test('o andamento diz a matriz, o passe e o erro, e só avança', async () => {
    const { steps } = await run(), shares = steps.map(s => s.done / s.work)
    expect(shares).toEqual([...shares].sort((a, b) => a - b))
    expect(steps[0]).toMatchObject({ index: 1, count: 3, id: '0.mlp.gate_proj', got: 0, size: BYTES, pass: 0, done: 0, work: 3 * 2 * BYTES })
    expect(steps.filter(s => s.id === '0.conv.in_proj' && s.pass).map(s => [s.index, s.pass, s.error])).toEqual(expect.arrayContaining([[2, 1, .5], [2, 2, .25], [2, 3, .5 / 3]]))
    expect(shares.at(-1)).toBeGreaterThan(.8)
  })

  test('parada no meio, continua da matriz em que estava', async () => {
    broken = call => { if (call === 2) throw Error('boom') }
    const { error } = await run()
    expect(error).toBe('A conversão dos pesos falhou. Detalhe técnico: boom. O que já foi convertido está guardado, e a conversão continua daí.')
    expect([gpu.open, mine().length]).toEqual([0, 1])
    broken = null
    expect(await look(LIST, BASE)).toEqual({ bytes: layout(K, N, 3).size, ready: { 1: 0, 2: 0, 3: 1 }, total: 3 })
    const { steps, data, converted } = await run()
    expect([steps[0].index, steps[0].id, steps[0].done, converted]).toEqual([2, '0.conv.in_proj', 2 * BYTES, 4])
    LIST.parts.forEach((part, i) => expect(data[i + 1].data).toEqual(expected(part, 3)))
    expect((await look(LIST, BASE)).ready).toEqual({ 1: 0, 2: 0, 3: 3 })
    await erase()
    expect(await look(LIST, BASE)).toEqual({ bytes: 0, ready: { 1: 0, 2: 0, 3: 0 }, total: 3 })
  })

  test.each([
    ['com um byte trocado', x => { x.bytes[5] ^= 1 }],
    ['incompleto', x => { x.bytes = x.bytes.slice(0, -8) }],
    ['maior do que devia', x => { x.bytes = Uint8Array.of(...x.bytes, 1, 2, 3, 4) }],
  ])('um arquivo guardado %s é feito de novo, e só ele', async (_, damage) => {
    const { data } = await run()
    for (const i of [1, 3]) damage(mine()[i][1]) // uma matriz e o resto, que é o último
    asked = []
    const again = await run()
    expect(again.data).toEqual(data)
    expect([again.converted, matrices(), again.read]).toEqual([4, [`onnx/cheio ${1000 + BYTES}-${999 + 2 * BYTES}`], 152 + 3 * layout(K, N, 3).size])
    expect(again.steps[0]).toMatchObject({ index: 3, count: 3, id: '0.conv.in_proj' })
  })

  test('resto: sai do arquivo de 4 bits que a página já guardou; se ele estiver cortado, da internet', async () => {
    const page = await caches.open('alba-pt-1'), url = BASE + 'onnx/quatro16', ranges = () => asked.filter(a => a.startsWith('onnx/quatro'))
    await page.put(url, new Response(files[url]))
    expect((await run()).data[0].data).toEqual(REST16())
    expect(ranges()).toEqual([])
    await erase()
    page.kept.get(url).bytes = files[url].slice(0, 420)
    expect((await run()).data[0].data).toEqual(REST16())
    expect(ranges()).toEqual(['onnx/quatro16 400-451'])
    expect(page.kept.size).toBe(1) // o cache da página fica como estava
  })

  test('a internet falha uma vez: tenta de novo, sem contar os bytes duas vezes', async () => {
    vi.useFakeTimers()
    const later = async done => { await vi.advanceTimersByTimeAsync(10_000); return done } // os segundos de espera passam na hora
    net.fails = 1
    const { data, steps, read } = await later(run())
    expect(data).toHaveLength(4)
    expect(Math.max(...steps.map(s => s.done / s.work))).toBeLessThanOrEqual(1)
    expect(read).toBe(152 + 3 * layout(K, N, 3).size)
    await erase()
    net.fails = 3
    expect((await later(run())).error).toBe('O download de uma parte dos pesos não chegou ao fim. Confira a internet e tente de novo.')
    expect(gpu.open).toBe(0)
  })

  test('disco cheio, placa perdida, falta de memória e números inválidos: diz o que houve e solta a placa', async () => {
    const full = /^Falta espaço no aparelho para guardar os pesos convertidos\. Libere espaço, ou saia da janela anônima, e comece de novo\.$/
    disk.full = true
    expect((await run()).error).toMatch(full)
    disk.full = false
    navigator.storage = { estimate: async () => ({ quota: 5000, usage: 4000 }) }
    asked = []
    expect((await run()).error).toMatch(full)
    expect(matrices()).toEqual([]) // antes de baixar
    navigator.storage = { estimate: async () => { throw Error('não digo') } }

    const errors = []
    for (const why of [() => { gpu.device.fall({}); throw Error('Device is lost') }, () => { throw Error('faltou memória na placa de vídeo') }, () => { throw new RangeError('Array buffer allocation failed') }]) {
      broken = why
      errors.push((await run()).error)
    }
    expect(errors).toEqual([expect.stringMatching(/^A placa de vídeo parou de responder/), expect.stringMatching(/^Faltou memória/), expect.stringMatching(/^Faltou memória/)])
    broken = null
    vi.mocked(quantiza).mockImplementation(async (...a) => ({ ...(await loop(...a)), erros: [NaN] }))
    expect((await run()).error).toBe('A conversão dos pesos falhou. Detalhe técnico: a placa de vídeo devolveu números inválidos.')
    expect([gpu.open, mine()]).toEqual([0, []]) // nada de errado foi guardado
  })
})

describe('matrizes que o site já tem convertidas', () => {
  const INDEX = { model: 'x', revision: 'abc123', bases: 3, G, R, parts: 3, size: 3 * SIZE, error: .15 }
  const publish = (list = LIST, more) => { // bytes que o laço daqui nunca faria
    const r = random(9)
    site = { 'index.json': JSON.stringify({ ...INDEX, ...more }), ...Object.fromEntries(list.parts.map(([id]) => [id, Uint8Array.from({ length: SIZE }, () => r() * 256)])) }
  }
  const later = async done => { vi.useFakeTimers(); await vi.advanceTimersByTimeAsync(10_000); vi.useRealTimers(); return done }

  test('são só baixadas, quatro por vez, sem abrir a placa nem os pesos de 16 bits; da segunda vez, nada', async () => {
    const list = { ...LIST, parts: Array.from({ length: 9 }, (_, i) => [`${i}.mlp.gate_proj`, K, N, 0, 8 * i]) }
    publish(list)
    const one = await run({ list })
    expect(one.data.slice(1)).toEqual(list.parts.map(([id]) => ({ path: `laco/${id}`, data: site[id] })))
    expect([one.converted, one.steps, matrices(), gpu.log, net.most]).toEqual([0, [], [], [], 4])
    expect(one.read).toBe(152 + 9 * SIZE)
    expect([one.ready[0], one.ready.at(-1)]).toEqual([{ done: 0, count: 9 }, { done: expect.any(Number), count: 9 }])
    expect(one.ready.map(r => r.done)).toEqual(one.ready.map(r => r.done).toSorted((a, b) => a - b))
    expect((await look(list, BASE)).ready[3]).toBe(9) // guardadas como as que se convertem aqui
    asked = []
    expect([(await run({ list })).data, asked]).toEqual([one.data, ['https://site/alba-web/1bit/decoder-16-m3.onnx']])
  })

  test.each([['outra versão do modelo', { revision: 'def' }], ['outras bases', { bases: 2 }], ['outro bloco', { G: 64 }], ['outro posto', { R: 32 }]])('um índice de %s é recusado, e as matrizes são convertidas aqui', async (_, wrong) => {
    publish(LIST, wrong)
    expect(await published(PAGE, BASE, 3)).toBe(null)
    const { data, converted } = await run()
    expect([converted, asked.filter(a => /1bit\/m3\/\d/.test(a))]).toEqual([3, []])
    LIST.parts.forEach((part, i) => expect(data[i + 1].data).toEqual(expected(part, 3)))
  })

  test('sem índice, com 404 ou sem resposta, é como se o site não publicasse', async () => {
    for (const none of [undefined, 404, 'rede']) {
      publish()
      if (none) site['index.json'] = none; else delete site['index.json']
      expect(await published(PAGE, BASE, 3)).toBe(null)
    }
    expect((await run()).converted).toBe(3)
    publish()
    expect(await published(PAGE, BASE, 3)).toEqual(INDEX)
    expect(await published(PAGE, BASE, 2)).toBe(null) // só há com 3
  })

  test('a que não chega inteira é tentada de novo; se não der, é convertida aqui, e só ela', async () => {
    publish()
    const [a, b, c] = LIST.parts.map(([id]) => id), good = { ...site }
    site[a] = ['rede', site[a]] // falha uma vez
    site[b] = site[b].slice(0, -4) // sempre menor do que devia
    const { data, steps, read, converted } = await later(run())
    expect(data.slice(1).map(d => d.data)).toEqual([good[a], expected(LIST.parts[1], 3), good[c]])
    expect([siteAsked(a), siteAsked(b), siteAsked(c), converted]).toEqual([2, 3, 1, 1])
    expect(steps[0]).toMatchObject({ index: 3, count: 3, id: b })
    expect(read).toBe(152 + 3 * SIZE)
    // a que o site não tem é pedida uma vez só
    await erase()
    asked = []
    site = { ...good, [c]: 404 }
    expect([(await run()).converted, siteAsked(c)]).toEqual([2, 1])
  })

  test('com o site fora do ar no meio, não espera por todas', async () => {
    const list = { ...LIST, parts: Array.from({ length: 40 }, (_, i) => [`${i}.mlp.gate_proj`, K, N, 0, 8 * i]) }
    publish(list)
    for (const [id] of list.parts) site[id] = 503
    vi.mocked(quantiza).mockImplementation(async () => { throw Error('chega') })
    expect((await later(run({ list }))).error).toMatch(/chega/)
    expect(new Set(asked.filter(a => /1bit\/m3\/\d/.test(a))).size).toBeLessThan(12)
  })

  test('uma guardada que se estragou vem de novo do site; sem lugar para guardar, as prontas servem assim mesmo', async () => {
    publish()
    const { data } = await run()
    mine()[0][1].bytes[3] ^= 1
    const again = await run()
    expect([again.data, again.converted, again.read]).toEqual([data, 0, 152 + 3 * SIZE])
    await erase()
    disk.full = true
    const full = await run()
    expect([full.error, full.data, full.converted]).toEqual([undefined, data, 0])
  })
})

test('variantInfo: tamanhos da versão de 1 bit, tirados da lista de matrizes', () => {
  const side = 510351360 + 335597568 + 179046408, info = (...a) => variantInfo(1, ...a)
  expect(info('auto', true)).toEqual({ gigabytes: (747274240 + 452368384 + side) / 1e9, kilobytesPerToken: 22, cacheBits: 16, first: { source: 2.931818496, rest: expect.closeTo((452368384 + side) / 1e9, 9) } })
  expect(info('auto', true, 3)).toEqual(info('auto', true))
  expect(info(16, true, 1).gigabytes).toBeCloseTo((334987264 + 452368384 + side) / 1e9, 9)
  expect(info('auto', false, 2)).toMatchObject({ gigabytes: (541130752 + 634220544 + side) / 1e9, kilobytesPerToken: 45, cacheBits: 32 })
  expect(variantInfo(4, 'auto', true).first).toBeUndefined()
})

describe('os grafos que vêm com a página', () => {
  test('estão todos em public/, com a entrada que o cérebro procura', () => {
    const all = [...Object.values(OWN), ...[1, 2, 3].flatMap(M => [graph(M, true), graph(M, false)])]
    for (const path of all) expect(readFileSync(new URL(`../../public/${path}`, import.meta.url)).includes('head_positions'), path).toBe(true)
  })
  test('são conferidos a cada vez; sem internet, vale o que o navegador guardou', async () => {
    const url = 'https://site/alba-web/4bit/decoder-16.onnx', tried = []
    vi.stubGlobal('fetch', async (url, { cache }) => {
      tried.push([String(url), cache])
      if (cache === 'no-cache') throw new TypeError('network error')
      return new Response(Uint8Array.of(7))
    })
    expect([await own('4bit/decoder-16.onnx', PAGE), tried]).toEqual([Uint8Array.of(7), [[url, 'no-cache'], [url, 'force-cache']]])
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
    await expect(own('4bit/decoder-16.onnx', PAGE)).rejects.toThrow(`404 ao baixar ${url}`)
  })
})

describe('no cérebro', () => {
  async function load(wbits, { f16 = true, patched = { n: 2 }, bases = 2 } = {}) {
    const posts = [], sessions = [], opened = []
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock += 200) // nenhum aviso é poupado por vir logo depois de outro
    const quiet = new Float32Array(12 * 2017).fill(-1)
    quiet[2016] = 100 // a voz acaba no primeiro quadro
    class Tensor { constructor(type, data) { Object.assign(this, { type, data }) } dispose() {} }
    const run = async () => ({ hidden_states: { data: new Float32Array(2048) }, 'present_conv.0': new Tensor(), logits: { data: quiet } })
    const ort = { env: { webgpu: {} }, Tensor, InferenceSession: { create: async (model, o) => {
      sessions.push({ model, options: o, files: o.externalData.map(f => f.path), gpu: o.executionProviders[0], list: o.externalData })
      return { inputNames: ['past_conv.0'], outputNames: ['hidden_states', 'present_conv.0'], run }
    } } }
    vi.stubGlobal('GPUAdapter', class { requestDevice() {} })
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ features: new Set(f16 ? ['shader-f16'] : []) }) } })
    const brain = createBrain({
      ort, Tokenizer: class { encode = () => ({ ids: [1] }); decode = () => '' }, post: m => posts.push(m),
      load: async (url, size, onBytes) => { onBytes(size); return url.endsWith('.json') ? new TextEncoder().encode('{}') : url },
      own: async (path, page) => new URL(path, page).href,
      async openDecoder({ onStep, onBytes, ...o }) {
        opened.push(o)
        onStep({ index: 1, count: 2, id: 'a', got: 0, size: 5, pass: 1, error: .3, done: 0, work: 1e9 })
        onStep({ index: 2, count: 2, id: 'b', got: 5, size: 5, pass: 2, error: .2, done: 1e9, work: 1e9 })
        onBytes(5e8)
        onBytes(1e8, { done: 1, count: 2 })
        return { model: 'grafo', data: [{ path: 'resto', data: 1 }, { path: 'laco/a', data: 2 }], patched }
      },
    })
    brain({ t: 'load', lang: 'pt', voice: 'female', wbits, kbits: 'auto', bases, base: BASE, page: PAGE })
    const last = await vi.waitFor(() => { const end = posts.find(m => m.t === 'ready' || m.t === 'fail'); expect(end).toBeTruthy(); return end })
    return { posts, sessions, opened, last }
  }

  test('1 bit: o grafo e os arquivos vêm de openDecoder, e são soltos assim que a sessão existe; o resto é como sempre', async () => {
    const { posts, sessions, opened, last } = await load(1)
    expect(last).toEqual({ t: 'ready', half: true, wbits: 1 })
    expect(opened).toEqual([{ M: 2, half: true, base: BASE, page: PAGE }])
    expect(sessions.map(s => [s.model, s.files, s.gpu])).toEqual([
      ['grafo', ['resto', 'laco/a'], 'webgpu'],
      ...['audio_encoder', 'depth_decoder', 'codec_decoder'].map(n => [`${BASE}onnx/${n}.onnx`, [`${n}.onnx_data`], 'webgpu']),
    ])
    expect(sessions.map(s => [s.options.externalData, s.list.length])).toEqual(Array(4).fill([null, 0]))
    // a barra: a conversão e a leitura dos arquivos, sem voltar
    const bar = posts.filter(m => m.share !== undefined)
    expect(bar.map(m => m.t)).toEqual(expect.arrayContaining(['convert', 'load']))
    expect(bar.map(m => m.share)).toEqual(bar.map(m => m.share).toSorted((a, b) => a - b))
    expect(bar[0]).toEqual({ t: 'convert', index: 1, count: 2, id: 'a', got: 0, size: 5, pass: 1, error: .3, share: 0 })
    expect(posts.filter(m => m.ready)).toEqual([{ t: 'load', got: 6e8, total: expect.any(Number), file: 'decoder_1bit_m2', ready: { done: 1, count: 2 }, share: expect.any(Number) }])
  })
  test('sem shader-f16, o grafo de 32 bits; com 4 bits, nada disto é usado', async () => {
    const { opened, sessions } = await load(1, { f16: false })
    expect([opened[0].half, sessions[0].gpu]).toEqual([false, 'webgpu'])
    const four = await load(4)
    expect([four.opened, four.sessions[0].files, four.posts.filter(m => 'share' in m)]).toEqual([[], ['decoder_q4f16.onnx_data'], []])
  })
  test('4 bits: o grafo desta página com os pesos publicados; 8 e 16 bits: tudo publicado', async () => {
    const first = async (...a) => { const { model, files } = (await load(...a)).sessions[0]; return [model, ...files] }
    expect(await first(4)).toEqual(['https://site/alba-web/4bit/decoder-16.onnx', 'decoder_q4f16.onnx_data'])
    expect(await first(4, { f16: false })).toEqual(['https://site/alba-web/4bit/decoder-32.onnx', 'decoder_q4.onnx_data'])
    expect((await first(8))[0]).toBe(`${BASE}onnx/decoder_q8f16.onnx`)
    expect((await first(16))[0]).toBe(`${BASE}onnx/decoder_fp16.onnx`)
  })
  test('se o ONNX Runtime não usou o sombreador trocado, não começa: as respostas sairiam sem sentido', async () => {
    expect((await load(1, { patched: { n: 0 } })).last).toEqual({ t: 'fail', m: expect.stringMatching(/^Esta placa não fez as contas de 1 bit/) })
  })
})
