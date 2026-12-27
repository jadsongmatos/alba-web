// A conexão local dirigida pelo mesmo cliente que o useGeneration usa, com placa, download e contas de mentira.
import { GenerationClient } from '@tanstack/ai-react'
import { beforeEach, expect, test, vi } from 'vitest'
import { loopConnection, PASS, type LoopInput, type LoopResult } from '../../src/loops/connection'
import { fromFloat16, PARTS, sizeAfter } from '../../src/loops/parts'
import { quantiza, reconstroi, type Quantized } from '../../src/loops/quantize'

vi.mock('../../src/loops/quantize', async (original) => ({ ...(await original<object>()), quantiza: vi.fn() }))

const gpu: string[] = []
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Uma conversão que baixa o erro a cada passe e leva um tempo, como a de verdade */
function convertsIn(passes: number, ms = 1) {
  vi.mocked(quantiza).mockImplementation(async (_device, _W, _K, _N, options) => {
    for (let pass = 1; pass <= passes; pass++) {
      await wait(ms)
      options?.aoPassar?.(pass, 20, 0.5 + 0.1 / pass, ms)
    }
    return {} as Quantized
  })
}

function run(input: Partial<LoopInput> = {}) {
  const events: string[] = []
  const progress: number[] = []
  const client = new GenerationClient<LoopInput, LoopResult>({
    threadId: 'teste',
    connection: loopConnection,
    onChunk: (chunk) => events.push(chunk.type === 'CUSTOM' ? chunk.name : chunk.type),
    onProgress: (percent) => progress.push(percent),
  })
  return { client, events, progress, over: client.generate({ parts: ['v'], M: 1, r: 16, G: 128, ...input }) }
}

beforeEach(() => {
  gpu.length = 0
  const requestDevice = async () => {
    gpu.push('abriu')
    return { lost: new Promise(() => {}), destroy: () => gpu.push('soltou') }
  }
  vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ info: { vendor: 'teste' }, requestDevice }) } })
  vi.stubGlobal('fetch', vi.fn(async (_url: string, { headers }: { headers: { Range: string } }) => {
    const [from, to] = headers.Range.match(/\d+/g)!.map(Number)
    return new Response(new Uint8Array(to - from + 1), { status: 206 })
  }))
})

test('manda início, progresso, um resultado e fim, com um laço por parte', async () => {
  convertsIn(3)
  const { client, events, progress, over } = run({ parts: ['v', 'q'] })
  await over
  expect(events[0]).toBe('RUN_STARTED')
  expect(events.slice(-2)).toEqual(['generation:result', 'RUN_FINISHED'])
  expect(events.filter((name) => name === 'generation:result')).toHaveLength(1)
  expect(events.filter((name) => name === PASS)).toHaveLength(2 * (3 + 1)) // um por passe e um no fim de cada laço
  expect(progress).toEqual([...progress].sort((a, b) => a - b))
  expect(client.getStatus()).toBe('success')
  expect(client.getResult()).toMatchObject({ gpu: 'teste', rows: [{ id: 'v', done: true }, { id: 'q', done: true }] })
  expect(client.getResult()!.rows[0].errors).toEqual([0.6, 0.55, 0.5 + 0.1 / 3])
  expect(gpu).toEqual(['abriu', 'soltou'])
})

test('parar no meio solta a placa, e a próxima conversão espera por isso', async () => {
  convertsIn(20, 20)
  const first = run()
  await vi.waitFor(() => expect(first.events).toContain(PASS))
  first.client.stop()
  convertsIn(1)
  const second = run()
  await first.over
  expect(first.client.getStatus()).toBe('idle')
  expect(first.client.getError()).toBeUndefined()
  expect(first.client.getResult()).toBeNull()
  expect(first.events.filter((name) => name === PASS).length).toBeLessThan(5)
  await second.over
  expect(second.client.getStatus()).toBe('success')
  expect(gpu).toEqual(['abriu', 'soltou', 'abriu', 'soltou'])
})

test('os erros chegam em palavras simples, e a placa é solta', async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 429 }))
  const refused = run()
  await refused.over
  expect(refused.client.getStatus()).toBe('error')
  expect(refused.client.getError()!.message).toMatch(/excesso de pedidos/)
  expect(gpu).toEqual(['abriu', 'soltou'])
  vi.stubGlobal('navigator', {})
  const without = run()
  await without.over
  expect(without.client.getError()!.message).toMatch(/não tem WebGPU/)
})

test('lê float16 e conta os bytes da versão nova', () => {
  expect([...fromFloat16(new Uint16Array([0x3c00, 0xc000, 0x3555, 0x0001, 0x8000]))]).toEqual([1, -2, 0.333251953125, 2 ** -24, -0])
  const q = PARTS[0]
  expect(sizeAfter(q, { M: 1, r: 0, G: 128 })).toBe((q.K * q.N) / 8 + (2 * q.K * q.N) / 128)
})

test('desempacota 1 bit + LoRA', () => {
  const [K, N, G] = [64, 4, 32]
  const bits = new Uint32Array((K / 32) * 64)
  const alfa = new Float32Array((K / G) * 64)
  bits[64 + 2] = 1 << 5 // entrada 37, saída 2: negativo
  alfa.fill(0.5, 0, 4).fill(0.25, 64, 68) // uma escala por saída em cada bloco de 32 entradas
  const U = new Float32Array(K * 4)
  const V = new Float32Array(4 * N)
  U[37 * 4 + 1] = 2
  V[1 * N + 2] = 3
  const W = reconstroi({ K, N, M: 1, G, r: 4, passes: 1, bits, alfa, U, V, erros: [], ms: [] })
  expect([W[0], W[37 * N], W[37 * N + 2]]).toEqual([0.5, 0.25, -0.25 + 6])
})
