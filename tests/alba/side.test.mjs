// Os modelos auxiliares: os que o site publica em 4 e 8 bits, a volta aos de 32 e as cópias antigas, com rede, cache e placa de mentira
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { variantInfo } from '../../src/alba'
import { createBrain } from '../../src/alba/brain.js'
import { load } from '../../src/alba/download.js'
import { erase, look, openSide, published } from '../../src/alba/side.js'
import { random } from './world.mjs'

// os de verdade têm centenas de MB: aqui, os de 32 bits têm estes tamanhos
vi.mock('../../src/alba/variants.js', async original => {
  const real = await original(), SIDE = { enc: ['audio_encoder', [5000]], depth: ['depth_decoder', [3000]], codec: ['codec_decoder', [2000]] }
  return { ...real, SIDE, REAL: real.SIDE }
})
const BASE = 'https://pesos/resolve/abc123/', PAGE = 'https://site/alba-web/#conversa', SITE = 'https://site/alba-web/aux/'
const NAMES = { enc: 'audio_encoder', depth: 'depth_decoder', codec: 'codec_decoder' }
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
let web, disk, asked, index // web: o que cada endereço responde: bytes, um número de erro ou 'rede'; numa lista, um valor por pedido

class Store {
  kept = new Map()
  async match(url) { const bytes = this.kept.get(url); return bytes && new Response(bytes) }
  async put(url, r) { if (disk.full) throw new DOMException('Quota exceeded.', 'QuotaExceededError'); this.kept.set(url, new Uint8Array(await r.arrayBuffer())) }
  async keys() { return [...this.kept.keys()].map(url => ({ url })) }
  async delete(url) { return this.kept.delete(url) }
}
const mine = () => [...disk.stores.get('alba-pt-1')?.kept.keys() ?? []]
const at = (file, i = index) => `${SITE}${file}?sha256=${i.files[file].sha256}`

/** Publica os três pequenos, com bytes que dependem da semente, e o índice deles */
function publish(seed = 1, more) {
  const r = random(seed), files = {}
  for (const [name, size] of [['audio_encoder', 700], ['depth_decoder', 500], ['codec_decoder', 300]])
    for (const [file, n] of [[`${name}.onnx`, 40], [`${name}.onnx_data`, size]]) {
      const bytes = Uint8Array.from({ length: n }, () => r() * 256)
      files[file] = { size: n, sha256: sha(bytes) }
      web[SITE + file] = bytes
    }
  index = { model: 'x', revision: 'abc123', size: 1620, files, error: {}, ...more }
  web[SITE + 'index.json'] = JSON.stringify(index)
}

beforeEach(() => {
  asked = []
  disk = { full: false, stores: new Map() }
  web = Object.fromEntries(Object.values(NAMES).flatMap((name, i) => [[`${BASE}onnx/${name}.onnx`, new Uint8Array(60).fill(i)], [`${BASE}onnx/${name}.onnx_data`, new Uint8Array([5000, 3000, 2000][i]).fill(i)]]))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('setTimeout', f => setImmediate(f)) // as pausas entre uma tentativa e outra passam na hora
  vi.stubGlobal('caches', {
    open: async name => { if (!disk.stores.has(name)) disk.stores.set(name, new Store()); return disk.stores.get(name) },
    has: async name => disk.stores.has(name),
  })
  vi.stubGlobal('fetch', async (url, { cache } = {}) => {
    url = String(url)
    asked.push(url.replace(SITE, '').replace(BASE, '').replace(/\?.*/, '') + (cache ? ` ${cache}` : ''))
    const all = [web[url.replace(/\?.*/, '')] ?? 404].flat(), x = all[Math.min(all.length, asked.filter(a => a === asked.at(-1)).length) - 1]
    if (x === 'rede') throw new TypeError('Failed to fetch')
    return typeof x === 'number' ? new Response('<!doctype html>não há', { status: x }) : new Response(x)
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('o índice', () => {
  test('é aceito se for desta versão do modelo e tiver os três; é conferido a cada vez', async () => {
    publish()
    expect(await published(PAGE, BASE)).toEqual(index)
    expect(asked).toEqual(['index.json no-cache'])
  })
  test('sem resposta, vale o que o navegador já tinha', async () => {
    publish()
    const real = fetch
    vi.stubGlobal('fetch', (url, o) => o.cache === 'force-cache' ? real(url, o) : Promise.reject(new TypeError('Failed to fetch')))
    expect(await published(PAGE, BASE)).toEqual(index)
  })
  test('ausente, de outra versão, incompleto ou estragado: é como se o site não publicasse', async () => {
    expect(await published(PAGE, BASE)).toBe(null) // 404
    expect(asked).toEqual(['index.json no-cache']) // uma recusa é resposta: não pergunta de novo
    for (const bad of ['rede', 503, '<!doctype html>', '{}', 'null', '[1]']) { web[SITE + 'index.json'] = bad; expect(await published(PAGE, BASE), bad).toBe(null) }
    publish(1, { revision: 'def456' })
    expect(await published(PAGE, BASE)).toBe(null)
    publish()
    delete index.files['depth_decoder.onnx']
    web[SITE + 'index.json'] = JSON.stringify(index)
    expect(await published(PAGE, BASE)).toBe(null)
    asked = []
    expect([await published(undefined, BASE), asked]).toEqual([null, []]) // sem saber onde está a página, nem pergunta
  })
})

/** Abre um auxiliar, e conta os bytes como o cérebro: read tem de acabar igual ao que será mostrado como total */
async function open(k, i = index) {
  let read = 0, more = 0
  const { model, data } = await openSide(k, { index: i, page: PAGE, base: BASE, load, onBytes: n => { read += n }, onMore: n => { more += n } })
  expect(data.map(d => d.path)).toEqual([`${NAMES[k]}.onnx_data`])
  return { model, data: data[0].data, read, more }
}
const small = k => ({ model: web[`${SITE}${NAMES[k]}.onnx`], data: web[`${SITE}${NAMES[k]}.onnx_data`], read: { enc: 700, depth: 500, codec: 300 }[k], more: 0 })
const large = (k, more) => ({ model: web[`${BASE}onnx/${NAMES[k]}.onnx`], data: web[`${BASE}onnx/${NAMES[k]}.onnx_data`], read: { enc: 5000, depth: 3000, codec: 2000 }[k], more })

describe('cada auxiliar', () => {
  test('com índice, vem do site, fica no cache da página, e da segunda vez nada é baixado', async () => {
    publish()
    expect(await open('enc')).toEqual(small('enc'))
    expect([asked, mine()]).toEqual([['audio_encoder.onnx no-store', 'audio_encoder.onnx_data no-store'], [at('audio_encoder.onnx'), at('audio_encoder.onnx_data')]])
    asked = []
    expect([await open('enc'), asked]).toEqual([small('enc'), []])
  })
  test('sem índice, vem o de 32 bits, como antes', async () => {
    expect(await open('depth', null)).toEqual(large('depth', 0))
    expect(asked).toEqual(['onnx/depth_decoder.onnx', 'onnx/depth_decoder.onnx_data'])
  })
  test('uma conversão nova toma o lugar da anterior, e os outros arquivos ficam', async () => {
    publish(1)
    await open('enc')
    await open('codec')
    const before = mine()
    publish(2)
    expect(await open('enc')).toEqual(small('enc'))
    expect(mine()).toEqual([...before.slice(2), at('audio_encoder.onnx'), at('audio_encoder.onnx_data')])
  })
  test.each([
    ['não está lá', () => 404], ['não chega', () => 'rede'], ['chega cortado', x => x.slice(0, -1)], ['chega com bytes a mais', x => Uint8Array.of(...x, 0)], ['chega com um byte trocado', x => x.map((b, i) => i === 9 ? b ^ 1 : b)],
  ])('se o do site %s, vem o de 32 bits, e só ele', async (_, spoil) => {
    for (const file of ['depth_decoder.onnx_data', 'depth_decoder.onnx']) { // os pesos, e depois o grafo
      publish()
      web[SITE + file] = [spoil(web[SITE + file])]
      expect(await open('depth')).toEqual(large('depth', 3000 - 500))
      expect(mine().filter(url => url === at(file))).toEqual([]) // nada de errado fica guardado
      expect(await open('codec')).toEqual(small('codec'))
      disk.stores.clear()
    }
  })
  test('com a rede falhando, insiste; com uma recusa do site, não', async () => {
    publish()
    const url = `${SITE}codec_decoder.onnx_data`, good = web[url]
    web[url] = ['rede', 'rede', 'rede', 503, good] // cada tentativa pede duas vezes: com o cache e sem ele
    expect(await open('codec')).toEqual({ ...small('codec'), data: good })
    disk.stores.clear()
    asked = []
    web[url] = 404
    await open('codec')
    expect(asked.filter(a => a.startsWith('codec_decoder.onnx_data'))).toHaveLength(2)
  })
  test('estragado só uma vez, no caminho ou na cópia guardada: vem de novo do site', async () => {
    publish()
    const url = `${SITE}audio_encoder.onnx_data`, good = web[url]
    web[url] = [good.map(b => b ^ 1), good]
    expect(await open('enc')).toEqual({ ...small('enc'), data: good })
    web[url] = good
    disk.stores.get('alba-pt-1').kept.get(at('audio_encoder.onnx_data'))[3] ^= 1
    asked = []
    expect([await open('enc'), asked]).toEqual([small('enc'), ['audio_encoder.onnx_data no-store']])
  })
  test('sem lugar para guardar, serve assim mesmo', async () => {
    publish()
    disk.full = true
    expect([await open('depth'), mine()]).toEqual([small('depth'), []])
    vi.stubGlobal('caches', undefined)
    expect(await open('depth')).toEqual(small('depth'))
  })
})

test('as cópias de 32 bits: quanto ocupam, e apagar só elas', async () => {
  expect([await look(BASE), disk.stores.size]).toEqual([0, 0]) // perguntar não cria o cache
  for (const k of ['enc', 'codec']) await open(k, null)
  publish()
  await open('enc')
  const other = `${BASE}onnx/decoder_q4f16.onnx_data`
  await (await caches.open('alba-pt-1')).put(other, new Response('decodificador'))
  expect(await look(BASE)).toBe(7000)
  await erase(BASE)
  expect([await look(BASE), mine()]).toEqual([0, [at('audio_encoder.onnx'), at('audio_encoder.onnx_data'), other]])
  vi.stubGlobal('caches', undefined)
  expect([await look(BASE), await erase(BASE)]).toEqual([0, undefined])
})

test('variantInfo diz o que se baixa de verdade, com os pequenos e com os de 32 bits, para qualquer escolha', async () => {
  const { SIDE, REAL } = await import('../../src/alba/variants.js'), sum = t => Object.values(t).reduce((s, f) => s + f[1][0], 0), site = 148442992
  for (const [weights, cache, main] of [[4, 'auto', 1413388288], [4, 32, 1686859776], [8, 16, 2055898112], [16, 'auto', 2128306176 + 1493966848], [1, 'auto', 747274240 + 452368384]]) {
    expect(variantInfo(weights, cache, true, undefined, site).gigabytes).toBeCloseTo((main + site) / 1e9, 9)
    for (const none of [null, undefined]) expect(variantInfo(weights, cache, true, undefined, none)).toEqual(variantInfo(weights, cache, true))
  }
  expect([sum(SIDE), sum(REAL)]).toEqual([10000, 1024995336])
  expect(variantInfo(1, 'auto', true, 3, site).first.rest).toBeCloseTo((452368384 + site) / 1e9, 9)
})

describe('no cérebro', () => {
  /** Carrega tudo com sessões de mentira; o decodificador, que é grande, não passa pela rede de mentira */
  async function start(wbits, page = PAGE) {
    const posts = [], sessions = []
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock += 200)
    const quiet = new Float32Array(12 * 2017).fill(-1)
    quiet[2016] = 100 // a voz acaba no primeiro quadro
    class Tensor { constructor(type, data) { Object.assign(this, { type, data }) } dispose() {} }
    const run = async () => ({ hidden_states: { data: new Float32Array(2048) }, 'present_conv.0': new Tensor(), logits: { data: quiet } })
    const ort = { env: { webgpu: {} }, Tensor, InferenceSession: { create: async (model, o) => {
      sessions.push([model, ...o.externalData.flatMap(f => [f.path, f.data])])
      return { inputNames: ['past_conv.0'], outputNames: ['hidden_states', 'present_conv.0'], run }
    } } }
    vi.stubGlobal('GPUAdapter', class { requestDevice() {} })
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ features: new Set(['shader-f16']) }) } })
    const brain = createBrain({
      ort, Tokenizer: class { encode = () => ({ ids: [1] }); decode = () => '' }, post: m => posts.push(m),
      own: async path => path, // o grafo do decodificador, se vier da página
      load: async (url, size, onBytes, init) => {
        if (/\/decoder_|tokenizer/.test(url)) { onBytes(size); return url.endsWith('.json') ? new TextEncoder().encode('{}') : url }
        return load(url, size, onBytes, init)
      },
      openDecoder: async ({ onBytes }) => { onBytes(747274240 + 452368384); return { model: 'grafo', data: [], patched: { n: 2 } } },
    })
    brain({ t: 'load', lang: 'pt', voice: 'female', wbits, kbits: 'auto', ...(wbits === 1 && { bases: 3 }), base: BASE, page })
    const last = await vi.waitFor(() => { const end = posts.find(m => m.t === 'ready' || m.t === 'fail'); expect(end).toBeTruthy(); return end })
    const bar = posts.filter(m => m.t === 'load')
    expect(bar.at(-1).got).toBe(bar.at(-1).total)
    return { last, side: sessions.slice(1), total: bar.at(-1).total, first: bar[0].total, notes: posts.filter(m => /Preparando (audio|depth|codec)/.test(m.m)).map(m => m.m) }
  }
  const session = (k, of) => { const { model, data } = of(k); return [model, `${NAMES[k]}.onnx_data`, data] }
  const MAIN = { 1: 747274240 + 452368384, 4: 1413388288, 8: 2055898112, 16: 2128306176 + 1493966848 }

  test.each([1, 4, 8, 16])('com pesos de %i bits, os três vêm do site, e o total é o de verdade desde o começo', async wbits => {
    publish()
    const { last, side, total, first } = await start(wbits)
    expect(last).toMatchObject({ t: 'ready', wbits })
    expect(side).toEqual(['enc', 'depth', 'codec'].map(k => session(k, small)))
    expect([first, total]).toEqual([MAIN[wbits] + 1500, MAIN[wbits] + 1500])
    expect(mine().filter(url => url.startsWith(BASE))).toEqual([])
  })
  test('sem índice, ou com o de outra versão, os três são os de 32 bits', async () => {
    for (const none of [() => {}, () => publish(1, { revision: 'outra' })]) {
      none()
      const { side, first, total } = await start(4)
      expect(side).toEqual(['enc', 'depth', 'codec'].map(k => session(k, large)))
      expect([first, total]).toEqual([MAIN[4] + 10000, MAIN[4] + 10000])
    }
    expect((await start(4, undefined)).side).toHaveLength(3)
  })
  test('um estragado no site não para o carregamento: só ele vem em 32 bits, e o total cresce', async () => {
    publish()
    web[`${SITE}depth_decoder.onnx_data`] = web[`${SITE}depth_decoder.onnx_data`].map(b => b ^ 1)
    const { last, side, first, total } = await start(4)
    expect(last.t).toBe('ready')
    expect(side).toEqual([session('enc', small), session('depth', large), session('codec', small)])
    expect([first, total]).toEqual([MAIN[4] + 1500, MAIN[4] + 1500 + 2500])
  })
})
