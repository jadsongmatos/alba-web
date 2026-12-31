// O adaptador dirigido pelo RealtimeClient de verdade, o mesmo que fica por baixo do useRealtimeChat
import { RealtimeClient } from '@tanstack/ai-client'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createAlba, LANGS, variantInfo } from '../../src/alba'
import { fakeBrowser } from './browser.mjs'

const SETTINGS = { lang: 'pt', voice: 'female', weights: 4, cache: 'auto', think: 150, thinkAhead: false, headphones: true, backchannel: false }
const said = m => m.parts.map(p => p.transcript ?? p.content).join('')
const settle = () => new Promise(r => setTimeout(r, 5))
let b, alba, events, client, log

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  b = fakeBrowser()
  alba = createAlba(SETTINGS)
  events = []
  log = []
  alba.on(e => events.push(e))
  client = make()
})
afterEach(() => { client.destroy(); alba.dispose(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const make = options => new RealtimeClient({
  adapter: alba.adapter, getToken: alba.getToken, instructions: 'Você é um teste.', voice: 'female',
  onError: e => log.push(['erro', e.message]), onInterrupted: () => log.push(['interrompida']), onModeChange: m => log.push(['modo', m]), onDisconnect: () => log.push(['fim']), ...options,
})
async function start(c = client) {
  const done = c.connect()
  await settle()
  if (!b.brain.loaded) b.load()
  b.brain.loaded = true
  await done
  await settle()
}
/** A pessoa fala, para, e a resposta chega, pronta para tocar */
function speak(heard = 'Que horas são?', lines = ['São três horas.']) {
  b.frames(10, .9)
  b.frames(4, 0)
  b.turn(.9)
  const { id } = b.brain.asked('reply').at(-1)
  b.brain.say({ t: 'heard', id, text: heard }, { t: 'thought', id, text: 'Com isso, ela quer saber as horas.', ms: 900 })
  lines.forEach((text, i) => b.brain.say({ t: 'line', id, i, text }, { t: 'pcm', id, i, pcm: new Float32Array(24000) }, { t: 'spoke', id, i, rtf: .5 }))
  return id
}

test('o primeiro bloco de voz basta só quando a placa gera o resto antes de ele acabar', async () => {
  await start()
  const first = rtf => { // a placa acabou de se mostrar rápida ou lenta; na resposta seguinte, chega só o primeiro bloco
    const before = speak()
    b.brain.say({ t: 'spoke', id: before, i: 0, rtf }, { t: 'end', id: before })
    b.played(24000)
    b.frames(10, .9)
    b.frames(14, 0)
    b.turn(.9)
    const { id } = b.brain.asked('reply').at(-1)
    b.brain.say({ t: 'heard', id, text: 'E agora?' }, { t: 'line', id, i: 0, text: 'Agora são três e cinco.' }, { t: 'pcm', id, i: 0, pcm: new Float32Array(5280) })
    return client.mode
  }
  expect(first(.4)).toBe('speaking')
  await client.disconnect()
  await start()
  expect(first(.6)).toBe('thinking')
})

test('criar o motor não liga nada, e o token não faz o cliente renovar em laço', async () => {
  expect([b.workers.length, b.contexts.length, b.asked]).toEqual([0, 0, 0])
  const { expiresAt } = await alba.getToken()
  expect(expiresAt - Date.now()).toBeGreaterThan(60_000 * 10)
  expect(expiresAt - Date.now()).toBeLessThan(2 ** 31)
  expect(LANGS.pt).toEqual({ label: 'Português', locale: 'pt-BR', instructions: expect.stringContaining('Você é a Alba') })
  expect(variantInfo(4, 'auto', true)).toEqual({ gigabytes: 2.438383624, kilobytesPerToken: 22, cacheBits: 16 })
  expect(variantInfo(4, 'auto', false)).toMatchObject({ kilobytesPerToken: 45, cacheBits: 32 })
})

test('a primeira conexão pede o microfone e carrega; a segunda só reaproveita', async () => {
  const done = client.connect()
  await settle()
  expect([client.status, b.asked, b.workers.length]).toEqual(['connecting', 1, 2])
  expect(b.brain.sent[0]).toEqual({ t: 'load', lang: 'pt', voice: 'female', wbits: 4, kbits: 'auto', subgroups: false, page: 'https://site/alba-web/',
    base: 'https://huggingface.co/LiquidAI/LFM3-Audio-2B-ONNX/resolve/ac6eed2a1d6b16c785bfc1edc06b623164a22477/' })
  b.brain.say({ t: 'note', m: 'Lendo o vocabulário' }, { t: 'load', got: 5, total: 10, file: 'decoder_q4f16' })
  b.load()
  await done
  expect(events).toEqual([{ type: 'step', text: 'Lendo o vocabulário…' }, { type: 'download', got: 5, total: 10, file: 'decoder_q4f16' }, { type: 'loaded', weights: 4, cache: 16 }])
  expect([client.status, client.mode]).toEqual(['connected', 'listening'])
  await settle()
  expect(client.mode).toBe('idle') // pode falar
  expect(b.contexts.map(c => [c.sampleRate, /audio\.worklet/.test(c.module)])).toEqual([[16000, true], [24000, true]])

  await client.disconnect()
  expect([client.status, b.tracks[0].stopped, b.contexts.map(c => c.state).join()]).toEqual(['idle', true, 'closed,closed'])
  await start()
  expect([client.status, b.workers.length, b.asked, b.contexts.length]).toEqual(['connected', 2, 2, 4])
  expect(b.ear.asked('mic')).toHaveLength(2)
  expect(events).toHaveLength(3)
})

test('conversa por voz: ouvir, pensar, falar, terminar', async () => {
  await start()
  expect(client.pendingUserTranscript).toBe(null)
  b.frames(10, .9)
  expect([client.mode, client.pendingUserTranscript]).toEqual(['listening', ''])
  b.frames(4, 0)
  expect([client.mode, client.pendingUserTranscript]).toEqual(['idle', null])
  b.turn(.2) // talvez tenha terminado: adianta a resposta, sem se comprometer
  expect(client.mode).toBe('thinking')
  const first = b.brain.asked('reply')[0]
  expect(first).toMatchObject({ system: expect.stringMatching(/^Você é um teste\. Agora são \d\d:\d\d de .+\.$/), lang: 'pt', voice: 'female', think: 150, history: [] })
  b.brain.say({ t: 'heard', id: first.id, text: 'Que horas' })
  b.frames(10, .9) // continuou: a resposta adiantada morre, e o que já se entendeu aparece
  expect([client.mode, client.pendingUserTranscript, b.brain.asked('cancel').length]).toEqual(['listening', 'Que horas', 1])
  b.frames(4, 0)
  const id = speak()
  expect(client.messages).toEqual([]) // ainda dentro do tempo em que ela pode continuar
  expect(events.at(-1).type).toBe('loaded')
  b.frames(12, 0)
  expect(client.messages.map(m => [m.role, said(m)])).toEqual([['user', 'Que horas são?']])
  expect([client.mode, client.pendingAssistantTranscript]).toEqual(['speaking', 'São três horas.'])
  expect(events.slice(-2)).toEqual([{ type: 'thought', text: 'Com isso, ela quer saber as horas.', ms: 900 }, { type: 'timing', lag: expect.closeTo(.32, 1), rtf: .5 }])
  b.brain.say({ t: 'line', id, i: 1, text: 'E você?' }, { t: 'pcm', id, i: 1, pcm: new Float32Array(12000) }, { t: 'spoke', id, i: 1, rtf: .6 }, { t: 'end', id })
  expect(client.pendingAssistantTranscript).toBe('São três horas. E você?')
  b.played(24000)
  expect(client.mode).toBe('speaking')
  b.played(36000)
  expect([client.mode, client.pendingAssistantTranscript, client.messages.length]).toEqual(['idle', null, 2])
  expect(client.messages[1]).toMatchObject({ id: `alba-${id}`, role: 'assistant', interrupted: false, durationMs: 1500, parts: [{ type: 'audio', transcript: 'São três horas. E você?' }] })
  // o pensamento nunca vai para a voz nem para a memória; a conversa vai
  speak('Obrigado.', ['De nada.'])
  expect(b.brain.asked('reply').at(-1).history).toEqual([{ role: 'user', text: 'Que horas são?' }, { role: 'assistant', text: 'São três horas. E você?' }])
  expect(log.filter(([k]) => k === 'erro')).toEqual([])
})

test('interromper falando: a Alba para, e fica só o que deu tempo de ouvir', async () => {
  await start()
  speak('Conte uma história.', ['Era uma vez um rei que morava longe.'])
  b.frames(12, 0)
  b.played(12000)
  b.frames(2, .9)
  expect([client.mode, client.pendingUserTranscript]).toEqual(['speaking', '']) // falando, e ouvindo você
  b.frames(12, .9)
  expect(log.filter(([k]) => k === 'interrompida')).toHaveLength(1)
  expect(client.messages.at(-1)).toMatchObject({ role: 'assistant', interrupted: true, durationMs: 500 })
  expect(said(client.messages.at(-1))).toMatch(/^Era uma vez.*[^.]…$/)
  expect(said(client.messages.at(-1)).length).toBeLessThan(30)
  expect([client.mode, client.pendingUserTranscript, client.pendingAssistantTranscript]).toEqual(['listening', '', null])
  expect(b.out.sent.at(-1)).toEqual({ t: 'stop', s: .2 })
  b.frames(4, 0) // e o que ela disse por cima é a vez seguinte
  b.turn(.9)
  expect(b.brain.asked('reply').at(-1).history.map(m => m.role)).toEqual(['user', 'assistant'])
})

test('interromper pelo botão, falando ou ainda pensando', async () => {
  await start()
  speak()
  b.frames(12, 0)
  client.interrupt()
  await settle()
  expect([client.mode, client.messages.at(-1).interrupted, said(client.messages.at(-1))]).toEqual(['idle', true, '…'])
  client.sendText('Oi')
  expect(client.mode).toBe('thinking')
  client.interrupt()
  expect([client.mode, b.brain.sent.at(-1).t]).toEqual(['idle', 'cancel'])
  expect(client.messages.map(m => m.role)).toEqual(['user', 'assistant', 'user'])
})

test('sem microfone, conversa por escrito; depois de liberar, dá para ligá-lo sem recomeçar', async () => {
  b.microphone = 'NotAllowedError'
  await start()
  expect(events[0]).toEqual({ type: 'no-microphone', text: expect.stringMatching(/toque em Encerrar e Começar \[NotAllowedError\]\. Você pode conversar por escrito, e a Alba responde em voz\.$/) })
  expect([client.status, client.mode, client.error, b.asked]).toEqual(['connected', 'idle', null, 1])
  client.sendText('  Oi, Alba  ')
  const { id, text, pcm } = b.brain.asked('reply')[0]
  expect([text, pcm, client.mode]).toEqual(['Oi, Alba', undefined, 'thinking'])
  b.brain.say({ t: 'heard', id, text }, { t: 'line', id, i: 0, text: 'Olá!' }, { t: 'pcm', id, i: 0, pcm: new Float32Array(9000) })
  expect(client.mode).toBe('speaking')
  b.brain.say({ t: 'spoke', id, i: 0, rtf: .5 }, { t: 'end', id })
  b.played(9000)
  expect(client.messages.map(said)).toEqual(['  Oi, Alba  ', 'Olá!'])
  b.microphone = null
  client.startListening()
  await settle()
  expect([b.asked, b.ear.asked('mic').length, client.mode]).toEqual([2, 1, 'idle'])
  client.stopListening()
  expect(b.tracks[0].enabled).toBe(false)
  client.startListening()
  await settle()
  expect([b.tracks[0].enabled, b.asked]).toEqual([true, 2])
})

describe('desistir e falhar', () => {
  test('desconectar no meio do carregamento para tudo, e a próxima conexão recomeça', async () => {
    const done = client.connect().catch(e => e)
    await settle()
    const [ear, brain] = b.workers
    await client.disconnect()
    expect((await done).name).toBe('AbortError')
    expect([client.status, client.error, ear.dead, brain.dead, b.tracks[0].stopped]).toEqual(['idle', null, true, true, true])
    await start()
    expect([client.status, b.workers.length]).toEqual(['connected', 4])
  })
  test('desconectar enquanto o navegador pergunta do microfone fecha o que for liberado depois', async () => {
    let grant
    const track = { stop() { this.stopped = true } }
    navigator.mediaDevices.getUserMedia = () => new Promise(ok => { grant = () => ok({ getTracks: () => [track] }) })
    const done = client.connect().catch(e => e.name)
    await settle()
    await client.disconnect()
    expect(await done).toBe('AbortError')
    grant()
    await settle()
    expect([track.stopped, b.workers.length]).toEqual([true, 0])
  })
  test('desconectar com o som preso fecha o som e guarda os modelos', async () => {
    b.resume = () => new Promise(() => {})
    const done = client.connect().catch(e => e.name)
    await settle()
    b.load()
    await settle()
    await client.disconnect()
    expect([await done, b.contexts.map(c => c.state), b.brain.dead]).toEqual(['AbortError', ['closed', 'closed'], undefined])
  })
  test('uma falha ao carregar vira erro, solta tudo e deixa tentar de novo', async () => {
    const done = client.connect().catch(e => e.message)
    await settle()
    b.brain.say({ t: 'fail', m: '503 ao baixar os pesos' })
    expect(await done).toBe('[cérebro] 503 ao baixar os pesos')
    expect([client.status, client.error.message, b.ear.dead, b.tracks[0].stopped]).toEqual(['error', '[cérebro] 503 ao baixar os pesos', true, true])
    await start()
    expect(client.status).toBe('connected')
    vi.stubGlobal('navigator', { ...navigator, gpu: undefined })
    alba.dispose()
    await expect(client.connect()).rejects.toThrow('não oferece WebGPU')
  })
  test('um erro numa resposta avisa, e a conversa segue', async () => {
    await start()
    client.sendText('Oi')
    b.brain.say({ t: 'err', id: b.brain.asked('reply')[0].id, m: 'modelo: sem memória' })
    expect([client.error.message, client.status, client.mode]).toEqual(['modelo: sem memória', 'connected', 'idle'])
    b.brain.onerror({ message: 'boom' })
    expect(client.error.message).toBe('[cérebro] boom')
    speak()
    b.frames(12, 0)
    expect(client.mode).toBe('speaking')
  })
})

test('encerrar no meio de uma resposta: cancela, e o que chegar depois não reabre nada', async () => {
  await start()
  speak()
  b.frames(4, 0)
  b.ear.say({ t: 'frame', p: 0, rms: 0, pcm: new Float32Array(512) })
  const { k } = b.ear.asked('turn').at(-1), asked = b.brain.asked('reply').length
  await client.disconnect()
  expect(b.brain.sent.at(-1).t).toBe('cancel')
  b.ear.say({ t: 'turn', k, s: 1 })
  b.frames(40, .9)
  expect([client.status, client.mode, b.brain.asked('reply').length]).toEqual(['idle', 'idle', asked])
  await start()
  expect([client.messages, client.mode]).toEqual([[], 'idle'])
})

test('dispose no meio da conversa desconecta o cliente; dá para conectar de novo', async () => {
  await start()
  alba.dispose()
  expect([client.status, b.brain.dead, b.ear.dead, b.tracks[0].stopped, b.contexts[1].state]).toEqual(['idle', true, true, true, 'closed'])
  expect(log.filter(([k]) => k === 'fim')).toHaveLength(1)
  await start()
  expect([client.status, b.workers.length]).toEqual(['connected', 4])
})

test('montagem dupla do StrictMode: conecta, desmonta e conecta de novo sem esperar', async () => {
  const gone = client.connect().catch(e => e.name)
  client.destroy() // o que a limpeza do hook faz
  const done = client.connect()
  expect(await gone).toBe('AbortError')
  await settle()
  b.load()
  await done
  expect([client.status, b.workers.filter(w => !w.dead).length, b.tracks.filter(t => !t.stopped).length]).toEqual(['connected', 2, 1])
  const other = make(), taking = other.connect() // uma segunda tela toma a conversa
  await taking
  expect([client.status, other.status, b.tracks.filter(t => !t.stopped).length]).toEqual(['idle', 'connected', 1])
  await other.disconnect()
})

test('ajustes: o que vale já, o que vale na próxima conversa e o que recarrega', async () => {
  await start()
  client.updateSession({ instructions: 'Fale como um pirata.', voice: 'male' })
  alba.update({ think: 0, headphones: undefined, backchannel: true })
  expect(b.brain.sent.at(-1)).toEqual({ t: 'sounds', voice: 'male', lang: 'pt' })
  client.sendText('Oi')
  expect(b.brain.sent.at(-1)).toMatchObject({ t: 'reply', system: expect.stringMatching(/^Fale como um pirata\. Agora são/), voice: 'male', think: 0 })
  alba.update({ lang: 'en' })
  client.sendText('Oi')
  expect(b.brain.sent.at(-1)).toMatchObject({ t: 'reply', lang: 'pt' })
  await client.disconnect()
  client.updateSession({ instructions: LANGS.en.instructions })
  await start()
  client.sendText('Hi')
  expect(b.brain.sent.at(-1)).toMatchObject({ t: 'reply', lang: 'en', system: expect.stringMatching(/It is now .+\.$/), history: [] })
  expect(b.workers).toHaveLength(2) // o idioma não recarrega o modelo
  await client.disconnect()
  alba.update({ weights: 8 })
  await start()
  expect([b.workers.length, b.workers[0].dead, b.brain.sent[0].wbits]).toEqual([4, true, 8])
})

test('pesos de 1 bit: o cérebro recebe as bases e o endereço da página; trocar as bases recarrega, e a conversão aparece como evento', async () => {
  vi.stubGlobal('document', { baseURI: 'https://site/alba-web/#conversa' })
  alba.update({ weights: 1 })
  await start()
  expect(b.brain.sent[0]).toMatchObject({ t: 'load', wbits: 1, kbits: 'auto', bases: 3, page: 'https://site/alba-web/#conversa' })
  expect(events.at(-1)).toEqual({ type: 'loaded', weights: 1, cache: 16, bases: 3 })
  await client.disconnect()
  alba.update({ bases: 2 })
  const done = client.connect()
  await settle()
  expect([b.workers.length, b.workers[1].dead, b.brain.sent[0].bases]).toEqual([4, true, 2])
  const step = { index: 12, count: 142, id: '3.mlp.gate_proj', got: 5, size: 5, pass: 2, error: .15, share: .1 }
  b.brain.say({ t: 'load', got: 1, total: 10, file: 'x', ready: { done: 7, count: 142 } }, { t: 'convert', ...step }, { t: 'load', got: 5, total: 10, file: 'x', share: .8 })
  expect(events.slice(-3)).toEqual([{ type: 'download', got: 1, total: 10, file: 'x', ready: { done: 7, count: 142 } }, { type: 'convert', ...step }, { type: 'download', got: 5, total: 10, file: 'x', share: .8 }])
  b.load()
  await done
  await client.disconnect()
  await start()
  expect(b.workers).toHaveLength(4) // com as mesmas bases, nada recarrega
})

test('imagens, ferramentas e vozes que o modelo não tem viram um evento de erro, sem derrubar a conversa', async () => {
  client = make({ tools: [{ name: 'tempo', description: 'x', __toolSide: 'client' }] })
  await start()
  client.sendImage('AAAA', 'image/png')
  client.updateSession({ voice: 'alloy' })
  expect(log.filter(([k]) => k === 'erro').map(([, m]) => m)).toEqual(['Este modelo não aceita ferramentas.', 'Este modelo não aceita imagens.',
    'Este modelo não aceita a voz "alloy": há "female" e "male".'])
  expect(client.status).toBe('connected')
})

test('volumes, ondas e som bruto de verdade', async () => {
  const chunks = [], connection = await (async () => { const c = alba.adapter.connect(await alba.getToken()); await settle(); b.load(); return c })()
  connection.on('audio_chunk', c => chunks.push(c))
  const v = connection.getAudioVisualization()
  expect(v.outputLevel).toBeCloseTo(.4)
  expect(v.inputLevel).toBeCloseTo(.2 * .35) // ruído, sem voz
  b.frames(3, .9)
  expect(v.inputLevel).toBeCloseTo(.2)
  expect([v.getInputTimeDomainData()[0], v.getOutputTimeDomainData()[0], v.getInputFrequencyData().length, v.inputSampleRate, v.outputSampleRate]).toEqual([134, 140, 512, 16000, 24000])
  connection.sendText('Oi')
  const { id } = b.brain.asked('reply')[0]
  b.brain.say({ t: 'heard', id, text: 'Oi' }, { t: 'line', id, i: 0, text: 'Olá!' }, { t: 'pcm', id, i: 0, pcm: new Float32Array(9000).fill(.5) })
  expect([chunks.length, chunks[0].sampleRate, new Float32Array(chunks[0].data)[0]]).toEqual([1, 24000, .5])
  await connection.disconnect()
  expect([v.inputLevel, v.outputLevel, v.getInputTimeDomainData()[0], v.getOutputFrequencyData()[0]]).toEqual([0, 0, 128, 0])
})
