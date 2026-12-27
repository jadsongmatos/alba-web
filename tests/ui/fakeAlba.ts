// Um motor de mentira que segue src/alba/contract.ts, com um RealtimeAdapter de verdade: serve para dirigir a tela
// num navegador sem WebGPU e sem baixar o modelo. O teste fala pela pessoa com stage.person().
import { createRealtimeEventEmitter, type RealtimeConnection, type RealtimeMode } from '@tanstack/ai'
import type { AlbaEvent, AlbaSettings, CacheBits, CreateAlba, Language, VariantInfo, WeightBits } from '../../src/alba/contract'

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

export function variantInfo(weights: WeightBits, cache: CacheBits, hasF16: boolean): VariantInfo {
  const cacheBits = weights === 16 ? 16 : cache === 'auto' ? (hasF16 ? 16 : 32) : cache
  return { gigabytes: { 4: 2.44, 8: 3.08, 16: 4.65 }[weights] + (cacheBits === 32 ? 0.27 : 0), kilobytesPerToken: cacheBits === 16 ? 22 : 45, cacheBits }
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

    async function load(signal?: AbortSignal) {
      const files = { decoder_q4f16: 1.41e9, audio_encoder: 0.51e9, depth_decoder: 0.34e9, codec_decoder: 0.18e9 }
      const total = Object.values(files).reduce((a, b) => a + b)
      let got = 0
      tell({ type: 'step', text: 'Lendo o vocabulário…' })
      await wait(script.pace, signal)
      for (const [file, size] of Object.entries(files)) {
        for (let part = 0; part < 4; part++) {
          await wait(script.pace, signal)
          tell({ type: 'download', got: (got += size / 4), total, file })
          if (part === 2 && failures > 0) {
            failures--
            throw new Error(script.fail !== 'sim' ? script.fail : `503 ao baixar https://huggingface.co/LiquidAI/LFM3-Audio-2B-ONNX/resolve/main/onnx/${file}.onnx_data`)
          }
        }
        tell({ type: 'step', text: `Preparando ${file} (~${Math.round(size / 1e6)} MB)…` })
        await wait(script.pace * 2, signal)
      }
      loaded = true
      const { weights, cache } = me.settings
      tell({ type: 'loaded', weights, cache: variantInfo(weights, cache, true).cacheBits })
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
