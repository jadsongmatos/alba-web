// onebit.js: y = x · Ŵ em WebGPU com pesos de 1 bit.   Ŵ = Σm αm·Bm + U·V
//   Bm = sinais ±1 (1 bit por peso);  αm = uma escala por saída e por bloco de G entradas;  U·V = correção de posto r (opcional).
// Os sinais não custam multiplicação: trocam o bit 31 do f32 (XOR) e o resto são somas. Sobra uma por bloco, a da escala α.
//   lut:false        soma as K entradas com sinal                                         (variante A)
//   lut:true         soma K/4 valores prontos, lidos de uma tabela feita uma vez por x    (variante B)
//   pot:1 ou pot:2   α = 1 ou 2 potências de dois, aplicadas somando ao expoente do f32   (variante C: nenhuma multiplicação)
// Cabe nos limites PADRÃO do WebGPU (4 buffers por passo, 64 invocações) e não usa subgroups nem shader-f16.
// A tabela de 16 somas por 4 entradas também está no com.xenova.AffineMatMul (binary_lut4), do Hugging Face, publicado antes;
// o código daqui foi escrito à parte, sem copiar nada de lá.
//
// Formato. As 64 saídas de um grupo de trabalho ficam lado a lado, para o grupo ler memória contígua: t = n >> 6, i = n & 63.
//   bits  u32 [((t·K/32 + (k >> 5))·M + m)·64 + i], bit k & 31;  1 = peso negativo
//   alfa  item de A bits [((t·K/G + b)·M + m)·64 + i], b = bloco de entradas
//         pot 0: A = 16, um f16.   pot 1 ou 2: A = 4 ou 8, códigos c de 4 bits, α = 2^E·Σ 2^-c, com E na última palavra
//   U, V  f16 [((t·K/4 + (k >> 2))·64 + i)·4 + (k & 3)]
const L = 64, rep = (n, f, junta = '') => Array.from({length: n}, (_, i) => f(i)).join(junta);

// ---------- empacotar (CPU) ----------
const F = new Float32Array(1), I = new Uint32Array(F.buffer);
export function paraF16(v) { // f32 -> bits de f16, arredondando para o mais próximo (empate: par)
  F[0] = v; const s = I[0] >>> 16 & 0x8000, a = I[0] & 0x7fffffff;
  if (a >= 0x477ff000) return s | (a > 0x7f800000 ? 0x7e00 : 0x7c00);
  if (a < 0x38800000) { F[0] = Math.abs(F[0]) + .5; return s | I[0] - 0x3f000000; } // subnormal: somar 0,5 alinha a mantissa
  return s | a - 0x38000000 + 0xfff + (a >>> 13 & 1) >>> 13;
}
export const deF16 = h => (h & 0x8000 ? -1 : 1) * (h & 0x7c00 ? 2 ** ((h >> 10 & 31) - 25) * (1024 + (h & 1023)) : 2 ** -24 * (h & 1023));
const poe = (v, j, A, x) => { // grava x como o item j de um vetor de itens de A bits
  const s = j * A & 31, p = j * A >>> 5; v[p] = v[p] & ~((1 << A) - 1 << s) | x << s;
};
// Tudo o que 'pot' códigos de 4 bits representam, em ordem crescente: [α/2^E, códigos]
const niveis = pot => Array.from({length: 16 ** pot}, (_, z) => [2 ** -(z & 15) + (pot > 1 ? 2 ** -(z >> 4) : 0), z]).sort((a, b) => a[0] - b[0]);
const perto = (t, v) => { // item de t mais próximo de v
  let a = 0, b = t.length - 1; while (b - a > 1) { const c = a + b >> 1; if (t[c][0] <= v) a = c; else b = c; }
  return v - t[a][0] < t[b][0] - v ? t[a] : t[b];
};

export function vazio(K, N, {G = 32, M = 1, pot = 0} = {}) {
  if (G % 32 || K % G || !(pot in [0, 1, 2])) throw Error('G precisa ser múltiplo de 32 e dividir K; pot é 0, 1 ou 2');
  const C = Math.ceil(N / L) * L, A = [16, 4, 8][pot];
  return {K, N, G, M, pot, A, E: null, bits: new Uint32Array(C * K / 32 * M), alfa: new Uint32Array(Math.ceil(C * K / G * M * A / 32) + 1)};
}
// Grava a base m: os sinais da matriz S [K,N] e as escalas a [K/G,N]. Em 'a' voltam as escalas como ficaram gravadas (arredondadas).
// Serve para bases vindas de qualquer método, não só do guloso abaixo. Com pot > 0, a >= 0 e a base 0 vem primeiro, com as maiores
// escalas, pois é ela que define E; regravar a base 0 obriga a regravar as outras.
export function gravaBase(q, m, S, a) {
  const {K, N, G, M, pot, A, bits, alfa} = q, t = pot && niveis(pot);
  if (pot && !m) alfa[alfa.length - 1] = q.E = Math.ceil(Math.log2(a.reduce((x, y) => Math.max(x, y), 1e-30)));
  if (pot && (q.E === null || a.some(v => !(v >= 0 && v <= 2 ** (q.E + 1))))) throw Error('com pot > 0, escalas >= 0 e a base 0 primeiro, com as maiores');
  for (let k = 0; k < K; k++) for (let n = 0; n < N; n++) {
    const palavra = (((n >> 6) * K / 32 + (k >> 5)) * M + m) * L + (n & 63); poe(bits, palavra * 32 + (k & 31), 1, S[k * N + n] < 0);
  }
  for (let b = 0; b < K / G; b++) for (let n = 0; n < N; n++) {
    const j = b * N + n, [v, z] = pot ? perto(t, a[j] / 2 ** q.E) : [0, paraF16(a[j])];
    a[j] = pot ? v * 2 ** q.E : deF16(z); poe(alfa, (((n >> 6) * K / G + b) * M + m) * L + (n & 63), A, z);
  }
}
// Guloso: sinal e média de |resíduo| por bloco, repetido M vezes sobre o que sobrou. R = W - Ŵ serve para medir o erro e ajustar U·V.
export function binariza(W, K, N, opcoes) {
  const q = vazio(K, N, opcoes), {G, M} = q, R = Float32Array.from(W);
  for (let m = 0; m < M; m++) {
    const a = new Float64Array(K / G * N);
    for (let k = 0; k < K; k++) for (let n = 0, b = (k / G | 0) * N; n < N; n++) a[b + n] += Math.abs(R[k * N + n]) / G;
    gravaBase(q, m, R, a);
    for (let k = 0; k < K; k++) for (let n = 0, b = (k / G | 0) * N; n < N; n++) R[k * N + n] -= R[k * N + n] < 0 ? -a[b + n] : a[b + n];
  }
  return {q, R};
}
const denso = (K, N, f) => { // f(k,n) -> f16 no formato de U e V
  const w = new Uint32Array(Math.ceil(N / L) * L * K / 2);
  for (let n = 0; n < N; n++) for (let k = 0; k < K; k++) poe(w, (((n >> 6) * K / 4 + (k >> 2)) * L + (n & 63)) * 4 + (k & 3), 16, paraF16(f(k, n)));
  return w;
};

// ---------- shaders ----------
const vars = (...t) => t.map((s, i) => `@group(0) @binding(${i}) var<storage,${s[0] === '>' ? 'read_write' : 'read'}> ${s.replace(/^>/, '')};\n`).join('');
const main = (n, corpo, V = 1) => `@compute @workgroup_size(${L}) fn main(@builtin(workgroup_id) g:vec3<u32>, @builtin(local_invocation_index) i:u32) {
  let n = (g.x*${L}u+i)*${V}u; if (n >= ${n}u) { return; }   // g.y = linha de x${corpo}}`;   // V = saídas por invocação

// As 16 somas ±x0±x1±x2±x3 de cada 4 entradas com só 12 somas, pois T[15-j] = -T[j]. Bit j do índice = 1 troca o sinal da entrada j.
export const wgslTabela = K => vars('x:array<vec4<f32>>', '>t:array<vec4<f32>>') + main(K / 4, `
  let k = g.y*${K / 4}u + n; let v = x[k];
  let p = v.x+v.y; let m = v.x-v.y; let c = v.z+v.w; let d = v.z-v.w;
  let a = vec4(p,-m,m,-p); let b = a+c; let h = a-d;
  t[k*4u] = b; t[k*4u+1u] = h; t[k*4u+2u] = -h.wzyx; t[k*4u+3u] = -b.wzyx;
`);

// A: cada invocação faz 4 saídas (vec4) e reaproveita cada x lido.  B: 1 saída, pois cada uma lê o seu item da tabela.
export const wgslBinario = ({K, N, G, M, pot, A, alfa}, lut) => {
  const V = lut ? 1 : 4, f = lut ? 'f32' : 'vec4<f32>', s = lut ? 'i32' : 'vec4<i32>', u = v => lut ? `${v}u` : `vec4(${v}u)`;
  const bases = f => rep(M, f, ' ');
  // z = item q de alfa nos bits baixos (com V = 4, também os 3 seguintes)
  const z = lut ? `alfa[q>>${Math.log2(32 / A)}u] >> ((q&${32 / A - 1}u)<<${Math.log2(A)}u)`
    : pot === 1 ? 'vec4(alfa[q>>3u] >> ((q&4u)<<2u)) >> vec4(0u,4u,8u,12u)' : 'vec4(alfa[q>>2u]) >> vec4(0u,8u,16u,24u)';
  const escala = pot ? `let z = ${z}; return ${rep(pot, t => `pot2(v, -${s}((z>>${u(4 * t)})&${u(15)}))`, ' + ')};`
    : lut ? `return v*unpack2x16float(${z}).x;` : 'let k = q>>1u; return v*vec4(unpack2x16float(alfa[k]), unpack2x16float(alfa[k+1u]));';
  // soma as entradas 4j..4j+3 da palavra de sinais: um item da tabela, ou quatro x com o bit 31 trocado
  const quatro = j => lut ? bases(m => `s${m} += x[e+${16 * j}u+((w${m}>>${4 * j}u)&15u)];`)
    : `let x${j} = x[e+${j}u]; ` + rep(4, i => bases(m => `s${m} += bitcast<${f}>(vec4(x${j}.${'xyzw'[i]}) ^ ((w${m}<<vec4(${31 - 4 * j - i}u))&S));`), ' ');
  return vars(lut ? 'x:array<f32>' : 'x:array<vec4<u32>>', `bits:array<${lut ? 'u32' : 'vec4<u32>'}>`, 'alfa:array<u32>', '>y:array<f32>')
    + (lut ? '' : 'const S = vec4(0x80000000u);\n') + (pot ? `
// v·2^e sem multiplicar: soma e ao campo de expoente. Zero, subnormal e resultado abaixo do menor f32 normal viram 0;
// sem esse teste, 0·2^-3 somaria -3 a um expoente 0 e viraria um número enorme.
fn pot2(v:${f}, e:${s}) -> ${f} {
  let b = bitcast<${s}>(v); let d = e<<${u(23)};
  return bitcast<${f}>(select(${s}(0), b+d, (b&${s}(0x7f800000)) > max(${s}(0),-d)));
}` : '') + `
fn escala(v:${f}, q:u32) -> ${f} { ${escala} }   // v vezes o α da posição q
` + main(N, `
  let t = n>>6u; let l = n&63u;
  var e = g.y*${lut ? K * 4 : K / 4}u;   // posição em x (ou na tabela)
  var p = t*${K / 32 * M * L / V}u + l/${V}u;   // ... nos bits
  var q = t*${K / G * M * L}u + l;   // ... nas escalas
  var r = ${f}(0.0);
  for (var b = 0u; b < ${K / G}u; b++) {
    ${bases(m => `var s${m} = ${f}(0.0);`)}
    for (var c = 0u; c < ${G / 32}u; c++) {
      ${bases(m => `let w${m} = bits[p+${m * L / V}u];`)}
      ${rep(8, quatro, '\n      ')}
      e += ${lut ? 128 : 8}u; p += ${M * L / V}u;
    }
    ${bases(m => `r += escala(s${m}, q+${m * L}u);`)}
    q += ${M * L}u;
  }${pot ? `\n  r = pot2(r, ${s}(bitcast<i32>(alfa[${alfa.length - 1}u])));` : ''}
  ${lut ? `y[g.y*${N}u+n] = r;` : rep(4, i => `if (n+${i}u < ${N}u) { y[g.y*${N}u+n+${i}u] = r[${i}]; }`, ' ')}
`, V);
};

// Produto denso com pesos f16 (unpack2x16float dispensa shader-f16): é o ramo U·V, com multiplicações normais.
export const wgslDenso = (K, N, acumula) => vars('x:array<vec4<f32>>', 'w:array<vec2<u32>>', '>y:array<f32>') + main(N, `
  var s = 0.0; var p = g.x*${K / 4 * L}u + i;
  for (var k = g.y*${K / 4}u; k < (g.y+1u)*${K / 4}u; k++) { let a = w[p]; p += ${L}u; s += dot(x[k], vec4(unpack2x16float(a.x), unpack2x16float(a.y))); }
  y[g.y*${N}u+n] ${acumula ? '+' : ''}= s;
`);

// ---------- criar e executar ----------
const prontos = new WeakMap(); // pipelines já compilados, por device: matrizes do mesmo formato compartilham
const pipeline = (device, code) => {
  if (!prontos.has(device)) prontos.set(device, new Map());
  const c = prontos.get(device);
  if (!c.has(code)) c.set(code, device.createComputePipelineAsync({layout: 'auto', compute: {module: device.createShaderModule({code})}}));
  return c.get(code);
};
// U [K,r] e V [r,N] em Float32Array por linhas; linhas = máximo de linhas de x por chamada (a tabela ocupa 16·K bytes por linha).
// Uso: const nu = await criaNucleo(device, q, {U, V, r}); nu.forward(passe, bufferX, bufferY)
export async function criaNucleo(device, q, {U, V, r = 0, lut = true, linhas = 1} = {}) {
  const {K, N, G, M, A} = q, R = Math.ceil(r / 4) * 4, meus = [];
  const cria = (size, dados) => {
    if (size > device.limits.maxStorageBufferBindingSize) throw Error(`buffer de ${size} bytes passa do limite do aparelho; use menos linhas por vez`);
    const b = device.createBuffer({size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST});
    if (dados) device.queue.writeBuffer(b, 0, dados); meus.push(b); return b;
  }, copia = d => cria(d.byteLength, d);
  const tab = lut && cria(16 * K * linhas), xU = R && cria(4 * R * linhas);
  const u = R && copia(denso(K, R, (k, j) => j < r ? U[k * r + j] : 0)), v = R && copia(denso(R, N, (j, n) => j < r ? V[j * N + n] : 0));
  const passos = await Promise.all([ // [shader, buffers na ordem das ligações, invocações por linha]
    lut && [wgslTabela(K), ['x', tab], K / 4],
    R && [wgslDenso(K, R), ['x', u, xU], R],
    [wgslBinario(q, lut), [lut ? tab : 'x', copia(q.bits), copia(q.alfa), 'y'], lut ? N : N / 4],
    R && [wgslDenso(R, N, true), [xU, v, 'y'], N],
  ].filter(Boolean).map(async ([code, bufs, n]) => ({tubo: await pipeline(device, code), bufs, grupos: Math.ceil(n / L)})));
  let ux, uy;
  return {
    bytes: K * N * M / 8 + K / G * N * M * A / 8 + 2 * R * (K + N), // pesos lidos por linha de x
    forward(passe, x, y, n = 1) { // grava os despachos num GPUComputePassEncoder; x [n,K] e y [n,N] são buffers f32
      if (n > linhas) throw Error(`núcleo criado para até ${linhas} linhas`);
      if (x !== ux || y !== uy) {
        const entrada = (b, binding) => ({binding, resource: {buffer: b === 'x' ? x : b === 'y' ? y : b}});
        for (const p of passos) p.liga = device.createBindGroup({layout: p.tubo.getBindGroupLayout(0), entries: p.bufs.map(entrada)});
        ux = x; uy = y;
      }
      for (const p of passos) { passe.setPipeline(p.tubo); passe.setBindGroup(0, p.liga); passe.dispatchWorkgroups(p.grupos, n); }
    },
    destroi() { meus.forEach(b => b.destroy()); },
  };
}
