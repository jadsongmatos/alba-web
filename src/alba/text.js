// Texto: o que se limpa, onde se corta e como se lê em voz alta
export const clean = t =>
  t.replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, '').replace(/[*_#`]+/g, '').replace(/\s+/g, ' ').trim()

export function piece(t) { // primeira frase completa de t, ou um trecho até a vírgula se for comprida (japonês e chinês não têm espaços)
  const m = /^[\s\S]*?(?:[.!?…]+["”)»]?(?=\s)|[。！？]+[」』”]?)/.exec(t) || (t.length > 120 && /^[\s\S]{60,}?[,;:](?=\s)/.exec(t)) ||
    (t.length > 50 && /^[\s\S]{25,}?[、，]/.exec(t))
  return m ? m[0].length : 0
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
const hour = h => words(+h).replace(/um$/, 'uma').replace(/dois$/, 'duas') // hora é feminina: uma, duas, vinte e uma
const hours = h => hour(h) + (+h === 1 ? ' hora' : ' horas')
const ordinal = (n, a) => [O10[n / 10 | 0], O1[n % 10]].filter(Boolean).map(w => a ? w.slice(0, -1) + 'a' : w).join(' ')

export const spoken = t => t
  .replace(/R\$\s?(\d[\d.]*(?:,\d+)?)\s(mil|(?:m|b|tr)ilh(?:ão|ões))(?!\p{L})(?: de reais)?/gu, (_, n, s) =>
    (n === '1' && s === 'mil' ? s : number(n) + ' ' + s) + (s === 'mil' ? ' reais' : ' de reais'))
  .replace(/R\$\s?(\d[\d.]*)(?:,(\d\d))?(?!\d)/g, (_, a, c) => {
    const d = /\.$/.test(a), v = a.replace(/\./g, '')
    return number(v) + (+v === 1 ? ' real' : +v && +v % 1e6 === 0 ? ' de reais' : ' reais') + (+c ? ` e ${words(+c)} centavos` : '') + (d ? '.' : '')
  })
  .replace(/(?<![\d/])(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])\/(\d{4}|\d\d)(?![\d/])/g, (_, d, m, y) =>
    `${+d === 1 ? 'primeiro' : words(+d)} de ${MONTHS[m - 1]} de ${words(+y)}`)
  .replace(/\b(\d{1,2})(?::|h)([0-5]\d)\b/g, (_, h, m) => +m ? hour(h) + ' e ' + words(+m) : hours(h))
  .replace(/(?<![\d.,])(\d{1,2})\s?h\b/g, (_, h) => hours(h))
  .replace(/(?<![\d.,])([1-9]\d?)([ºª])(?!\s?C(?!\p{L}))/gu, (_, n, g) => ordinal(+n, g === 'ª'))
  .replace(/\d+(?:\.\d{3})*(?:,\d+)?/g, x => number(x)).replace(/\s?%/g, ' por cento')
  // há quem escreva º no lugar de °; seguido de uma letra que não seja o C, o espaço continua lá
  .replace(/\s?(?:°(?:\s?C(?!\p{L}))?|º\s?C(?!\p{L}))(\p{L})?/gu, (_, l) => ' graus' + (l ? ' ' + l : ''))
  .replace(/\s×\s/g, ' vezes ').replace(/\s=\s/g, ' é igual a ').replace(/\s\+\s/g, ' mais ')
