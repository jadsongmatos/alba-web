// Cérebro: os quatro grafos do LFM3-Audio, na GPU. Um modelo, três papéis: fala -> texto, texto -> texto e texto -> fala.
// Separado do worker, e com a biblioteca vinda de fora, para ser testado com sessões falsas ou no Node
import { FFT, hann, logMel, melBank } from './dsp.js'
import { AHEAD, LANGS } from './languages.js'
import { circling, clean, piece, spoken } from './text.js'
import { SIDE, variant } from './variants.js'

const ID = { bos: 124894, end: 124900, think: 124901, thinkEnd: 124902, audio: 125031, frame: 125032, audioStart: 125012, textEnd: 125014, mixed: 125015 }
const ENDS = [ID.end, ID.textEnd, ID.thinkEnd]
const EOS = 2016, Q = 12, V = 2017, CTX = 20 // CTX: quadros de contexto com que o codec em blocos dá o mesmo som que inteiro
const EARLY = .5 // de tudo o que ela pode pensar, quanto se gasta com a vez ainda aberta; o resto fica para o que vier no fim
// frase que já trata da resposta, da pergunta ou cita uma fala: ali a anotação deixou de ser anotação
const REHEARSAL = /["“”„«»「」]|resp[ou]|pergunt|pregunt|answer|repl[yi]|question|répon|antwort|frage|rispo|domand|答|質問|问题|답|질문/i
const ENDED = /([.!?。！？]["”」)]*|\n)$/
class Cut extends Error {}
const block = (role, text) => `<|im_start|>${role}\n${text}<|im_end|>\n`
const letters = t => /[\p{L}\p{N}]/u.test(t)
const starts = (a, b) => a.length <= b.length && a.every((x, i) => x === b[i])
const F1280 = new FFT(1280), H1280 = hann(1280)

export function createBrain({ ort, Tokenizer, load, post }) {
  const S = {}, bank128 = melBank(128)
  let tok, half, job = null, queue = Promise.resolve()
  const ch = new MessageChannel(), wait = []
  ch.port1.onmessage = () => wait.shift()()
  const tick = () => new Promise(r => { wait.push(r); ch.port2.postMessage(0) }) // deixa entrar o "cancele"
  const enc = t => tok.encode(t, { add_special_tokens: false }).ids, dec = i => tok.decode(i, { skip_special_tokens: true })
  const alive = async j => { await tick(); if (j && j.dead) throw new Cut() }
  const T = (t, d, s) => new ort.Tensor(t, d, s), big = a => BigInt64Array.from(a, BigInt)

  // memória do modelo: {t: tensores, n: posições, keep: não apagar ao avançar}
  function blank() {
    const t = {}
    for (const n of S.dec.inputNames) if (n.startsWith('past')) {
      const c = n.includes('conv'), len = c ? 2048 * 7 : 0
      t[n] = T(half ? 'float16' : 'float32', half ? new (globalThis.Float16Array || Uint16Array)(len) : new Float32Array(len), c ? [1, 2048, 7] : [1, 4, 0, 128])
    }
    return { t, n: 0, keep: false }
  }
  const drop = c => { if (c) for (const x of Object.values(c.t)) x.dispose() }
  async function step(ids, c, { feat, codes, want = 'logits' } = {}) {
    const k = ids.length
    const f = {
      input_ids: T('int64', big(ids), [1, k]),
      attention_mask: T('int64', new BigInt64Array(c.n + k).fill(1n), [1, c.n + k]),
      position_ids: T('int64', big(ids.map((_, i) => c.n + i)), [1, k]),
      audio_features: feat || T('float32', new Float32Array(0), [0, 2048]),
      audio_out_codes: T('int64', codes ? big(codes) : new BigInt64Array(0), [codes ? codes.length / Q : 0, Q]),
      logits_to_keep: T('int64', big([1]), [1]),
      ...c.t,
    }
    const names = S.dec.outputNames.filter(n => n.startsWith('present') || n === want), r = await S.dec.run(f, names), t = {}
    for (const n of S.dec.inputNames) if (n.startsWith('past')) t[n] = r[n.replace('past_conv', 'present_conv').replace('past_key_values', 'present')]
    if (!c.keep) drop(c)
    return { v: r[want].data, c: { t, n: c.n + k, keep: false } }
  }
  async function prefill(ids, c, o = {}) {
    let r
    const size = o.feat ? ids.length : 1024
    for (let i = 0; i < ids.length; i += size) { r = await step(ids.slice(i, i + size), c, o); c = r.c }
    return r
  }

  // inícios que se repetem (instruções, conversa até aqui). As convoluções do modelo só guardam o último estado, então
  // a memória não volta para o meio: guardam-se cópias em pontos fixos e só se avança a partir delas.
  // quatro: ouvir, falar, conversa até a vez anterior e até esta. Com menos, a conversa inteira é relida a cada resposta
  let snaps = []
  async function upTo(ids, o) { // memória exatamente em ids
    let best = null
    for (const s of snaps) if (starts(s.ids, ids) && (!best || s.ids.length > best.ids.length)) best = s
    if (best && best.ids.length === ids.length) { snaps = snaps.filter(s => s !== best).concat(best); return best.c }
    const r = await prefill(ids.slice(best ? best.ids.length : 0), best ? best.c : blank(), o)
    r.c.keep = true
    snaps.push({ ids, c: r.c })
    while (snaps.length > 4) drop(snaps.shift().c)
    return r.c
  }

  // o modelo pensa em inglês se puder escolher; começado no idioma da conversa, ele continua nele. Citar a última fala evita
  // que ele responda de novo à pergunta anterior. Para sozinho, quando começa a repetir, ou no fim da frase depois do limite:
  // cortado no meio de uma frase, o modelo continuaria o pensamento na resposta, e ele seria falado
  async function ponder(j, c, q) {
    const l = LANGS[j.lang], ids = []
    let r = await prefill([ID.think, ...enc(l.lead(q) + l.who)], c), ok = false
    try {
      while (ids.length < j.think + 60) {
        await alive(j)
        const b = best(r.v, [ID.think])
        if (ENDS.includes(b)) break
        ids.push(b)
        r = await step([b], r.c)
        const t = dec(ids)
        if (ENDED.test(t) && (ids.length >= j.think || circling(t))) break
      }
      ok = true
    } finally { if (!ok) drop(r.c) }
    return { text: (l.who + dec(ids)).trim(), c: r.c }
  }
  function best(l, ban) {
    for (const i of [ID.mixed, ID.audioStart, ...ban]) l[i] = -1e9
    let b = 0
    for (let i = 1; i < l.length; i++) if (l[i] > l[b]) b = i
    return b
  }

  async function write(j, first, c, max, onText, must) { // texto guloso; onText(texto até aqui) é esperado; must: não aceita resposta vazia
    const ids = []
    let r = await prefill(first, c.c, c.o), empty = must
    try {
      for (;;) {
        await alive(j)
        const b = best(r.v, empty ? [ID.think, ...ENDS] : [ID.think])
        if (ENDS.includes(b) || ids.length >= max) break
        ids.push(b)
        const t = dec(ids)
        if (empty) empty = !/[\p{L}\p{N}]/u.test(t)
        if (onText) await onText(t)
        r = await step([b], r.c)
      }
    } finally { drop(r.c) }
    return dec(ids)
  }

  async function transcribe(j, pcm) {
    let out = ''
    const head = await upTo([ID.bos, ...enc(`<|im_start|>system\nPerform ASR in ${LANGS[j.lang].name}.<|im_end|>\n<|im_start|>user\n`)])
    for (let a = 0; a < pcm.length; a += 16000 * 28) {
      const x = pcm.subarray(a, a + 16000 * 28)
      if (x.length < 1600) break
      const n = 1 + Math.ceil(Math.max(0, x.length - 400) / 160), m = logMel(x, bank128, n, 1e-12)
      for (let i = 0; i < m.length; i++) m[i] = (m[i] + 4) / 4
      const f = (await S.enc.run({ input_features: T('float32', m, [1, 128, n]) })).audio_features
      await alive(j)
      const ids = [...Array(f.dims[0]).fill(ID.audio), ...enc('<|im_end|>\n<|im_start|>assistant\n')]
      out += ' ' + (await write(j, ids, { c: head, o: { feat: f } }, 220)).trim()
    }
    return out.trim()
  }

  // um quadro de voz (80 ms): 12 códigos, revelados em 3 passes de 4, em ordem sorteada
  async function frame(h, seen) {
    const codes = new BigInt64Array(Q), mask = new Uint8Array(Q).fill(1), o = [...Array(Q).keys()]
    for (let i = Q - 1; i > 0; i--) { const k = Math.random() * (i + 1) | 0; [o[i], o[k]] = [o[k], o[i]] }
    for (let p = 0; p < Q; p += 4) {
      const L = (await S.depth.run({ hidden_states: T('float32', h, [1, 2048]), codes: T('int64', codes.slice(), [1, Q]), masked: T('bool', mask.slice(), [1, Q]) })).logits.data
      for (const q of o.slice(p, p + 4)) {
        const l = L.slice(q * V, q * V + V), s = seen[q]
        for (let i = 0; i < V; i++) if (s[i]) l[i] = l[i] < 0 ? l[i] * 1.1 : l[i] / 1.1
        const cut = l.slice().sort()[V - 128]
        let b = 0, top = -Infinity
        for (let i = 0; i < V; i++) if (l[i] >= cut) {
          const g = l[i] - Math.log(-Math.log(Math.random() || 1e-20))
          if (g > top) { top = g; b = i }
        }
        codes[q] = BigInt(b)
        mask[q] = 0
      }
    }
    return Array.from(codes, Number)
  }

  // codec em fluxo: STFT inversa de 1280 com passo 320, 6 por quadro; guarda 960 amostras para o bloco seguinte
  class Codec {
    constructor() { this.all = []; this.at = 0; this.a = new Float64Array(960); this.e = new Float64Array(960) }
    async next() {
      const from = Math.max(0, this.at - CTX), fr = this.all.slice(from), n = (this.all.length - this.at) * 6, c = new BigInt64Array(Q * fr.length)
      fr.forEach((x, i) => x.forEach((v, q) => c[q * fr.length + i] = BigInt(v)))
      const st = (await S.codec.run({ audio_codes: T('int64', c, [1, Q, fr.length]) })).stft_features.data, skip = fr.length * 6 - n
      const L = n * 320 + 960, a = new Float64Array(L), e = new Float64Array(L), re = new Float64Array(1280), im = new Float64Array(1280)
      a.set(this.a)
      e.set(this.e)
      for (let t = 0; t < n; t++) {
        const b = (skip + t) * 1282
        for (let k = 0; k <= 640; k++) {
          const g = Math.exp(st[b + k]), x = g * Math.cos(st[b + 641 + k]), y = g * Math.sin(st[b + 641 + k])
          re[k] = x
          im[k] = y
          if (k && k < 640) { re[1280 - k] = x; im[1280 - k] = -y }
        }
        F1280.run(im, re) // inversa: troca real por imaginário
        for (let i = 0; i < 1280; i++) { a[t * 320 + i] += F1280.I[i] / 1280 * H1280[i]; e[t * 320 + i] += H1280[i] ** 2 }
      }
      const s = this.at ? 0 : 480, out = new Float32Array(L - 960 - s)
      for (let i = 0; i < out.length; i++) out[i] = a[i + s] / e[i + s]
      this.a = a.slice(-960)
      this.e = e.slice(-960)
      this.at = this.all.length
      return out
    }
    tail() { const o = new Float32Array(480); if (this.at) for (let i = 0; i < 480; i++) o[i] = this.a[i] / this.e[i]; return o }
  }

  async function speak(j, text, voice, lang, onPcm) {
    const L = LANGS[lang]
    const head = await upTo([ID.bos, ...enc(`<|im_start|>system\nPerform TTS in ${L.tts} using a ${voice} voice.<|im_end|>\n<|im_start|>user\n`)], { want: 'hidden_states' })
    const t0 = performance.now(), seen = Array.from({ length: Q }, () => new Uint8Array(V)), k = new Codec(), max = 25 + text.length * (L.cps > .1 ? 4 : 1.6)
    let r = await prefill(enc(text + '<|im_end|>\n<|im_start|>assistant\n<|audio_start|>'), head, { want: 'hidden_states' })
    try {
      for (let n = 3;;) {
        await alive(j)
        const x = await frame(r.v, seen)
        if (x.includes(EOS) || k.all.length >= max) break
        k.all.push(x)
        x.forEach((v, q) => seen[q][v] = 1)
        if (k.all.length - k.at >= n) { onPcm(await k.next()); n = 6 }
        r = await step([ID.frame], r.c, { codes: x, want: 'hidden_states' })
      }
      if (k.all.length > k.at) onPcm(await k.next())
      onPcm(k.tail())
    } finally { drop(r.c) }
    return { ms: performance.now() - t0, s: k.all.length * .08 }
  }

  async function reply(j) {
    const t0 = performance.now()
    let text = j.text
    if (j.pcm) { text = await transcribe(j, j.pcm); await alive(j) }
    post({ t: 'heard', id: j.id, text, ms: performance.now() - t0 })
    if (!letters(text)) { post({ t: 'end', id: j.id }); return }
    let c = await upTo([...before(j), ...enc(block('user', text) + '<|im_start|>assistant\n')]), open = '<think></think>'
    if (j.think) { // o fechamento é sempre escrito por nós, para separar bem o pensamento da resposta
      const t = performance.now(), h = await ponder(j, c, text)
      c = h.c
      open = LANGS[j.lang].close + '</think>\n'
      post({ t: 'thought', id: j.id, text: h.text, ms: performance.now() - t })
    }
    await utter(j, c, open)
  }
  function before(j) { // a conversa até a vez atual, pedaço a pedaço, para que os mesmos turnos deem sempre os mesmos números
    const ids = [ID.bos, ...enc(block('system', j.system + (j.think ? LANGS[j.lang].think : '')))]
    for (const m of j.history) ids.push(...(m.role === 'user' ? enc(block('user', m.text) + '<|im_start|>assistant\n') : [...enc(m.text), ...enc('<|im_end|>\n')]))
    return ids
  }
  async function utter(j, c, open) { // escreve a resposta e fala cada frase assim que ela fica pronta
    let at = 0, n = 0, cost = 0, secs = 0
    const said = new Set()
    const voice = async raw => {
      const s = clean(raw)
      if (!letters(s) || said.has(s)) return
      said.add(s)
      const i = n++
      post({ t: 'line', id: j.id, i, text: s })
      const r = await speak(j, j.lang === 'pt' ? spoken(s) : s, j.voice, j.lang, pcm => { if (!j.dead) post({ t: 'pcm', id: j.id, i, pcm }, [pcm.buffer]) })
      cost += r.ms
      secs += r.s
      post({ t: 'spoke', id: j.id, i, rtf: cost / 1000 / Math.max(secs, .08) })
    }
    const all = await write(j, enc(open), { c }, 120, async t => {
      const k = piece(t.slice(at))
      if (k) { const s = t.slice(at, at + k); at += k; await voice(s) }
    }, true)
    await voice(all.slice(at))
    post({ t: 'end', id: j.id })
  }

  /* ---------- pensar enquanto a pessoa fala ---------- */
  // A vez dela chega em pedaços numerados; um número repetido substitui o de antes. O texto e o pensamento valem até a vez
  // acabar: quando ela continua, só a resposta que vinha sendo preparada é descartada
  let vez = null
  function enter(d) {
    if (vez?.id !== d.turn) {
      leave()
      const { turn: id, history, system, lang, think } = d
      // parts: textos; notes: o que ela anotou com a vez aberta, um trecho para cada vez que se ouviu mais; from: o primeiro
      // pedaço sem anotação; goal: o pensamento de quando a resposta é pedida, que vale enquanto o texto não muda
      vez = { id, history, system, lang, think, parts: [], notes: [], from: 0, noted: true, goal: null, ms: 0, inbox: [], hearing: null, job: null, c: null, v: null, phase: null }
    }
    return vez
  }
  function leave() { // a vez acabou: para o que ela pediu e devolve a memória
    const t = vez
    vez = null
    if (!t) return
    t.over = true
    for (const x of [t.job, t.hearing, ...t.inbox]) if (x) x.dead = true
    queue = queue.then(() => fade(t))
  }
  const fade = t => { drop(t.c); t.c = null }
  const attend = t => {
    if (t.busy) return
    t.busy = true
    queue = queue.then(() => serve(t)).catch(e => { post({ t: 'err', id: t.job?.id, turn: t.id, m: 'modelo: ' + (e.message || e) }); if (vez === t) leave() }).finally(() => { t.busy = false })
  }
  async function serve(t) { // transcrever vem antes de pensar, e pensar antes de responder
    while (!t.over) {
      const p = t.hearing = t.inbox.shift()
      if (p) { await take(t, p); t.hearing = null; continue }
      if (await muse(t)) continue
      const j = t.job
      if (!j) return
      if (!j.dead) try { await answer(t, j) } catch (e) { if (!(e instanceof Cut)) throw e }
      if (t.job === j) t.job = null
    }
  }
  // o texto da vez, já separado como vai para o modelo; o que foi escrito ocupa a própria linha
  function phrases(t, from = 0, spokenOnly = false) {
    const out = []
    let last = null
    for (const p of t.parts.slice(from)) if (p?.text && !(spokenOnly && p.typed)) { out.push((!last ? '' : last.typed || p.typed ? '\n' : LANGS[t.lang].join) + p.text); last = p }
    return out
  }
  async function take(t, p) { // um pedaço novo: transcreve, se for som, e junta ao texto
    let text = p.text
    if (p.pcm) try { text = await transcribe(p, p.pcm) } catch (e) { if (e instanceof Cut) return; throw e }
    const old = phrases(t).join('')
    t.parts.length = Math.min(t.parts.length, p.k)
    t.parts[p.k] = { text: letters(text) ? text : '', typed: p.typed }
    if (phrases(t).join('') === old) return
    t.from = Math.min(t.from, p.k)
    t.noted = false
    t.goal = null
    fade(t)
    post({ t: 'text', turn: t.id, text: phrases(t, 0, true).join('') })
  }
  const asked = t => !!t.job && !t.job.dead
  const spent = t => t.notes.reduce((n, x) => n + x.ids.length, 0)
  // O modelo lê primeiro o texto da vez e depois o pensamento, como sempre. Com a vez aberta, ela só anota: dizer já o que a
  // pessoa quer levaria a ensaiar uma resposta que ainda vai mudar. Pedida a resposta, cita a fala inteira e segue com "ela quer..."
  async function focus(t) {
    const phase = asked(t) ? 'goal' : 'notes', l = LANGS[t.lang], a = AHEAD[t.lang], rest = []
    if (t.c && t.phase === phase) return
    const texts = phrases(t), last = t.notes.at(-1)
    let c = t.c
    if (phase === 'goal' && last?.ids.length === 0) { t.notes.pop(); t.from = Math.min(t.from, last.from); fade(t); c = null } // não chegou a anotar nada
    if (phase === 'notes' && t.think && t.from < Infinity) {
      const n = last && !last.ids.length ? last : { ids: [], from: Infinity }
      if (n !== last) t.notes.push(n)
      n.from = Math.min(n.from, t.from)
      n.quote = phrases(t, n.from).join('')
      t.from = Infinity
    }
    if (!c || phase === 'notes') { // das anotações para o fim, é só seguir; o resto se monta a partir do texto
      fade(t)
      const ids = before(t)
      texts.forEach((x, i) => ids.push(...enc((i ? '' : '<|im_start|>user\n') + x)))
      // da conversa, ficam só a memória deste texto e a do maior começo dele, que serve se o último pedaço mudar
      let prior = null
      for (const s of snaps) if (s.talk && s.ids.length < ids.length && starts(s.ids, ids) && !(prior?.ids.length > s.ids.length)) prior = s
      snaps = snaps.filter(s => !s.talk || s === prior || (s.ids.length === ids.length && starts(s.ids, ids)) || drop(s.c))
      c = await upTo(ids)
      snaps.at(-1).talk = true
      rest.push(...enc('<|im_end|>\n<|im_start|>assistant\n'), ...(t.think ? [ID.think] : []))
      t.notes.forEach((n, i) => rest.push(...enc(lead(t, i)), ...n.ids))
    }
    if (phase === 'goal' && t.think) {
      t.goal ??= { ids: [], done: false }
      rest.push(...enc((t.notes.length ? dots(t) + a.done(texts.join('')) : l.lead(texts.join(''))) + l.who), ...t.goal.ids)
    }
    t.c = null
    const r = await prefill(rest, c)
    t.c = r.c
    t.v = r.v
    t.phase = phase
  }
  const dots = (t, i = t.notes.length) => i && !/([.!?…。！？]["”」)]*|\n)$/.test(dec(t.notes[i - 1].ids)) ? '…' : '' // anotação cortada no meio de uma frase
  const lead = (t, i) => { const a = AHEAD[t.lang], n = t.notes[i]; return dots(t, i) + (i ? a.more : a.open)(n.quote) + a.note }
  async function muse(t) { // pensa até o limite ou até acabar; devolve true se há o que rever antes: outro pedaço, ou a resposta pedida ou retirada
    const goal = asked(t), t0 = performance.now(), after = goal && spent(t) > 0
    const limit = !goal ? t.think * EARLY : after ? t.think * (1 - EARLY) : t.think, most = (after ? t.think - spent(t) : limit) + 60
    if (!t.think || !phrases(t).length || (goal ? t.goal?.done : t.noted || spent(t) >= limit)) return false
    post({ t: 'pondering', active: true })
    try {
      await focus(t)
      const ids = goal ? t.goal.ids : t.notes.at(-1).ids
      const past = goal ? '' : t.notes.slice(0, -1).map(n => dec(n.ids) + '\n').join('') // repetir uma anotação no fim não é andar em círculos
      for (;;) {
        await tick()
        if (t.over || t.inbox.length || asked(t) !== goal) return true
        const b = best(t.v, [ID.think]), made = () => goal ? ids.length : spent(t)
        if (ENDS.includes(b) || made() >= most) break
        ids.push(b)
        const r = await step([b], t.c)
        t.c = r.c
        t.v = r.v
        const text = dec(ids), now = text.split(/(?<=[.!?。！？]["”」)]*\s|[。！？]|\n)/).at(-1) // now: a frase em curso
        if (!goal && REHEARSAL.test(now)) { ids.splice(0, Infinity, ...enc(text.slice(0, text.length - now.length).trimEnd())); fade(t); break } // ela sai
        if (ENDED.test(text) && ((made() >= limit && !(after && /\d/.test(now))) || circling(past + text))) break // uma conta não se corta no meio
      }
      if (goal) t.goal.done = true; else t.noted = true
      return false
    } finally { t.ms += performance.now() - t0; post({ t: 'pondering', active: false }) }
  }
  const thought = t => { // para a tela: sem repetir a fala inteira
    const notes = t.notes.map((n, i) => (i ? lead(t, i) : AHEAD[t.lang].note) + dec(n.ids)).join('')
    return (notes && notes + dots(t) + '\n') + (LANGS[t.lang].who + dec(t.goal.ids)).trim()
  }
  async function answer(t, j) {
    const text = phrases(t).join('')
    post({ t: 'heard', id: j.id, text, said: phrases(t, 0, true).join('') })
    if (!text) { post({ t: 'end', id: j.id }); return }
    await focus(t)
    if (t.think) post({ t: 'thought', id: j.id, ms: t.ms, text: thought(t) })
    t.c.keep = true // a resposta pode ser descartada; o pensamento, não
    try { await utter(j, t.c, t.think ? LANGS[t.lang].close + '</think>\n' : '<think></think>') } finally { if (t.c) t.c.keep = false }
  }

  async function start(d) {
    ort.env.logLevel = 'error'
    const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
    if (!a) throw Error('Este navegador não oferece WebGPU. Use Chrome ou Edge atualizados, com aceleração gráfica ligada.')
    // com subgroups, a atenção de janela local do onnxruntime-web 1.31.1 deu resultado errado (medido em SwiftShader, no
    // operador isolado e no codec); sem eles, bate com o ONNX Runtime nativo. ?subgrupos=1 religa, por velocidade
    if (!d.subgroups) {
      const f = GPUAdapter.prototype.requestDevice
      GPUAdapter.prototype.requestDevice = function (o = {}) {
        return f.call(this, { ...o, requiredFeatures: [...(o.requiredFeatures || [])].filter(x => !x.includes('subgroup')) })
      }
    }
    const f16 = a.features.has('shader-f16'), v = variant(d.wbits, d.kbits, f16)
    ort.env.webgpu.powerPreference = 'high-performance'
    if (v.f16 && !f16) throw Error('Esta placa não tem shader-f16: use pesos de 4 ou 8 bits com cache de 32 bits.')
    half = v.f16 // o tipo do cache vem do arquivo do modelo
    const files = { dec: [v.name, v.sizes], ...SIDE }
    const total = Object.values(files).flatMap(f => f[1]).reduce((a, b) => a + b, 0)
    let got = 0, last = 0, file = ''
    const bytes = n => {
      got += n
      const t = performance.now()
      if (t - last > 150 || got >= total) { last = t; post({ t: 'load', got, total, file }) }
    }
    post({ t: 'note', m: 'Lendo o vocabulário' })
    const json = async f => JSON.parse(new TextDecoder().decode(await load(d.base + f, 0, () => {})))
    tok = new Tokenizer(await json('tokenizer.json'), await json('tokenizer_config.json'))
    for (const [k, [name, sizes]] of Object.entries(files)) {
      post({ t: 'note', m: `Lendo ${name} (do aparelho ou da internet)` })
      file = name
      let g = await load(`${d.base}onnx/${name}.onnx`, 0, () => {})
      const data = []
      for (let i = 0; i < sizes.length; i++) {
        const path = `${name}.onnx_data${i ? '_' + i : ''}`
        data.push({ path, data: await load(`${d.base}onnx/${path}`, sizes[i], bytes) })
      }
      let o = { executionProviders: ['webgpu'], externalData: data, enableMemPattern: false }
      if (k === 'dec') {
        o.preferredOutputLocation = { logits: 'cpu', hidden_states: 'cpu' }
        for (let i = 0; i < 24; i++) for (const n of [`present_conv.${i}`, `present.${i}.key`, `present.${i}.value`]) o.preferredOutputLocation[n] = 'gpu-buffer'
      }
      post({ t: 'note', m: `Preparando ${name} (~${(sizes.reduce((a, b) => a + b) / 1e6).toFixed(0)} MB)` })
      S[k] = await ort.InferenceSession.create(g, o)
      // libera imediatamente os buffers JS temporários antes do próximo modelo (evita pico de OOM)
      o.externalData = null
      o = null
      data.length = 0
      g = null
      await new Promise(r => setTimeout(r, 80))
    }
    post({ t: 'note', m: 'Aquecendo' })
    await speak(null, LANGS[d.lang].aham[0], d.voice, d.lang, () => {})
    post({ t: 'ready', half, wbits: d.wbits })
  }

  return function onmessage(d) {
    if (d.t === 'load') queue = start(d).catch(e => post({ t: 'fail', m: String(e.message || e) }))
    if (d.t === 'cancel') for (const j of [job, vez?.job]) if (j) j.dead = true
    if (d.t === 'reply') {
      if (job) job.dead = true
      const j = job = { ...d, dead: false }
      queue = queue.then(() => j.dead ? 0 : reply(j)).catch(e => { if (!(e instanceof Cut)) post({ t: 'err', id: j.id, m: 'modelo: ' + (e.message || e) }) })
    }
    if (d.t === 'hear') {
      const t = enter(d), p = { ...d, dead: false }
      for (const x of [t.hearing, ...t.inbox]) if (x && x.k >= p.k) x.dead = true
      t.inbox = t.inbox.filter(x => !x.dead).concat(p)
      attend(t)
    }
    if (d.t === 'answer') { const t = enter(d); if (t.job) t.job.dead = true; t.job = { ...d, dead: false }; attend(t) }
    if (d.t === 'forget') leave()
    if (d.t === 'sounds') queue = queue.then(async () => {
      const out = []
      for (const w of LANGS[d.lang].aham) { const p = []; await speak(null, w, d.voice, d.lang, x => p.push(x)); out.push(p) }
      post({ t: 'sounds', out })
    }).catch(e => post({ t: 'err', m: 'aham: ' + (e.message || e) }))
  }
}
