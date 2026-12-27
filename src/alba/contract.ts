// Contrato entre o motor local (src/alba) e a tela (src/ui).
//
// A conversa passa pelo useRealtimeChat, do @tanstack/ai-react. O motor é um RealtimeAdapter que roda neste aparelho,
// sem servidor. O que o TanStack AI não cobre (download, etapas, pensamento, tempos) sai por on().
import type { RealtimeAdapter, RealtimeToken } from '@tanstack/ai'

export type WeightBits = 4 | 8 | 16
export type CacheBits = 'auto' | 16 | 32

export interface AlbaSettings {
  /** Chave de LANGS */
  lang: string
  voice: 'female' | 'male'
  /** Só vale ao carregar o modelo */
  weights: WeightBits
  /** Só vale ao carregar o modelo */
  cache: CacheBits
  /** Quantos tokens a Alba pode pensar antes de falar; 0 = não pensa */
  think: 0 | 150 | 600
  /**
   * Pensar enquanto a pessoa fala: o que já foi ouvido e pensado não se perde quando ela continua depois de uma pausa.
   * Só faz diferença com think > 0. Ausente = ligado
   */
  thinkAhead?: boolean
  /** De fones, interromper fica mais fácil */
  headphones: boolean
  /** Dizer "aham" baixinho enquanto a pessoa fala */
  backchannel: boolean
}

export type AlbaEvent =
  | { type: 'step'; text: string }
  | { type: 'download'; got: number; total: number; file: string }
  | { type: 'loaded'; weights: WeightBits; cache: 16 | 32 }
  /** Sem microfone a conversa segue por escrito; a voz da Alba continua saindo */
  | { type: 'no-microphone'; text: string }
  | { type: 'thought'; text: string; ms: number }
  /** Ela está pensando (ou parou de pensar) enquanto a vez ainda é da pessoa */
  | { type: 'pondering'; active: boolean }
  /** Segundos entre a pessoa parar e a Alba começar; segundos para gerar 1 s de voz */
  | { type: 'timing'; lag: number; rtf: number }

export interface AlbaRuntime {
  readonly adapter: RealtimeAdapter
  readonly getToken: () => Promise<RealtimeToken>
  on(listener: (event: AlbaEvent) => void): () => void
  /** Troca, durante a conversa, o que não exige recarregar o modelo: voice, think, headphones, backchannel */
  update(change: Partial<AlbaSettings>): void
  /** Descarrega os modelos e encerra os workers */
  dispose(): void
}

export type CreateAlba = (settings: AlbaSettings) => AlbaRuntime

export interface Language {
  label: string
  locale: string
  /** Texto padrão de "Quem é a assistente"; vai em useRealtimeChat({ instructions }) */
  instructions: string
}

export interface VariantInfo {
  gigabytes: number
  kilobytesPerToken: number
  cacheBits: 16 | 32
}

// src/alba/index.ts exporta:
//   createAlba: CreateAlba
//   LANGS: Record<string, Language>
//   variantInfo(weights: WeightBits, cache: CacheBits, hasF16: boolean): VariantInfo
