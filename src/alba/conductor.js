// Condutor: a cada 32 ms, quem está com a vez. Não conhece a tela, o TanStack AI nem os workers: recebe funções que levam as
// mensagens a cada um, e o relógio. O mesmo código roda no navegador, nos testes e num relógio simulado
import { LANGS } from './languages.js'

// Tempos do Alba (app/config.py, Timing), em segundos
export const K = {
  frame: .032, vadOff: .35, preroll: .3, bars: [[.1, .35], [.2, .22], [.3, .2], [.45, .1], [.6, .1], [.8, .1]],
  prefetch: .1, sure: .8, hold: .4, sureHold: .3, giveUp: 1, duckAfter: .25, duckGain: .25, yieldAfter: .65, fade: .2,
  collision: .8, collisionYield: .25, collisionYieldSpk: .4, secondBurst: 2.5, ahamGap: 4, ahamGain: .4,
}
// Para pensar enquanto ouve: a voz e a pausa mínimas, em segundos, para um pedaço da vez se fechar
export const PIECE = { voiced: 1, rest: .3 }

/**
 * ear, brain, out (voz) e soft (aham): função que envia uma mensagem. settings: AlbaSettings, lido na hora.
 * view: mode(modo) | hears(a pessoa começou a falar: o que já se entendeu desta vez, ou ''; null quando ela para)
 *       | ponders(ela pensa enquanto a vez ainda é da pessoa) | starts(resposta, rtf) | says(resposta, texto até aqui) | ends(resposta, texto, interrompida)
 *       | chunk(som que foi para o alto-falante) | fail(mensagem)
 */
export function createConductor({ settings, ear, brain, out, soft, view, now = () => performance.now() / 1000 }) {
  let live = false, jobs = 0, rtf = .5, sounds = [], system = '', lang = settings.lang, partial = ''
  const log = [] // a conversa: {role, text}

  /* ---------- a fita: tudo o que o microfone ouviu ---------- */
  const tape = {
    chunks: [], base: 0, n: 0,
    add(x) { this.chunks.push(x); this.n += x.length; while (this.chunks.length > 1500) this.base += this.chunks.shift().length },
    cut(a, b = this.n) {
      a = Math.max(a, this.base)
      const o = new Float32Array(Math.max(0, b - a))
      let p = this.base
      for (const c of this.chunks) {
        if (p + c.length > a && p < b) for (let i = Math.max(0, a - p); i < c.length && p + i < b; i++) o[p + i - a] = c[i]
        p += c.length
      }
      return o
    },
  }

  let on = false, hits = 0, voiced = 0, silence = 9, from = null, epoch = 0, asked = 0, score = 0, commit = false, reply = null
  let recent = [], ducked = false, burst = -9, overFrom = null, burstFrom = null, lastAham = -9
  // Pensar enquanto ouve (ahead): em vez da vez inteira a cada tentativa, o cérebro recebe um pedaço por pausa e guarda o que já
  // entendeu e pensou. piece: k, o número; cut, onde começa na fita; voiced, quanto há de voz nele; end, onde foi enviado
  let ahead = false, turns = 0, piece = { k: 0 }, musing = false
  const joined = r => r.lines.map(l => l.text).join(LANGS[lang].join)
  const play = pcm => { out({ t: 'pcm', pcm }); view.chunk(pcm) }

  function newTurn() { from = null; voiced = 0; commit = false; score = 0; asked = 0; epoch++; reopen() }
  function reopen() { turns++; piece = { k: 0, cut: from, voiced, end: 0 }; partial = ''; ahead = settings.thinkAhead !== false }
  function begin(input) { // escreve e fala a resposta, ainda sem tocar
    if (reply) cancel()
    expect(!!input.text)
    brain({ t: 'reply', id: reply.id, ...input, ...context() })
  }
  function expect(typed) { reply = { id: ++jobs, lines: [], pcm: [], secs: 0, queued: 0, played: 0, out: false, ended: false, heard: null, t0: now(), typed } }
  function context() {
    const hist = log.length > 24 ? log.slice(log.length - 12 + (log[log.length - 12].role === 'user' ? 0 : 1)) : log
    if (hist !== log) log.splice(0, log.length - hist.length)
    return { history: hist.slice(), system, lang, voice: settings.voice, think: settings.think }
  }
  function cancel() { brain({ t: 'cancel' }); reply = null }
  const send = m => brain({ turn: turns, ...m, ...context() })
  function hear(must) { // manda o pedaço em aberto; curto demais, espera o seguinte. Sem pensar não há o que adiantar
    if (piece.end || piece.voiced < (must ? .16 : settings.think ? PIECE.voiced : Infinity)) return
    piece.end = tape.n
    send({ t: 'hear', k: piece.k, pcm: tape.cut(piece.cut) })
  }
  function seal(at) { piece = { k: piece.k + 1, cut: at, voiced: 0, end: 0 } }
  function answer() { hear(true); expect(from === null); send({ t: 'answer', id: reply.id }) }
  function release() { // começa a tocar
    const r = reply
    if (!r || r.out || r.heard === null) return
    if ((ahead ? from !== null : !r.typed) && (!commit || on || silence < (score >= K.sure ? K.sureHold : K.hold))) return
    if (r.ended && !r.lines.length) { reply = null; newTurn(); return } // não era fala: esquece
    // se a máquina fala mais devagar que o tempo real, junta som antes para não engasgar. O primeiro bloco tem 0,22 s e o segundo,
    // 0,48: só dá para tocar com o primeiro se o segundo fica pronto antes de ele acabar
    const est = (r.lines[0]?.text.length || 40) * LANGS[lang].cps
    const need = r.ended ? 0 : rtf < .45 ? .22 : Math.max(.24, (rtf - .9) * est + .24)
    if (!r.pcm.length || r.secs < need) return
    r.out = true
    r.start = now()
    r.lag = r.typed ? r.start - r.t0 : silence
    out({ t: 'new' })
    r.pcm.forEach(play)
    r.pcm = []
    log.push({ role: 'user', text: r.heard })
    view.starts(r, rtf)
    view.says(r, joined(r))
    newTurn()
    ducked = false
    recent = []
    overFrom = burstFrom = null
    burst = -9
  }
  function heardText(r) { // o que deu tempo de ouvir da resposta
    const { cps, join } = LANGS[lang], o = []
    let left = r.played
    for (const l of r.lines) {
      const len = l.done ? l.n : Math.max(l.n, l.text.length * cps * 24000)
      if (left >= len) { o.push(l.text); left -= len; continue }
      const w = join ? l.text.split(' ') : [...l.text], k = Math.floor(w.length * left / len)
      if (k) o.push(w.slice(0, k).join(join))
      break
    }
    return o.join(join)
  }
  function interrupt() {
    const r = reply, t = heardText(r)
    out({ t: 'stop', s: K.fade })
    cancel()
    log.push({ role: 'assistant', text: t ? t + '...' : '...' })
    view.ends(r, t + '…', true)
    from = burstFrom !== null && now() - burst < K.secondBurst ? burstFrom : overFrom
    overFrom = burstFrom = null
    recent = []
    ducked = false
    asked = 0
    score = 0
    commit = false
    epoch++
    reopen()
  }
  function finish() {
    const r = reply
    log.push({ role: 'assistant', text: joined(r) })
    reply = null
    view.ends(r, joined(r), false)
    ducked = false
    if (on && overFrom !== null) from = overFrom
    overFrom = null
    recent = []
    epoch++
    reopen()
  }

  function onFrame({ p, rms: _, pcm }) {
    if (!live) return
    tape.add(pcm)
    const talking = !!(reply && reply.out), phones = settings.headphones
    const bar = talking && !phones ? .7 : .5 // com caixa de som, o resto de eco não pode passar por voz
    hits = p >= bar ? hits + 1 : p < K.vadOff ? 0 : hits
    const was = on, rest = silence
    on = on ? p >= K.vadOff : hits >= 2
    if (on) { silence = 0; voiced += K.frame; piece.voiced += K.frame } else silence += K.frame
    if (on !== was) view.hears(on ? partial : null)
    if (talking) { // os dois ao mesmo tempo
      recent.push(on ? K.frame : 0)
      if (recent.length > 28) recent.shift()
      if (on && overFrom === null) overFrom = tape.n - (K.preroll * 16000 | 0) - 1024
      const over = recent.reduce((a, b) => a + b, 0), early = now() - reply.start < K.collision + K.collisionYield
      if (over >= K.yieldAfter || (early && over >= (phones ? K.collisionYield : K.collisionYieldSpk)) ||
        (over >= K.duckAfter && !ducked && now() - burst < K.secondBurst)) { voiced = over; interrupt(); return state() }
      if (over >= K.duckAfter && !ducked) { ducked = true; out({ t: 'gain', g: K.duckGain, s: .05 }) }
      if (!on && silence > .35) { // era só um "aham"
        if (ducked) { ducked = false; burst = now(); burstFrom = overFrom; out({ t: 'gain', g: 1, s: .15 }) }
        overFrom = null
        recent = []
        voiced = 0
      }
      return state()
    }
    if (on && !was) { // começou, ou continuou depois de uma pausa
      const start = tape.n - (K.preroll * 16000 | 0) - 1024
      if (from === null) { from = piece.cut = start; voiced = piece.voiced = 0; if (!piece.k) ahead = settings.thinkAhead !== false }
      if (reply && (ahead || !reply.typed)) cancel()
      if (piece.end) { // continuou: o pedaço enviado se fecha, ou será transcrito de novo junto com o que vem
        if (settings.think && piece.voiced >= PIECE.voiced && rest >= PIECE.rest) seal(Math.max(piece.end, start))
        piece.end = 0
      }
      commit = false
      asked = 0
      score = 0
      epoch++
    }
    if (!on && from !== null) {
      while (asked < K.bars.length && silence >= K.bars[asked][0]) {
        ear({ t: 'turn', k: [epoch, asked], pcm: tape.cut(Math.max(from, tape.n - 128000)) })
        asked++
      }
      if (silence >= K.giveUp && !commit) { if (voiced < .16 && !piece.k) newTurn(); else { commit = true; if (!reply) ahead ? answer() : begin({ pcm: tape.cut(from) }) } }
      release()
    }
    if (reply && reply.typed) release()
    state()
  }
  function onTurn({ k: [e, i], s }) {
    if (!live || e !== epoch || on || from === null || (reply && reply.out)) return
    score = s
    if (voiced >= .16) {
      if (ahead) hear()
      if (s >= K.prefetch && !reply) ahead ? answer() : begin({ pcm: tape.cut(from) })
      if (s >= K.bars[i][1]) commit = true
    }
    if (settings.backchannel && sounds.length && s < .15 && voiced > 3 && silence < .5 && now() - lastAham > K.ahamGap) {
      lastAham = now()
      soft({ t: 'new' })
      soft({ t: 'gain', g: K.ahamGain, s: .001 })
      for (const pcm of sounds[Math.random() * sounds.length | 0]) soft({ t: 'pcm', pcm })
    }
    release()
    state()
  }
  function onBrain(d) {
    if (d.t === 'sounds') { sounds = d.out; return }
    if (d.t === 'text') { if (d.turn === turns) { partial = d.text; if (on) view.hears(partial) } return }
    if (d.t === 'pondering') { musing = d.active; return state() }
    if (d.t === 'err') { view.fail(d.m); if (d.turn === turns && d.id === undefined) newTurn() }
    const r = reply
    if (!r || d.id !== r.id) return
    if (d.t === 'err') { if (!r.out) { reply = null; newTurn() } else r.ended = true }
    if (d.t === 'heard') { r.heard = d.text; r.said = d.said ?? (r.typed ? '' : d.text); if (r.said) partial = r.said }
    if (d.t === 'thought') r.thought = d
    if (d.t === 'line') { r.lines[d.i] = { text: d.text, n: 0, done: false }; if (r.out) view.says(r, joined(r)) }
    if (d.t === 'pcm') {
      r.lines[d.i].n += d.pcm.length
      r.secs += d.pcm.length / 24000
      r.queued += d.pcm.length
      if (r.out) play(d.pcm); else r.pcm.push(d.pcm)
    }
    if (d.t === 'spoke') { r.lines[d.i].done = true; rtf = d.rtf }
    if (d.t === 'end') r.ended = true
    release()
    state()
  }
  function onOut(d) {
    const r = reply
    if (!r || !r.out || d.end) return
    if (d.queued <= r.queued) r.played = d.played
    if (r.ended && d.queued === r.queued && d.played >= r.queued) finish()
    state()
  }
  function state() {
    view.ponders(live && musing && !commit)
    view.mode(!live ? 'idle' : reply && reply.out ? 'speaking' : on ? 'listening' : reply ? 'thinking' : 'idle')
  }

  return {
    log, onFrame, onTurn, onBrain, onOut,
    start(d) {
      lang = d.lang
      system = d.system
      log.length = 0
      reply = null
      on = false
      hits = 0
      silence = 9
      musing = false
      newTurn()
      live = true
      this.askSounds()
    },
    stop() { live = false; if (reply) cancel(); if (ahead) brain({ t: 'forget' }); state() },
    instruct(s) { system = s },
    say(text) {
      if (!live || !text) return
      if (reply && reply.out) interrupt()
      if (from === null && !piece.k) ahead = settings.thinkAhead !== false // vez nova: vale a opção de agora
      if (!ahead) { newTurn(); begin({ text }) } else { // junta-se ao que ela já escreveu ou disse e ainda não teve resposta
        if (reply) cancel()
        if (from !== null) hear(true)
        if (piece.end) seal(tape.n)
        send({ t: 'hear', k: piece.k, text, typed: true })
        seal(tape.n)
        if (!on) { commit = from !== null; answer() } // falando ainda, a resposta espera ela parar
      }
      state()
    },
    hush() { // interromper pelo botão; se a pessoa já está falando, a vez dela continua
      if (!live || !reply) return
      if (reply.out) interrupt(); else cancel()
      if (ahead) brain({ t: 'forget' })
      if (!on) newTurn()
      state()
    },
    forgetSounds() { sounds = [] },
    askSounds() { if (live && settings.backchannel) brain({ t: 'sounds', voice: settings.voice, lang }) },
    /** Estado por dentro, para testes */
    peek: () => ({ live, on, hits, voiced, silence, from, epoch, asked, score, commit, reply, recent, ducked, burst, overFrom, burstFrom, lastAham, rtf }),
  }
}
