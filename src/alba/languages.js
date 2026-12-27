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
