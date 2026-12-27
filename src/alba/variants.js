// As variantes do modelo principal publicadas pela Liquid: arquivo e bytes. Não há pesos de 16 bits com cache de 32
export const VARIANTS = {
  '4/16': ['decoder_q4f16', [1413388288]],
  '4/32': ['decoder_q4', [1686859776]],
  '8/16': ['decoder_q8f16', [2055898112]],
  '8/32': ['decoder_q8', [2026265600, 303104000]],
  '16/16': ['decoder_fp16', [2128306176, 1493966848]],
}
export const SIDE = {
  enc: ['audio_encoder', [510351360]],
  depth: ['depth_decoder', [335597568]],
  codec: ['codec_decoder', [179046408]],
}
const sum = a => a.reduce((x, y) => x + y, 0)

export function variant(w, k, f16) {
  const kv = `${w}` === '16' ? '16' : k === 'auto' ? (f16 ? '16' : '32') : `${k}`
  const [name, sizes] = VARIANTS[`${w}/${kv}`]
  return { name, sizes, kv, f16: kv === '16', gb: (sum(sizes) + sum(Object.values(SIDE).flatMap(f => f[1]))) / 1e9 }
}
