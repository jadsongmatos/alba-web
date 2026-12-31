// O motor: carrega os modelos, abre o som e apresenta a conversa como uma conexão do TanStack AI, sem servidor.
//
// mode: speaking, a Alba fala; listening, a pessoa fala; thinking, a resposta está sendo feita; idle, pode falar.
// pendingUserTranscript deixa de ser null enquanto a pessoa fala, também por cima da Alba. O modelo só transcreve nas pausas:
// começa vazio, e ganha texto quando ela continua depois de uma. O pensamento sai só por on(), nunca pela voz.
import type { RealtimeAdapter, RealtimeConnection, RealtimeEvent, RealtimeEventPayloads, RealtimeMode } from '@tanstack/ai'
import { flatBands, flatWave, openAudio, type Audio } from './audio'
import { createConductor } from './conductor.js'
import type { AlbaEvent, AlbaSettings, CreateAlba } from './contract'
import { LANGS } from './languages.js'
import { WEIGHTS } from './variants.js'

const TURN = 'https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/f766f81d3cfdf7737ac64aad813d91bbfd56bf93/smart-turn-v3.2-cpu.onnx'
// O cliente marca a renovação do token com setTimeout, que dispara na hora se passar de 2^31-1 ms (24,8 dias)
const DAY = 24 * 60 * 60 * 1000

interface Models { ear: Worker; brain: Worker; loaded: boolean; made: string; ready: Promise<void> }
interface Talk {
  audio: Audio | null
  emit<E extends RealtimeEvent>(event: E, payload: RealtimeEventPayloads[E]): void
  mode(mode: RealtimeMode): void
  end(why: string): void
}
type Handler = (payload: never) => void

const boxed = () => { try { return self !== top } catch { return true } }
const cancelled = (why: string) => new DOMException(why, 'AbortError')

function until<T>(p: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((ok, no) => {
    const stop = () => no(signal.reason)
    if (signal.aborted) return stop()
    signal.addEventListener('abort', stop, { once: true })
    p.then(ok, no).finally(() => signal.removeEventListener('abort', stop))
  })
}

// w.onerror também pega o arquivo do worker que não veio
const ready = (w: Worker, name: string, load: object, on: (d: any) => void) => new Promise<any>((ok, no) => {
  let alive = false
  w.onmessage = ({ data: d }) => {
    if (d.t === 'alive') alive = true
    else if (d.t === 'ready') ok(d)
    else if (d.t === 'fail') no(Error(`[${name}] ${d.m}`))
    else on(d)
  }
  w.onerror = e => {
    const m = `[${name}] ` + (e.message || (alive ? 'o worker falhou' : 'o navegador não conseguiu iniciar o worker')) + (e.filename ? ` (${e.filename}:${e.lineno || 0})` : '')
    no(Error(m))
    on({ t: 'err', m }) // depois de carregado, vira um erro da conversa
  }
  w.postMessage(load)
})

export const createAlba: CreateAlba = initial => { // nada começa aqui: o StrictMode pode criar um motor e jogar fora
  const settings: AlbaSettings = { ...initial }
  const listeners = new Set<{ f: (e: AlbaEvent) => void }>()
  let models: Models | null = null, talk: Talk | null = null, pondering = false

  const tell = (e: AlbaEvent) => { for (const l of [...listeners]) try { l.f(e) } catch (x) { console.error(x) } }
  const fail = (m: string) => { console.error(m); talk?.emit('error', { error: Error(m) }) }

  const conductor = createConductor({
    settings,
    ear: (m: any) => models?.ear.postMessage(m),
    brain: (m: any) => models?.brain.postMessage(m),
    out: (m: any) => talk?.audio?.out(m),
    soft: (m: any) => talk?.audio?.soft(m),
    view: {
      fail,
      mode: (m: RealtimeMode) => talk?.mode(m),
      ponders: (active: boolean) => { if (active !== pondering) tell({ type: 'pondering', active: pondering = active }) },
      hears: (text: string | null) => talk?.emit('transcript', { role: 'user', transcript: text ?? '', isFinal: text === null }), // final e vazio só limpa
      starts(r: any, rtf: number) {
        if (r.said) talk?.emit('transcript', { role: 'user', transcript: r.said, isFinal: true }) // o escrito, o cliente já mostrou
        if (r.thought?.text) tell({ type: 'thought', text: r.thought.text, ms: r.thought.ms })
        tell({ type: 'timing', lag: r.lag, rtf })
      },
      says: (_: any, transcript: string) => talk?.emit('transcript', { role: 'assistant', transcript, isFinal: false }),
      ends(r: any, transcript: string, interrupted: boolean) {
        const id = `alba-${r.id}`, durationMs = Math.round(r.played / 24)
        talk?.emit('transcript', { role: 'assistant', transcript, isFinal: true })
        talk?.emit('message_complete', { message: { id, role: 'assistant', timestamp: Date.now(), durationMs, interrupted, parts: [{ type: 'audio', transcript, durationMs }] } })
        if (interrupted) talk?.emit('interrupted', { messageId: id })
      },
      chunk: (pcm: Float32Array<ArrayBuffer>) => talk?.emit('audio_chunk', { data: pcm.buffer, sampleRate: 24000 }), // float32, mono
    },
  })

  /* ---------- modelos ---------- */
  function unload() {
    models?.ear.terminate()
    models?.brain.terminate()
    models = null
    conductor.forgetSounds()
  }
  function loadModels(): Promise<void> {
    const { weights, cache } = settings, bases = weights === 1 ? settings.bases ?? 3 : undefined, made = `${weights}/${cache}/${bases}`
    if (models?.made !== made) unload() // a variante só vale ao carregar
    if (models) return models.ready
    if (!navigator.gpu) return Promise.reject(Error('Este navegador não oferece WebGPU. Use Chrome ou Edge atualizados.'))
    navigator.storage?.persist?.().catch(() => {})
    const m: Models = {
      made, loaded: false, ready: Promise.resolve(),
      ear: new Worker(new URL('./ear.worker.js', import.meta.url), { type: 'module', name: 'alba-ouvido' }),
      brain: new Worker(new URL('./brain.worker.js', import.meta.url), { type: 'module', name: 'alba-cerebro' }),
    }
    models = m
    const err = (d: any) => { if (m.loaded) fail(d.m) }
    m.ready = Promise.all([
      ready(m.brain, 'cérebro', {
        t: 'load', lang: settings.lang, voice: settings.voice, wbits: weights, kbits: cache, base: WEIGHTS,
        subgroups: new URLSearchParams(location.search).has('subgrupos'),
        page: document.baseURI, // os grafos de 1 e de 4 bits são da página, e o worker mora noutra pasta
        ...(bases && { bases }),
      }, d => {
        if (d.t === 'note') tell({ type: 'step', text: d.m + '…' })
        else if (d.t === 'load') tell({ type: 'download', got: d.got, total: d.total, file: d.file, ready: d.ready, share: d.share })
        else if (d.t === 'convert') { const { t: type, ...rest } = d; tell({ type, ...rest }) }
        else if (d.t !== 'err' || d.id !== undefined || d.turn !== undefined) conductor.onBrain(d)
        else err(d)
      }),
      ready(m.ear, 'ouvido', { t: 'load', turn: TURN }, d => d.t === 'frame' ? conductor.onFrame(d) : d.t === 'turn' ? conductor.onTurn(d) : err(d)),
    ]).then(([b]) => {
      m.loaded = true
      tell({ type: 'loaded', weights, cache: b.half ? 16 : 32, bases })
    }).catch(e => { if (models === m) unload(); throw e })
    m.ready.catch(() => {}) // quem espera pode já ter desistido
    return m.ready
  }

  /* ---------- conversa ---------- */
  const connect: RealtimeAdapter['connect'] = async (_token, _tools, { abortSignal, autoCapture = true } = {}) => {
    abortSignal?.throwIfAborted()
    talk?.end('Outra conversa começou') // uma de cada vez
    const life = new AbortController(), { signal } = life, handlers = new Map<RealtimeEvent, Set<{ f: Handler }>>()
    let stream: MediaStream | null = null, asking: Promise<void> | null = null, tried = false, up = false, shown: RealtimeMode = 'idle', refused = false
    let instructions: string = LANGS[settings.lang as keyof typeof LANGS].sys

    const me: Talk = {
      audio: null,
      emit(event, payload) { for (const h of [...handlers.get(event) ?? []]) h.f(payload as never) },
      mode(mode) { if (up && mode !== shown) me.emit('mode_change', { mode: shown = mode }) },
      end(why) { if (up) me.emit('status_change', { status: 'idle' }); close(cancelled(why)) },
    }
    const close = (why: unknown) => {
      if (signal.aborted) return
      up = false
      if (talk === me) { conductor.stop(); talk = null }
      life.abort(why) // fecha o som e solta quem estiver esperando
      stream?.getTracks().forEach(t => t.stop())
      if (models && !models.loaded) unload() // para o download
    }
    // o cliente põe o modo dele ao conectar e ao ligar e desligar o microfone; depois disso, vale o do condutor
    const resync = () => setTimeout(() => { if (up) me.emit('mode_change', { mode: shown }) })
    const unsupported = (what: string) => { if (up) fail(`Este modelo não aceita ${what}.`) }

    // antes do download, para já saber; sem microfone, a conversa segue por escrito e a voz continua saindo
    const askMic = async () => {
      try {
        const got = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
        got.then(s => { if (signal.aborted) s.getTracks().forEach(t => t.stop()) }, () => {})
        stream = await until(got, signal)
        if (me.audio) listen()
      } catch (e) {
        signal.throwIfAborted()
        const name = e instanceof Error || e instanceof DOMException ? e.name : 'Error'
        const site = /^https?:$/.test(location.protocol) && isSecureContext && !boxed()
        const text = name === 'NotFoundError' ? 'Nenhum microfone encontrado' : site && name !== 'NotAllowedError' ? 'Não consegui abrir o microfone' :
          site ? 'O microfone está bloqueado para este site: libere no cadeado ao lado do endereço e toque em Encerrar e Começar' :
            `Aberta deste jeito (${location.protocol}//), a página não pode pedir o microfone. Abra por um endereço https:// ou http://localhost`
        tell({ type: 'no-microphone', text: `${text} [${name}]. Você pode conversar por escrito, e a Alba responde em voz.` })
      }
    }
    const openMic = () => asking ??= askMic().finally(() => { asking = null })
    const listen = () => { const port = me.audio!.listen(stream!); models!.ear.postMessage({ t: 'mic', port }, [port]) }

    const connection: RealtimeConnection = {
      async disconnect() { close(cancelled('Conversa encerrada')) },
      async startAudioCapture() {
        if (!stream && !tried) await openMic().catch(e => { if (!signal.aborted) throw e })
        tried = false // o connect já pediu; pedir de novo só se a pessoa mandar
        stream?.getTracks().forEach(t => { t.enabled = true })
        resync()
      },
      stopAudioCapture() { stream?.getTracks().forEach(t => { t.enabled = false }); resync() }, // vira silêncio, e a vez em curso se fecha
      sendText(text) { if (up) conductor.say(text.trim()) },
      sendImage() { unsupported('imagens') },
      sendToolResult() { unsupported('ferramentas') },
      updateSession(config) {
        if (!up) return
        if (config.instructions !== undefined) { instructions = config.instructions; conductor.instruct(prompt()) }
        if (config.voice === 'female' || config.voice === 'male') update({ voice: config.voice })
        else if (config.voice) unsupported(`a voz "${config.voice}": há "female" e "male"`)
        if (config.tools?.length && !refused) { refused = true; unsupported('ferramentas') }
      },
      interrupt() { if (up) conductor.hush() },
      on(event, handler) {
        const h = { f: handler as Handler }, set = handlers.get(event) ?? new Set()
        handlers.set(event, set.add(h))
        return () => { set.delete(h) }
      },
      getAudioVisualization: () => meter,
    }
    const meter = {
      // enquanto o VAD não ouve voz, o ruído aparece menor, como na página original
      get inputLevel() { return stream && up ? me.audio!.inputLevel() * (conductor.peek().on ? 1 : .35) : 0 },
      get outputLevel() { return up ? me.audio!.outputLevel() : 0 },
      getInputFrequencyData: () => up ? me.audio!.inputBands() : flatBands(),
      getOutputFrequencyData: () => up ? me.audio!.outputBands() : flatBands(),
      getInputTimeDomainData: () => up ? me.audio!.inputWave() : flatWave(),
      getOutputTimeDomainData: () => up ? me.audio!.outputWave() : flatWave(),
      inputSampleRate: 16000,
      outputSampleRate: 24000,
    }

    const lang = settings.lang, l = LANGS[lang as keyof typeof LANGS], d = new Date()
    const clock = l.now(d.toLocaleTimeString(l.locale, { hour: '2-digit', minute: '2-digit' }), d.toLocaleDateString(l.locale, { dateStyle: 'full' }))
    const prompt = () => instructions.trim() + ' ' + clock

    talk = me
    const abort = () => close(abortSignal!.reason)
    abortSignal?.addEventListener('abort', abort, { once: true })
    try {
      if (autoCapture) { await openMic(); tried = true }
      await until(loadModels(), signal)
      me.audio = await until(openAudio(signal, m => conductor.onOut(m as any)), signal)
      if (stream) listen()
      up = true
      conductor.start({ lang, system: prompt() })
      resync()
      return connection
    } catch (e) {
      close(e)
      throw e
    } finally { abortSignal?.removeEventListener('abort', abort) }
  }

  function update(change: Partial<AlbaSettings>) { // o idioma vale na próxima conversa; weights, bases e cache recarregam o modelo nela
    const old = { ...settings }
    for (const [k, v] of Object.entries(change)) if (v !== undefined) Object.assign(settings, { [k]: v })
    if (settings.voice !== old.voice) conductor.forgetSounds()
    if (settings.voice !== old.voice || (settings.backchannel && !old.backchannel)) conductor.askSounds()
  }

  return {
    adapter: { provider: 'alba', connect },
    getToken: async () => ({ provider: 'alba', token: 'local', expiresAt: Date.now() + DAY, config: {} }),
    on(f) { const l = { f }; listeners.add(l); return () => { listeners.delete(l) } },
    update,
    dispose() { talk?.end('A Alba foi descarregada'); unload() }, // dá para conectar de novo depois: recarrega
  }
}
