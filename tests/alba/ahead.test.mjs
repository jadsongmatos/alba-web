// Pensar enquanto a pessoa fala: o que se ouviu e se pensou numa pausa não se perde quando ela continua
import { RealtimeClient } from '@tanstack/ai-client'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createAlba } from '../../src/alba'
import { createBrain } from '../../src/alba/brain.js'
import { AHEAD, LANGS } from '../../src/alba/languages.js'
import { fakeBrowser } from './browser.mjs'
import { random } from './world.mjs'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
const settle = (ms = 5) => new Promise(r => setTimeout(r, ms))

/* ---------- o cérebro, com um modelo de mentira que conhece todo o texto que já leu ---------- */
const ID = { think: 124901, end: 124900, audio: 125031 }, chr = String.fromCodePoint, THINK = chr(ID.think), AUDIO = chr(ID.audio), STREAM = Array.from({ length: 99 }, (_, i) => ` nota ${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${i > 25 ? 'z' : ''} ok.`).join('').trim()
const NEXT = '<|im_start|>assistant\n'
/** watch(texto lido) espia cada passo. say(texto lido) escolhe o próximo token; sem ele: transcreve o que está em asr, pensa "nota a ok. nota b ok...", responde "Pronto, feito." */
async function brainWith({ asr = [], say, watch, broken, voice, f16 } = {}) {
  const posts = [], reads = [], mem = new Map([[0, '']]), waiting = []
  let alive = 0, states = 0, heard = 0
  class Tensor {
    constructor(type, data, dims) { Object.assign(this, { type, data, dims }); if (type === 'memória') alive++ }
    dispose() { if (this.gone) throw Error('descartado duas vezes'); this.gone = true; if (this.type === 'memória') alive-- }
  }
  const script = text => {
    const tail = text.slice(text.lastIndexOf(NEXT) + NEXT.length), n = [...text.slice(text.lastIndexOf('<|im_start|>user\n'))].filter(c => c === AUDIO).length
    if (n) return asr[n - 1][tail.length]
    if (tail.includes('</think>')) return 'Pronto, feito.'[tail.length - tail.lastIndexOf('</think>') - (tail.startsWith('<think></think>') ? 8 : 9)]
    return STREAM[tail.slice(THINK.length).replace(/…?\n(Vou pensar[^"]*"[^"]*"|E ela continuou: "[^"]*"|Ela terminou de falar\. Tudo o que ela disse: "[^"]*") (Com isso, ela quer|Por enquanto, anoto que)/g, '').length]
  }
  const inputs = Array.from({ length: 24 }, (_, i) => `past_conv.${i}`), outputs = inputs.map(n => n.replace('past', 'present'))
  const dec = {
    inputNames: inputs, outputNames: ['logits', 'hidden_states', ...outputs],
    async run(f, want) {
      if (inputs.some(n => f[n].gone)) throw Error('memória usada depois de descartada')
      const text = mem.get(f['past_conv.0'].data[0] || 0) + chr(...Array.from(f.input_ids.data, Number)), out = {}, me = ++states
      mem.set(me, text)
      watch?.(text)
      if (f.input_ids.dims[1] > 1) reads.push(chr(...Array.from(f.input_ids.data, Number)))
      for (const n of outputs) out[n] = new Tensor('memória', Uint32Array.of(me), [1])
      if (want.includes('hidden_states')) out.hidden_states = { data: new Float32Array(2048) }
      else { const l = new Float32Array(125040), c = (say || script)(text); l[c === undefined ? ID.end : c.codePointAt(0)] = 10; l[97] += 1; out.logits = { data: l } }
      return out
    },
  }
  const quiet = new Float32Array(12 * 2017)
  quiet[2016] = 100
  const talk = Float32Array.from({ length: 12 * 2017 }, (_, i) => i % 2017 === 5 ? 100 : 0) // em toda faixa, o código 5
  let passes = 0
  vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ features: new Set(f16 ? ['shader-f16'] : []) }) } })
  vi.stubGlobal('GPUAdapter', class { requestDevice() {} })
  const brain = createBrain({
    load: async url => url.endsWith('.json') ? new TextEncoder().encode('{}') : { url },
    Tokenizer: class { encode = t => ({ ids: [...t].map(c => c.codePointAt(0)) }); decode = ids => chr(...ids) },
    post: m => { posts.push(m); for (const w of waiting.splice(0)) w(m) || waiting.push(w) },
    ort: { env: { wasm: {}, webgpu: {} }, Tensor, InferenceSession: { create: async ({ url }) => /decoder_q4/.test(url) ? dec : { run: async f => {
      if (/audio_encoder/.test(url)) { heard++; if (broken?.(heard)) throw Error('sem memória'); return { audio_features: new Tensor('float32', new Float32Array(0), [say ? 5 : heard, 2048]) } }
      // voice: { stft, frames }: cada fala tem tantos quadros, com este valor em todo o espectro
      if (voice && /codec/.test(url)) return { stft_features: { data: new Float32Array(f.audio_codes.dims[2] * 6 * 1282).fill(voice.stft) } }
      return { logits: { data: (voice && passes++ % (3 * voice.frames + 3) < 3 * voice.frames ? talk : quiet).slice() } }
    } } } },
  })
  const until = f => new Promise(ok => waiting.push(m => f(m) && (ok(m), true)))
  const ready = until(m => m.t === 'ready' || m.t === 'fail')
  brain({ t: 'load', lang: 'pt', voice: 'female', wbits: 4, kbits: 'auto', base: '' })
  await ready
  const ctx = { turn: 1, history: [], system: 'SISTEMA', lang: 'pt', voice: 'female', think: 40 }, pcm = new Float32Array(16000)
  return {
    posts, reads, until, alive: () => alive, of: t => posts.filter(m => m.t === t), text: () => [...mem.values()].at(-1),
    send: (t, d) => brain({ t, ...ctx, ...d }), hear: (k, d) => brain({ t: 'hear', k, ...(d?.text ? {} : { pcm }), ...ctx, ...d }),
    async idle() { const e = until(m => m.t === 'sounds'); brain({ t: 'sounds', lang: 'pt', voice: 'female' }); await e },
    /** o texto inteiro que o modelo tinha lido quando escreveu a primeira letra da resposta */
    prompt: () => { const all = [...mem.values()].filter(t => /<\/think>\n?P?$/.test(t)); return all.filter(t => !t.endsWith('P')).at(-1) },
  }
}
const pt = LANGS.pt, more = AHEAD.pt, opening = user => chr(124894) + `<|im_start|>system\nSISTEMA${pt.think}<|im_end|>\n<|im_start|>user\n${user}<|im_end|>\n${NEXT}`
const notes = (a, b) => STREAM.split(/(?<=ok\.)/).slice(a - 1, b).join('')

test('com a vez aberta ela anota, até metade do limite; no fim continua dali, no formato de sempre', async () => {
  const b = await brainWith({ asr: ['Quero uma pizza', 'de queijo'] })
  b.hear(0)
  await b.idle()
  expect(b.of('text').map(m => [m.turn, m.text])).toEqual([[1, 'Quero uma pizza']])
  expect(b.of('pondering').map(m => m.active)).toEqual([true, false])
  b.hear(1) // já gastou o que pode gastar com a vez aberta: só transcreve
  await b.idle()
  expect(b.of('text').at(-1).text).toBe('Quero uma pizza de queijo')
  expect(b.of('pondering')).toHaveLength(2)
  b.send('answer', { id: 1 })
  await b.until(m => m.t === 'end')
  const whole = 'Quero uma pizza de queijo'
  expect(b.prompt()).toBe(opening(whole) + THINK + more.open('Quero uma pizza') + more.note + notes(1, 2) + more.done(whole) + pt.who + notes(3, 4) + pt.close + '</think>\n')
  expect(b.of('heard')[0]).toMatchObject({ id: 1, text: whole, said: whole })
  expect(b.of('thought')[0].text).toBe(more.note + notes(1, 2) + '\n' + pt.who + notes(3, 4))
  expect(b.of('line').map(m => m.text)).toEqual(['Pronto, feito.'])
  expect(b.reads.filter(t => t.includes('SISTEMA'))).toHaveLength(1) // a conversa não é relida: só o que veio depois
  expect(b.reads).toContain(' de queijo')
})

test('terminou sem dizer mais nada: das anotações passa ao que ela quer, sem reler', async () => {
  const b = await brainWith({ asr: ['Quero uma pizza'] })
  b.hear(0)
  await b.idle()
  b.send('answer', { id: 1 })
  await b.until(m => m.t === 'end')
  expect(b.reads).toContain(more.done('Quero uma pizza') + pt.who)
})

test('a voz voltou: a resposta morre, e o pensamento passa a anotações, que ficam', async () => {
  const b = await brainWith({ asr: ['Quero uma pizza', 'de queijo', 'e um suco'] })
  b.hear(0)
  b.send('answer', { id: 1 })
  await b.until(m => m.t === 'line')
  b.send('cancel')
  await b.idle()
  expect(b.of('end')).toEqual([])
  expect(b.of('thought')[0].text).toBe(pt.who + notes(1, 4)) // com a resposta pedida, pensou tudo, no formato do caminho antigo
  b.hear(1)
  b.hear(2)
  b.send('answer', { id: 2 })
  await b.until(m => m.t === 'end' && m.id === 2)
  const whole = 'Quero uma pizza de queijo e um suco'
  expect(b.of('heard').at(-1).text).toBe(whole)
  expect(b.prompt()).toBe(opening(whole) + THINK + more.open('Quero uma pizza') + more.note + notes(1, 2) + more.done(whole) + pt.who + notes(3, 4) + pt.close + '</think>\n')
})

test('era só um ruído: o que ela já tinha pensado para responder é aproveitado', async () => {
  let cut = false
  const b = await brainWith({ asr: ['Quero uma pizza'], watch: t => { if (!cut && t.endsWith('ela quernota a ok. nota')) { cut = true; b.send('cancel') } } })
  b.hear(0)
  b.send('answer', { id: 1 })
  await b.idle()
  b.send('answer', { id: 2 })
  await b.until(m => m.t === 'end')
  expect(b.of('thought')).toHaveLength(1)
  expect(b.of('thought')[0]).toMatchObject({ id: 2, text: expect.stringContaining(`\n${pt.who}nota a ok. nota`) })
  expect(b.of('thought')[0].text).toMatch(/^Por enquanto, anoto que/) // e enquanto não se sabia, anotou
})

test('pedir e retirar a resposta no meio de uma anotação não a repete nem a perde', async () => {
  let asked = 0
  const b = await brainWith({ asr: ['Quero uma pizza'], watch: t => {
    if (!asked && t.endsWith('anoto quenota a')) { asked = 1; b.send('answer', { id: 1 }) }
    if (asked === 1 && t.endsWith('ela quer ok')) { asked = 2; b.send('cancel') }
  } })
  b.hear(0)
  await b.idle()
  expect(asked).toBe(2)
  b.send('answer', { id: 2 })
  await b.until(m => m.t === 'end')
  expect(b.prompt()).toMatch(/Por enquanto, anoto quenota a[^"]*nota b ok\.\nEla terminou de falar\. Tudo o que ela disse: "Quero uma pizza" Com isso, ela quer ok/)
  expect(b.prompt().match(/Vou pensar/g)).toHaveLength(1)
})

test('a anotação para quando passa a ensaiar a resposta, e o ensaio não fica', async () => {
  const b = await brainWith({ say: text => {
    const tail = text.slice(text.lastIndexOf(NEXT) + NEXT.length)
    if (text.lastIndexOf(AUDIO) > text.lastIndexOf('<|im_start|>user')) return 'Quero pizza'[tail.length]
    if (tail.includes('</think>')) return 'Certo.'[tail.length - tail.lastIndexOf('</think>') - 9]
    if (tail.includes('Com isso, ela quer')) return ' pizza. A resposta: "Já vai!"'[tail.length - tail.lastIndexOf('ela quer') - 8] // no fim, pode
    return ' ela quer pizza. São 2. A resposta deve ser curta.'[tail.length - tail.lastIndexOf('anoto que') - 9]
  } })
  b.hear(0, { think: 150 })
  await b.idle()
  expect(b.of('pondering').map(m => m.active)).toEqual([true, false])
  expect(b.prompt()).toBeUndefined()
  b.send('answer', { id: 1, think: 150 })
  await b.until(m => m.t === 'end')
  expect(b.of('thought')[0].text).toBe(`${more.note} ela quer pizza. São 2.\n${pt.who} pizza. A resposta: "Já vai!"`)
})

test('depois de anotar, o fim gasta a outra metade, mas não corta uma conta', async () => {
  const b = await brainWith({ say: text => {
    const tail = text.slice(text.lastIndexOf(NEXT) + NEXT.length)
    if (text.lastIndexOf(AUDIO) > text.lastIndexOf('<|im_start|>user')) return 'Somei'[tail.length]
    if (tail.includes('</think>')) return 'Certo.'[tail.length - tail.lastIndexOf('</think>') - 9]
    if (tail.includes('Com isso, ela quer')) return ' a soma. São 40 mais 15. Dá 55. Pronto, é isso mesmo. E mais isto aqui.'[tail.length - tail.lastIndexOf('ela quer') - 8]
    return ' ela somou.'[tail.length - tail.lastIndexOf('anoto que') - 9]
  } })
  b.hear(0)
  await b.idle()
  b.send('answer', { id: 1 })
  await b.until(m => m.t === 'end')
  expect(b.of('thought')[0].text).toBe(`${more.note} ela somou.\n${pt.who} a soma. São 40 mais 15. Dá 55. Pronto, é isso mesmo.`)
})

test('um pedaço repetido substitui o de antes, mesmo no meio da transcrição', async () => {
  const b = await brainWith({ asr: ['Quero u', 'Quero uma pizza', 'nunca', 'grande'], broken: n => { if (n === 3) b.hear(1) } })
  b.hear(0)
  await b.until(m => m.t === 'pondering' && !m.active)
  b.hear(0)
  await b.idle()
  b.hear(1)
  b.send('answer', { id: 1 })
  await b.until(m => m.t === 'end')
  expect(b.of('text').map(m => m.text)).toEqual(['Quero u', 'Quero uma pizza', 'Quero uma pizza grande'])
  expect(b.prompt()).toContain('<|im_start|>user\nQuero uma pizza grande<|im_end|>')
})

test('o que chega no meio do pensamento só espera a letra em curso', async () => {
  let sent = false
  const b = await brainWith({ asr: ['Quero uma pizza', 'de queijo'], watch: t => { if (!sent && t.endsWith('anoto quenota')) { sent = true; b.hear(1) } } })
  b.hear(0)
  await b.idle()
  b.send('answer', { id: 1 })
  await b.until(m => m.t === 'end')
  // cortado no meio, ganha reticências antes de seguir
  expect(b.prompt()).toContain(`${more.note}nota…${more.more('de queijo')}${more.note} a ok. nota b ok.`)
})

test('escrito e falado na mesma vez: cada um na sua linha, e a voz separada para a tela', async () => {
  const b = await brainWith({ asr: ['ou melhor, de queijo'] })
  b.hear(0, { text: 'Uma pizza de atum', typed: true })
  b.hear(1)
  b.hear(2, { text: 'Rápido!', typed: true })
  b.send('answer', { id: 1 })
  await b.until(m => m.t === 'end')
  expect(b.of('heard')[0]).toMatchObject({ text: 'Uma pizza de atum\nou melhor, de queijo\nRápido!', said: 'ou melhor, de queijo' })
})

test('sem pedaços novos com letras não há resposta; uma falha avisa de que vez era', async () => {
  let fail = false
  const b = await brainWith({ asr: ['...', '', 'Oi'], broken: () => fail })
  b.hear(0)
  b.send('answer', { id: 1 })
  await b.until(m => m.t === 'end')
  expect([b.of('heard')[0].text, b.of('line'), b.of('pondering')]).toEqual(['', [], []])
  fail = true
  b.hear(0, { turn: 2 })
  expect(await b.until(m => m.t === 'err')).toMatchObject({ turn: 2, id: undefined, m: 'modelo: sem memória' })
  fail = false
  b.hear(0, { turn: 3 })
  expect((await b.until(m => m.t === 'text')).text).toBe('Oi')
})

describe("think: 'auto'", () => {
  const auto = { think: 'auto' }, done = (b, id = 1) => b.until(m => m.t === 'end' && m.id === id)
  test('conversa: responde na hora; pergunta que pede: pensa como quem escolheu "um pouco"', async () => {
    const ask = async (text, think) => { const b = await brainWith(); b.send('reply', { id: 1, text, think }); await done(b); return [b.of('thought').map(m => m.text), b.prompt()] }
    const [none, quick] = await ask('Bom dia!', 'auto')
    expect(none).toEqual([])
    expect(quick.endsWith(`Bom dia!<|im_end|>\n${NEXT}<think>${pt.lead('Bom dia!')}${pt.close}</think>\n`)).toBe(true) // um pensamento já escrito
    const [thought] = await ask('Por que o mar é salgado?', 'auto')
    expect(thought[0].length).toBeGreaterThan(150)
    expect(thought).toEqual((await ask('Por que o mar é salgado?', 150))[0])
  })
  test('as instruções não mandam pensar: com isso, e sem pensar, o modelo de verdade às vezes só repetia a pergunta', async () => {
    const read = async (text, think, how = 'reply') => {
      const b = await brainWith({ asr: [text] })
      if (how === 'answer') b.hear(0, { think })
      b.send(how, { id: 1, think, ...(how === 'reply' && { text }) })
      await done(b)
      return b.prompt()
    }
    const plain = '<|im_start|>system\nSISTEMA<|im_end|>', asks = `<|im_start|>system\nSISTEMA${pt.think}<|im_end|>`
    for (const how of ['reply', 'answer']) {
      // a mesma pensando ou não, para a memória das instruções servir a todas as vezes
      for (const text of ['Bom dia!', 'Por que o mar é salgado?']) expect(await read(text, 'auto', how)).toContain(plain)
      expect(await read('Bom dia!', 0, how)).toContain(plain)
      expect(await read('Bom dia!', 40, how)).toContain(asks)
    }
  })
  test('enquanto a vez parece simples, nada se pensa; quando vira uma conta, a anotação cita tudo desde o começo', async () => {
    const b = await brainWith({ asr: ['Comprei três camisetas', 'de trinta reais. Quanto gastei?'] })
    b.hear(0, auto)
    await b.idle()
    expect([b.of('text').at(-1).text, b.of('pondering')]).toEqual(['Comprei três camisetas', []])
    b.hear(1, auto)
    await b.idle()
    expect(b.of('pondering').map(m => m.active)).toEqual([true, false])
    b.send('answer', { id: 1, ...auto })
    await done(b)
    expect(b.prompt()).toContain(THINK + more.open('Comprei três camisetas de trinta reais. Quanto gastei?') + more.note)
    expect(b.of('thought')).toHaveLength(1)
  })
  test('vez simples: a resposta sai sem pensamento; se a pessoa continua e pede uma conta, ela pensa', async () => {
    const b = await brainWith({ asr: ['Comprei três camisetas', 'de trinta reais. Quanto gastei?'] })
    b.hear(0, auto)
    b.send('answer', { id: 1, ...auto })
    await done(b)
    expect([b.of('thought'), b.of('pondering'), b.of('line').map(m => m.text)]).toEqual([[], [], ['Pronto, feito.']])
    b.send('cancel')
    b.hear(1, auto)
    b.send('answer', { id: 2, ...auto })
    await done(b, 2)
    expect(b.of('heard').at(-1).text).toBe('Comprei três camisetas de trinta reais. Quanto gastei?')
    expect(b.of('thought')).toMatchObject([{ id: 2 }])
  })
  test('quem já começou a anotar segue até o fim, mesmo que o pedaço ouvido de novo pareça simples', async () => {
    const b = await brainWith({ asr: ['Quanto é doze vezes oito', 'Quando der, me liga'] })
    b.hear(0, auto)
    await b.idle()
    expect(b.of('pondering')).toHaveLength(2)
    b.hear(0, auto)
    b.send('answer', { id: 1, ...auto })
    await done(b)
    expect(b.of('thought')).toHaveLength(1)
    expect(b.prompt().split(THINK)).toHaveLength(2)
  })
})

describe('o começo da resposta', () => {
  const ANSWER = 'Se chover amanhã de manhã, leve o guarda-chuva, claro, e o casaco. Depois me conta, por favor, como foi o seu dia.'
  const say = text => ANSWER[text.slice(text.lastIndexOf('</think>\n') + 9).length]
  const lines = async (b, id) => { b.send('reply', { id, text: 'Oi ' + id, think: 0 }); await b.until(m => m.t === 'end' && m.id === id); return b.of('line').filter(m => m.id === id).map(m => m.text) }
  test('sai na primeira pausa; dali em diante, frase a frase, como antes', async () => {
    const b = await brainWith({ say })
    expect(await lines(b, 1)).toEqual(['Se chover amanhã de manhã,', 'leve o guarda-chuva, claro, e o casaco.', 'Depois me conta, por favor, como foi o seu dia.'])
  })
  test('numa placa que fala devagar a frase não se parte, porque o resto dela não ficaria pronto a tempo', async () => {
    const b = await brainWith({ say, voice: { stft: 4, frames: 20 } }) // cada fala tem 1,6 s
    let now = performance.now(), cost = 400
    vi.spyOn(performance, 'now').mockImplementation(() => now += cost)
    expect(await lines(b, 1)).toHaveLength(3)
    expect(await lines(b, 2)).toHaveLength(3)
    cost = 2000
    await lines(b, 3)
    expect(await lines(b, 4)).toEqual(['Se chover amanhã de manhã, leve o guarda-chuva, claro, e o casaco.', 'Depois me conta, por favor, como foi o seu dia.'])
    cost = 400 // e volta quando ela volta a dar conta
    await lines(b, 5)
    expect(await lines(b, 6)).toHaveLength(3)
  })
})

describe('repetir a pessoa não é responder', () => {
  // o modelo quer repetir o que ouviu; sem poder começar pela mesma letra, escreve OTHER. Quem lê "a" no começo já está na segunda tentativa
  const OTHER = 'ah, descansa um pouco. Depois me conta como foi.'
  const parrot = said => text => { const tail = text.slice(text.lastIndexOf('</think>\n') + 9); return (tail[0] === 'a' ? OTHER : said)[tail.length] }
  const talk = async (text, say, d, how = 'reply') => {
    const b = await brainWith({ say }), rest = b.alive(), end = b.until(m => m.t === 'end' && m.id === 1)
    if (how === 'answer') b.hear(0, { text, ...d })
    b.send(how, { id: 1, think: 0, ...(how === 'reply' && { text }), ...d })
    await end
    return { lines: b.of('line').map(m => m.text), left: b.alive() - rest, posts: b.posts, b }
  }
  test('uma resposta igual ao que ela disse é jogada fora antes de ser falada, e outra é escrita', async () => {
    for (const said of ['Estou cansada hoje.', 'Estou cansada hoje', 'ESTOU cansada, hoje! E você?']) {
      const { lines } = await talk('Estou cansada hoje.', parrot(said))
      expect(lines, said).toEqual(['ah, descansa um pouco.', 'Depois me conta como foi.'])
    }
  })
  test('vale para uma frase dela no meio da fala, e com pensamento também', async () => {
    const text = 'Oi, Alba. Meu carro quebrou de novo. O que eu faço?'
    expect((await talk(text, parrot('Meu carro quebrou de novo. Sei.'))).lines[0]).toBe('ah, descansa um pouco.')
    const say = parrot(text), thinks = t => t.includes('</think>', t.lastIndexOf(NEXT)) ? say(t) : 'Hum. '[(t.length - t.lastIndexOf(THINK)) % 5]
    expect((await talk(text, thinks, { think: 40 })).lines[0]).toBe('ah, descansa um pouco.')
  })
  test('a segunda tentativa vale, seja qual for: não fica tentando', async () => {
    const { lines } = await talk('Estou cansada hoje. A vida é dura demais.', t => { const tail = t.slice(t.lastIndexOf('</think>\n') + 9); return (tail[0] === 'a' ? 'a vida é dura demais.' : 'Estou cansada hoje.')[tail.length] })
    expect(lines).toEqual(['a vida é dura demais.'])
  })
  test('quem só começa igual, ou devolve um cumprimento, fala o que escreveu', async () => {
    for (const [text, said] of [['Estou cansada hoje.', 'Estou cansada hoje também, sabia?'], ['Bom dia!', 'Bom dia!'], ['O sol é uma estrela?', 'O sol é uma estrela, sim.']]) {
      const { lines } = await talk(text, parrot(said))
      expect(lines.join(' ')).toBe(said)
    }
  })
  test('o ponto de recomeço não fica na placa: a memória é a mesma com e sem repetição', async () => {
    const calm = await talk('Estou cansada hoje.', parrot('Que pena, descanse bem.')), copied = await talk('Estou cansada hoje.', parrot('Estou cansada hoje.'))
    expect(copied.left).toBe(calm.left)
    // e interrompida no meio da cópia, também não
    const b = await brainWith({ say: parrot('Estou cansada hoje.'), watch: t => { if (t.endsWith('Estou can')) b.send('cancel', {}) } })
    const before = b.alive(), end = b.until(m => (m.t === 'end' || m.t === 'sounds') && m)
    b.send('reply', { id: 1, text: 'Estou cansada hoje.', think: 0 })
    await b.idle()
    await end
    expect(b.of('line')).toEqual([])
    expect(b.alive() - before).toBe(calm.left)
  })
})

test('cada idioma tem as suas frases, com o mesmo começo de sempre', () => {
  for (const [k, l] of Object.entries(LANGS)) {
    const first = s => s.slice(0, s.search(/[.。]/) + 1), a = AHEAD[k]
    expect(first(a.open('Oi'))).toBe(first(l.lead('Oi')))
    for (const f of [a.open, a.more, a.done]) expect(f('Oi')).toContain('Oi')
    expect(a.note.length).toBeGreaterThan(0)
  }
})

test('uma vez de um pedaço só é igual ao caminho antigo, e a memória da placa não vaza', async () => {
  const letters = 'aeiou bcdlmnrst.,?! \n', dice = text => { const r = random([...text].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0, 7)); return r() < .03 ? undefined : letters[r() * letters.length | 0] }
  const b = await brainWith({ say: dice }), seen = id => b.posts.filter(m => m.id === id && m.t !== 'spoke').map(({ ms, id, said, ...m }) => m)
  let history = []
  for (let i = 1; i <= 12; i++) {
    const think = [0, 40][i % 2], d = { turn: i, history, think, ...(i % 3 ? { text: 'Pergunta ' + i, typed: true } : { pcm: new Float32Array(16000) }) }
    b.send('reply', { id: i, ...d })
    await b.until(m => m.id === i && m.t === 'end')
    b.hear(0, d)
    b.send('answer', { id: 100 + i, ...d, pcm: undefined, text: undefined })
    await b.until(m => m.id === 100 + i && m.t === 'end')
    expect(seen(100 + i)).toEqual(seen(i))
    history = [...history, { role: 'user', text: 'Pergunta ' + i }, { role: 'assistant', text: 'Resposta.' }].slice(-6)
  }
  b.send('forget')
  await b.idle()
  expect(b.alive() % 24).toBe(0)
  expect(b.alive() / 24).toBeLessThanOrEqual(4)
})

/* ---------- o condutor e o cliente ---------- */
describe('na conversa', () => {
  let b, alba, events, client
  const said = m => m.parts.map(p => p.transcript ?? p.content).join('')
  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    b = fakeBrowser()
    alba = createAlba({ lang: 'pt', voice: 'female', weights: 4, cache: 'auto', think: 150, headphones: true, backchannel: false })
    events = []
    alba.on(e => ['pondering', 'thought'].includes(e.type) && events.push(e))
    client = new RealtimeClient({ adapter: alba.adapter, getToken: alba.getToken, instructions: 'Teste.' })
    const done = client.connect()
    await settle()
    b.load()
    await done
    await settle()
  })
  afterEach(() => { client.destroy(); alba.dispose() })
  const kinds = () => b.brain.sent.slice(1).map(m => m.t + (m.k ?? ''))
  const reply = (id, text, d) => b.brain.say({ t: 'heard', id, text, said: text, ...d }, { t: 'thought', id, text: 'Com isso, ela quer.', ms: 500 }, { t: 'line', id, i: 0, text: 'Certo.' }, { t: 'pcm', id, i: 0, pcm: new Float32Array(9000) }, { t: 'spoke', id, i: 0, rtf: .5 }, { t: 'end', id })
  const last = t => b.brain.asked(t).at(-1)

  test('a pausa manda o pedaço; voltar a falar cancela só a resposta e fecha o pedaço', () => {
    b.frames(40, .9)
    b.frames(6, 0)
    b.turn(.2)
    expect(kinds()).toEqual(['hear0', 'answer'])
    const first = last('hear'), { turn } = first
    expect(first).toMatchObject({ system: expect.stringMatching(/^Teste\. Agora são/), history: [], think: 150, lang: 'pt' })
    expect(client.mode).toBe('thinking')
    b.brain.say({ t: 'text', turn, text: 'Quero uma pizza' }, { t: 'pondering', active: true })
    b.frames(6, 0)
    b.frames(40, .9)
    expect(kinds()).toEqual(['hear0', 'answer', 'cancel'])
    expect([client.mode, client.pendingUserTranscript]).toEqual(['listening', 'Quero uma pizza'])
    expect(events).toEqual([{ type: 'pondering', active: true }])
    b.frames(6, 0)
    b.turn(.9)
    expect(kinds().slice(3)).toEqual(['hear1', 'answer'])
    const second = last('hear')
    expect(second.turn).toBe(turn)
    expect(second.pcm.length).toBeLessThan(first.pcm.length + 512 * 8) // só o pedaço novo, com o começo que o VAD demora a ver
    expect(events.at(-1)).toEqual({ type: 'pondering', active: false }) // a vez parece completa
    reply(last('answer').id, 'Quero uma pizza de queijo')
    b.frames(8, 0)
    expect(client.mode).toBe('speaking')
    expect(client.messages.map(said)).toEqual(['Quero uma pizza de queijo'])
    expect(events.filter(e => e.type === 'thought')).toHaveLength(1)
  })

  test("com think: 'auto' as pausas também mandam os pedaços: é pelo texto deles que se sabe se a pergunta pede", () => {
    alba.update({ think: 'auto' })
    b.frames(40, .9)
    b.frames(6, 0)
    b.turn(.05)
    expect(kinds()).toEqual(['hear0'])
    expect(last('hear').think).toBe('auto')
  })

  test('pedaço curto ou pausa curta: o mesmo pedaço é mandado de novo, mais comprido', () => {
    b.frames(10, .9) // 0,3 s de voz
    b.frames(12, 0)
    b.turn(.05)
    expect(kinds()).toEqual([]) // curto demais para adiantar
    b.frames(40, .9)
    b.frames(4, 0)
    b.turn(.05) // comprido, mas ela só tomou fôlego
    expect(kinds()).toEqual(['hear0'])
    b.frames(2, 0)
    b.frames(40, .9)
    b.frames(4, 0)
    b.turn(.05)
    expect(kinds()).toEqual(['hear0', 'hear0'])
    expect(last('hear').pcm.length).toBeGreaterThan(b.brain.asked('hear')[0].pcm.length + 40 * 512)
    b.brain.say({ t: 'text', turn: last('hear').turn - 1, text: 'de outra vez' })
    b.frames(4, .9)
    expect(client.pendingUserTranscript).toBe('')
  })

  test('o que se diz enquanto a resposta de um texto é preparada entra na mesma vez', () => {
    client.sendText('Conte uma piada.')
    expect(b.brain.asked('hear')[0]).toMatchObject({ k: 0, text: 'Conte uma piada.' })
    b.frames(40, .9)
    b.frames(6, 0)
    b.turn(.9)
    expect(kinds()).toEqual(['hear0', 'answer', 'cancel', 'hear1', 'answer'])
    expect(last('answer').turn).toBe(b.brain.asked('hear')[0].turn)
    reply(last('answer').id, 'Conte uma piada.\nBem curta.', { said: 'Bem curta.' })
    b.frames(8, 0)
    expect(client.messages.map(said)).toEqual(['Conte uma piada.', 'Bem curta.']) // o escrito já estava na tela
    b.played(9000)
    client.sendText('Outra')
    expect(last('answer').history.map(m => m.text)).toEqual(['Conte uma piada.\nBem curta.', 'Certo.'])
  })

  test('um ruído não perde o texto escrito: a resposta é pedida de novo', () => {
    client.sendText('Conte uma piada.')
    b.frames(3, .9)
    b.frames(40, 0)
    expect(kinds()).toEqual(['hear0', 'answer', 'cancel', 'answer'])
    reply(last('answer').id, 'Conte uma piada.', { said: '' })
    b.frames(1, 0)
    expect([client.mode, client.messages.length]).toEqual(['speaking', 1])
  })

  test('dois textos seguidos: os dois entram na memória', () => {
    client.sendText('Meu nome é João.')
    client.sendText('Qual é o meu nome?')
    expect(kinds()).toEqual(['hear0', 'answer', 'cancel', 'hear1', 'answer'])
    reply(last('answer').id, 'Meu nome é João.\nQual é o meu nome?', { said: '' })
    expect([client.mode, client.messages.map(said)]).toEqual(['speaking', ['Meu nome é João.', 'Qual é o meu nome?']])
  })

  test('escrever enquanto se fala: a fala até ali entra antes, e a resposta espera a voz parar', () => {
    b.frames(40, .9)
    client.sendText('Rápido!')
    expect(kinds()).toEqual(['hear0', 'hear1'])
    expect([b.brain.asked('hear')[0].pcm.length > 0, last('hear').text]).toEqual([true, 'Rápido!'])
    b.frames(20, .9)
    b.frames(6, 0)
    b.turn(.9)
    expect(kinds().slice(2)).toEqual(['hear2', 'answer'])
  })

  test('interromper e encerrar esquecem a vez; sem a opção, vale o caminho antigo', async () => {
    client.sendText('Oi')
    client.interrupt()
    expect(kinds().slice(-2)).toEqual(['cancel', 'forget'])
    alba.update({ thinkAhead: false })
    client.sendText('Oi')
    expect(last('reply')).toMatchObject({ text: 'Oi' })
    alba.update({ thinkAhead: true })
    client.sendText('Oi de novo') // a vez aberta termina do jeito que começou
    await client.disconnect()
    expect(b.brain.dead).toBeUndefined()
    expect(b.brain.sent.at(-1).t).toMatch(/forget|cancel/)
  })
})

describe('a voz que sai da placa', () => {
  const speak = async (stft, options) => {
    const b = await brainWith({ voice: { stft, frames: 4 }, ...options })
    await settle()
    for (const id of [1, 2]) { const end = b.until(m => m.t === 'end' && m.id === id); b.send('reply', { id, text: 'Oi', think: 0 }); await end }
    return { said: b.of('err').map(m => m.m), pcm: b.of('pcm').map(m => m.pcm) }
  }
  test('um valor inválido vira zero, e o aviso sai uma vez, com o que fazer', async () => {
    const { said, pcm } = await speak(NaN, { f16: true })
    expect(said).toEqual([expect.stringMatching(/valores inválidos.*Bits do cache KV.*32 bits/)])
    expect(pcm.length).toBeGreaterThan(1)
    expect(pcm.every(x => x.every(Number.isFinite))).toBe(true)
  })
  test('só silêncio também avisa; som de verdade, não', async () => {
    expect((await speak(-50)).said).toEqual([expect.stringMatching(/só silêncio.*driver de vídeo/)])
    expect((await speak(4)).said).toEqual([])
  })
})
