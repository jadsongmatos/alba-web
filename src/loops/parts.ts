// Partes representativas do decodificador do LFM3-Audio-2B: ao menos uma de cada tipo de projeção. Nos arquivos de 16 bits, cada
// matriz é um trecho contínuo de float16, então dá para baixar só ela, com HTTP Range.
import { fill } from '../alba/download.js'

const FILE =
  'https://huggingface.co/LiquidAI/LFM3-Audio-2B-ONNX/resolve/ac6eed2a1d6b16c785bfc1edc06b623164a22477/onnx/decoder_fp16.onnx_data'

/** Cada parte tem o seu laço, que para quando um passe baixa o erro em menos de DROP, ou depois de PASSES passes */
export const PASSES = 20
export const DROP = 0.001

export interface Options {
  /** Bits por peso */
  M: number
  /** Posto do LoRA */
  r: number
  /** Pesos que dividem uma escala */
  G: number
}

export interface Part {
  id: string
  name: string
  layer: number
  url: string
  /** Primeiro byte da matriz no arquivo */
  start: number
  /** Entradas e saídas */
  K: number
  N: number
  bytes16: number
  /** Tamanho e erro da mesma matriz nos 4 bits que a Alba usa hoje (decoder_q4f16) */
  bytes4: number
  error4: number
}

const part = (id: string, name: string, layer: number, file: string, start: number, K: number, N: number, bytes4: number, error4: number): Part =>
  ({ id, name, layer, url: FILE + file, start, K, N, bytes16: 2 * K * N, bytes4, error4 })

export const PARTS = [
  part('q', 'Atenção q_proj', 10, '', 2012880896, 2048, 2048, 2424832, 0.0851),
  part('v', 'Atenção v_proj', 10, '', 2023366656, 2048, 512, 606208, 0.0847),
  part('o', 'Atenção o_proj', 10, '', 2025463808, 2048, 2048, 2424832, 0.0836),
  part('gate', 'MLP gate_proj', 10, '', 1918509056, 2048, 7680, 9093120, 0.0841),
  part('down', 'MLP down_proj', 10, '', 1981423616, 7680, 2048, 9093120, 0.0837),
  part('in', 'Convolução in_proj', 11, '_1', 0, 2048, 6144, 7274496, 0.0848),
  part('out', 'Convolução out_proj', 11, '_1', 25194496, 2048, 2048, 2424832, 0.0867),
]

/** Bytes depois da conversão: sinais, mais escalas e LoRA em 16 bits */
export const sizeAfter = ({ K, N }: Part, { M, r, G }: Options) => (K * N * M) / 8 + (2 * K * N * M) / G + 2 * r * (K + N)

/** Erro que já está em palavras simples */
export class Notice extends Error {}

// por tabela, porque nem todo navegador com WebGPU tem Float16Array
let table: Float32Array | undefined
export function fromFloat16(half: Uint16Array): Float32Array {
  table ??= Float32Array.from({ length: 65536 }, (_, h) => {
    const e = (h >> 10) & 31
    const m = h & 1023
    return (h >> 15 ? -1 : 1) * (e === 31 ? (m ? NaN : Infinity) : e ? 2 ** (e - 25) * (1024 + m) : 2 ** -24 * m)
  })
  const full = new Float32Array(half.length)
  for (let i = 0; i < half.length; i++) full[i] = table[half[i]]
  return full
}

async function openStore() {
  try {
    return await caches.open('alba-lacos-1')
  } catch {
    return null // sem lugar para guardar: só baixa de novo na próxima vez
  }
}

/** Enche 'into' com um trecho do arquivo, a partir do byte 'start'. onBytes recebe o tamanho de cada pedaço que chega */
export async function fetchRange(url: string, start: number, into: Uint8Array, signal: AbortSignal | undefined, onBytes: (more: number) => void) {
  try {
    // no-store: sem isto o navegador guardaria por conta própria uma cópia que ninguém vai ler de novo
    const reply = await fetch(url, { headers: { Range: `bytes=${start}-${start + into.length - 1}` }, cache: 'no-store', signal })
    if (reply.status !== 206 || !reply.body) {
      await reply.body?.cancel()
      throw new Notice(
        reply.ok ? 'O Hugging Face não aceitou enviar só esta parte dos pesos. Tente de novo mais tarde.'
        : reply.status === 429 ? 'O Hugging Face está recusando downloads por excesso de pedidos. Espere alguns minutos e tente de novo.'
        : `O Hugging Face respondeu com o erro ${reply.status}. Tente de novo mais tarde.`,
      )
    }
    await fill(into, reply.body, onBytes, url)
  } catch (error) {
    if (error instanceof Notice || signal?.aborted) throw error
    throw new Notice('O download de uma parte dos pesos não chegou ao fim. Confira a internet e tente de novo.', { cause: error })
  }
}

export async function download({ url, start, bytes16 }: Part, signal: AbortSignal, onBytes: (got: number) => void): Promise<Float32Array> {
  const key = `${url}?bytes=${start}-${start + bytes16 - 1}`
  const store = await openStore()
  const kept = await store?.match(key)
  if (kept) return fromFloat16(new Uint16Array(await kept.arrayBuffer()))

  const bytes = new Uint8Array(bytes16)
  let got = 0
  await fetchRange(url, start, bytes, signal, (more) => onBytes((got += more)))
  await store?.put(key, new Response(bytes)).catch(() => {}) // sem espaço no aparelho, segue sem guardar
  return fromFloat16(new Uint16Array(bytes.buffer))
}
