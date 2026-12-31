// Idiomas. Campos: sys, instruções; think, pedido de pensar no idioma; lead + who, começo do pensamento; close, fim dele;
// aham, sons de quem escuta; now, frase da hora; tts, nome do idioma para a voz; cps, segundos de voz por letra; join, entre frases
const lang = (label, name, locale, sys, think, who, lead, close, aham, now, more) =>
  ({ label, name, locale, sys, think, who, lead, close, aham, now, tts: name, cps: 0.065, join: ' ', ...more })

export const LANGS = {
  pt: lang('Português','Portuguese','pt-BR',"Você é a Alba, uma assistente de voz brasileira, simpática e direta. Responda sempre em português do Brasil, em uma ou duas frases curtas, como numa conversa falada, sem listas, emojis nem markdown. Escreva os números por extenso. Se não souber, diga que não sabe.",' Pense sempre em português, em poucas palavras.','Com isso, ela quer',
    q=>`\nVou pensar em português, só no que importa, fazendo as contas passo a passo. A pessoa acabou de dizer: "${q}" `,
    '\nPronto, já sei o que responder.\n',['Aham.','Uhum.'],(h,d)=>`Agora são ${h} de ${d}.`),
  en: lang('English','English','en-US','You are Alba, a friendly and direct voice assistant. Always answer in English, in one or two short sentences, as in a spoken conversation, with no lists, emojis or markdown. Write numbers out in words. If you do not know, say so.',
    ' Always think in English, briefly.','So they want',q=>`\nI will think only about what matters, doing any math step by step. The person just said: "${q}" `,
    '\nDone, I know what to answer.\n',['Mm-hmm.','Uh-huh.'],(h,d)=>`It is now ${h} on ${d}.`,{tts:'American English'}),
  es: lang('Español','Spanish','es-ES','Eres Alba, una asistente de voz simpática y directa. Responde siempre en español, en una o dos frases cortas, como en una conversación hablada, sin listas, emojis ni markdown. Escribe los números con palabras. Si no lo sabes, dilo.',
    ' Piensa siempre en español, en pocas palabras.','Con eso, quiere',q=>`\nVoy a pensar en español, solo en lo que importa, haciendo las cuentas paso a paso. La persona acaba de decir: "${q}" `,
    '\nListo, ya sé qué responder.\n',['Ajá.','Ujum.'],(h,d)=>`Ahora son las ${h} del ${d}.`),
  fr: lang('Français','French','fr-FR',"Tu es Alba, une assistante vocale sympathique et directe. Réponds toujours en français, en une ou deux phrases courtes, comme dans une conversation orale, sans listes, emojis ni markdown. Écris les nombres en toutes lettres. Si tu ne sais pas, dis-le.",
    ' Réfléchis toujours en français, en peu de mots.','Elle veut donc',q=>`\nJe vais réfléchir en français, seulement à l'essentiel, en faisant les calculs étape par étape. La personne vient de dire : « ${q} » `,
    "\nC'est bon, je sais quoi répondre.\n",['Mm-hmm.','Oui.'],(h,d)=>`Il est ${h}, le ${d}.`),
  de: lang('Deutsch','German','de-DE','Du bist Alba, eine freundliche und direkte Sprachassistentin. Antworte immer auf Deutsch, in ein oder zwei kurzen Sätzen, wie in einem gesprochenen Gespräch, ohne Listen, Emojis oder Markdown. Schreibe Zahlen als Wörter. Wenn du etwas nicht weißt, sage es.',
    ' Denke immer auf Deutsch und fasse dich kurz.','Damit möchte die Person',q=>`\nIch denke auf Deutsch, nur an das Wesentliche, und rechne Schritt für Schritt. Die Person hat gerade gesagt: „${q}“ `,
    '\nGut, ich weiß, was ich antworte.\n',['Mhm.','Aha.'],(h,d)=>`Jetzt ist es ${h} Uhr am ${d}.`),
  it: lang('Italiano','Italian','it-IT',"Sei Alba, un'assistente vocale simpatica e diretta. Rispondi sempre in italiano, in una o due frasi brevi, come in una conversazione parlata, senza elenchi, emoji o markdown. Scrivi i numeri in lettere. Se non lo sai, dillo.",
    ' Pensa sempre in italiano, in poche parole.','Quindi vuole',q=>`\nPenserò in italiano, solo a ciò che conta, facendo i conti passo dopo passo. La persona ha appena detto: "${q}" `,
    '\nBene, so cosa rispondere.\n',['Mm-hmm.','Già.'],(h,d)=>`Adesso sono le ${h} di ${d}.`),
  ja: lang('日本語','Japanese','ja-JP','あなたはアルバという、親しみやすく率直な音声アシスタントです。いつも日本語で、話し言葉の短い一文か二文で答えてください。箇条書き、絵文字、マークダウンは使いません。知らないときは、知らないと言ってください。',
    ' いつも日本語で短く考えてください。','つまり相手は',q=>`\n日本語で要点だけを考え、計算は一つずつ行います。相手は今「${q}」と言いました。`,
    '\nよし、答えが決まりました。\n',['うん。','ええ。'],(h,d)=>`現在は${d}の${h}です。`,{cps:.17,join:''}),
  zh: lang('中文','Chinese','zh-CN','你是阿尔巴，一个亲切、直接的语音助手。请始终用中文回答，像日常对话一样，只说一两句简短的话，不要列表、表情符号或标记格式。不知道就直说。',
    ' 请始终用中文简短地思考。','也就是说，对方想',q=>`\n我用中文只考虑重点，计算要一步一步来。对方刚刚说："${q}" `,
    '\n好了，我知道怎么回答了。\n',['嗯。','哦。'],(h,d)=>`现在是${d}${h}。`,{cps:.22,join:''}),
  ko: lang('한국어','Korean','ko-KR','당신은 알바라는 친절하고 솔직한 음성 비서입니다. 항상 한국어로, 대화하듯이 짧은 한두 문장으로 대답하세요. 목록, 이모지, 마크다운은 쓰지 마세요. 모르면 모른다고 말하세요.',
    ' 항상 한국어로 짧게 생각하세요.','즉 상대방은',q=>`\n한국어로 핵심만 생각하고, 계산은 차근차근 하겠습니다. 상대방이 방금 "${q}"라고 말했습니다. `,
    '\n좋아, 이제 뭐라고 답할지 알겠어.\n',['네.','음.'],(h,d)=>`지금은 ${d} ${h}입니다.`,{cps:.17}),
}

// Pensar enquanto a pessoa ainda fala: open e note no lugar de lead e who, porque ela só anota; more, quando a pessoa continua;
// done, quando a vez parece completa: cita a fala inteira, e depois vem o who
const ahead = (open, note, more, done) => ({ open, note, more, done })
export const AHEAD = {
  pt: ahead(q => `\nVou pensar em português, só no que importa, fazendo as contas passo a passo. A pessoa ainda está falando. Até agora ela disse: "${q}" `,
    'Por enquanto, anoto que', q => `\nE ela continuou: "${q}" `, q => `\nEla terminou de falar. Tudo o que ela disse: "${q}" `),
  en: ahead(q => `\nI will think only about what matters, doing any math step by step. The person is still talking. So far they said: "${q}" `,
    'For now, I note that', q => `\nAnd they went on: "${q}" `, q => `\nThey have finished talking. All they said: "${q}" `),
  es: ahead(q => `\nVoy a pensar en español, solo en lo que importa, haciendo las cuentas paso a paso. La persona todavía está hablando. Hasta ahora ha dicho: "${q}" `,
    'Por ahora, anoto que', q => `\nY siguió diciendo: "${q}" `, q => `\nYa terminó de hablar. Todo lo que dijo: "${q}" `),
  fr: ahead(q => `\nJe vais réfléchir en français, seulement à l'essentiel, en faisant les calculs étape par étape. La personne parle encore. Jusqu'ici, elle a dit : « ${q} » `,
    "Pour l'instant, je note que", q => `\nEt elle a continué : « ${q} » `, q => `\nElle a fini de parler. Tout ce qu'elle a dit : « ${q} » `),
  de: ahead(q => `\nIch denke auf Deutsch, nur an das Wesentliche, und rechne Schritt für Schritt. Die Person spricht noch. Bisher hat sie gesagt: „${q}“ `,
    'Vorerst merke ich mir, dass', q => `\nUnd sie sagte weiter: „${q}“ `, q => `\nSie hat zu Ende gesprochen. Alles, was sie gesagt hat: „${q}“ `),
  it: ahead(q => `\nPenserò in italiano, solo a ciò che conta, facendo i conti passo dopo passo. La persona sta ancora parlando. Finora ha detto: "${q}" `,
    'Per ora annoto che', q => `\nE ha continuato: "${q}" `, q => `\nHa finito di parlare. Tutto quello che ha detto: "${q}" `),
  ja: ahead(q => `\n日本語で要点だけを考え、計算は一つずつ行います。相手はまだ話しています。ここまでに「${q}」と言いました。`,
    '今のところメモすると、', q => `\n相手は続けて「${q}」と言いました。`, q => `\n相手は話し終えました。言ったことのすべては「${q}」です。`),
  zh: ahead(q => `\n我用中文只考虑重点，计算要一步一步来。对方还在说话。到目前为止说了："${q}" `,
    '先记下来：', q => `\n对方接着说："${q}" `, q => `\n对方说完了。全部内容是："${q}" `),
  ko: ahead(q => `\n한국어로 핵심만 생각하고, 계산은 차근차근 하겠습니다. 상대방이 아직 말하고 있습니다. 지금까지 "${q}"라고 말했습니다. `,
    '일단 적어 두면,', q => `\n상대방이 이어서 "${q}"라고 말했습니다. `, q => `\n상대방이 말을 마쳤습니다. 말한 내용 전체는 "${q}"입니다. `),
}

// O que pede pensamento, pelas palavras da pergunta. ask: basta uma (por quê, como, comparar, se, o que fazer, conselho); sum: só junto
// de um número (quanto, quando, metade); num: números de dois em diante, porque "um" é artigo; chat: conversa que se parece com isso
// ("como vai"), e não conta. ~ é qualquer final. Japonês, chinês e coreano não separam as palavras como os outros: valem em qualquer ponto
const find = (words, whole) => { const w = words.replaceAll('~', '\\p{L}*'); return new RegExp(whole ? `(?<!\\p{L})(?:${w})(?!\\p{L})` : w, 'giu') }
const asks = whole => (ask, sum, num, chat) => ({ ask: find(ask, whole), sum: find(sum + '|%', whole), num: find(num, whole), chat: find(chat, whole) })
const spaced = asks(true), joined = asks(false), than = String.raw` [^.!?]{1,40}(?<!\p{L})`, R = String.raw
export const ASKS = {
  pt: spaced(R`por ?qu[eê]|como|(?<!mais )ou|(?:mais|menos|maior|menor)${than}que|melhor|pior|diferenças?|compar~|(?<=(?:^|[.!?,;:]|(?<!\p{L})(?:e|mas|que|faço|fazer|acontece|saber))\s*)se|` +
    R`devo [^.!]*\?|deveria|o que (?:eu |a gente )?(?:devo|faço|fazer|faria|posso|dou|levo|uso|compro)|conselhos?|dicas?|sug[ei]~|recomend~|indic~|ideias?|me (?:ajud|ensin)[ae]|vale a pena|expli~|calcul~|planej~|` +
    'quant[oa]s (?:dias|semanas|meses|anos|horas|minutos)|quanto tempo',
    'quant[oa]s?|que horas|que dia|quando|daqui a|metade|dobro|triplo|por cento|vezes|troco|som[ae]~|divid~|juntos|total',
    'dois|duas|três|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|(?:qua|ca)torze|quinze|deze(?:s|n)~|dezoito|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzent[oa]s|trezent[oa]s|~cent[oa]s|quinhent[oa]s|mil|milh~',
    'como (?:(?:você|vc|cê|tu|a senhora|o senhor) )?(?:se chama|vai|vão|est[áa]|tá|anda|passou|foi)|como (?:é que )?se (?:chama|diz|fala|escreve)|mais ou menos|quantos anos você tem'),
  en: spaced(R`why|how(?! (?:many|much|old|tall|far|long|big|high|deep|often|fast|heavy)(?!\p{L}))|or|if|(?:\p{L}+er|more|less)(?:${than}| )than|better|worse|best (?:for|to|way|time)|differences?|compar~|` +
    'should|what (?:can|could|do) i|would you|advice|tips?|suggest~|recommend~|ideas?|help me|worth|explain~|calculat~|plan(?:ning)?|how many (?:days|weeks|months|years|hours|minutes)|how long',
    'how (?:many|much|far|old)|what time|what day|when|from now|half|twice|double|triple|percent|times|change|plus|minus|add|sum|divided|left|altogether|total',
    'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|~teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|dozen',
    R`how (?:are|is|was|have|has)(?: \p{L}+){0,2} (?:you|it|things|everything|life|day|going|been|doing)|how are you|how['’]s \p{L}+|how do you (?:do|say|spell|pronounce)|how about you|more or less`),
  es: spaced(R`por ?qué|cómo|(?<=(?:^|[.!?¿])\s*)como|(?<!más )o|si|(?:más|menos|mayor|menor)${than}que|mejor|peor|diferencias?|similitud~|compar~|deber[ií]a|debo [^.!]*\?|` +
    'qué (?:debo|hago|hacemos|haría|puedo|me pongo|llevo|compro|regalo)|consejos?|sug[ie]~|recom[ie]~|ideas?|ayúdame|vale la pena|expl[ií]~|calcul~|planific~|cuánt[oa]s (?:días|semanas|meses|años|horas|minutos)|cuánto tiempo',
    'cuánt[oa]s?|qué hora|qué día|cuándo|dentro de|mitad|doble|triple|por ciento|veces|sum~|divid~|juntos|total',
    'dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci~|veint~|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|~cient[oa]s|quinient[oa]s|mil|millón|millones',
    'cómo (?:te llamas|se llama|estás?|están|te va|va|has estado|te ha ido|se (?:dice|escribe|pronuncia))|más o menos|cuántos años tienes'),
  fr: spaced(R`pourquoi|comment|ou|si|s['’]il|(?:plus|moins)${than}que|mieux|meilleur~|pire|différences?|compar~|devrai[st]|dois-je|faut-il|qu['’]est-ce que je (?:dois|fais|peux|mets|prends)|que faire|` +
    'conseil~|sugg~|recommand~|idées?|aide[- ]moi|expliqu~|calcul~|planifi~|combien de (?:jours|semaines|mois|ans|années|heures|minutes|temps)',
    'combien|quelle heure|quel jour|quand|moitié|double|triple|pour cent|fois|somm~|divis~|ensemble|total',
    'deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingts?|trente|quarante|cinquante|soixante|cents?|mille|millions?',
    R`comment (?:ça va|vas-tu|tu vas|allez-vous|va|tu t['’]appelles|t['’]appelles-tu|vous appelez-vous|dit-on|on dit|tu dis)|s['’]il (?:te|vous) pla[iî]t|plus ou moins`),
  de: spaced(R`warum|wieso|weshalb|wie(?! (?:viele?|spät|alt|groß|hoch|weit|lang|oft|schnell|schwer|tief)(?!\p{L}))|oder|wenn|falls|(?:\p{L}+er|mehr|weniger)(?:${than}| )als|besser~|lieber|schlechter|unterschied~|vergleich~|` +
    'soll(?:te|ten)? (?:ich|wir)|was (?:mache|tue|kann|würdest) (?:ich|du)|rat|ratschl~|tipps?|vorschl~|empf~|ideen?|hilf mir|lohnt~|erklär~|berechn~|planen?|wie viele (?:tage|wochen|monate|jahre|stunden|minuten)|wie lange',
    'wie (?:viele?|spät|alt|weit)|wann|welcher (?:tag|wochentag)|hälfte|doppelt~|dreifach~|prozent|mal|plus|minus|geteilt|übrig|zusammen|insgesamt',
    'zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|~zehn|~(?:zwanzig|dreißig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig|hundert|tausend)|million~',
    "wie (?:geht['’]?s|geht es|läuft|war|heißt du|heißen sie|ist dein name|bitte)|wie (?:sagt|schreibt|spricht) man"),
  it: spaced(R`perché|come|(?<!più )o|oppure|se|(?:più|meno)${than}che|meglio|peggio|miglior~|differenz~|confront~|dovrei|(?:cosa|che) devo|devo [^.!]*\?|cosa (?:faccio|posso|mi metto|porto|regalo)|` +
    'consigl~|sugger~|raccomand~|ide[ae]|aiutami|vale la pena|spieg~|calcol~|pianific~|quant[ie] (?:giorni|settimane|mesi|anni|ore|minuti)|quanto tempo',
    'quant[oaie]|che or[ae]|che giorno|quando|metà|doppio|triplo|per cento|volte|somm~|divis~|insieme|totale',
    'due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici|dici~|vent~|trent~|quarant~|cinquant~|sessant~|settant~|ottant~|novant~|~cento|mille|~mila|milion[ei]',
    'come (?:stai|sta|state|va|ti chiami|si chiama|ti senti|si (?:dice|scrive|pronuncia))|più o meno|quanti anni hai'),
  ja: joined('なぜ|なんで|どうして|どうやって|どうすれば|どうしたら|どのように|方法|やり方|作り方|仕組み|違い|違う|比べ|どちら|どっち|それとも|より|もし|たら|れば|なら|場合|べき|ほうがいい|方がいい|' +
    'おすすめ|お勧め|アドバイス|アイデア|提案|説明|計算|計画|手伝って|あと何|まで何',
    'いくつ|いくら|何人|何個|何分|何時|何日|何曜日|いつ|半分|倍|割|パーセント|かける|足す|引く|合計|全部で|残り|どのくらい|どれくらい', '[二三四五六七八九十百千万]+', 'さようなら|それなら'),
  zh: joined('为什么|为何|怎么(?!样|说|称呼|念|写)|怎样|如何|还是|如果|要是|假如|的话|比(?![赛如])|更|区别|不同|差别|该|应该|要不要|建议|推荐|主意|办法|方法|解释|计算|算一?下|计划|帮我|还有几|还剩|还差|多久|多长时间',
    '几|多少|多大|一半|倍|折|百分之|乘|加|减|除|一共|总共|平均|剩|以后|之后|年后|天后', '[二两三四五六七八九十百千万]+', '应该的'),
  ko: joined(R`왜|어떻게|어떡|방법|아니면|나아요|나을까|보다|차이|비교|(?<!(?:^|\s)라)면(?=[\s,])|만약|해야|할까|추천|조언|아이디어|제안|설명|계산|계획|도와|며칠|얼마나 걸`,
    '몇|얼마|언제|무슨 요일|절반|배|퍼센트|곱하기|더하기|빼기|나누기|모두|전부|평균|남은|남았',
    R`(?<!\p{L})(?:두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무|스물|서른|마흔|쉰|예순|일흔|여든|아흔)(?= \p{L})|[일이삼사오육칠팔구]?[십백천][일이삼사오육칠팔구십백천만]*`, '어떻게 (?:지내|되|불러)'),
}
