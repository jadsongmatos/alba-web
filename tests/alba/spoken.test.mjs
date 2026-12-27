// Leitura em voz alta, em português. O que não está aqui é comparado com a página original em same.test.mjs
import { expect, test } from 'vitest'
import { spoken } from '../../src/alba/text.js'

test('o que a página original já lia bem', () => {
  expect(['14:30', '14h30', '14:00', '25°C', 'R$ 1.234,56', '3,5%'].map(spoken)).toEqual(['quatorze e trinta', 'quatorze e trinta', 'quatorze horas',
    'vinte e cinco graus', 'mil duzentos e trinta e quatro reais e cinquenta e seis centavos', 'três vírgula cinco por cento'])
})

test.each([
  ['às 14h.', 'às quatorze horas.'], ['1h', 'uma hora'], ['1:00', 'uma hora'], ['2:15', 'duas e quinze'], ['1h30', 'uma e trinta'], ['21:40', 'vinte e uma e quarenta'], ['22:00', 'vinte e duas horas'],
  ['25° hoje', 'vinte e cinco graus hoje'], ['25°.', 'vinte e cinco graus.'], ['25° Celsius', 'vinte e cinco graus Celsius'], ['25ºC', 'vinte e cinco graus'], ['25 ºC, frio', 'vinte e cinco graus, frio'],
  ['R$ 1.000.000', 'um milhão de reais'], ['R$ 1.500.000', 'um milhão quinhentos mil reais'], ['R$ 2 milhões', 'dois milhões de reais'], ['R$ 2,5 milhões.', 'dois vírgula cinco milhões de reais.'],
  ['R$ 5 mil', 'cinco mil reais'], ['R$ 1 mil', 'mil reais'], ['R$ 3 bilhões de reais', 'três bilhões de reais'],
  ['1º lugar', 'primeiro lugar'], ['a 3ª vez', 'a terceira vez'], ['21º', 'vigésimo primeiro'], ['15º Congresso', 'décimo quinto Congresso'],
  ['2 horas', 'duas horas'], ['21 horas e 2 minutos', 'vinte e uma horas e dois minutos'], ['às 2 da tarde', 'às duas da tarde'], ['14h30min', 'quatorze e trinta'], ['de 1 a 2 dias', 'de um a dois dias'],
  ['200 pessoas', 'duzentas pessoas'], ['2.500 vagas', 'duas mil e quinhentas vagas'], ['2.200.000 casas', 'dois milhões duzentas mil casas'], ['1 opção em 2 idiomas', 'uma opção em dois idiomas'], ['2 problemas, 2 vezes', 'dois problemas, duas vezes'],
  ['2 para 1', 'dois para um'], ['502 gramas', 'quinhentos e dois gramas'], ['1°C', 'um grau'], ['21°C', 'vinte e um graus'],
  ['R$ 0,50', 'cinquenta centavos'], ['R$ 1,01', 'um real e um centavo'], ['12/03', 'doze de março'], ['dia 11/12', 'dia onze de dezembro'], ['nota 10/10', 'nota dez/dez'],
  ['12/03/2026', 'doze de março de dois mil e vinte e seis'], ['em 01/12/1999.', 'em primeiro de dezembro de mil novecentos e noventa e nove.'], ['3/4 e 24/7', 'três/quatro e vinte e quatro/sete'],
])('corrigido: %s', (written, said) => { expect(spoken(written)).toBe(said) })
