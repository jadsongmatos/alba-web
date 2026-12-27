import { useEffect, useState } from 'react'

export interface Gpu {
  state: 'checking' | 'missing' | 'no-adapter' | 'ok'
  /** null enquanto não se sabe */
  f16: boolean | null
  name: string
  /** Maior bloco de dados que a placa aceita numa operação, em bytes */
  binding: number
}

const unknown = { f16: null, name: '', binding: 0 }

export function useGpu(): Gpu {
  const [gpu, setGpu] = useState<Gpu>(() => ({ state: navigator.gpu ? 'checking' : 'missing', ...unknown }))
  useEffect(() => {
    let alive = true
    const found = (adapter: GPUAdapter | null) => {
      if (!alive) return
      if (!adapter) return setGpu({ state: 'no-adapter', ...unknown })
      const { info, limits, features } = adapter
      setGpu({
        state: 'ok',
        f16: features.has('shader-f16'),
        name: [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(' '),
        binding: limits.maxStorageBufferBindingSize,
      })
    }
    navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).then(found, () => found(null))
    return () => {
      alive = false
    }
  }, [])
  return gpu
}

export function gpuProblem({ state }: Gpu): string | null {
  if (state === 'checking' || state === 'ok') return null
  if (!isSecureContext)
    return 'Neste endereço o navegador não libera a placa de vídeo nem o microfone. Abra a página por https:// ou por http://localhost.'
  return state === 'missing'
    ? 'Este navegador não oferece WebGPU, e sem ele a Alba não roda. Use o Chrome ou o Edge atualizados.'
    : 'O navegador não encontrou uma placa de vídeo para o WebGPU. Ligue a aceleração gráfica nas configurações do Chrome ou do Edge e recarregue a página.'
}

/** Erros de memória do navegador, do WebGPU e do ONNX Runtime, que chegam em inglês e sem código */
export const lacksMemory = (message: string) => /mem[oó]r|alloc|\bOOM\b|device.{0,12}lost/i.test(message)
