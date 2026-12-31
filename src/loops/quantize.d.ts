export interface Quantized {
  K: number
  N: number
  M: number
  G: number
  r: number
  passes: number
  bits: Uint32Array
  alfa: Float32Array
  U: Float32Array
  V: Float32Array
  erros: number[]
  ms: number[]
}

export interface QuantizeOptions {
  M?: number
  G?: number
  r?: number
  /** Máximo de passes */
  passes?: number
  /** Para quando um passe baixa o erro em menos do que esta fração dele */
  queda?: number
  rodadas?: number
  /** Faz U·V sair da própria W, antes do 1º passe: o laço para num erro menor */
  loraAntes?: boolean
  C?: Float32Array
  Cinv?: Float32Array
  /** Chamada depois de cada passe. Se ela lançar um erro, o laço para e a memória da placa é liberada */
  aoPassar?: (passe: number, maximo: number, erro: number, ms: number) => void
}

export function quantiza(device: GPUDevice, W: Float32Array, K: number, N: number, options?: QuantizeOptions): Promise<Quantized>
export function reconstroi(q: Quantized): Float32Array
