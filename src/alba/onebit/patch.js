// Pesos de 1 bit no ONNX Runtime Web 1.31.1, que só lê 2, 4 ou 8. Os grafos de public/1bit declaram nós de 2 bits com metade dos bytes,
// e aqui se troca, no sombreador desses nós, a linha que busca os pesos: o bit 1 vira o código 3 (+escala) e o 0, o código 1 (-escala),
// pois o zero dos pesos de 2 bits é o código 2. Vale para todo nó de 2 bits da página; os de 4 e 8 bits passam sem mudança.
const READ = 'var b_value = input_b[b_global * uniforms.K_of_b + k_offset + b_base_offset];'
const READ_ONE = 'var b_value = one_bit(b_global * uniforms.K_of_b + k_offset + b_base_offset);'
// o que a troca supõe do resto: 64 pesos por leitura, sem zeros próprios, e os 16 códigos de cada u32 usados do bit mais baixo ao mais alto
const EXPECTED = [
  READ, 'input_b: array<vec4<u32>>;', 'const default_zero_point = 2;', 'let k_offset = kidx / 4 + col;', 'var k_offset = kidx / 64 + idx;',
  'var a_offset = idx * (16 / 4) * 4;', 'for (var i = 0u; i < 4; i++) {', 'b_data_0 = vec4<output_element_t>(unpack4xU8(b_value[i] & 0x03030303u))',
  ...[1, 2, 3].map(k => `b_data_${k} = vec4<output_element_t>(unpack4xU8((b_value[i] >> ${2 * k}) & 0x03030303u))`),
  ...[0, 1, 2, 3].map(k => `b${k} = vec4<output_element_t>(b_data_0[${k}], b_data_1[${k}], b_data_2[${k}], b_data_3[${k}]) * scale_b;`),
]
// input_b tem 128 pesos por vec4: a leitura i, de 64, está na metade i&1 do item i>>1
const ONE_BIT = `
fn two_bits(x: u32) -> u32 {
  var v = x & 0xFFFFu;
  v = (v | (v << 8u)) & 0x00FF00FFu;
  v = (v | (v << 4u)) & 0x0F0F0F0Fu;
  v = (v | (v << 2u)) & 0x33333333u;
  v = (v | (v << 1u)) & 0x55555555u;
  return (v << 1u) | 0x55555555u;
}
fn one_bit(i: u32) -> vec4<u32> {
  let q = input_b[i >> 1u];
  let w = select(q.xy, q.zw, (i & 1u) == 1u);
  return vec4<u32>(two_bits(w.x), two_bits(w.x >> 16u), two_bits(w.y), two_bits(w.y >> 16u));
}
`
let done = null
/** Chame antes de criar a sessão. Devolve { n }: quantos sombreadores trocou. Se depois da primeira conta n ainda for 0, os pesos foram lidos errado */
export function patchOneBit() {
  if (done) return done
  const stat = done = { n: 0 }, create = GPUDevice.prototype.createShaderModule
  GPUDevice.prototype.createShaderModule = function (d) {
    if (!d.code.includes('bit_mask = 0x3u')) return create.call(this, d) // só os nós de 2 bits têm esta máscara
    if (!EXPECTED.every(x => d.code.split(x).length === 2)) throw Error('1 bit: o ONNX Runtime usou um sombreador desconhecido, e a conta sairia errada. Este modo só funciona com o onnxruntime-web 1.31.1.')
    stat.n++
    return create.call(this, { ...d, code: d.code.replace(READ, READ_ONE) + ONE_BIT })
  }
  return stat
}
