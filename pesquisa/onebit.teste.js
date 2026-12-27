// Testes de onebit.js, uma parte por vez para cada execução ficar perto de um minuto:
//   node gpu.cjs . onebit.teste.js '{"partes":["sorteio"]}'
// As partes real, erro e tempo leem matrizes em float32 cru de uma pasta dada no fim do comando (matrizes: ver a constante abaixo)
//   real     variantes A, B e C contra JavaScript puro, em matrizes do LFM3-Audio-2B
//   sorteio  o mesmo com formas aleatórias pequenas (M 1 a 4, G 32 a 128, posto 0 a 256, 1 ou 3 linhas, x com zeros e extremos,
//            um terço das matrizes com 95% dos pesos nulos)
//   bordas   f16, x nulo, um bit trocado, bases vindas de fora, 100 linhas e pedidos que têm de ser recusados
//   custo    operações e bytes por vetor de saída, conferidos com contadores postos no próprio shader
//   erro     erro de Frobenius com α exata e com potências de dois
//   tempo    só diz algo sobre esta máquina: aqui a GPU é emulada na CPU (SwiftShader)
import {vazio, gravaBase, binariza, criaNucleo, paraF16, deF16} from './onebit.js';

// ---------- apoio ----------
const U = GPUBufferUsage, falhas = [];
const sorteia = s => () => { // números de 0 a 1 que se repetem a cada execução
  s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32;
};
const normal = (n, r, escala = 1) => Float32Array.from({length: n}, () => escala * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()));
const buffer = (d, v) => { // v: dados ou tamanho em bytes
  const b = d.createBuffer({size: v.byteLength ?? v, usage: U.STORAGE | U.COPY_DST | U.COPY_SRC});
  if (v.byteLength) d.queue.writeBuffer(b, 0, v); return b;
};
async function le(d, b) {
  const r = d.createBuffer({size: b.size, usage: U.MAP_READ | U.COPY_DST}), e = d.createCommandEncoder();
  e.copyBufferToBuffer(b, 0, r, 0, b.size); d.queue.submit([e.finish()]); await r.mapAsync(GPUMapMode.READ);
  const v = new Float32Array(r.getMappedRange().slice(0)); r.destroy(); return v;
}
async function roda(d, nu, x, N, linhas = 1) {
  const X = buffer(d, x), Y = buffer(d, 4 * N * linhas), e = d.createCommandEncoder(), p = e.beginComputePass();
  nu.forward(p, X, Y, linhas); p.end(); d.queue.submit([e.finish()]);
  const y = await le(d, Y); X.destroy(); Y.destroy(); return y;
}
// O mesmo device, mas com o código de cada shader alterado por f: serve para plantar um defeito ou contadores
const comShader = (d, f) => new Proxy(d, {get: (o, k) => k === 'createShaderModule' ? ({code}) => o.createShaderModule({code: f(code)})
  : typeof o[k] === 'function' ? o[k].bind(o) : o[k]});
const norma = v => { let s = 0; for (const a of v) s += a * a; return Math.sqrt(s); };
// rel: norma do desvio / norma da referência.  local: a pior saída, em relação à soma dos módulos das parcelas dela. O segundo não
// piora quando a soma quase se cancela e percebe um defeito que atinja uma saída só
const LIMITE = 3e-7, desvio = (y, ref) => {
  const d = ref.map((v, i) => Math.abs(y[i] - v));
  return {rel: norma(d) / (norma(ref) || 1), local: ref.modulos && d.reduce((m, v, i) => Math.max(m, v && v / ref.modulos[i]), 0)};
};
const nome = ({M = 1, G = 32, pot, lut, r = 0}) => `${pot ? 'C' : lut ? 'B' : 'A'}${pot ? `(${pot} pot, ${lut ? 'tabela' : 'XOR'})` : ''} M=${M} G=${G} r=${r}`;
const matrizes = {'10.mlp.gate_proj': [2048, 7680], '10.attn.q_proj': [2048, 2048], '10.mlp.down_proj': [7680, 2048], '11.conv.in_proj': [2048, 6144]};
const padrao = ['10.mlp.gate_proj', '10.attn.q_proj'];

// Referência: a definição ao pé da letra, somada em f64, sem usar nada de onebit.js. Os f16 vêm do Math.f16round do navegador
// (a partir de f32) e as potências de dois, de uma busca exaustiva entre todas as combinações.
function referencia(W, K, N, x, {G = 32, M = 1, pot = 0, U, V, r = 0, linhas = 1}) {
  const y = new Float64Array(linhas * N), modulos = new Float64Array(linhas * N), R = Float32Array.from(W), a = new Float64Array(N), possiveis = [];
  const media = (b, n) => { let s = 0; for (let k = b; k < b + G; k++) s += Math.abs(R[k * N + n]); return s / G; };
  if (pot) {
    let maior = 0; for (let b = 0; b < K; b += G) for (let n = 0; n < N; n++) maior = Math.max(maior, media(b, n));
    const E = Math.ceil(Math.log2(maior));
    for (let i = 0; i < 16; i++) if (pot === 1) possiveis.push(2 ** (E - i)); else for (let j = i; j < 16; j++) possiveis.push(2 ** (E - i) + 2 ** (E - j));
  }
  const potencia = v => { let m = possiveis[0]; for (const p of possiveis) if (Math.abs(p - v) < Math.abs(m - v)) m = p; return m; };
  for (let m = 0; m < M; m++) for (let b = 0; b < K; b += G) {
    for (let n = 0; n < N; n++) a[n] = pot ? potencia(media(b, n)) : Math.f16round(Math.fround(media(b, n)));
    for (let k = b; k < b + G; k++) for (let n = 0; n < N; n++) {
      const w = R[k * N + n] < 0 ? -a[n] : a[n]; R[k * N + n] -= w;
      for (let l = 0; l < linhas; l++) { const v = x[l * K + k] * w; y[l * N + n] += v; modulos[l * N + n] += Math.abs(v); }
    }
  }
  for (let l = 0; l < linhas; l++) for (let j = 0; j < r; j++) {
    let t = 0, tm = 0; for (let k = 0; k < K; k++) { const v = x[l * K + k] * Math.f16round(U[k * r + j]); t += v; tm += Math.abs(v); }
    for (let n = 0; n < N; n++) { const v = Math.f16round(V[j * N + n]); y[l * N + n] += t * v; modulos[l * N + n] += tm * Math.abs(v); }
  }
  return Object.assign(y, {modulos});
}

// Operações da parte binária por vetor de saída (uma linha de x), sem contar somas com o zero inicial
function conta({K, N, G = 32, M = 1, pot = 0, lut}) {
  const escalas = K / G * N * M, parcelas = lut ? K / 4 : K; // parcelas somadas por saída e por base
  return {
    mult: pot ? 0 : escalas, somas: N * (M * parcelas - 1) + (pot === 2 ? escalas : 0) + (lut ? 3 * K : 0), // 3K = montar a tabela
    expoente: pot ? pot * escalas + N : 0, xor: lut ? 0 : K * N * M, leituras: lut ? parcelas * N * M : 0,
    bytes: K * N * M / 8 + escalas * [2, .5, 1][pot],
  };
}

// ---------- kernels de comparação: 4 saídas por invocação e colunas contíguas, o arranjo mais rápido aqui entre os testados ----------
const wgsl = (bufs, corpo) => bufs.map((b, i) => `@group(0) @binding(${i}) var<storage,${i < bufs.length - 1 ? 'read' : 'read_write'}> ${b};\n`).join('')
  + `@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3<u32>) {${corpo}}`;
const wgslF32 = K => wgsl(['x:array<vec4<f32>>', 'w:array<vec4<f32>>', 'y:array<vec4<f32>>'], `
  var p = id.x*${K}u; var s = vec4(0.0);
  for (var k = 0u; k < ${K / 4}u; k++) { let a = x[k]; s += a.x*w[p] + a.y*w[p+1u] + a.z*w[p+2u] + a.w*w[p+3u]; p += 4u; }
  y[id.x] = s;`);
// 4 bits como no decoder_q4f16 do modelo: blocos de 32, escala f16, zero de 4 bits; soma[b] = Σx do bloco, feita uma vez por x
const wgslQ4 = K => wgsl(['x:array<vec4<f32>>', 'w:array<vec4<u32>>', 'esc:array<vec2<u32>>', 'zero:array<u32>', 'soma:array<f32>', 'y:array<vec4<f32>>'], `
  var p = id.x*${K / 8}u; var q = id.x*${K / 32}u; var k = 0u; var r = vec4(0.0);
  for (var b = 0u; b < ${K / 32}u; b++) {
    var s = vec4(0.0);
    for (var c = 0u; c < 4u; c++) { let a = w[p]; p++; let u = x[k]; let v = x[k+1u]; k += 2u;
      ${[0, 1, 2, 3, 4, 5, 6, 7].map(j => `s += ${j < 4 ? 'u' : 'v'}.${'xyzw'[j & 3]}*vec4<f32>((a>>vec4(${4 * j}u))&vec4(15u));`).join(' ')} }
    let h = esc[q]; let z = vec4<f32>((vec4(zero[q>>1u] >> ((q&1u)<<4u)) >> vec4(0u,4u,8u,12u)) & vec4(15u)); q++;
    r += (s - soma[b]*z)*vec4(unpack2x16float(h.x), unpack2x16float(h.y));
  }
  y[id.x] = r;`);
function quatroBits(W, K, N, x) { // mínimo e máximo de cada bloco; devolve os buffers e a referência em f64
  const B = K / 32, lim = v => Math.min(15, Math.max(0, Math.round(v))), ref = new Float64Array(N);
  const w = new Uint32Array(N * K / 8), esc = new Uint32Array(N * B / 2), zero = new Uint32Array(N * B / 8), soma = new Float32Array(B);
  for (let k = 0; k < K; k++) soma[k >> 5] += x[k];
  for (let b = 0; b < B; b++) for (let n = 0; n < N; n++) {
    let min = 0, max = 0; for (let k = b * 32; k < b * 32 + 32; k++) { const v = W[k * N + n]; if (v < min) min = v; if (v > max) max = v; }
    const h = paraF16((max - min) / 15), e = deF16(h), z = lim(-min / e), j = ((n >> 2) * B + b) * 4 + (n & 3);
    esc[j >> 1] |= h << (j & 1) * 16; zero[j >> 3] |= z << (j & 7) * 4;
    for (let k = b * 32; k < b * 32 + 32; k++) {
      const v = lim(W[k * N + n] / e + z); w[((n >> 2) * K / 8 + (k >> 3)) * 4 + (n & 3)] |= v << (k & 7) * 4; ref[n] += x[k] * (v - z) * e;
    }
  }
  return {dados: [w, esc, zero, soma], ref};
}

// ---------- partes ----------
const confere = (rotulo, e, pior) => { // reprova se passar do limite e guarda o pior visto
  if (!(e.local < LIMITE)) falhas.push(`${rotulo}: ${e.local}`); for (const k in pior) pior[k] = Math.max(pior[k], e[k]);
};
const partes = {
  async real({d, load, log, args}) {
    const casos = args.casos ?? [{M: 1}, {M: 2}, {r: 64}, {G: 128}, {pot: 1}, {pot: 2}, {M: 2, pot: 1, r: 64}, {M: 2, G: 64, pot: 2}], pior = {rel: 0, local: 0};
    for (const mat of args.matrizes ?? padrao) {
      const [K, N] = matrizes[mat], W = new Float32Array(await load(`/data/mats/${mat}.f32`)), s = sorteia(7), x = normal(K, s);
      for (const caso of casos) {
        const {r = 0} = caso, o = {...caso, U: normal(K * r, s, .02), V: normal(r * N, s, .02)}, ref = referencia(W, K, N, x, o), {q} = binariza(W, K, N, o);
        for (const lut of [false, true]) {
          const nu = await criaNucleo(d, q, {...o, lut}), e = desvio(await roda(d, nu, x, N), ref), rotulo = nome({...o, lut}); nu.destroi();
          confere(`real ${mat} ${rotulo}`, e, pior);
          log(mat.padEnd(18), rotulo.padEnd(34), 'erro relativo', e.rel.toExponential(1), ' pior saída', e.local.toExponential(1));
        }
      }
    }
    return pior;
  },

  async sorteio({d, args}) {
    const s = sorteia(args.semente ?? 1), um = v => v[s() * v.length | 0], total = args.n ?? 80, pior = {rel: 0, local: 0};
    for (let i = 0; i < total; i++) {
      const G = um([32, 64, 128]), K = G * um([1, 2, 3, 5]), N = um([1, 4, 16, 63, 64, 65, 130, 200]), r = um([0, 0, 1, 7, 64, 256]), linhas = um([1, 1, 3]);
      const o = {G, M: um([1, 2, 3, 4]), pot: um([0, 1, 2]), lut: s() < .5, r, linhas, U: normal(K * r, s, .1), V: normal(r * N, s, .1)};
      const rala = s() < .33, W = normal(K * N, s, 10 ** (s() * 6 - 3)).map((v, i) => rala && i && s() < .95 ? 0 : v);
      const x = normal(K * linhas, s, 10 ** (s() * 8 - 4)).map(v => s() < .2 ? 0 : s() < .1 ? v * 1e-42 : v);
      const nu = await criaNucleo(d, binariza(W, K, N, o).q, o), e = desvio(await roda(d, nu, x, N, linhas), referencia(W, K, N, x, o)); nu.destroi();
      confere(`sorteio ${i} K=${K} N=${N} linhas=${linhas} ${nome(o)}`, e, pior);
    }
    return {casos: total, ...pior}; // rel pode ser grande quando N = 1 e a soma se cancela; quem decide é local
  },

  async bordas({d}) {
    const s = sorteia(3), out = {};
    // f16: os 65536 padrões e um milhão de f32 quaisquer contra o Float16Array do navegador
    const h = new Uint16Array(1), f16 = new Float16Array(h.buffer), u32 = new Uint32Array(1), f32 = new Float32Array(u32.buffer); let f = 0;
    for (let i = 0; i < 65536; i++) { h[0] = i; if ((i & 0x7c00) !== 0x7c00 && (deF16(i) !== f16[0] || paraF16(f16[0]) !== i)) f++; }
    for (let i = 0; i < 1e6; i++) { u32[0] = s() * 2 ** 32; if (f32[0] === f32[0]) { f16[0] = f32[0]; if (paraF16(f32[0]) !== h[0]) f++; } }
    out['divergências em f16'] = f; if (f) falhas.push('f16');
    // x nulo tem de dar y = 0 exato. Sem o teste de zero de pot2 isso falha, e a verificação tem de perceber
    const K = 128, N = 64, o = {M: 2, pot: 2}, W = normal(K * N, s, .02), {q} = binariza(W, K, N, o), x = normal(K, s).fill(0, 32, 96), ref = referencia(W, K, N, x, o);
    const semTeste = comShader(d, code => {
      const c = code.replace(/select\((\S+), b\+d, .*\)\);/, 'b+d);'); if (c === code && code.includes('fn pot2')) falhas.push('defeito não plantado'); return c;
    });
    for (const lut of [false, true]) for (const [rotulo, dev] of [['normal', d], ['sem teste de zero', semTeste]]) {
      const nu = await criaNucleo(dev, q, {lut}), zero = (await roda(d, nu, new Float32Array(K), N)).every(v => v === 0), e = desvio(await roda(d, nu, x, N), ref).local;
      out[`${rotulo}, ${lut ? 'tabela' : 'XOR'}`] = {'x=0 dá y=0': zero, 'erro com 2 blocos nulos': e};
      if ((zero && e < LIMITE) !== (rotulo === 'normal')) falhas.push(`zeros, ${rotulo}, lut=${lut}`);
    }
    // sensibilidade: em K = 2048, um só sinal trocado, ou uma só escala errada no último bit, tem de passar do limite
    const Z = normal(2048 * 64, s, .02), z = normal(2048, s), certo = binariza(Z, 2048, 64).q, refz = referencia(Z, 2048, 64, z, {});
    for (const campo of [null, 'bits', 'alfa']) {
      const errado = {...certo}; if (campo) (errado[campo] = certo[campo].slice())[0] ^= 1;
      const e = desvio(await roda(d, await criaNucleo(d, errado), z, 64), refz); out[campo ? `1 bit trocado em ${campo}` : 'K=2048 sem defeito'] = e;
      if (e.local < LIMITE === !!campo) falhas.push(`sensibilidade, ${campo}: ${e.local}`);
    }
    // bases vindas de fora, gravadas com gravaBase: sinais e escalas sorteados, sem relação com o guloso
    for (const pot of [0, 1, 2]) {
      const fora = vazio(K, N, {M: 2, pot}), y = Object.assign(new Float64Array(N), {modulos: new Float64Array(N)}), rotulo = `bases de fora, pot=${pot}`;
      for (const m of [0, 1]) {
        const S = normal(K * N, s), a = Float64Array.from({length: K / 32 * N}, () => (s() + .01) / (m + 1)); gravaBase(fora, m, S, a); // 'a' volta arredondada
        for (let k = 0; k < K; k++) for (let n = 0; n < N; n++) {
          const v = (S[k * N + n] < 0 ? -x[k] : x[k]) * a[(k >> 5) * N + n]; y[n] += v; y.modulos[n] += Math.abs(v);
        }
      }
      confere(rotulo, out[rotulo] = desvio(await roda(d, await criaNucleo(d, fora), x, N), y));
    }
    // 100 linhas de uma vez; e o que não cabe ou não faz sentido tem de virar um erro claro, não uma falha da GPU nem um resultado errado
    const X = normal(2048 * 100, s), p = {G: 64, pot: 1, linhas: 100}, nu = await criaNucleo(d, binariza(Z, 2048, 64, p).q, p);
    confere('100 linhas', out['100 linhas'] = desvio(await roda(d, nu, X, 64, 100), referencia(Z, 2048, 64, X, p)));
    const um = new Float32Array(32).fill(1), mini = () => vazio(32, 1, {M: 2, pot: 1});
    for (const f of [() => criaNucleo(d, vazio(7680, 64), {linhas: 1100}), async () => vazio(2048, 64, {G: 48}), async () => nu.forward(null, null, null, 101),
      async () => gravaBase(mini(), 1, um, [1]), async () => gravaBase(mini(), 0, um, [-1])])
      if (!await f().then(() => 0, e => /limite|múltiplo|até|base 0/.test(e.message))) falhas.push(`faltou recusar: ${f}`);
    return out;
  },

  async custo({d, log}) {
    const K = 2048, N = 7680, um = new Float32Array(K).fill(1), out = {};
    const anota = (rotulo, c) => { out[rotulo] = c; log(rotulo.padEnd(30), Object.entries(c).map(([k, v]) => `${k} ${v.toLocaleString('pt-BR')}`).join(' | ')); };
    anota('densa f16', {mult: K * N, somas: N * (K - 1), bytes: 2 * K * N}); // esta e a de 4 bits: só por fórmula
    anota('4 bits (formato do modelo)', {mult: N * (K + K / 16), somas: N * (K + K / 32 - 1) + K - K / 32, bytes: K * N / 2 + K / 32 * N * 2.5});
    for (const M of [1, 2]) for (const [lut, pot] of [[false, 0], [true, 0], [true, 1], [true, 2]]) {
      const c = conta({K, N, M, pot, lut}), q = vazio(K, N, {M, pot}), rotulo = nome({M, lut, pot}), visto = []; anota(rotulo, c);
      for (let i = 0; i < 3; i++) { // i-ésimo contador, somado em todas as saídas: parcelas, escalas aplicadas, somas no expoente
        const nu = await criaNucleo(comShader(d, code => {
          // fora comentários e endereços, só pode haver '*' no passo binário (o que tem 'fn escala') e só com α em f16
          const vezes = code.replace(/\/\/.*/g, '').replace(/(g\.[xy]|t|k|\(g\.x\*64u\+i\))\*\d+u/g, '').includes('*'), binario = code.includes('fn escala');
          if (vezes !== (binario && !pot)) falhas.push(`${rotulo}: multiplicação ${vezes ? 'sobrando' : 'faltando'}`);
          return !binario ? code : 'var<private> n0:u32; var<private> n1:u32; var<private> n2:u32;\n' + code.replace(/s\d \+= (x\[|bitcast)/g, 'n0 += 1u; $&')
            .replace(/r \+= escala/g, 'n1 += 1u; $&').replace('let b = bitcast<', 'n2 += 1u; $&').replace(/= r(\[\d\])?;/g, `= f32(n${i});`);
        }), q, {lut});
        visto.push((await roda(d, nu, um, N)).reduce((a, b) => a + b, 0)); nu.destroi();
        if (nu.bytes !== c.bytes || nu.bytes !== q.bits.byteLength + q.alfa.byteLength - 4) falhas.push(`${rotulo}: bytes`);
      }
      const certo = [c.leituras + c.xor, K / 32 * N * M, c.expoente]; if (`${visto}` !== `${certo}`) falhas.push(`${rotulo}: contou ${visto} em vez de ${certo}`);
    }
    anota('+ posto r=64', {mult: 64 * (K + N), somas: 64 * (K - 1) + 64 * N, bytes: 2 * 64 * (K + N)});
    return out;
  },

  async erro({load, log, args}) {
    const out = {};
    for (const mat of args.matrizes ?? padrao) {
      const [K, N] = matrizes[mat], W = new Float32Array(await load(`/data/mats/${mat}.f32`)), total = norma(W);
      for (const G of args.G ?? [32, 64, 128]) for (const M of args.M ?? [1, 2]) {
        const e = [0, 1, 2].map(pot => norma(binariza(W, K, N, {G, M, pot}).R) / total); out[`${mat} G=${G} M=${M}`] = e;
        log(mat.padEnd(18), `G=${G} M=${M}`.padEnd(10), `α f16 ${e[0].toFixed(4)} | 1 potência ${e[1].toFixed(4)} | 2 potências ${e[2].toFixed(4)}`);
      }
    }
    return out;
  },

  // Rodadas intercaladas, porque a máquina é compartilhada. globalThis.relogio, se existir, troca o relógio pelo tempo de CPU do processo de GPU
  async tempo({d, load, log, args}) {
    const mat = args.matriz ?? padrao[0], [K, N] = matrizes[mat], W = new Float32Array(await load(`/data/mats/${mat}.f32`)), s = sorteia(7), x = normal(K, s);
    const X = buffer(d, x), Y = buffer(d, 4 * N), vezes = args.vezes ?? 1, agora = globalThis.relogio ?? (() => performance.now()), ks = [];
    const compara = async (rotulo, code, bufs, ref) => {
      const tubo = await d.createComputePipelineAsync({layout: 'auto', compute: {module: d.createShaderModule({code})}});
      const liga = d.createBindGroup({layout: tubo.getBindGroupLayout(0), entries: [X, ...bufs, Y].map((buffer, binding) => ({binding, resource: {buffer}}))});
      ks.push({rotulo, ref, ms: [], vai: p => { p.setPipeline(tubo); p.setBindGroup(0, liga); p.dispatchWorkgroups(N / 256); }});
    };
    const w = d.createBuffer({size: 4 * K * N, usage: U.STORAGE, mappedAtCreation: true}), wm = new Float32Array(w.getMappedRange()), ref = new Float64Array(N);
    for (let k = 0; k < K; k++) for (let n = 0; n < N; n++) { wm[((n >> 2) * K + k) * 4 + (n & 3)] = W[k * N + n]; ref[n] += x[k] * W[k * N + n]; }
    w.unmap(); await compara('densa f32', wgslF32(K), [w], ref);
    const q4 = quatroBits(W, K, N, x); await compara('4 bits', wgslQ4(K), q4.dados.map(v => buffer(d, v)), q4.ref);
    const UV = {U: normal(K * 64, s, .02), V: normal(64 * N, s, .02), r: 64};
    for (const c of [{lut: false}, {}, {pot: 1}, {pot: 2}, {lut: false, M: 2}, {M: 2}, {M: 2, pot: 1}, {pot: 1, ...UV}]) {
      const o = {lut: true, ...c}, nu = await criaNucleo(d, binariza(W, K, N, o).q, o); ks.push({rotulo: nome(o), ms: [], vai: p => nu.forward(p, X, Y)});
    }
    for (let i = 0; i <= (args.rodadas ?? 12); i++) for (const k of ks) { // a rodada 0 compila e confere os kernels de comparação
      const e = d.createCommandEncoder(), p = e.beginComputePass(); for (let j = 0; j < vezes; j++) k.vai(p); p.end();
      const t = await agora(); d.queue.submit([e.finish()]); await d.queue.onSubmittedWorkDone(); const ms = (await agora() - t) / vezes;
      if (i) k.ms.push(ms); else if (k.ref) { const e = desvio(await le(d, Y), k.ref).rel; if (!(e < 2e-6)) falhas.push(`${k.rotulo}: ${e}`); }
    }
    return Object.fromEntries(ks.map(({rotulo, ms}) => {
      ms.sort((a, b) => a - b); const [min, med] = [ms[0], ms[ms.length >> 1]].map(v => +v.toFixed(1));
      log(rotulo.padEnd(34), 'mínimo', `${min}`.padStart(6), 'ms   mediana', `${med}`.padStart(6), 'ms'); return [rotulo, {min, med}];
    }));
  },
};

export default async ({args, load, log}) => {
  // device próprio, sem pedir limite nem extensão: o mínimo que todo aparelho com WebGPU oferece
  const d = await (await navigator.gpu.requestAdapter()).requestDevice(), l = d.limits; d.onuncapturederror = e => falhas.push(e.error.message);
  const out = {limites: [l.maxStorageBufferBindingSize, l.maxComputeInvocationsPerWorkgroup, l.maxStorageBuffersPerShaderStage, l.maxBufferSize], extensoes: [...d.features]};
  for (const p of args.partes ?? Object.keys(partes)) {
    const t = performance.now(); log('--', p); out[p] = await partes[p]({d, load, log, args}); log(`   ${p}: ${((performance.now() - t) / 1000).toFixed(1)} s`);
  }
  await d.queue.onSubmittedWorkDone(); if (falhas.length) throw Error('FALHAS:\n' + [...new Set(falhas)].slice(0, 20).join('\n'));
  return out;
};
