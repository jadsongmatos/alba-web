// A "geração" desta tela é a conversão das partes, na placa de vídeo deste aparelho. Aqui não há servidor: connect() devolve a
// sequência de eventos que um servidor mandaria, e o useGeneration cuida de estado, progresso, parada e erro.
import { EventType } from '@tanstack/ai/client'
import { GENERATION_EVENTS, type ConnectConnectionAdapter } from '@tanstack/ai-react'
import { megabytes, percent } from './format'
import { download, DROP, Notice, PARTS, PASSES, type Options } from './parts'
import { quantiza } from './quantize'

export interface LoopInput extends Options {
  /** Id das partes, na ordem */
  parts: string[]
}

/** O laço de uma parte até aqui: um erro e um tempo por passe */
export interface Row {
  id: string
  errors: number[]
  ms: number[]
  /** O laço parou sozinho */
  done: boolean
}

export interface LoopResult {
  rows: Row[]
  gpu: string
}

/** Evento próprio, com um Row, a cada passe */
export const PASS = 'loops:pass'
export const NO_WEBGPU =
  'Este navegador não tem WebGPU, que é o acesso à placa de vídeo. Abra a página numa versão recente do Chrome, do Edge ou do Safari.'

type Emit = (name: string, value: unknown) => void

export const loopConnection: ConnectConnectionAdapter = {
  async *connect(_messages, data, signal, { threadId, runId }) {
    yield { type: EventType.RUN_STARTED, threadId, runId }
    for await (const [name, value] of relay((emit, stop) => alone(() => convert(data as LoopInput, emit, stop)), signal))
      yield { type: EventType.CUSTOM, name, value }
    yield { type: EventType.RUN_FINISHED, threadId, runId }
  },
}

/** Uma conversão por vez: depois de "Parar", a anterior ainda espera o passe que está na placa para soltar a memória */
let last: Promise<unknown> = Promise.resolve()
function alone<T>(job: () => Promise<T>): Promise<T> {
  const mine = last.then(job)
  last = mine.catch(() => {})
  return mine
}

/** Um trabalho que avisa por função vira uma sequência de eventos. Se quem lê desiste, manda parar e espera o trabalho terminar */
async function* relay(work: (emit: Emit, stop: AbortSignal) => Promise<void>, outside?: AbortSignal): AsyncGenerator<[string, unknown]> {
  const left = new AbortController()
  const events: [string, unknown][] = []
  let wake = () => {}
  let over = false
  const job = work(
    (name, value) => {
      events.push([name, value])
      wake()
    },
    AbortSignal.any(outside ? [outside, left.signal] : [left.signal]),
  )
  const end = job.catch(() => {}).then(() => {
    over = true
    wake()
  })
  try {
    for (;;) {
      for (let event; (event = events.shift()); ) yield event
      if (over) return await job // repassa a falha, se houve
      await new Promise<void>((resolve) => (wake = resolve))
    }
  } finally {
    left.abort()
    await end
  }
}

async function convert({ parts, M, r, G }: LoopInput, emit: Emit, stop: AbortSignal) {
  const tell = (share: number, message: string) => emit(GENERATION_EVENTS.PROGRESS, { progress: 100 * share, message })
  let device: GPUDevice | undefined
  let lost = false
  try {
    stop.throwIfAborted()
    tell(0, 'Abrindo a placa de vídeo…')
    const adapter = await openAdapter()
    device = await adapter.requestDevice() // sem pedir nada: bastam os limites padrão do WebGPU
    void device.lost.then(() => (lost = true))

    const list = parts.map((id) => PARTS.find((part) => part.id === id)!)
    const total = list.reduce((sum, { K, N }) => sum + K * N, 0)
    const rows: Row[] = []
    let before = 0
    for (const part of list) {
      const { id, name, K, N, bytes16 } = part
      const title = list.length > 1 ? `${name}, ${rows.length + 1} de ${list.length}` : name
      const step = (share: number, text: string) => tell((before + share * K * N) / total, `${title}: ${text}`)
      const W = await download(part, stop, (got) => step((0.3 * got) / bytes16, `baixando, ${megabytes(got)} de ${megabytes(bytes16)}`))
      step(0.3, 'convertendo…')
      const row: Row = { id, errors: [], ms: [], done: false }
      await quantiza(device, W, K, N, {
        M, r, G, passes: PASSES, queda: DROP,
        aoPassar(pass, max, error, ms) {
          stop.throwIfAborted()
          row.errors = [...row.errors, error]
          row.ms = [...row.ms, ms]
          emit(PASS, { ...row })
          step(0.3 + (0.7 * pass) / max, `passe ${pass}, erro ${percent(error)}`)
        },
      })
      row.done = true
      emit(PASS, row)
      rows.push(row)
      before += K * N
    }
    emit(GENERATION_EVENTS.RESULT, { rows, gpu: describe(adapter.info) } satisfies LoopResult)
  } catch (error) {
    if (stop.aborted) throw error
    await new Promise((resolve) => setTimeout(resolve, 100)) // se a placa caiu, o aviso dela chega logo depois do erro
    throw explain(error, lost)
  } finally {
    device?.destroy() // leva junto tudo o que ainda estiver na placa
  }
}

async function openAdapter() {
  if (!navigator.gpu) throw new Notice(NO_WEBGPU)
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
  if (adapter) return adapter
  throw new Notice('O navegador tem WebGPU, mas não encontrou uma placa de vídeo que possa usar. Atualize o navegador e o driver de vídeo, ou tente em outro aparelho.')
}

function describe({ vendor, architecture, description, isFallbackAdapter }: GPUAdapterInfo) {
  const name = [vendor, architecture, description].filter(Boolean).join(' ') || 'não informada'
  return isFallbackAdapter ? `${name}, imitada no processador, o que é muito mais lento` : name
}

function explain(error: unknown, lost: boolean): Error {
  if (error instanceof Notice) return error
  const text = error instanceof Error ? error.message : String(error)
  const message =
    lost ? 'A placa de vídeo parou de responder. Feche outras abas e programas, ou escolha partes menores, e tente de novo.'
    : error instanceof RangeError || /memória|memory|allocat/i.test(text) ? 'Faltou memória para esta parte. Feche outras abas e programas, ou escolha partes menores.'
    : `A conversão falhou. Detalhe técnico: ${text}`
  return new Error(message, { cause: error })
}
