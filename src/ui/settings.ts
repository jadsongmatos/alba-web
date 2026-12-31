import type { AlbaSettings, Bases, CacheBits, Language, WeightBits } from '../alba/contract'

// As mesmas chaves e o mesmo formato da página original: as duas versões dividem o que a pessoa escolheu
const LANG = 'alba-lang'
const BITS = 'alba-bits'
const THINK = 'alba-think' // só desta versão
const WEIGHTS: readonly WeightBits[] = [1, 4, 8, 16]
const CACHES: readonly CacheBits[] = ['auto', 16, 32]
const BASES: readonly Bases[] = [1, 2, 3]
const THINKS: readonly AlbaSettings['think'][] = ['auto', 0, 150, 600]

export function readSettings(langs: Record<string, Language>): AlbaSettings {
  const settings: AlbaSettings = {
    lang: 'pt', voice: 'female', weights: 4, cache: 'auto', think: 'auto', thinkAhead: true, headphones: false, backchannel: false,
  }
  try {
    const lang = localStorage.getItem(LANG)
    if (lang && Object.hasOwn(langs, lang)) settings.lang = lang
    const think = localStorage.getItem(THINK)
    settings.think = THINKS.find((most) => String(most) === think) ?? 'auto'
    const [weights, cache, bases] = JSON.parse(localStorage.getItem(BITS) ?? '[]') as unknown[] // bases é só desta versão
    settings.weights = WEIGHTS.find((bits) => String(bits) === String(weights)) ?? 4
    settings.cache = CACHES.find((bits) => String(bits) === String(cache)) ?? 'auto'
    settings.bases = BASES.find((count) => String(count) === String(bases))
  } catch {} // sem armazenamento, ou com lixo nele: fica o padrão
  return settings
}

export function saveSettings({ lang, weights, cache, bases, think }: AlbaSettings) {
  try {
    localStorage.setItem(LANG, lang)
    localStorage.setItem(BITS, JSON.stringify([weights, cache, ...(bases ? [bases] : [])].map(String)))
    localStorage.setItem(THINK, String(think))
  } catch {}
}

// f16 é null enquanto não se sabe se a placa tem shader-f16
export const weightsBlocked = (weights: WeightBits, f16: boolean | null) => weights === 16 && f16 === false

/** Os pesos de 16 bits só existem com cache de 16; os outros só têm cache de 16 com shader-f16 */
export const cacheBlocked = (cache: CacheBits, weights: WeightBits, f16: boolean | null) =>
  weights === 16 ? cache === 32 : cache === 16 && f16 === false

export function fit(settings: AlbaSettings, f16: boolean | null): AlbaSettings {
  const weights = weightsBlocked(settings.weights, f16) ? 4 : settings.weights
  const cache = cacheBlocked(settings.cache, weights, f16) ? 'auto' : settings.cache
  return { ...settings, weights, cache }
}
