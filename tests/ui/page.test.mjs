// Dirige a página, com o motor de mentira, num Chromium sem janela. Sem o Playwright instalado, é pulado.
// FOTOS=<pasta> guarda também as fotos (celular e computador, claro e escuro).
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'

let chromium
try {
  ;({ chromium } = createRequire(import.meta.url)('playwright'))
} catch {}

const root = fileURLToPath(new URL('../..', import.meta.url))
const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 800 }

// Uma placa de vídeo de mentira, que conta cada byte reservado. room: quanto cabe; fail: a placa recusa abrir
function fakeCard([features, { room = 5e9, binding = 2 ** 31, fail = false }]) {
  if (!features) return Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined })
  window.GPUBufferUsage ??= { STORAGE: 128, COPY_DST: 8 }
  const card = (window.card = { used: 0, peak: 0, open: 0 })
  const requestDevice = async () => {
    if (fail) throw new Error('a placa recusou')
    const mine = new Set(), scopes = []
    let lose, open = true
    const lost = new Promise((ok) => (lose = ok))
    card.open++
    return {
      lost, limits: { maxBufferSize: 2 ** 28 },
      pushErrorScope: (filter) => scopes.push({ filter, error: null }),
      popErrorScope: async () => scopes.pop()?.error ?? null,
      createBuffer({ size }) {
        const buffer = { destroy: () => mine.delete(buffer) && (card.used -= size) }
        if (card.used + size > room) scopes.find(({ filter }) => filter === 'out-of-memory').error = { message: 'não cabe' }
        else {
          mine.add(buffer)
          card.used += size
          card.peak = Math.max(card.peak, card.used)
        }
        return buffer
      },
      createCommandEncoder: () => ({ clearBuffer() {}, finish: () => ({}) }),
      queue: { submit() {}, onSubmittedWorkDone: async () => {} },
      destroy() {
        for (const buffer of [...mine]) buffer.destroy()
        if (open) card.open-- // destruir de novo é permitido, e não faz nada
        open = false
        lose({ reason: 'destroyed' })
      },
    }
  }
  const requestAdapter = async () => ({
    features: new Set(features), limits: { maxStorageBufferBindingSize: binding }, requestDevice,
    info: { vendor: 'acme', architecture: 'turbo-9', description: '' },
  })
  Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter } })
}

describe.skipIf(!chromium)('a tela', { timeout: 60_000 }, () => {
  let server, browser, context
  const noise = []

  beforeAll(async () => {
    server = await createServer({
      root, configFile: `${root}/vite.config.ts`, logLevel: 'error', cacheDir: 'node_modules/.vite-tela',
      server: { host: 'localhost', port: 0 }, optimizeDeps: { entries: ['tests/ui/index.html'] },
    })
    await server.listen()
    browser = await chromium.launch()
  }, 60_000)
  afterAll(async () => {
    await browser?.close()
    await server?.close()
  })
  afterEach(async () => {
    await context?.close()
    expect(noise.splice(0), 'o console tem de ficar limpo').toEqual([])
  })

  async function open(query = '', { gpu = ['shader-f16'], card = {}, storage = {}, ...options } = {}) {
    context = await browser.newContext({ viewport: PHONE, locale: 'pt-BR', ...options })
    await context.addInitScript(fakeCard, [gpu, card])
    await context.addInitScript((saved) => {
      if (!localStorage.length) for (const [key, text] of Object.entries(saved)) localStorage.setItem(key, text)
    }, storage)
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && noise.push(m.text()))
    page.on('pageerror', (e) => noise.push(String(e)))
    await page.goto(`${server.resolvedUrls.local[0]}tests/ui/index.html?${query}&ritmo=30`)
    const button = (name) => page.getByRole('button', { name, exact: true })
    return {
      page, button,
      state: (text) => page.locator('.state').getByText(text, { exact: true }).waitFor(),
      see: (text) => page.getByText(text).first().waitFor(),
      view: (name) => page.getByRole('link', { name, exact: true }).click(),
      // diagnóstico: a resposta, a linha de uma verificação e o que a placa ainda guarda
      answer: (text) => page.locator('.answer').getByText(text, { exact: true }).waitFor(),
      check: (name) => page.locator('.checks li', { hasText: name }).innerText(),
      card: () => page.evaluate(() => window.card),
      lines: () => page.locator('[role=log] .line p').allInnerTexts(),
      person: (text) => page.evaluate((words) => window.stage.person(words), text),
      runtimes: () => page.evaluate(() => window.stage.runtimes),
      async begin() {
        await button('Baixar o modelo e começar').click()
        await page.locator('.state').getByText(/Pode/).waitFor()
      },
      async settings() {
        if (!(await page.locator('.settings').getAttribute('open').then((x) => x !== null))) await page.getByText('Ajustes').click()
      },
    }
  }

  test('começa, conversa, interrompe, escreve, encerra e começa de novo', async () => {
    const { page, button, state, see, lines, person, begin, runtimes } = await open()
    await state('Parada')
    await see('A primeira vez baixa cerca de 2,4 GB. Depois, os arquivos vêm do cache.')
    expect(await page.getByLabel('Mensagem escrita').isDisabled()).toBe(true)
    const loading = begin()
    await state('Carregando o modelo')
    await see(/Lendo decoder_q4f16: 0,\d\d de 2,44 GB/)
    expect(await page.getByRole('progressbar').isVisible()).toBe(true)
    await loading
    await state('Pode falar')
    await see('Modelo pronto. Pesos em 4 bits, cache KV em 16 bits.')
    const [{ session }] = await runtimes()
    expect(session).toMatchObject({ voice: 'female', instructions: expect.stringContaining('Você é a Alba') })

    // por voz: aparece enquanto é dito, e o pensamento fica dobrado
    const talk = person('Oi, Alba, que horas são agora?')
    await state('Ouvindo você')
    await see('Oi, Alba,…')
    await talk
    await state('Pensando')
    await state('Falando')
    expect(await page.getByText('Com isso, ela quer saber as horas.').isVisible()).toBe(false)
    await page.getByText('Pensou por 1,2 s').click()
    expect(await page.getByText('Com isso, ela quer saber as horas.').isVisible()).toBe(true)
    await state('Pode falar')
    // o texto do modelo nunca vira HTML
    expect(await lines()).toEqual(['Oi, Alba, que horas são agora?', 'Agora são nove e meia da noite. <b>Boa noite!</b>'])
    await see('Resposta 0,84 s depois de você parar. Gerar 1 s de voz leva 0,62 s.')

    // três jeitos de interromper: botão, texto e voz
    expect(await button('Interromper').getAttribute('aria-disabled')).toBe('true')
    await person('E amanhã?')
    await state('Falando')
    await button('Interromper').click()
    await state('Pode falar')
    await person('Conte uma história.')
    await state('Falando')
    await page.getByLabel('Mensagem escrita').fill('Pare, por favor')
    await page.keyboard.press('Enter')
    await state('Falando')
    const cut = person('Espere um pouco, Alba.')
    await state('Falando, e ouvindo você')
    await cut
    await state('Falando')
    await state('Pode falar')
    const log = await lines()
    expect(log.map((line) => (line.endsWith('(interrompida)') ? 'cortada' : line))).toEqual([
      ...log.slice(0, 2), 'E amanhã?', 'cortada', 'Conte uma história.', 'cortada', 'Pare, por favor', 'cortada',
      'Espere um pouco, Alba.', log[1],
    ])

    await button('Encerrar').click()
    await state('Parada')
    expect(await lines()).toHaveLength(10)
    expect(await button('Começar').evaluate((el) => el === document.activeElement)).toBe(true)
    await button('Começar').click()
    await state('Pode falar')
    expect(await lines()).toEqual([])
    expect(await runtimes()).toHaveLength(1)
  })

  test('encerrar no meio da fala guarda o que ela já disse', async () => {
    const { button, state, lines, person, begin } = await open()
    await begin()
    await person('Conte uma história.')
    await state('Falando')
    await button('Encerrar').click()
    await state('Parada')
    expect(await lines()).toEqual(['Conte uma história.', expect.stringMatching(/^Agora.*\(interrompida\)$/)])
  })

  test('pensa enquanto a pessoa fala', async () => {
    const { page, state, person, begin } = await open()
    await begin()
    const saying = person('Então, eu queria saber uma coisa meio comprida, que é a seguinte: amanhã, se chover, o que eu faço?')
    await page.evaluate(() => window.stage.ponder(true))
    await state('Ouvindo você, e pensando')
    await page.evaluate(() => window.stage.ponder(false))
    await state('Ouvindo você')
    await saying
    await state('Falando')
  })

  test('ajustes: o que vale na hora, o que encerra a conversa e o que fica guardado', async () => {
    const { page, button, state, see, lines, person, begin, runtimes, settings } = await open()
    await begin()
    await settings()
    await page.getByLabel('Voz', { exact: true }).selectOption('male')
    const ahead = page.getByLabel(/Pensar enquanto eu falo/)
    expect(await ahead.isChecked()).toBe(true)
    await ahead.uncheck()
    expect((await runtimes())[0].settings.thinkAhead).toBe(false)
    await page.getByLabel(/Pensar antes/).selectOption('0')
    expect(await ahead.isDisabled()).toBe(true) // sem pensar, não há o que adiantar
    await page.getByLabel(/Estou de fones/).check()
    await page.getByLabel(/Dizer “aham”/).check()
    let [first] = await runtimes()
    expect(first.settings).toMatchObject({ voice: 'male', think: 0, headphones: true, backchannel: true })
    expect(first.session.voice).toBe('male')

    // idioma, no meio da conversa
    await person('Que horas são?')
    await state('Falando')
    const lang = page.getByLabel('Idioma da conversa')
    await see('Trocar o idioma encerra a conversa atual.')
    await lang.selectOption('en')
    await state('Parada')
    await see('A conversa foi encerrada. A próxima será em English.')
    ;[first] = await runtimes()
    expect(first).toMatchObject({ open: false, disposed: false }) // o modelo continua carregado
    expect(await lines()).toEqual(['Que horas são?'])
    const who = page.getByLabel(/Quem é a assistente/)
    expect(await who.inputValue()).toContain('You are Alba')
    await who.fill('You are Alba, a pirate.')
    await lang.selectOption('pt')
    expect(await who.inputValue()).toContain('Você é a Alba')
    await lang.selectOption('en')
    expect(await who.inputValue()).toBe('You are Alba, a pirate.')
    await button('Começar').click()
    await state('Pode falar')
    ;[first] = await runtimes()
    expect(first).toMatchObject({ open: true, settings: { lang: 'en', voice: 'male', think: 0 } })
    expect(first.session).toMatchObject({ voice: 'male', instructions: 'You are Alba, a pirate.' })

    // bits, no meio da conversa
    await page.getByLabel('Bits dos pesos do modelo').selectOption('8')
    await state('Parada')
    await button('Baixar o modelo e começar').waitFor()
    await see('A primeira vez baixa cerca de 3,1 GB. Depois, os arquivos vêm do cache.')
    await see('Variantes grandes podem não caber na memória do navegador.')
    await see('A conversa foi encerrada, e o modelo anterior, descartado.')
    ;[first] = await runtimes()
    expect(first).toMatchObject({ open: false, disposed: true })
    await begin()
    expect((await runtimes())[1]).toMatchObject({ open: true, settings: { lang: 'en', weights: 8 } })

    await page.reload()
    await settings()
    expect(await lang.inputValue()).toBe('en')
    expect(await page.getByLabel('Bits dos pesos do modelo').inputValue()).toBe('8')
    // no formato da página original
    expect(await page.evaluate(() => [localStorage['alba-lang'], localStorage['alba-bits']])).toEqual(['en', '["8","auto"]'])
    await begin()
    expect(await runtimes()).toMatchObject([{ settings: { lang: 'en', weights: 8, cache: 'auto' } }])
  })

  test('sem microfone, segue por escrito', async () => {
    const { page, button, state, see, begin, lines } = await open('microfone=nao')
    await begin()
    await state('Pode escrever')
    await see('Nenhum microfone encontrado.')
    await page.getByLabel('Mensagem escrita').fill('Que horas são?')
    await button('Enviar').click()
    await see('Pensou por 1,2 s')
    await state('Pode escrever')
    expect(await lines()).toHaveLength(2)
  })

  test('falha ao carregar: mostra o motivo e tenta de novo do zero', async () => {
    const { button, state, see, begin, runtimes, page } = await open('falha=sim')
    await button('Baixar o modelo e começar').click()
    await see(/503 ao baixar https/)
    await state('Parada')
    await begin()
    expect(await page.getByText(/503 ao baixar/).count()).toBe(0)
    expect((await runtimes()).map((runtime) => runtime.disposed)).toEqual([true, false])
  })

  test('cancelar o carregamento para o download', async () => {
    const { button, state, see, begin, runtimes } = await open()
    await button('Baixar o modelo e começar').click()
    await see(/Lendo decoder/)
    await button('Cancelar').click()
    await state('Parada')
    await begin()
    expect((await runtimes()).map((runtime) => runtime.disposed)).toEqual([true, false])
  })

  test('sem WebGPU, avisa antes de qualquer toque', async () => {
    const { button, see } = await open('', { gpu: null })
    await see('Este navegador não oferece WebGPU')
    expect(await button('Baixar o modelo e começar').isDisabled()).toBe(true)
  })

  test('sem shader-f16, só o que a placa aguenta', async () => {
    const { page, see, settings, begin, runtimes } = await open('', { gpu: [], storage: { 'alba-bits': '["16","16"]' } })
    await settings()
    await see('Esta placa não tem shader-f16')
    expect(await page.getByLabel('Bits dos pesos do modelo').inputValue()).toBe('4')
    expect(await page.getByLabel('Bits do cache KV').inputValue()).toBe('auto')
    expect(await page.locator('option:disabled').allTextContents()).toEqual([
      '16 bits: sem quantização, muito grande', '16 bits: metade da memória',
    ])
    await begin()
    expect(await runtimes()).toMatchObject([{ settings: { weights: 4, cache: 'auto' } }])
  })

  test('em "Laços" a conversa continua, com aviso', async () => {
    const { page, state, see, begin, person, lines, runtimes } = await open()
    await begin()
    await page.getByRole('link', { name: 'Laços' }).click()
    await see('A conversa continua, com o microfone aberto.')
    await person('Você ainda me ouve?')
    await page.locator('.running').getByText('Falando', { exact: true }).waitFor()
    await page.goBack()
    await state('Pode falar')
    expect(await lines()).toHaveLength(2)
    expect((await runtimes())[0].open).toBe(true)
    await page.getByRole('link', { name: 'Laços' }).click()
    await page.locator('.running').getByRole('button', { name: 'Encerrar' }).click()
    await page.locator('.running').waitFor({ state: 'detached' })
    expect((await runtimes())[0].open).toBe(false)
  })

  test('"Laços" fica montada depois de aberta', async () => {
    const { page, see, view } = await open()
    await view('Laços')
    await see('1 bit + LoRA, em laço')
    await page.getByLabel('Tamanho do LoRA (r)').selectOption('16')
    await view('Conversa')
    await page.locator('.state').waitFor()
    await view('Laços')
    expect(await page.getByLabel('Tamanho do LoRA (r)').inputValue()).toBe('16')
  })

  describe('diagnóstico', () => {
    const memory = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('alba-mem')))

    test('testa a memória, responde, lembra e copia', async () => {
      const { page, button, see, view, answer, check, card } = await open()
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await view('Diagnóstico')
      await answer('Falta testar a memória.')
      expect(await check('Placa de vídeo no navegador')).toMatch(/Tem\s+Placa: acme turbo-9\./)
      expect(await check('Maior bloco')).toContain('2048 MB de uma vez, e o modelo precisa de 263 MB')
      expect(await check('shader-f16')).toContain('versão de 2,4 GB')
      await button('Testar memória').click()
      await answer('Testando a memória…')
      await see(/[1-3],\d GB reservados até agora/)
      await answer('Provavelmente sim.')
      expect(await check('Memória de vídeo')).toContain('O teste reservou 4,0 GB e chegou ao fim sem faltar. O modelo menor ocupa 2,4 GB.')
      expect(await card()).toEqual({ used: 0, peak: 4e9, open: 0 })
      expect(await memory(page)).toEqual({ mb: 4e9 / 2 ** 20, done: true })
      await page.reload()
      await answer('Provavelmente sim.')
      await button('Copiar resultado').click()
      await button('Copiado').waitFor()
      const text = await page.evaluate(() => navigator.clipboard.readText())
      expect(text.split('\n')).toHaveLength(9)
      expect(text).toMatch(/^Este aparelho roda a Alba\? Provavelmente sim\./)
      expect(text).toContain('Navegador: Mozilla/5.0')
    })

    test('no limite, pouca, e os números da página original', async () => {
      const results = []
      for (const [mb, done] of [[2560, true], [1024, true], [3584, true], [1024, false]]) {
        const { answer, page } = await open('', { storage: { 'alba-mem': JSON.stringify({ mb, done }) } })
        await page.goto(`${page.url()}#diagnostico`)
        await answer(/./)
        results.push(await page.locator('.answer').innerText())
        await context.close()
      }
      expect(results).toEqual(['No limite.', 'Provavelmente não.', 'Provavelmente sim.', 'Talvez não.'])
      const { button, answer, card, view, see } = await open('', { card: { room: 2.6e9 }, storage: { 'alba-bits': '["8","auto"]' } })
      await view('Diagnóstico')
      await button('Testar memória').click()
      await answer('No limite.')
      await see('Nos ajustes está a versão de 8 bits, de 3,1 GB: não cabe.')
      expect(await card()).toEqual({ used: 0, peak: 2.5e9, open: 0 })
    })

    test('a aba morre no meio, a pessoa sai no meio, a placa falha', async () => {
      const { page, button, see, view, answer, card } = await open('', { storage: { 'alba-mem': '{"mb":4096,"done":true}' } })
      await view('Diagnóstico')
      await button('Testar memória').click()
      await see(/1,\d GB reservados/)
      expect((await card()).used).toBeGreaterThan(1e9)
      await view('Conversa')
      await page.waitForFunction(() => window.card.used === 0 && window.card.open === 0)
      await expect.poll(() => memory(page)).toEqual({ mb: 4096, done: true }) // quem saiu foi a pessoa: vale o teste anterior
      await view('Diagnóstico')
      await button('Testar memória').click()
      await see(/1,\d GB reservados/)
      await button('Parar o teste').click()
      await answer('Provavelmente sim.')
      expect(await card()).toMatchObject({ used: 0, open: 0 })
      await button('Testar memória').click()
      await see(/1,\d GB reservados/)
      await page.reload()
      await answer('Talvez não.')
      await see(/O último teste parou em 1,\d GB: a aba fechou ou recarregou aí/)
      await context.close()

      const broken = await open('', { card: { fail: true } })
      await broken.view('Diagnóstico')
      await broken.button('Testar memória').click()
      await broken.see('O teste falhou: a placa recusou.')
      await broken.answer('Falta testar a memória.')
      expect(await memory(broken.page)).toBe(null)
    })

    test('não disputa a placa com a conversa', async () => {
      const { page, button, see, view, answer, begin, runtimes, card } = await open('ritmo=60')
      await button('Baixar o modelo e começar').click()
      await view('Diagnóstico')
      await see('O modelo está sendo carregado na placa de vídeo. O teste disputaria a memória')
      expect(await button('Testar memória').isDisabled()).toBe(true)
      await see('A conversa está usando a placa de vídeo. O teste disputaria a memória')
      await answer('Sim.')
      expect(await button('Testar memória').isDisabled()).toBe(true)
      await page.locator('.running').getByRole('button', { name: 'Encerrar' }).click()
      expect((await runtimes())[0].disposed).toBe(false)
      await button('Descarregar o modelo e testar').click()
      await answer('Provavelmente sim.')
      expect((await runtimes())[0].disposed).toBe(true)
      expect((await card()).peak).toBe(4e9)
      await view('Conversa')
      await begin()
      expect(await runtimes()).toHaveLength(2)
    })

    test('o que impede de rodar, e o caminho a partir da conversa', async () => {
      const none = await open('', { gpu: null })
      await none.view('Ver o que este aparelho aguenta')
      await none.answer('Não neste navegador.')
      expect(await none.button('Testar memória').isDisabled()).toBe(true)
      await context.close()

      const weak = await open('', { gpu: [], card: { binding: 2 ** 27 } })
      await weak.view('Diagnóstico')
      await weak.answer('Não.')
      expect(await weak.check('Maior bloco')).toContain('A placa aceita 128 MB de uma vez, e o modelo precisa de 263 MB. Não há ajuste')
      expect(await weak.check('shader-f16')).toMatch(/Falta, mas roda[^]*cache de 32 bits, de 2,7 GB/)
      await context.close()

      const full = await open('falha=std::bad_alloc')
      await full.button('Baixar o modelo e começar').click()
      await full.see('std::bad_alloc')
      await full.view('Ver o que este aparelho aguenta')
      await full.answer('Falta testar a memória.')
    })
  })

  test.skipIf(!process.env.FOTOS)('fotos', async () => {
    for (const [name, viewport] of Object.entries({ celular: PHONE, computador: DESKTOP }))
      for (const colorScheme of ['light', 'dark']) {
        const { page, state, begin, person, button } = await open('longo=sim&ritmo=70', { viewport, colorScheme, deviceScaleFactor: 2 })
        const shoot = (step) => page.screenshot({ path: `${process.env.FOTOS}/${name}-${colorScheme}-${step}.png` })
        await shoot('1-parada')
        const loading = begin()
        await page.getByText(/(Lendo|Preparando) (audio|depth|codec)/).waitFor()
        await shoot('2-carregando')
        await loading
        await person('Oi, Alba! Me passa uma receita de bolo de cenoura que dê certo num forno pequeno, sem batedeira?')
        await state('Falando')
        await state('Pode falar')
        await person('E a cobertura?')
        await state('Falando')
        await page.waitForTimeout(500)
        await button('Interromper').click()
        const last = person('Só de chocolate mesmo, bem simples, daquelas que endurecem quando esfriam em cima do bolo')
        await page.waitForTimeout(450)
        await shoot('3-conversa')
        await last
        await page.getByRole('link', { name: 'Laços' }).click()
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.waitForTimeout(300)
        await shoot('4-lacos')
        await page.goBack()
        await page.waitForTimeout(900)
        await shoot('5-menos-movimento')
        await context.close()
        for (const [step, gpu, card, storage] of [
          ['6-diagnostico', ['shader-f16'], {}, { 'alba-mem': '{"mb":3814.697265625,"done":true}' }],
          ['7-diagnostico-ruim', [], { binding: 2 ** 31 }, { 'alba-mem': '{"mb":1907.3486328125,"done":false}', 'alba-bits': '["8","auto"]' }],
        ]) {
          const { page, view, answer } = await open('', { viewport, colorScheme, deviceScaleFactor: 2, gpu, card, storage })
          await view('Diagnóstico')
          await answer(/Provavelmente|Talvez/)
          await page.waitForTimeout(200)
          await page.screenshot({ path: `${process.env.FOTOS}/${name}-${colorScheme}-${step}.png`, fullPage: true })
          await context.close()
        }
      }
  }, 240_000)
})
