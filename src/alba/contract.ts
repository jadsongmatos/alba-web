// Contrato entre o motor local (src/alba) e a tela (src/ui).
//
// A conversa passa pelo useRealtimeChat, do @tanstack/ai-react. O motor é um RealtimeAdapter que roda neste aparelho,
// sem servidor. O que o TanStack AI não cobre (download, etapas, pensamento, tempos) sai por on().
import type { RealtimeAdapter, RealtimeToken } from '@tanstack/ai'

export type WeightBits = 1 | 4 | 8 | 16
/** Com pesos de 1 bit: quantas matrizes de sinais se somam para fazer cada matriz do modelo */
export type Bases = 1 | 2 | 3
export type CacheBits = 'auto' | 16 | 32

export interface AlbaSettings {
  /** Chave de LANGS */
  lang: string
  voice: 'female' | 'male'
  /** Só vale ao carregar o modelo */
  weights: WeightBits
  /** Só vale com weights = 1, ao carregar o modelo. Ausente = 3 */
  bases?: Bases
  /** Só vale ao carregar o modelo */
  cache: CacheBits
  /** Quantos tokens a Alba pode pensar antes de falar; 0 = não pensa; auto = 150 quando a pergunta pede (contas, datas, porquês...) */
  think: 'auto' | 0 | 150 | 600
  /**
   * Pensar enquanto a pessoa fala: o que já foi ouvido e pensado não se perde quando ela continua depois de uma pausa.
   * Só faz diferença com think diferente de 0. Ausente = ligado
   */
  thinkAhead?: boolean
  /** De fones, interromper fica mais fácil */
  headphones: boolean
  /** Dizer "aham" baixinho enquanto a pessoa fala */
  backchannel: boolean
}

export type AlbaEvent =
  | { type: 'step'; text: string }
  /**
   * ready: vêm matrizes de 1 bit que o site publica já convertidas, e done de count já estão aqui.
   * share: quanto do carregamento todo já foi, de 0 a 1, quando ele tem mais do que estes bytes
   */
  | { type: 'download'; got: number; total: number; file: string; ready?: { done: number; count: number }; share?: number }
  /**
   * Pesos de 1 bit que se convertem aqui: a conversão da matriz id ("3.mlp.gate_proj": camada e matriz), que é a index de count. Até o primeiro passe do
   * laço, pass é 0, e got de size bytes já foram baixados. error: a distância até a matriz original, de 0 a 1
   */
  | { type: 'convert'; index: number; count: number; id: string; got: number; size: number; pass: number; error: number; share: number }
  | { type: 'loaded'; weights: WeightBits; cache: 16 | 32; bases?: Bases }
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
  /** O modelo pronto, com os auxiliares: o que se baixa, fica guardado no aparelho e vai para a placa */
  gigabytes: number
  kilobytesPerToken: number
  cacheBits: 16 | 32
  /**
   * Só com weights = 1: o que a primeira vez baixa, em GB, se o site não publica estas bases já convertidas. source são os pesos de
   * 16 bits, que se convertem aqui e não ficam guardados
   */
  first?: { source: number; rest: number }
}

/** As matrizes de 1 bit que este aparelho guarda, e as que o site publica já convertidas */
export interface Converted {
  /** bytes: tudo o que está guardado; ready: quantas das total matrizes já estão neste aparelho, para cada número de bases */
  look(): Promise<{ bytes: number; ready: Record<Bases, number>; total: number }>
  erase(): Promise<void>
  /** Bytes das matrizes que o site publica já convertidas com estas bases, ou null se ele não publica ou não respondeu */
  published(bases: Bases): Promise<number | null>
}

/**
 * Os três modelos auxiliares: ouvir, gerar os códigos da voz e montar o som. O site pode publicá-los já em 4 e 8 bits, e então a página usa
 * esses com quaisquer pesos do modelo principal; se não, ou se um deles não chega inteiro, usa os de 32 bits
 */
export interface SideModels {
  /** Bytes dos que o site publica em 4 e 8 bits, ou null se ele não os publica ou não respondeu */
  published(): Promise<number | null>
  /** Bytes das cópias dos de 32 bits que este aparelho guarda */
  look(): Promise<number>
  erase(): Promise<void>
}

// src/alba/index.ts exporta:
//   createAlba: CreateAlba
//   LANGS: Record<string, Language>
//   variantInfo(weights: WeightBits, cache: CacheBits, hasF16: boolean, bases?: Bases, side?: number | null): VariantInfo
//     side: os bytes dos auxiliares que o site publica; null ou ausente = os de 32 bits
//   converted: Converted
//   side: SideModels
