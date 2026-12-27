import type { CacheBits, Language, VariantInfo, WeightBits } from './contract'
import { LANGS as TABLE } from './languages.js'
import { variant } from './variants.js'

export * from './contract'
export { createAlba } from './engine'

export const LANGS: Record<string, Language> = Object.fromEntries(
  Object.entries(TABLE).map(([key, l]) => [key, { label: l.label, locale: l.locale, instructions: l.sys }]))

/** Tamanho do download e do cache KV da variante que será carregada */
export function variantInfo(weights: WeightBits, cache: CacheBits, hasF16: boolean): VariantInfo {
  const v = variant(weights, cache, hasF16)
  return { gigabytes: v.gb, kilobytesPerToken: v.f16 ? 22 : 45, cacheBits: v.f16 ? 16 : 32 }
}
