// Um mundo de mentira para dois condutores: a mesma pessoa, o mesmo ouvido, o mesmo cérebro e o mesmo alto-falante, num
// relógio de 32 ms. Quem manda é o primeiro; o segundo recebe exatamente as mesmas mensagens e tem de decidir igual
export const random = seed => () => { // mulberry32
  seed = seed + 0x6D2B79F5 | 0
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
  return ((t ^ t >>> 14) >>> 0) / 4294967296
}
const total = x => { let s = 0; for (let i = 0; i < x.length; i += 7) s += x[i] * (i % 1000); return s }
const light = m => m && typeof m === 'object' ? m instanceof Float32Array ? `som ${m.length} ${total(m)}` :
  Array.isArray(m) ? m.map(light) : Object.fromEntries(Object.entries(m).filter(([k]) => !['el', 'thought', 'said'].includes(k)).map(([k, v]) => [k, light(v)])) : m
const PHRASES = ['Oi.', 'Claro, eu conto uma história comprida para você agora.', 'E depois?', 'Isso mesmo, faz todo o sentido.', '今日は晴れです。']

/** makes: [cria o primeiro, cria o segundo]. frames: probabilidades do VAD gravadas, ou a quantidade a sortear */
export function duel(makes, { seed, frames, settings, Voz, sounds = [] }) {
  const rnd = random(seed), pick = a => a[rnd() * a.length | 0], between = (a, b) => a + rnd() * (b - a), clock = { ms: 100_000 }
  const recorded = Array.isArray(frames) ? frames : null, total = recorded ? recorded.length : frames, seen = {}
  const sides = makes.map((make, i) => {
    const side = { sent: [], view: { shown: [], fail: m => side.sent.push(['fail', m]) } }
    const to = name => m => { side.sent.push([name, light(m)]); if (!i) seen.queue.push([name, m]) }
    side.c = make({ settings, ms: () => clock.ms, now: () => clock.ms / 1000, view: side.view, ear: to('ear'), brain: to('brain'), out: to('out'), soft: to('soft') })
    return side
  })
  seen.queue = []
  seen.count = {}
  const later = [], after = (ms, f) => later.push({ at: clock.ms + ms, f })
  const check = what => {
    const [a, b] = sides.map(s => JSON.stringify([s.sent, light(s.c.peek()), s.c.log.length, s.c.log.at(-1)]))
    if (a !== b) {
      const i = Math.max(0, [...a].findIndex((c, i) => c !== b[i]) - 60)
      throw Error(`divergiram em ${what}, ${clock.ms / 1000 - 100} s\noriginal: …${a.slice(i, i + 200)}\nporte:    …${b.slice(i, i + 200)}`)
    }
    for (const s of sides) s.sent.length = 0
  }
  const both = (what, f) => { const r = rnd(); for (const s of sides) { Math.random = () => r; f(s.c) } check(what); react() }
  const real = Math.random, voz = new Voz()
  let job = 0
  function react() { // o que o mundo faz com os pedidos do primeiro
    for (const [name, m] of seen.queue.splice(0)) {
      const kind = `${name}:${m.t}`
      seen.count[kind] = (seen.count[kind] || 0) + 1
      if (name === 'out') voz.port.onmessage({ data: m })
      if (name === 'ear') { const s = pick([rnd(), rnd() * .3, between(.8, 1)]); after(between(20, 150), () => both('turn', c => c.onTurn({ k: m.k, s }))) }
      if (name === 'brain' && m.t === 'cancel') job++
      if (name === 'brain' && m.t === 'reply') {
        const mine = ++job, say = (ms, d) => after(ms, () => { if (mine === job) both(d.t, c => c.onBrain({ id: m.id, ...d })) })
        let t = between(100, 900)
        const heard = m.text ?? (rnd() < .1 ? '...' : pick(PHRASES)), silent = heard === '...'
        say(t, { t: 'heard', text: heard })
        if (m.think) say(t += between(50, 400), { t: 'thought', text: 'Com isso, ela quer conversar.', ms: 300 })
        if (rnd() < .06) { say(t += 50, { t: 'err', m: 'modelo: falhou' }); continue }
        for (let i = 0, n = silent ? 0 : 1 + (rnd() * 3 | 0); i < n; i++) {
          const text = pick(PHRASES), rtf = between(.45, 1.6) // abaixo disso, o porte começa a falar antes: protocol.test.mjs
          say(t += between(50, 500), { t: 'line', i, text })
          for (let k = 0, blocks = 1 + (rnd() * 5 | 0); k < blocks; k++) say(t += between(50, 500 * rtf), { t: 'pcm', i, pcm: new Float32Array(k ? 11520 : 5280).fill(rnd()) })
          say(t += 5, { t: 'spoke', i, rtf })
        }
        say(t += 10, { t: 'end' })
      }
    }
  }
  try {
    for (const s of sides) s.c.start({ lang: settings.lang, system: 'Você é a Alba.' })
    both('sounds', c => c.onBrain({ t: 'sounds', out: sounds }))
    for (let i = 0, talking = false, left = 20; i < total; i++) {
      if (--left <= 0) { talking = !talking; left = talking ? pick([3, 12, 40, 130]) * between(.5, 1.5) : pick([4, 8, 15, 40, 200]) * between(.5, 1.5) }
      const p = recorded ? recorded[i] : rnd() < .06 ? rnd() : talking ? between(.4, 1) : between(0, .4), pcm = new Float32Array(512).fill(p / 10)
      both('frame', c => c.onFrame({ p, rms: p / 10, pcm }))
      if (!recorded && rnd() < .002) { const typed = pick(PHRASES); both('texto', c => c.say(typed)) }
      for (let k = 0; k < 6; k++) voz.process([], [[new Float32Array(128)]]) // 32 ms de alto-falante
      for (const d of voz.port.sent.splice(0)) both('out', c => c.onOut(d))
      clock.ms += 32
      for (;;) { const n = later.findIndex(e => e.at <= clock.ms); if (n < 0) break; later.splice(n, 1)[0].f() }
    }
  } finally { Math.random = real }
  return { count: seen.count, log: sides[0].c.log, shown: sides.map(s => s.view) }
}
