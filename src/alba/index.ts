import type { Bases, CacheBits, Converted, Language, SideModels, VariantInfo, WeightBits } from './contract'
import { LANGS as TABLE } from './languages.js'
import PARTS from './onebit/parts.json'
import { erase, look, published } from './onebit/store.js'
import * as aux from './side.js'
import { variant, WEIGHTS } from './variants.js'

export * from './contract'
export { createAlba } from './engine'

export const LANGS: Record<string, Language> = Object.fromEntries(
  Object.entries(TABLE).map(([key, l]) => [key, { label: l.label, locale: l.locale, instructions: l.sys }]))

/** Tamanho do modelo e do cache KV da variante que será carregada */
export function variantInfo(weights: WeightBits, cache: CacheBits, hasF16: boolean, bases?: Bases, side?: number | null): VariantInfo {
  const v = variant(weights, cache, hasF16, bases, side ?? undefined)
  const info: VariantInfo = { gigabytes: v.gb, kilobytesPerToken: v.f16 ? 22 : 45, cacheBits: v.f16 ? 16 : 32 }
  if ('source' in v) info.first = { source: v.source / 1e9, rest: v.gb - v.sizes[0] / 1e9 }
  return info
}

export const converted: Converted = {
  look: () => look(PARTS, WEIGHTS),
  erase: async () => void (await erase()),
  published: async (bases) => (await published(document.baseURI, WEIGHTS, bases))?.size ?? null,
}

export const side: SideModels = {
  published: async () => (await aux.published(document.baseURI, WEIGHTS))?.size ?? null,
  look: () => aux.look(WEIGHTS),
  erase: () => aux.erase(WEIGHTS),
}
