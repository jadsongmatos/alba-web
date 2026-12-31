// Um motor de mentira que segue src/alba/contract.ts, com um RealtimeAdapter de verdade: serve para dirigir a tela
// num navegador sem WebGPU e sem baixar o modelo. O teste fala pela pessoa com stage.person().
import { createRealtimeEventEmitter, type RealtimeConnection, type RealtimeMode } from '@tanstack/ai'
import type { AlbaEvent, AlbaSettings, Bases, CacheBits, Converted, CreateAlba, Language, SideModels, VariantInfo, WeightBits } from '../../src/alba/contract'

export interface Script {
  /** Milissegundos entre um passo e outro */
  pace: number
  microphone: boolean
  /** Derruba o primeiro carregamento no meio, com este texto; 'sim' é uma falha de rede */
  fail: string
  answer: string
  thought: string
}

export const LANGS: Record<string, Language> = {
  pt: { label: 'Português', locale: 'pt-BR', instructions: 'Você é a Alba, uma assistente de voz brasileira, simpática e direta.' },
  en: { label: 'English', locale: 'en-US', instructions: 'You are Alba, a friendly and direct voice assistant.' },
  ja: { label: '日本語', locale: 'ja-JP', instructions: 'あなたはアルバという、親しみやすく率直な音声アシスタントです。' },
}

export function variantInfo(weights: WeightBits, cache: CacheBits, hasF16: boolean, bases: Bases = 3, side?: number | null): VariantInfo {
  const cacheBits = weights === 16 ? 16 : cache === 'auto' ? (hasF16 ? 16 : 32) : cache
  const converted = { 1: 0.33, 2: 0.54, 3: 0.75 }[bases], aux = (side ?? 1.025e9) / 1e9, rest = 0.455 + aux
  return {
    gigabytes: { 1: converted + rest, 4: 1.415 + aux, 8: 2.055 + aux, 16: 3.625 + aux }[weights] + (cacheBits === 32 ? 0.27 : 0), kilobytesPerToken: cacheBits === 16 ? 22 : 45, cacheBits,
    ...(weights === 1 && { first: { source: 2.93, rest } }),
  }
}

/** As matrizes de 1 bit do motor de mentira, e quais já estão "guardadas", como "3/0.mlp.gate_proj": bases e matriz */
const MATRICES = ['0.mlp.gate_proj', '2.attn.q_proj', '23.conv.out_proj']
/** As bases que o "site" publica já convertidas, pelo endereço: ?pronto=3 */
const PUBLISHED = new URLSearchParams(location.search).get('pronto')
const store = new Set<string>()
const ready = (bases: Bases) => MATRICES.filter((id) => store.has(`${bases}/${id}`)).length
export const converted: Converted = {
  look: async () => ({ bytes: 5.4e6 * store.size, ready: { 1: ready(1), 2: ready(2), 3: ready(3) }, total: MATRICES.length }),
  erase: async () => store.clear(),
  published: async (bases) => (String(bases) === PUBLISHED ? 747274240 : null),
}

/** Os modelos auxiliares: ?pequenos=sim, o "site" os publica em 4 e 8 bits; ?antigos=sim, o aparelho guarda os de 32 */
const SMALL = new URLSearchParams(location.search).has('pequenos')
let old = new URLSearchParams(location.search).has('antigos') ? 1.025e9 : 0
export const side: SideModels = {
  published: async () => (SMALL ? 148.4e6 : null),
  look: async () => old,
  erase: async () => void (old = 0),
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((ok, no) => {
    const cancel = () => {
      clearTimeout(timer)
      no(new DOMException('Carregamento cancelado', 'AbortError'))
    }
    const timer = setTimeout(ok, ms)
    if (signal?.aborted) cancel()
    signal?.addEventListener('abort', cancel, { once: true })
  })

/** O que o teste pode ver e fazer */
export interface Stage {
  runtimes: { settings: AlbaSettings; session: Record<string, unknown>; open: boolean; disposed: boolean }[]
  /** A pessoa diz isto em voz alta; se a Alba estiver falando, ela para */
  person(text: string): Promise<void>
  /** O motor avisa que ela pensa (ou parou) enquanto a pessoa fala */
  ponder(active: boolean): void
}

export function createFake(script: Script): { createAlba: CreateAlba; stage: Stage } {
  let person: Stage['person'] = async () => {
    throw new Error('Nenhuma conversa aberta')
  }
  let failures = script.fail ? 1 : 0
  const stage: Stage = { runtimes: [], person: (text) => person(text), ponder: () => {} }

  const createAlba: CreateAlba = (initial) => {
    const me: Stage['runtimes'][number] = { settings: { ...initial }, session: {}, open: false, disposed: false }
    stage.runtimes.push(me)
    const listeners = new Set<(event: AlbaEvent) => void>()
    const tell = (event: AlbaEvent) => listeners.forEach((listener) => listener(event))
    let loaded = false
    stage.ponder = (active) => tell({ type: 'pondering', active })

    async function convert(bases: Bases, signal?: AbortSignal) {
      const size = 31457280, count = MATRICES.length
      for (const id of MATRICES) {
        if (store.has(`${bases}/${id}`)) continue
        const index = ready(bases) + 1
        const step = (part: number, more: { got: number; pass: number; error: number }) => tell({ type: 'convert', index, count, id, size, share: 0.7 * (index - 1 + part) / count, ...more })
        step(0, { got: size / 4, pass: 0, error: 0 })
        for (let pass = 1; pass <= 4; pass++) {
          await wait(script.pace * 2, signal)
          step(pass / 4, { got: size, pass, error: 0.15 + 0.1 / pass })
        }
        store.add(`${bases}/${id}`)
      }
      return 0.7
    }

    async function load(signal?: AbortSignal) {
      const files = { decoder_q4f16: 1.41e9, ...(SMALL ? { audio_encoder: 0.07e9, depth_decoder: 0.06e9, codec_decoder: 0.02e9 } : { audio_encoder: 0.51e9, depth_decoder: 0.34e9, codec_decoder: 0.18e9 }) }
      const total = Object.values(files).reduce((a, b) => a + b)
      let got = 0
      tell({ type: 'step', text: 'Lendo o vocabulário…' })
      await wait(script.pace, signal)
      const { weights, cache, bases = 3 } = me.settings
      if (weights === 1 && String(bases) === PUBLISHED)
        for (const id of MATRICES) {
          for (let part = 0; part < 4; part++) {
            await wait(script.pace, signal)
            tell({ type: 'download', got: (got += 0.0025e9), total, file: 'decoder', ready: { done: ready(bases), count: MATRICES.length } })
          }
          store.add(`${bases}/${id}`)
        }
      const lead = weights === 1 && ready(bases) < MATRICES.length ? await convert(bases, signal) : undefined
      for (const [file, size] of Object.entries(files)) {
        for (let part = 0; part < 4; part++) {
          await wait(script.pace, signal)
          got += size / 4
          tell({ type: 'download', got, total, file, ...(lead && { share: lead + (1 - lead) * got / total }) })
          if (part === 2 && failures > 0) {
            failures--
            throw new Error(script.fail !== 'sim' ? script.fail : `503 ao baixar https://huggingface.co/LiquidAI/LFM3-Audio-2B-ONNX/resolve/main/onnx/${file}.onnx_data`)
          }
        }
        tell({ type: 'step', text: `Preparando ${file} (~${Math.round(size / 1e6)} MB)…` })
        await wait(script.pace * 2, signal)
      }
      loaded = true
      tell({ type: 'loaded', weights, cache: variantInfo(weights, cache, true).cacheBits, bases: weights === 1 ? bases : undefined })
    }

    function open(): RealtimeConnection {
      const { emit, on } = createRealtimeEventEmitter()
      const level = { you: 0, alba: 0 }
      let turn = 0 // muda quando a resposta em curso deixa de valer
      let saying: { id: string; text: string } | null = null
      const mode = (now: RealtimeMode) => emit('mode_change', { mode: now })
      // sílabas e pausas, para a onda parecer fala
      const swing = (top: number) => {
        const t = performance.now() / 1000
        return top * Math.max(0.05, Math.sin(t * 19) * Math.sin(t * 3.1 + 1)) ** 0.6 * (0.8 + 0.2 * Math.random())
      }

      const finish = (interrupted: boolean) => {
        if (!saying) return
        const { id, text } = saying
        saying = null
        level.alba = 0
        emit('transcript', { role: 'assistant', transcript: text, isFinal: true })
        emit('message_complete', {
          message: { id, role: 'assistant', timestamp: Date.now(), parts: [{ type: 'audio', transcript: text }], interrupted },
        })
        if (interrupted) emit('interrupted', { messageId: id })
        mode('idle')
      }
      const interrupt = () => {
        turn++
        if (saying) finish(true)
        else mode('idle')
      }
      // heard: só o que foi dito em voz alta; o escrito, o cliente já põe no registro
      const reply = async (heard?: string) => {
        const mine = ++turn
        mode('thinking')
        await wait(script.pace * 5)
        if (mine !== turn) return
        if (heard) emit('transcript', { role: 'user', transcript: heard, isFinal: true })
        if (me.settings.think) tell({ type: 'thought', text: script.thought, ms: 1240 })
        tell({ type: 'timing', lag: 0.84, rtf: 0.62 })
        mode('speaking')
        saying = { id: `alba-${stage.runtimes.length}-${mine}`, text: '' }
        for (const word of script.answer.split(/(?<=\s)/)) {
          saying.text += word
          level.alba = 0.9
          emit('transcript', { role: 'assistant', transcript: saying.text, isFinal: false })
          await wait(script.pace)
          while (level.you && mine === turn) await wait(script.pace) // falam por cima dela: espera para ver se insistem
          if (mine !== turn) return
        }
        finish(false)
      }

      person = async (text) => {
        const words = text.split(/(?<=\s)/)
        level.you = 0.9
        if (!saying) mode('listening')
        for (let i = 1; i <= words.length; i++) {
          emit('transcript', { role: 'user', transcript: words.slice(0, i).join('').trim(), isFinal: false })
          await wait(script.pace)
          if (i === 2 && saying) { // insistiu: a Alba cala, mas só depois de um tempo de voz, como no motor de verdade
            await wait(400)
            interrupt()
            mode('listening')
          }
        }
        level.you = 0
        void reply(text)
      }
      me.open = true
      setTimeout(() => mode('idle')) // o cliente liga em listening; quem sabe a vez é o motor
      return {
        on,
        interrupt,
        async disconnect() {
          turn++
          saying = null
          me.open = false
        },
        startAudioCapture: async () => {},
        stopAudioCapture() {},
        sendText: () => void reply(),
        sendImage() {},
        sendToolResult() {},
        updateSession: (config) => Object.assign(me.session, config),
        getAudioVisualization: () => ({
          get inputLevel() {
            if (!level.you) return 0.1 * Math.random()
            return saying ? level.you : swing(level.you) // por cima da Alba, voz firme: a tela decide pelo volume
          },
          get outputLevel() { return level.alba && swing(level.alba) },
          getInputFrequencyData: () => new Uint8Array(128),
          getOutputFrequencyData: () => new Uint8Array(128),
          getInputTimeDomainData: () => new Uint8Array(128).fill(128),
          getOutputTimeDomainData: () => new Uint8Array(128).fill(128),
          inputSampleRate: 16000,
          outputSampleRate: 24000,
        }),
      }
    }

    return {
      adapter: {
        provider: 'alba',
        async connect(_token, _tools, options) {
          if (!script.microphone)
            tell({ type: 'no-microphone', text: 'Nenhum microfone encontrado. Você pode conversar por escrito, e a Alba responde em voz.' })
          if (!loaded) await load(options?.abortSignal)
          return open()
        },
      },
      getToken: async () => ({ provider: 'alba', token: 'local', expiresAt: Date.now() + 86_400_000, config: {} }),
      on(listener) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      update: (change) => void Object.assign(me.settings, change),
      dispose() {
        me.disposed = true
      },
    }
  }
  return { createAlba, stage }
}
