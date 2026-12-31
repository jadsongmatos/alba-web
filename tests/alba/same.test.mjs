// O motor faz o mesmo que a página original, com as mesmas entradas
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { createBrain } from '../../src/alba/brain.js'
import { createConductor, K } from '../../src/alba/conductor.js'
import * as dsp from '../../src/alba/dsp.js'
import { createEar } from '../../src/alba/ear.js'
import { LANGS } from '../../src/alba/languages.js'
import * as text from '../../src/alba/text.js'
import { variant, VARIANTS } from '../../src/alba/variants.js'
import { COMMIT, openOriginal } from './original.mjs'
import { duel, random } from './world.mjs'

// A única diferença de propósito no que ela fala: o começo da resposta já não espera a primeira frase inteira. Esse corte é medido em
// think.test.mjs; aqui ele é trocado pelo de sempre, para comparar todo o resto do cérebro, pedido a pedido, com o da página original
vi.mock('../../src/alba/text.js', async original => { const text = await original(); return { ...text, opening: t => text.piece(t), ready: () => '<think></think>' } })

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
const bytes = x => new Uint8Array(x.buffer, x.byteOffset, x.byteLength)
const hash = (...parts) => { // FNV-1a de números, textos e vetores
  let h = 0x811c9dc5
  for (const p of parts) for (const b of ArrayBuffer.isView(p) ? bytes(p) : Buffer.from(String(p))) h = Math.imul(h ^ b, 0x01000193) >>> 0
  return h
}
const noise = (n, seed) => { const r = random(seed); return Float32Array.from({ length: n }, (_, i) => (r() - .5) * .2 + .3 * Math.sin(i * .11)) }

const original = openOriginal()
if (!original) test.skip(`igualdade com a página original: pulada, porque o git daqui não tem o commit ${COMMIT} (clone raso ou pasta sem histórico)`, () => {})
else describe('igual à página original', () => {
  test('mel: FFT, bancos de filtros e espectro', () => {
    for (const n of [80, 128]) expect(dsp.melBank(n)).toEqual(original.dsp.melBank(n))
    for (const n of [400, 1280, 30]) {
      const [a, b] = [dsp, original.dsp].map(m => { const f = new m.FFT(n); f.run(noise(n, 1), noise(n, 2)); return [f.R, f.I, m.hann(n)] })
      expect(a).toEqual(b)
    }
    const x = noise(48000, 3)
    expect(dsp.logMel(x, dsp.melBank(128), 301, 1e-12)).toEqual(original.dsp.logMel(x, original.dsp.melBank(128), 301, 1e-12))
  })

  test('variantes: os mesmos arquivos e tamanhos, com número ou texto', () => {
    expect(VARIANTS).toEqual(original.VARIANTS)
    for (const w of [4, 8, 16]) for (const k of ['auto', 16, 32]) for (const f16 of [true, false]) expect(variant(w, k, f16)).toEqual(original.variant(`${w}`, `${k}`, f16))
  })

  test('idiomas: textos e funções', () => {
    expect(Object.keys(LANGS)).toEqual(Object.keys(original.LANGS))
    for (const [k, { lead, now, ...l }] of Object.entries(LANGS)) {
      const { lead: lead0, now: now0, ...l0 } = original.LANGS[k]
      expect(l).toEqual(l0)
      expect([lead('Oi?'), now('14:30', 'sexta')]).toEqual([lead0('Oi?'), now0('14:30', 'sexta')])
    }
  })

  describe('texto', () => {
    const bits = ['Oi', 'claro', 'são', '3', '15', '1.234', '3,14', '0,05', '007', '50%', '7 %', 'R$ 10,50', 'R$ 1', 'R$ 1.234,56', 'R$ 35.', '10:30', '15h45', '14:00', '08:05', '25°C', '25 °C',
      '2 × 3', '2 + 2 = 4', '1000000', '123456789012345', '*negrito*', '# título', '👍', '“Ela disse que sim.”', '(ou não)', 'vai?', 'Dr.', '今日は晴れです。', '、', '…', '\n', 'pois é,', 'uma frase bem comprida sem ponto nenhum;']
    const texts = Array.from({ length: 3000 }, (_, i) => { const r = random(i); return Array.from({ length: 1 + r() * 14 | 0 }, () => bits[r() * bits.length | 0]).join(r() < .9 ? ' ' : '. ') })

    test('limpeza, corte em frases, rodeio e números', () => {
      for (const f of ['clean', 'piece', 'circling']) expect(texts.map(text[f])).toEqual(texts.map(original.text[f]))
      const numbers = [...Array(2100).keys(), 9999, 10000, 21100, 100001, 1e6, 1000100, 2345678, 1e9, 3000000021]
      expect(numbers.map(text.words)).toEqual(numbers.map(original.text.words))
    })
    test('spoken() lê igual o que a original já lia bem', () => {
      expect(texts.map(text.spoken)).toEqual(texts.map(original.text.spoken))
    })
  })

  test('som: os mesmos blocos do microfone e a mesma voz, com volume e parada', () => {
    const ours = original.processors(readFileSync(new URL('../../src/alba/audio.worklet.js', import.meta.url), 'utf8'))
    const run = ({ mic, voz }) => {
      const r = random(5), m = new mic(), v = new voz(), blocks = [], wave = []
      m.port.onmessage({ data: { postMessage: b => blocks.push(b.slice()) } })
      for (let i = 0; i < 4000; i++) {
        if (i % 7) m.process([[noise(128, i)]]); else m.process([[]])
        const d = r()
        if (d < .02) v.port.onmessage({ data: { t: 'pcm', pcm: noise(200 + r() * 9000 | 0, i) } })
        else if (d < .025) v.port.onmessage({ data: { t: 'gain', g: r(), s: .05 } })
        else if (d < .028) v.port.onmessage({ data: { t: 'stop', s: .2 } })
        else if (d < .031) v.port.onmessage({ data: { t: 'new' } })
        const o = [new Float32Array(128), new Float32Array(128)]
        v.process([], [o])
        wave.push(...o)
      }
      return { blocks, told: v.port.sent, wave }
    }
    const [a, b] = [run(ours), run(original.processors())]
    expect(a.blocks.length).toBeGreaterThan(500)
    expect(a).toEqual(b)
  })

  describe('condutor', () => {
    const Voz = original.processors().voz, sounds = [[new Float32Array(900).fill(.1)], [new Float32Array(700).fill(.2)]]
    test('as mesmas constantes', () => expect(K).toEqual(original.K))
    test('as mesmas decisões em 24 conversas sorteadas de 2 minutos', { timeout: 60_000 }, () => {
      const count = {}
      for (let seed = 1; seed <= 24; seed++) {
        const r = random(seed * 977), settings = { lang: ['pt', 'en', 'ja'][seed % 3], voice: 'female', think: [0, 150, 600][seed % 3], thinkAhead: false, headphones: r() < .5, backchannel: r() < .5 }
        const ours = x => {
          Object.assign(x.view, { mode() {}, hears() {}, ponders() {}, chunk() {}, starts: r => x.view.shown.push({ who: 'you', textContent: r.heard }, { who: 'alba' }) })
          x.view.says = (_, t) => { x.view.shown.at(-1).textContent = t }
          x.view.ends = (_, t, cut) => { x.view.shown.at(-1).textContent = !cut ? t : t === '…' ? '(interrompida)' : t + ' (interrompida)' }
          // o original pede os sons no start() da tela, fora do condutor; aqui quem testa os entrega
          return createConductor({ ...x, brain: m => m.t !== 'sounds' && x.brain(m) })
        }
        const { count: c, shown: [a, b] } = duel([original.createConductor, ours], { seed, frames: 3750, settings, Voz, sounds })
        const screen = v => v.shown.map(e => [e.who, e.textContent])
        expect(screen(b)).toEqual(screen(a))
        for (const k in c) count[k] = (count[k] || 0) + c[k]
      }
      // as conversas passaram por tudo: perguntas ao ouvido, pedidos, desistências, falas, volume baixo, cortes e "ahams"
      for (const k of ['ear:turn', 'brain:reply', 'brain:cancel', 'out:new', 'out:pcm', 'out:gain', 'out:stop', 'soft:pcm']) expect(count[k], k).toBeGreaterThan(20)
    })
  })

  /* ---------- workers, com modelos de mentira ---------- */
  // O próximo token e todos os números saem de um hash de tudo o que o modelo já leu: qualquer diferença nas entradas muda a
  // conversa inteira dali em diante
  function fakeOrt(calls, digitsToo) {
    let alive = 0, armed = false, script = null, light = false // script: resposta ditada, letra a letra; light: o grafo com a cabeça opcional
    const type = t => t.type === 'memória'
    class Tensor {
      constructor(type, data, dims) { Object.assign(this, { type, data, dims }) }
      dispose() { if (this.gone) throw Error('tensor descartado duas vezes'); this.gone = true; if (type(this)) alive-- }
    }
    const letters = [...'aeiou aeiou bcdlmnrst.,?! \n"*' + (digitsToo ? '0123456789:h%' : '')].map(c => c.codePointAt(0))
    const logits = new Float32Array(125040), floats = (n, h, a, b) => { const r = random(h); return Float32Array.from({ length: n }, () => a + r() * (b - a)) }
    const runs = {
      decoder(f, names) {
        const past = Object.entries(f).filter(([n]) => n.startsWith('past'))
        if (past.some(([, t]) => t.gone)) throw Error('memória usada depois de descartada')
        // só o grafo desta página tem esta entrada: 1 quando se vai escolher uma palavra, e senão 0
        if (f.head_positions?.data.join() !== (light ? names.includes('logits') ? '1' : '0' : undefined)) throw Error('cabeça pedida errado')
        const h = hash(...past.flatMap(([n, t]) => [n, t.type, t.dims, t.data]), f.input_ids.data, f.input_ids.dims, f.position_ids.data, f.attention_mask.data, f.audio_features.data, f.audio_features.dims,
          f.audio_out_codes.data, f.audio_out_codes.dims, f.logits_to_keep.data)
        const r = random(h), d = r(), out = {}, read = String.fromCodePoint(...Array.from(f.input_ids.data, Number))
        calls.push([h, names.join(), read])
        logits.fill(0)
        logits[letters[r() * letters.length | 0]] = 10
        if (d < .1) logits[[124900, 124900, 125014, 124902, 124901, 125012, 125015][r() * 7 | 0]] = 11 // fins e tokens proibidos
        if (read.includes('Repita')) armed = true
        if (armed && read === '<think></think>') { armed = false; script = [...'Oi. Oi. Tchau.'] }
        if (script && names.includes('logits')) { logits[script.length ? script[0].codePointAt(0) : 124900] = 20; script = script.length ? script.slice(1) : null }
        for (const n of names) out[n] = n === 'logits' ? { data: logits } : n === 'hidden_states' ? { data: floats(2048, h, -1, 1) } : (alive++, new Tensor('memória', Uint32Array.of(h, hash(n)), [1]))
        return out
      },
      audio_encoder: f => { const h = hash(f.input_features.data, f.input_features.dims); calls.push([h]); return { audio_features: new Tensor('float32', floats(3 * 2048, h, -1, 1), [3, 2048]) } },
      depth_decoder(f) {
        const h = hash(f.hidden_states.data, f.codes.data, f.masked.data), l = h & 1 ? floats(12 * 2017, h, -4, 4) : floats(12 * 2017, h, -8, -1) // às vezes, só negativos
        calls.push([h])
        l[2016] = random(h + 1)() < .08 ? 40 : -40
        return { logits: { data: l } }
      },
      codec_decoder: f => { const h = hash(f.audio_codes.data, f.audio_codes.dims); calls.push([h]); return { stft_features: { data: floats(f.audio_codes.dims[2] * 6 * 1282, h, -3, 1) } } },
    }
    const n = 24, io = (a, b) => Array.from({ length: n }, (_, i) => [`${a}conv.${i}`, `${b}.${i}.key`, `${b}.${i}.value`]).flat()
    return {
      Tensor, alive: () => alive, env: { wasm: {}, webgpu: {} },
      InferenceSession: {
        async create({ url }, o) {
          calls.push([url, structuredClone(o)])
          const run = Object.entries(runs).find(([k]) => url.includes(`/${k}`))[1]
          if (run === runs.decoder) light = url.includes('/4bit/')
          return { inputNames: ['input_ids', ...light && run === runs.decoder ? ['head_positions'] : [], ...io('past_', 'past_key_values')], outputNames: ['logits', 'hidden_states', ...io('present_', 'present')], run: async (f, names) => run(f, names) }
        },
      },
    }
  }
  class Tokenizer {
    encode = t => ({ ids: [...t].map(c => c.codePointAt(0)) })
    decode = ids => String.fromCodePoint(...ids)
  }

  const PUBLISHED = 'https://pesos/onnx/decoder_q4.onnx', OURS = 'https://site/alba-web/4bit/decoder-32.onnx'
  test.each([['pt', '4', 'auto'], ['en', '8', '32'], ['ja', '16', 'auto'], ['pt', '4', '32', 'https://site/alba-web/#conversa']])('cérebro em %s, %s/%s: os mesmos pedidos ao modelo e as mesmas mensagens', { timeout: 60_000 }, async (lang, wbits, kbits, page) => {
    const play = async (create, theirs) => {
      let now = 0
      vi.spyOn(performance, 'now').mockImplementation(() => now += 7)
      vi.spyOn(Math, 'random').mockImplementation(random(42))
      vi.stubGlobal('GPUAdapter', class { requestDevice(o) { return o } })
      vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ features: new Set(['shader-f16', 'subgroups']) }) } })
      const calls = [], posts = [], ort = fakeOrt(calls, lang !== 'pt'), waiting = []
      const post = m => {
        posts.push(JSON.stringify(m, (_, v) => v instanceof Float32Array ? `som ${v.length} ${hash(v)}` : v))
        for (const w of waiting.splice(0)) w(m) || waiting.push(w)
      }
      const load = async (url, size, ...rest) => {
        calls.push([url, size])
        rest.at(-1)(size)
        return url.endsWith('.json') ? new TextEncoder().encode('{}') : { url }
      }
      const own = async (path, page) => { const url = new URL(path, page).href; calls.push([url, 0]); return { url } }
      const brain = create({ ort, Tokenizer, load, own, post }), send = theirs ? brain.onmessage : brain
      const until = f => new Promise(ok => waiting.push(m => f(m) && (ok(), true)))
      const ask = d => { const end = until(m => m.id === d.id && (m.t === 'end' || m.t === 'err')); send({ t: 'reply', system: 'Você é a Alba.', lang, voice: 'female', think: 0, history: [], ...d }); return end }
      const loaded = until(m => m.t === 'ready' || m.t === 'fail')
      send({ t: 'load', lang, voice: 'female', wbits, kbits, base: 'https://pesos/', page })
      await loaded
      const history = []
      for (let id = 1; id <= 4; id++) {
        const q = `Pergunta ${'abc'.repeat(id)}`
        await ask({ id, history: [...history], think: id < 3 ? 0 : 20, ...(id % 2 ? { text: q } : { pcm: noise(id === 2 ? 20000 : 16000 * 29, id) }) })
        history.push({ role: 'user', text: q }, { role: 'assistant', text: 'Resposta.' })
      }
      await ask({ id: 5, pcm: new Float32Array(100) }) // curto demais: não é fala
      await ask({ id: 7, text: 'Repita' }) // a mesma frase duas vezes: só se fala uma
      const line = until(m => m.id === 6 && m.t === 'line') // interrompida quando começa a falar
      ask({ id: 6, text: 'Conte uma história' })
      await line
      send({ t: 'cancel' })
      const over = until(m => m.t === 'sounds')
      send({ t: 'sounds', lang, voice: 'male' })
      await over
      const device = new GPUAdapter().requestDevice({ requiredFeatures: ['shader-f16', 'subgroups'] })
      return { calls, posts, env: ort.env, left: ort.alive(), device }
    }
    const a = await play(createBrain), b = await play(original.createBrain, true)
    expect(a.posts.filter(p => p.includes('"pcm"')).length).toBeGreaterThan(10)
    expect(a.calls.length).toBeGreaterThan(300)
    delete b.env.wasm.wasmPaths // no porte, quem diz onde está o wasm é o worker
    // uma diferença de propósito: há um aviso quando a voz sai vazia, como a daqui
    a.posts = a.posts.filter(p => !p.includes('não gerou a voz'))
    // outra: a daqui, para só encher a memória, não pede mais nada ao modelo; a original pedia, e jogava fora
    if (page) { // e o grafo desta página: outro endereço, os mesmos pesos, e um passo a mais ao aquecer, porque a voz já não passa pela cabeça
      const warm = a.calls.findIndex(c => c[2] === String.fromCodePoint(124894))
      expect(a.calls.splice(warm, 1)[0][1]).toMatch(/^logits,/)
      expect(a.calls.filter(c => c[0] === OURS).map(c => c[0] = PUBLISHED)).toHaveLength(2)
    }
    const less = b.calls.filter((c, i) => { const [, all, read] = c, bare = String(all).replace(/^(logits|hidden_states),/, ''); return read && bare !== all && a.calls[i][1] === bare && (c[1] = bare) })
    expect(less.length).toBeGreaterThan(5)
    expect(a).toEqual(b)
    expect(a.posts.map(p => JSON.parse(p)).filter(m => m.id === 7 && m.t === 'line').map(m => m.text)).toEqual(['Oi.', 'Tchau.'])
    expect(a.left).toBe(4 * 72) // só as quatro cópias guardadas continuam na memória
    expect(a.device.requiredFeatures).toEqual(['shader-f16'])
  })

  test('ouvido: as mesmas entradas do VAD e do Smart Turn', async () => {
    const play = async (create, theirs) => {
      const calls = [], posts = []
      const ort = {
        env: { wasm: {} }, Tensor: class { constructor(type, data, dims) { Object.assign(this, { type, data, dims }) } },
        InferenceSession: { create: async (_, o) => (calls.push(o), {
          async run(f) {
            const h = hash(...Object.entries(f).flatMap(([n, t]) => [n, t.type, t.dims, t.data]))
            calls.push([h, Object.keys(f).join()])
            return f.input ? { output: { data: [h / 2 ** 32] }, stateN: { type: 'float32', dims: [2, 1, 128], data: noise(256, h) } } : { logits: { data: [h / 2 ** 32] } }
          },
        }) },
      }
      vi.stubGlobal('fetch', async () => new Response(new Uint8Array(8)))
      const ear = create({ ort, load: async () => new Uint8Array(8), vadUrl: 'vad', post: m => posts.push({ ...m, pcm: m.pcm && hash(m.pcm) }) }), send = theirs ? ear.onmessage : ear, port = {}
      await send({ t: 'load', turn: 'smart-turn.onnx' })
      send({ t: 'mic', port })
      for (let i = 0; i < 30; i++) port.onmessage({ data: noise(512, i) })
      for (const n of [3000, 127999, 200000]) send({ t: 'turn', k: [1, n], pcm: noise(n, n) })
      await vi.waitFor(() => expect(posts.length).toBe(34), { timeout: 5000 })
      return { calls, posts }
    }
    const a = await play(createEar), b = await play(original.createEar, true)
    expect(a.posts[0]).toMatchObject({ t: 'ready' })
    expect(a).toEqual(b)
  })
})
