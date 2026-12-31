// Texto: o que se limpa, onde se corta, o que pede pensamento e como se lê em voz alta
import { ASKS, LANGS } from './languages.js'

export const clean = t =>
  t.replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, '').replace(/[*_#`]+/g, '').replace(/\s+/g, ' ').trim()

export function piece(t) { // primeira frase completa de t, ou um trecho até a vírgula se for comprida (japonês e chinês não têm espaços)
  const m = /^[\s\S]*?(?:[.!?…]+["”)»]?(?=\s)|[。！？]+[」』”]?)/.exec(t) || (t.length > 120 && /^[\s\S]{60,}?[,;:](?=\s)/.exec(t)) ||
    (t.length > 50 && /^[\s\S]{25,}?[、，]/.exec(t))
  return m ? m[0].length : 0
}

// O começo da resposta não espera a frase acabar: sai na primeira pausa natural, desde que dê para falar sem soar picado. Ponto de
// abreviatura ou de item ("Dr.", "1.") não acaba frase; vírgula de enumeração ou entre números e pausa dentro de parênteses não contam
const FEW = 1.2 // segundos de voz
const PAUSE = /[,;:](?=\s+\S)|(?<=\s)[-–—](?=\s+\S)|(?<=\p{L})—(?=\p{L})|[、，；：](?=\S)/gu
const FALSE_END = /(?:^|[\s(.])(?:\p{L}|dra?|sr(?:a|ta)?|profa?|mrs?|ms|st|hr|fr|mme|sig|dott|av|ex)\.$|^\s*\d+\.$/iu
const NEXT = /^\s+[^\s,;:.!?]+(?:[,;:.!?]|\s+\S)/ // depois da vírgula, uma palavra inteira e o começo do que vem
// enumeração: uma palavra, e logo outra vírgula, um "e", um "ou" ou o fim
const LINKS = { pt: 'e|ou', en: 'and|or', es: '[yeou]', fr: 'et|ou', de: 'und|oder', it: 'ed?|od?', ja: 'と', zh: '和|或', ko: '그리고|또는' }
const ITEM = Object.fromEntries(Object.entries(LINKS).map(([k, w]) => [k, new RegExp(`^\\s+[^\\s,;:.!?]+(?:[,.!?]|\\s+(?:${w})(?!\\p{L}))`, 'iu')]))
export function opening(t, lang) {
  let end = piece(t)
  // em alemão, número com ponto é ordinal: "am 26. Dezember"
  while (end && (FALSE_END.test(t.slice(0, end)) || (lang === 'de' && /\d\.$/.test(t.slice(0, end))))) { const more = piece(t.slice(end)); end = more && end + more }
  for (const m of t.matchAll(PAUSE)) {
    const k = m.index + m[0].length, before = t.slice(0, k), after = t.slice(k)
    if (end && k >= end) break
    if (before.trim().length * LANGS[lang].cps < FEW || /[([「『][^)\]」』]*$/.test(before) || (/\d\s*\D$/.test(before) && /^\s*\d/.test(after))) continue
    if (m[0] === ',' && (!NEXT.test(after) || ITEM[lang].test(after))) continue
    return k
  }
  return end
}

// Esta pergunta pede que se pense antes? Contas, datas, comparações, condições, porquês, conselhos e vezes compridas, sim; conversa e
// fatos simples, não. Só olha as palavras: não custa nada, e serve para uma vez que ainda está no meio
const LONG = 9 // segundos de fala
const AND = /^(?:\s+(?:e|y|and|et|und)\s+|[\s-]+)$/iu // "vinte e cinco" é um número só
export function deep(text, lang) {
  const { ask, sum, num, chat } = ASKS[lang], t = text.normalize('NFKC').replace(chat, ' '), has = r => t.search(r) >= 0
  let n = 0, end = -1
  for (const m of [...t.matchAll(/\d+(?:[.,:h]\d+)*/g), ...t.matchAll(num)].sort((a, b) => a.index - b.index)) {
    if (end < 0 || !AND.test(t.slice(end, m.index))) n++
    end = m.index + m[0].length
  }
  return text.length * LANGS[lang].cps > LONG || has(ask) || n > 1 || (n > 0 && has(sum))
}

/**
 * Como começa a resposta que não foi pensada: com um pensamento já escrito. Com <think></think>, a forma oficial, o modelo de 4 bits
 * pensava em voz alta em 15 de 68 respostas; assim, em nenhuma
 */
export const ready = (text, lang) => `<think>${LANGS[lang].lead(text)}${LANGS[lang].close}</think>\n`

// Quando a pessoa conta alguma coisa sem perguntar nada, o modelo às vezes só repete o que ela disse. copies(o que ela disse) devolve uma
// função que olha a resposta até aqui: 2, repetiu uma frase inteira; 1, até aqui é igual; 0, é outra coisa. "Bom dia!" pode voltar igual
const GREETING = .9 // segundos de voz
const bare = t => t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export function copies(text, lang) {
  const all = [text, ...text.split(/(?<=[.!?…])\s+|(?<=[。！？])/)].map(bare).filter(s => s.length * LANGS[lang].cps > GREETING)
  return (t, over) => {
    const b = bare(t)
    if (all.includes(b) && (over || /[.!?…。！？]\s*$/.test(t))) return 2
    return !over && all.some(s => s.startsWith(b)) ? 1 : 0
  }
}

export function circling(t) { // a última frase, ou uma citação nela, já apareceu: está só ensaiando a resposta
  t = t.trim()
  const f = t.split(/(?<=[.!?])["”)]*\s+|(?<=[。！？])|\n+/).filter(x => x.length > 8)
  if (!f.length) return false
  const l = f.pop(), old = t.slice(0, -l.length)
  return f.includes(l) || [...l.matchAll(/["“]([^"”]{6,})["”]/g)].some(m => old.includes(m[1]))
}

// a voz tropeça em algarismos: por extenso só para falar, a tela mostra como foi escrito
const N1 = ('zero um dois três quatro cinco seis sete oito nove dez onze doze treze quatorze quinze dezesseis dezessete ' +
  'dezoito dezenove').split(' ')
const N10 = '  vinte trinta quarenta cinquenta sessenta setenta oitenta noventa'.split(' ')
const N100 = ' cento duzentos trezentos quatrocentos quinhentos seiscentos setecentos oitocentos novecentos'.split(' ')
const O1 = ' primeiro segundo terceiro quarto quinto sexto sétimo oitavo nono'.split(' ')
const O10 = ' décimo vigésimo trigésimo quadragésimo quinquagésimo sexagésimo septuagésimo octogésimo nonagésimo'.split(' ')
const MONTHS = 'janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro'.split(' ')

export function words(n) {
  if (n < 20) return N1[n]
  if (n < 100) return N10[n / 10 | 0] + (n % 10 ? ' e ' + N1[n % 10] : '')
  if (n === 100) return 'cem'
  if (n < 1000) return N100[n / 100 | 0] + (n % 100 ? ' e ' + words(n % 100) : '')
  for (const [v, one, many] of [[1e9, 'um bilhão', 'bilhões'], [1e6, 'um milhão', 'milhões'], [1e3, 'mil', 'mil']]) if (n >= v) {
    const q = Math.floor(n / v), m = n % v
    return (q === 1 ? one : words(q) + ' ' + many) + (m ? (m <= 100 || (m < 1000 && m % 100 === 0) ? ' e ' : ' ') + words(m) : '')
  }
}
const digits = x => [...x].map(c => N1[c]).join(' ')
export const number = x => {
  const [a, b] = x.replace(/\.(?=\d{3})/g, '').split(','), i = a.length > 12 || (a.length > 1 && a[0] === '0') ? digits(a) : words(+a)
  return b ? i + ' vírgula ' + (b[0] === '0' || b.length > 3 ? digits(b) : words(+b)) : i
}
// uma, duas, duzentas; milhão é masculino, então o que vem antes dele não muda: dois milhões duzentas mil
const feminine = s => {
  const [, head = '', tail] = /^(.*ilh(?:ão|ões) ?)?(.*)$/.exec(s)
  return head + tail.replace(/\bum\b/g, 'uma').replace(/\bdois\b/g, 'duas').replace(/entos\b/g, 'entas')
}
// o gênero da palavra depois do número, pela terminação; na dúvida, masculino
const FEM = /(?:as?|[çs]ão|[çs]ões|dades?|ge(?:m|ns)|vez(?:es)?|colher(?:es)?|mulher(?:es)?|noites?|tardes?|partes?|árvores?|frases?|chaves?|cores|flores)$/iu
const NOT_FEM = /^(?:são|(?:tri|(?:quar|cinqu|sess|set|oit|nov)e)nta|[ao]s?|[dn]as?|pelas?|para|mas|cada|umas?|[ae]las?|ess?as?|estas?|era|fora|contra|ainda|agora|nunca|dias?|coraç(?:ão|ões)|mapas?|planetas?|(?:mili|quilo)?gramas?|\p{L}*(?:[eo]|gra|cli)mas?)$/iu
const hour = h => feminine(words(+h))
const hours = h => hour(h) + (+h === 1 ? ' hora' : ' horas')
const day = d => +d === 1 ? 'primeiro' : words(+d)
const ordinal = (n, a) => [O10[n / 10 | 0], O1[n % 10]].filter(Boolean).map(w => a ? w.slice(0, -1) + 'a' : w).join(' ')

export const spoken = t => t
  .replace(/R\$\s?(\d[\d.]*(?:,\d+)?)\s(mil|(?:m|b|tr)ilh(?:ão|ões))(?!\p{L})(?: de reais)?/gu, (_, n, s) =>
    (n === '1' && s === 'mil' ? s : number(n) + ' ' + s) + (s === 'mil' ? ' reais' : ' de reais'))
  .replace(/R\$\s?(\d[\d.]*)(?:,(\d\d))?(?!\d)/g, (_, a, c) => {
    const d = /\.$/.test(a), v = a.replace(/\./g, '')
    const cents = +c ? words(+c) + (+c === 1 ? ' centavo' : ' centavos') : ''
    const reais = number(v) + (+v === 1 ? ' real' : +v && +v % 1e6 === 0 ? ' de reais' : ' reais')
    return (cents && !+v ? cents : reais + (cents && ' e ' + cents)) + (d ? '.' : '')
  })
  .replace(/(?<![\d/])(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])\/(\d{4}|\d\d)(?![\d/])/g, (_, d, m, y) =>
    `${day(d)} de ${MONTHS[m - 1]} de ${words(+y)}`)
  // sem o ano, pode ser fração ou nota: só é data com um zero na frente (12/03) ou depois de uma palavra que peça data (dia 11/12)
  .replace(/(?<![\d/])(?<!\d[.,])(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])(?![\d/])/g, (all, d, m, at, s) =>
    /^0|\/0/.test(all) || /(?:^|\s)(?:dia|em|até|desde)\s$/i.test(s.slice(0, at)) ? `${day(d)} de ${MONTHS[m - 1]}` : all)
  .replace(/\b(\d{1,2})(?::|h)([0-5]\d)(?:\s?min(?:utos)?)?\b/g, (_, h, m) => +m ? hour(h) + ' e ' + words(+m) : hours(h))
  .replace(/(?<![\d.,])(\d{1,2})\s?h\b/g, (_, h) => hours(h))
  .replace(/(?<![\d.,:])(\d{1,2})(?=\s+da\s+(?:manhã|tarde|noite|madrugada)(?!\p{L}))/gu, (_, h) => hour(h))
  .replace(/(?<![\d.,/])([1-9]\d{0,2}(?:\.?\d{3})*)(?=\s+(\p{L}+))/gu, (n, _, w) => n.length < 13 && FEM.test(w) && !NOT_FEM.test(w) ? feminine(number(n)) : n)
  .replace(/(?<![\d.,])([1-9]\d?)([ºª])(?!\s?C(?!\p{L}))/gu, (_, n, g) => ordinal(+n, g === 'ª'))
  .replace(/\d+(?:\.\d{3})*(?:,\d+)?/g, x => number(x)).replace(/\s?%/g, ' por cento')
  // há quem escreva º no lugar de °; seguido de uma letra que não seja o C, o espaço continua lá
  .replace(/\s?(?:°(?:\s?C(?!\p{L}))?|º\s?C(?!\p{L}))(\p{L})?/gu, (_, l) => ' graus' + (l ? ' ' + l : ''))
  .replace(/(?<!\be )\bum graus/g, 'um grau')
  .replace(/\s×\s/g, ' vezes ').replace(/\s=\s/g, ' é igual a ').replace(/\s\+\s/g, ' mais ')
