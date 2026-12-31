import PARTS from './onebit/parts.json'
import { add, plan } from './onebit/store.js'

// O endereço dos pesos, numa versão fixa
export const WEIGHTS = 'https://huggingface.co/LiquidAI/LFM3-Audio-2B-ONNX/resolve/ac6eed2a1d6b16c785bfc1edc06b623164a22477/'

// As variantes do modelo principal publicadas pela Liquid: arquivo e bytes. Não há pesos de 16 bits com cache de 32
export const VARIANTS = {
  '4/16': ['decoder_q4f16', [1413388288]],
  '4/32': ['decoder_q4', [1686859776]],
  '8/16': ['decoder_q8f16', [2055898112]],
  '8/32': ['decoder_q8', [2026265600, 303104000]],
  '16/16': ['decoder_fp16', [2128306176, 1493966848]],
}
// Os grafos de 4 bits desta página, de pesquisa/grafo.py: os mesmos pesos, com uma tabela de palavras só na placa e a cabeça opcional.
// Para 8 e 16 bits, e para quem não diz onde está a página, servem os publicados
export const OWN = { '4/16': '4bit/decoder-16.onnx', '4/32': '4bit/decoder-32.onnx' }
export const SIDE = {
  enc: ['audio_encoder', [510351360]],
  depth: ['depth_decoder', [335597568]],
  codec: ['codec_decoder', [179046408]],
}

/**
 * bases: só com w = 1. Esses pesos não são publicados: source conta os bytes de 16 bits que se baixam para fazê-los neste aparelho.
 * side: os bytes dos auxiliares, se não forem os de 32 bits
 */
export function variant(w, k, f16, bases = 3, side = add(Object.values(SIDE).flatMap(f => f[1]))) {
  const kv = `${w}` === '16' ? '16' : k === 'auto' ? (f16 ? '16' : '32') : `${k}`
  const one = `${w}` === '1' ? plan(PARTS, '', bases, kv === '16') : null
  const [name, sizes] = one ? [`decoder_1bit_m${bases}`, [add(one.matrices.map(m => m.size)), one.rest.size]] : VARIANTS[`${w}/${kv}`]
  const v = { name, sizes, kv, f16: kv === '16', gb: (add(sizes) + side) / 1e9 }
  return one ? { ...v, bases, source: add(one.matrices.map(m => m.bytes)) } : v
}
