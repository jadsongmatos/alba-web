// O que fica guardado dos ajustes, e o que a placa não aceita
import { beforeEach, expect, test, vi } from 'vitest'
import { fit, readSettings, saveSettings } from '../../src/ui/settings'

const LANGS = { pt: { label: 'Português', locale: 'pt-BR', instructions: '' }, en: { label: 'English', locale: 'en-US', instructions: '' } }
let saved: Record<string, string>
beforeEach(() => {
  saved = {}
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved[key] ?? null, setItem: (key: string, text: string) => void (saved[key] = text) })
})
const read = (bits: string) => {
  saved['alba-bits'] = bits
  const { weights, cache, bases } = readSettings(LANGS)
  return [weights, cache, bases]
}

test('as bases de 1 bit são guardadas com os outros bits, sem mudar o formato da página original', () => {
  expect(readSettings(LANGS)).toMatchObject({ lang: 'pt', weights: 4, cache: 'auto', bases: undefined })
  expect(read('["8","16"]')).toEqual([8, 16, undefined])
  expect(read('["1","auto"]')).toEqual([1, 'auto', undefined])
  expect(read('["1","32","2"]')).toEqual([1, 32, 2])
  expect(read('["2","x","7"]')).toEqual([4, 'auto', undefined])
  expect(read('lixo')).toEqual([4, 'auto', undefined])
  const settings = readSettings(LANGS)
  saveSettings({ ...settings, lang: 'en', weights: 1 })
  expect(saved).toEqual({ 'alba-lang': 'en', 'alba-bits': '["1","auto"]', 'alba-think': 'auto' })
  saveSettings({ ...settings, weights: 4, cache: 32, bases: 1 }) // a escolha das bases não se perde ao experimentar outros pesos
  expect([saved['alba-bits'], read(saved['alba-bits'])]).toEqual(['["4","32","1"]', [4, 32, 1]])
})

test('pensar: quem não escolheu fica com "só quando a pergunta pede"; quem escolheu um número continua com ele', () => {
  expect(readSettings(LANGS).think).toBe('auto')
  for (const think of [0, 150, 600, 'auto'] as const) {
    saveSettings({ ...readSettings(LANGS), think })
    expect(readSettings(LANGS).think).toBe(think)
    saveSettings({ ...readSettings(LANGS), lang: 'en', weights: 8 }) // trocar outra coisa não mexe nisto
    expect(readSettings(LANGS)).toMatchObject({ think, lang: 'en', weights: 8 })
  }
  saved['alba-think'] = '75'
  expect(readSettings(LANGS).think).toBe('auto')
  saved['alba-think'] = '600'
  saved['alba-bits'] = 'lixo'
  expect(readSettings(LANGS)).toMatchObject({ think: 600, weights: 4 })
})

test('1 bit roda com e sem shader-f16; o cache de 16 bits, só com', () => {
  const settings = { ...readSettings(LANGS), weights: 1 as const, cache: 16 as const, bases: 2 as const }
  expect(fit(settings, true)).toEqual(settings)
  expect(fit(settings, false)).toEqual({ ...settings, cache: 'auto' })
})
