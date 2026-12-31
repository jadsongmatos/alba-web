// 1 bit + LoRA: como cada matriz convertida é guardada neste aparelho e entregue ao ONNX Runtime.
//
// Uma matriz W [K entradas, N saídas] vira M bases de 1 bit mais U·V, num só bloco de bytes, nesta ordem:
//   sinais   M·N·K/8 bytes       base por base, saída por saída; a entrada k está no bit k&7 do byte k>>3; 1 = +α, 0 = −α
//   escalas  M·N·K/G  em f16     na mesma ordem: base, saída, bloco de G entradas
//   U        K·R      em f16     [K,R], por linhas
//   V        R·N      em f16     [R,N], por linhas
export const G = 128
export const R = 64

/** [início, tamanho] em bytes de cada pedaço, e o total */
export function layout(K, N, M) {
  const sizes = { signs: M * N * K / 8, scales: 2 * M * N * K / G, U: 2 * K * R, V: 2 * R * N }, at = {}
  let size = 0
  for (const [name, bytes] of Object.entries(sizes)) { at[name] = [size, bytes]; size += bytes }
  return { ...at, size }
}

// O grafo aponta para arquivos externos com estes nomes; quem carrega entrega os bytes de cada um
/** id: camada e matriz, como em "0.conv.in_proj" */
export const file = id => `laco/${id}`
/** O que não foi convertido, tirado do modelo de 4 bits: os trechos de parts.json, na ordem, um atrás do outro */
export const REST = 'resto'
/** half: cache e contas em 16 bits (precisa de shader-f16) */
export const graph = (M, half) => `1bit/decoder-${half ? 16 : 32}-m${M}.onnx`

// parts.json:
//   source  os arquivos do modelo de 16 bits, relativos ao endereço dos pesos
//   parts   uma linha por matriz convertida: [id, K, N, índice em source, posição do primeiro byte]; W em f16, [K,N] por linhas
//   rest    { "16": { file, size, segments: [[posição, bytes], ...] }, "32": {...} }: de onde sai REST em cada caso
