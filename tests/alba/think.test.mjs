// Quando vale pensar antes de responder, e onde a voz pode começar
import { describe, expect, test } from 'vitest'
import { ASKS, LANGS } from '../../src/alba/languages.js'
import { deep, opening, piece } from '../../src/alba/text.js'

// [respondidas na hora, pensadas antes]
const TURNS = {
  pt: [['Oi, bom dia!', 'Como você se chama?', 'Quem escreveu Dom Casmurro?', 'Que horas são?', 'Quantas patas tem um inseto?', 'Tenho vinte e cinco anos.', 'Mais ou menos.', 'Como se diz obrigado em japonês?'],
    ['Quanto é doze vezes oito?', 'Quantos dias faltam para o Natal?', 'Que dia vai ser daqui a 10 dias?', 'É melhor alugar ou comprar uma casa?', 'Por que o mar é salgado?', 'Como eu tiro mancha de vinho da roupa?', 'O que eu faço se chover?', 'Quem é mais alta, a Ana ou a Bia?']],
  en: [['Good evening!', 'How are you?', 'Who invented the telephone?', "What's the date today?", 'How many legs does an ant have?', 'I am twenty-five years old.', 'Tell me a joke.', 'How do you say thank you in Japanese?'],
    ['How much is twelve times eight?', 'How many days are left until Christmas?', 'What time is it in Tokyo if it is 9:30 here?', 'Is it better to rent or to buy?', 'Why is the sea salty?', 'How do I get a wine stain out of a shirt?', 'What should I wear?', 'Is Peter older than Sam?']],
  es: [['¿Cómo te llamas?', '¿Quién pintó el Guernica?', '¿Qué hora es?', 'Tengo treinta y dos años.', 'Más o menos.', 'Gracias, hasta mañana.'],
    ['¿Cuánto es el 15% de 80?', '¿Cuántos días faltan para Navidad?', '¿Es mejor alquilar o comprar?', '¿Por qué el mar es salado?', '¿Cómo quito una mancha de vino?', 'Si mañana llueve, ¿qué me pongo?']],
  fr: [['Salut, ça va ?', "Comment tu t'appelles ?", 'Quelle heure est-il ?', "J'ai vingt et un ans.", "Plus lentement, s'il te plaît.", 'Qui a écrit Les Misérables ?'],
    ['Combien font douze fois huit ?', "S'il pleut demain, je prends quoi ?", 'Vaut-il mieux louer ou acheter ?', 'Pourquoi la mer est-elle salée ?', 'Comment enlever une tache de vin ?', 'Quel jour sera-t-on dans 15 jours ?']],
  de: [['Wie geht es dir?', 'Wie heißt du?', 'Wie spät ist es?', 'Ich bin fünfundzwanzig.', 'Wer hat Amerika entdeckt?', 'Wie sagt man danke auf Japanisch?'],
    ['Wie viel ist zwölf mal acht?', 'Wie viele Tage sind es noch bis Weihnachten?', 'Ist Paul älter als Peter?', 'Warum ist das Meer salzig?', 'Wie bekomme ich den Fleck raus?', 'Wenn es regnet, was ziehe ich an?']],
  it: [['Ciao, come stai?', 'Come ti chiami?', 'Che ore sono?', 'Ho due gatti.', 'Più o meno.', "Chi ha scoperto l'America?"],
    ['Quanto fa dodici per otto?', 'Quanti giorni mancano a Natale?', 'È meglio affittare o comprare?', 'Perché il mare è salato?', 'Come tolgo una macchia di vino?', 'Se piove, cosa mi metto?']],
  ja: [['おはようございます。', 'お名前は何ですか？', '今何時ですか？', '猫を二匹飼っています。', 'さようなら。', 'フランスの首都はどこですか？'],
    ['12かける8はいくつですか？', '15日後は何曜日ですか？', '家は借りるのと買うのとどちらがいい？', 'なぜ海はしょっぱいの？', '染みはどうやって落としますか？', '雨が降ったら、何を着る？']],
  zh: [['你好！', '你今天过得怎么样？', '现在几点了？', '我养了两只猫。', '谢谢用日语怎么说？', '电话是谁发明的？'],
    ['十二乘以八等于多少？', '十五天以后是星期几？', '租房好还是买房好？', '海水为什么是咸的？', '红酒渍怎么洗掉？', '如果下雨，我穿什么？']],
  ko: [['안녕하세요!', '이름이 어떻게 되세요?', '지금 몇 시예요?', '고양이를 두 마리 키워요.', '네, 알겠어요.', '전화는 누가 발명했어요?'],
    ['12 곱하기 8은 얼마예요?', '15일 뒤는 무슨 요일이에요?', '빌리는 게 나아요, 사는 게 나아요?', '바닷물은 왜 짜요?', '얼룩은 어떻게 지워요?', '비가 오면 뭘 입어요?']],
}
const LONG = {
  pt: 'Hoje eu acordei cedo, passei na padaria, encontrei a minha vizinha, a gente ficou conversando um tempão, e depois eu voltei para casa, arrumei tudo e fui trabalhar.',
  zh: '我早上起得很早，去了面包店，碰到了邻居，我们聊了很长一会儿，后来我回家收拾了一下，就去上班了，晚上才回来。',
}

describe('pensar só quando a pergunta pede', () => {
  test.each(Object.entries(TURNS))('%s: conversa e fatos simples, na hora; contas, comparações, porquês e conselhos, pensados', (lang, [now, first]) => {
    expect(now.filter(t => deep(t, lang))).toEqual([])
    expect(first.filter(t => !deep(t, lang))).toEqual([])
  })
  test('todos os idiomas têm as suas palavras, e nenhuma regra dispara com um texto vazio', () => {
    expect(Object.keys(ASKS)).toEqual(Object.keys(LANGS))
    for (const lang in LANGS) expect([lang, deep('', lang), deep('123', lang)]).toEqual([lang, false, false])
  })
  test('uma vez comprida pede pensamento, mesmo sem pergunta', () => {
    for (const [lang, text] of Object.entries(LONG)) expect([deep(text.slice(0, 20), lang), deep(text, lang)]).toEqual([false, true])
  })
  test('algarismos de largura inteira contam, e "vinte e cinco" é um número só', () => {
    expect(deep('１２かける８はいくつ？', 'ja')).toBe(true)
    expect(['Tenho vinte e cinco anos.', 'Somos vinte e cinco, e eles, trinta.'].map(t => deep(t, 'pt'))).toEqual([false, true])
  })
})

/** Palavra a palavra e sinal a sinal, como o texto chega: o primeiro pedaço que sai, e o resto */
function first(lang, text) {
  let t = ''
  for (const part of text.match(/\s?[\p{L}\p{N}'’]+|\s?[^\p{L}\p{N}\s]/gu)) { t += part; const k = opening(t, lang); if (k) return [text.slice(0, k).trim(), text.slice(k).trim()] }
  return [text, '']
}
describe('a voz começa na primeira pausa', () => {
  test.each([
    ['pt', 'Se hoje é quinta-feira,', 'daqui a dez dias vai ser domingo.'],
    ['pt', 'A diferença é simples:', 'o vírus precisa de uma célula, e a bactéria não.'],
    ['pt', 'São 2,5 litros por pessoa,', 'então leve dez garrafas.'],
    ['en', "If it's raining tomorrow,", "I'd take the car instead of walking."],
    ['en', 'A virus needs a host cell—', 'bacteria do not need one.'],
    ['es', 'Si sales a las dos y diez,', 'llegarás justo a tiempo.'],
    ['fr', 'Il fait plus froid en hiver :', 'la Terre est inclinée.'],
    ['de', 'Weil Eis leichter ist als Wasser,', 'schwimmt es oben.'],
    ['it', "D'estate le giornate sono più lunghe,", 'perché la Terra è inclinata.'],
    ['ja', '冬は太陽の高さが低いので、', '日差しが弱くなります。'],
    ['zh', '如果明天下雨，', '开车去会更方便。'],
    ['ko', '비가 오면 우산을 가져가고,', '차를 타는 게 좋아요.'],
  ])('%s: "%s" sai antes de o resto ser escrito', (lang, a, b) => {
    expect(first(lang, a + (['ja', 'zh'].includes(lang) ? '' : a.endsWith('—') ? '' : ' ') + b)).toEqual([a, b])
  })
  test.each([
    ['curto demais: vai com o que vem', 'pt', 'Claro, eu conto uma história comprida para você agora.'],
    ['enumeração', 'pt', 'Você vai precisar de farinha, ovos, leite e açúcar.'],
    ['enumeração no meio', 'en', 'You can mix the white flour, eggs and milk in a bowl.'],
    ['números', 'pt', 'Os números que você me disse são 10, 20 e 30.'],
    ['abreviatura', 'pt', 'O Dr. Silva atende às terças de manhã.'],
    ['ordinal em alemão', 'de', 'Heute ist der 26. Dezember.'],
    ['entre parênteses', 'pt', 'O Brasil (um país enorme, com muita gente) fica na América do Sul.'],
    ['uma palavra só depois da vírgula', 'pt', 'A capital da Itália é Roma, claro.'],
    ['tópico curto', 'ja', '今日は、いい天気ですね。'],
  ])('não corta: %s', (_, lang, text) => expect(first(lang, text)).toEqual([text, '']))
  test('uma frase completa sai na hora, como antes', () => {
    expect(first('pt', 'Olá! Como posso ajudar você hoje?')).toEqual(['Olá!', 'Como posso ajudar você hoje?'])
    for (const t of ['Sim. A Ana é a mais alta.', 'Tudo bem? Estou aqui.']) expect(first('pt', t)[0].length).toBe(piece(t))
  })
})
