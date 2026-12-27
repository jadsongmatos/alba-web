const KEY = 'alba-mem' // a mesma da página original, que contava em MB de 2^20
const STEP = 250e6

export interface MemoryTest {
  bytes: number
  /** false: a aba fechou ou recarregou no meio */
  done: boolean
}

export function lastTest(): MemoryTest | null {
  try {
    const { mb, done } = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return Number.isFinite(mb) ? { bytes: mb * 2 ** 20, done: done === true } : null
  } catch {
    return null
  }
}

function remember(test: MemoryTest | null) {
  try {
    if (test) localStorage.setItem(KEY, JSON.stringify({ mb: test.bytes / 2 ** 20, done: test.done }))
    else localStorage.removeItem(KEY)
  } catch {}
}

/** Reserva memória de vídeo aos poucos, até limit ou até não caber mais, e devolve tudo ao terminar, falhar ou ser cancelado */
export async function testMemory(limit: number, signal: AbortSignal, onStep: (bytes: number) => void): Promise<MemoryTest> {
  const before = lastTest()
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw new Error('o navegador não encontrou a placa de vídeo')
  const device = await adapter.requestDevice()
  const buffers: GPUBuffer[] = [] // guardados até o fim: sem isto, o navegador poderia recolher um no meio da conta
  const free = () => {
    for (const buffer of buffers) buffer.destroy()
    device.destroy()
  }
  signal.addEventListener('abort', free, { once: true }) // na hora, mesmo com uma reserva em andamento
  let lost = false
  void device.lost.then(() => {
    lost = true
  })
  let bytes = 0
  try {
    while (bytes < limit) {
      signal.throwIfAborted()
      remember({ bytes, done: false }) // se a aba morrer na próxima reserva, fica até onde chegou
      const size = Math.min(STEP, limit - bytes, device.limits.maxBufferSize)
      const fits = await reserve(device, size, buffers).catch((error: unknown) => {
        if (!bytes && !lost) throw error // nem começou: é defeito, e não falta de memória
        return false
      })
      await new Promise((ok) => setTimeout(ok, 120))
      if (!fits || lost) break
      onStep((bytes += size))
    }
    signal.throwIfAborted()
    const test = { bytes, done: true }
    remember(test)
    return test
  } catch (error) {
    remember(before)
    throw error
  } finally {
    signal.removeEventListener('abort', free)
    free()
  }
}

async function reserve(device: GPUDevice, size: number, buffers: GPUBuffer[]): Promise<boolean> {
  device.pushErrorScope('out-of-memory')
  device.pushErrorScope('validation')
  const buffer = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
  buffers.push(buffer)
  const encoder = device.createCommandEncoder()
  encoder.clearBuffer(buffer) // escreve, para a memória ser usada de verdade
  device.queue.submit([encoder.finish()])
  await device.queue.onSubmittedWorkDone()
  const errors = [await device.popErrorScope(), await device.popErrorScope()]
  return !errors.some(Boolean)
}
