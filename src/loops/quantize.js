// quantize.js: aproxima uma matriz de pesos por "1 bit + LoRA", em laço, na placa de vídeo (WebGPU). Sem gradiente e sem treino.
//
//   W [K entradas, N saídas]  ~  Σm αm·Bm + U·V      Bm = ±1, 1 bit por peso;  αm > 0, um por saída e por bloco de G entradas seguidas
//
// Cada passe do laço faz três contas; as três são de mínimos quadrados, por isso o erro ‖W - Σ α·B - U·V‖ nunca sobe:
//   1. R = W - U·V
//   2. binariza R.  M = 1: B = sinal de R e α = média de |R| no bloco, que é a resposta exata.
//      M > 1: parte dos α do passe anterior e alterna 4 vezes "melhores α para estes sinais" (sistema M x M por bloco)
//      e "melhores sinais para estes α" (o mais próximo dos 2^M níveis).
//   3. U·V = correção de posto r para E = W - Σ α·B, por iteração de potência em bloco que parte do V do passe anterior:
//      Y = E·V';  U = Y ortonormalizado (Cholesky da matriz r x r Y'Y: essa parte pequena é feita na CPU, em float64);  V = U'·E
//
// O laço é desta matriz e para sozinho: quando um passe baixa o erro em menos de 'queda' (0,001 = 0,1% do valor dele), ou em 'passes', o máximo.
//
//   const q = await quantiza(device, W, K, N, {M: 1, G: 128, r: 64, passes: 20, queda: .001});
//   q = {K, N, M, G, r, passes, bits, alfa, U, V, erros, ms}
//     passes quantos passes foram feitos
//     bits   Uint32Array   [((t·K/32 + (k >> 5))·M + m)·64 + i], bit k & 31;  1 = peso negativo.   t = n >> 6, i = n & 63
//     alfa   Float32Array  [((t·K/G + b)·M + m)·64 + i], b = bloco de entradas
//     U, V   Float32Array  [K,r] e [r,N], por linhas
//     erros  ‖W - aproximação‖ / ‖W‖ medido (não estimado) depois de cada passe;   ms  duração de cada passe
//
// loraAntes: true faz U·V sair da própria W, antes do 1º passe, e não do que os sinais erraram. São as mesmas contas noutra ordem, e o laço
// para num erro menor: 0,123 em vez de 0,139 no k_proj da camada 2, com M = 3. O laço das medições, pesquisa/laco.py, também começa assim.
//
// Cabe nos limites PADRÃO do WebGPU: 6 buffers por shader, 128 invocações, até 13,3 KB de memória de grupo e 128 MB por buffer.
// Não usa subgroups nem shader-f16. Na placa ficam 2 cópias da matriz em float32 (W e E) e pouca coisa mais.
const S4 = 'vec4u(0u,1u,2u,3u)';
const vars = (...t) => t.map((s, i) => `@group(0) @binding(${i}) var<storage,${s[0] === '>' ? 'read_write' : 'read'}> ${s.replace(/^>/, '')};\n`).join('');

// Matrizes grandes: por linhas, 4 colunas por vec4f. Matrizes finas (U, V, Y; d x r): vec4f [(d >> 2)·r + j] = 4 linhas seguidas da coluna j.
// Um grupo de trabalho cuida de um ladrilho de 2048 pesos: G linhas (um bloco) x L colunas; cada invocação, de um pedaço de 4 x 4.
const ladrilho = (K, N, G, r) => `
const K = ${K}u; const N = ${N}u; const G = ${G}u; const R = ${r}u; const L = ${2048 / G}u;
fn resto(k:u32, n:u32) -> mat4x4f {   // X - U·V num pedaço; k e n contam de 4 em 4; a coluna t da mat4x4f é a linha t do pedaço
  let p = k*N+n;
  var m = mat4x4f(X[p], X[p+N/4u], X[p+N/4u*2u], X[p+N/4u*3u]);${r ? `
  for (var j=0u; j<R; j+=4u) {
    let u = k*R+j; let v = n*R+j;
    m -= mat4x4f(V[v],V[v+1u],V[v+2u],V[v+3u]) * transpose(mat4x4f(U[u],U[u+1u],U[u+2u],U[u+3u]));
  }` : ''}
  return m;
}`;

// α iniciais divididos pela média de |R|. M = 1: a própria média, exata. M > 1: os de um quantizador uniforme de 2^M níveis para uma
// distribuição normal. Saindo daí, 4 rodadas chegam mais perto do que saindo de um começo guloso (q_proj, M = 4, G = 32: 0,090 contra 0,107).
const INICIO = {1: '1.0, 0.0, 0.0, 0.0', 2: '1.248, 0.624, 0.0, 0.0', 3: '1.469, 0.734, 0.367, 0.0', 4: '1.680, 0.840, 0.420, 0.210'};

// Passos 1 e 2: lê W, U e V; escreve os sinais S, as escalas A e E = W - Σ α·B
const wgslBinariza = ({K, N, M, G, r, inicio}) => vars('X:array<vec4f>', '>S:array<u32>', '>A:array<f32>', '>E:array<vec4f>', ...r ? ['U:array<vec4f>', 'V:array<vec4f>'] : []) + ladrilho(K, N, G, r) + `
const M = ${M}u; const Z = ${2 ** M}u;
const P = ${M * (M + 1) / 2}u;              // somas parciais que cada invocação publica
const Q = G/16u;                // invocações por coluna: cada uma cuida de 16 linhas
var<workgroup> x: array<f32, 2048>;    // R neste ladrilho, coluna por coluna; no fim, Σ α·B
var<workgroup> p: array<f32, 128u*P>;
var<private> nivel: array<f32, Z>;    // os 2^M valores que um bloco sabe representar; bit m do índice = 1 quer dizer Bm = -1

fn bitsDe(z:u32) -> vec4u { return (vec4u(z) >> ${S4}) & vec4u(1u); }
fn niveis(a:vec4f) { for (var z=0u; z<Z; z++) { nivel[z] = dot(a, 1.0 - 2.0*vec4f(bitsDe(z))); } }
fn perto(v:f32) -> u32 {${M === 1 ? ' return u32(v < 0.0); }' : `
  var q = 0u; var d = abs(v-nivel[0]);
  for (var z=1u; z<Z; z++) { let e = abs(v-nivel[z]); if (e < d) { d = e; q = z; } }
  return q;
}`}
fn soma(i:u32, j:u32) -> f32 {          // junta a parcela j das invocações que cuidam da mesma coluna
  var s = 0.0; for (var q=0u; q<Q; q++) { s += p[(i/Q*Q+q)*P+j]; } return s;
}
fn lugar(n:u32, linha:u32, linhas:u32) -> u32 { return ((n>>6u)*linhas + linha)*M*64u + (n&63u); }   // some 64·m
${M > 1 ? `
// α de mínimos quadrados para os sinais atuais: (B·B' + e·I)·a = B·x + e·antes, por eliminação. O termo e deixa o sistema sempre
// solúvel (dois B iguais, bloco nulo) e não estraga a garantia de descida. α negativo é o mesmo que trocar todos os sinais de Bm.
fn escalas(i:u32, antes:vec4f) -> vec4f {
  const e = 1e-3*f32(G);
  var h: array<vec4f, 4>; var y = vec4f(); var a = vec4f(); var j = M;
  for (var m=0u; m<M; m++) {
    y[m] = soma(i,m) + e*antes[m]; h[m][m] = f32(G) + e;
    for (var l=0u; l<m; l++) { let s = soma(i,j); h[m][l] = s; h[l][m] = s; j++; }
  }
  for (var m=0u; m<M; m++) { for (var l=m+1u; l<M; l++) { let f = h[l][m]/h[m][m]; h[l] -= f*h[m]; y[l] -= f*y[m]; } }
  for (var m=M; m>0u; m--) { a[m-1u] = (y[m-1u] - dot(h[m-1u],a)) / h[m-1u][m-1u]; }
  return abs(a);
}` : ''}
@compute @workgroup_size(128) fn main(@builtin(workgroup_id) w:vec3u, @builtin(local_invocation_index) i:u32) {
  // passo 1, em pedaços de 4 x 4
  let k = w.y*(G/4u) + i/(L/4u); let n = w.x*(L/4u) + i%(L/4u); let dentro = n < N/4u;
  let c0 = n%(L/4u)*4u*G + k%(G/4u)*4u;    // lugar do pedaço em x
  if (dentro) { let m = resto(k,n); for (var t=0u; t<4u; t++) { for (var c=0u; c<4u; c++) { x[c0+c*G+t] = m[t][c]; } } }
  workgroupBarrier();
  // passo 2: agora cada invocação cuida de 16 linhas seguidas de uma coluna, x[16·i ...]
  let col = w.x*L + i/Q; let la = lugar(col, w.y, K/G); var a = vec4f(); var b = vec4u();
${inicio ? `  var s = 0.0; for (var t=0u; t<16u; t++) { s += abs(x[i*16u+t]); }
  p[i*P] = s; workgroupBarrier(); a = vec4f(${INICIO[M]})*(soma(i,0u)/f32(G)); workgroupBarrier();` : `  for (var m=0u; m<M; m++) { a[m] = A[la+64u*m]; }`}
${M > 1 ? `  for (var v=0u; v<4u; v++) {
    niveis(a); var c = vec4f(); b = vec4u();
    for (var t=0u; t<16u; t++) { let y = x[i*16u+t]; let s = bitsDe(perto(y)); c += y*(1.0 - 2.0*vec4f(s)); b |= s<<vec4u(t); }
    var j = M;
    for (var m=0u; m<M; m++) { p[i*P+m] = c[m]; for (var l=0u; l<m; l++) { p[i*P+j] = 16.0 - 2.0*f32(countOneBits(b[m]^b[l])); j++; } }
    workgroupBarrier(); a = escalas(i, a); workgroupBarrier();
  }
  b = vec4u();` : ''}
  niveis(a);
  for (var t=0u; t<16u; t++) { let z = perto(x[i*16u+t]); x[i*16u+t] = nivel[z]; b |= bitsDe(z)<<vec4u(t); }
  for (var m=0u; m<M; m++) { p[i*P+m] = f32(b[m]); }   // 16 bits cabem exatos num f32
  workgroupBarrier();
  if (i%2u == 0u) {               // 2 invocações formam uma palavra de 32 linhas
    let q = lugar(col, w.y*(G/32u) + i%Q/2u, K/32u);
    for (var m=0u; m<M; m++) { S[q+64u*m] = u32(p[i*P+m]) | (u32(p[(i+1u)*P+m])<<16u); }
  }
  if (i%Q == 0u) { for (var m=0u; m<M; m++) { A[la+64u*m] = a[m]; } }
  if (dentro) { for (var t=0u; t<4u; t++) { let c = c0+t; let q = k*N+n+t*(N/4u); E[q] = X[q] - vec4f(x[c], x[c+G], x[c+2u*G], x[c+3u*G]); } }
}`;

// ‖X - U·V‖², uma parcela por ladrilho; o total é somado na CPU, em float64
const wgslErro = (K, N, G, r) => vars('X:array<vec4f>', '>D:array<f32>', ...r ? ['U:array<vec4f>', 'V:array<vec4f>'] : []) + ladrilho(K, N, G, r) + `
var<workgroup> p: array<f32, 128>;
@compute @workgroup_size(128) fn main(@builtin(workgroup_id) w:vec3u, @builtin(num_workgroups) nw:vec3u, @builtin(local_invocation_index) i:u32) {
  let k = w.y*(G/4u) + i/(L/4u); let n = w.x*(L/4u) + i%(L/4u);
  if (n < N/4u) { let m = resto(k,n); p[i] = dot(m[0],m[0]) + dot(m[1],m[1]) + dot(m[2],m[2]) + dot(m[3],m[3]); }
  workgroupBarrier();
  if (i == 0u) { var s = 0.0; for (var q=0u; q<128u; q++) { s += p[q]; } D[w.y*nw.x+w.x] = s; }
}`;

// Produtos com uma matriz fina de r colunas: Y [K,r] = X·F, ou, com t = true, Y [N,r] = X'·F.   X é [K,N]
const wgslProduto = (K, N, r, t) => vars('X:array<vec4f>', 'F:array<vec4f>', '>Y:array<vec4f>') + `
@compute @workgroup_size(${Math.min(16, r / 4)},8) fn main(@builtin(global_invocation_id) g:vec3u) {
  if (g.x >= ${r / 4}u || g.y >= ${(t ? N : K) / 4}u) { return; }
  var y = mat4x4f(); let j = g.x*4u;
  for (var i=0u; i<${(t ? K : N) / 4}u; i++) {
    let p = ${t ? `i*${N}u + g.y` : `g.y*${N}u + i`}; let q = i*${r}u + j;
    let x = mat4x4f(X[p], X[p+${N / 4}u], X[p+${N / 2}u], X[p+${N / 4 * 3}u]);   // 4 linhas x 4 colunas de X
    y += ${t ? 'x' : 'transpose(x)'} * mat4x4f(F[q], F[q+1u], F[q+2u], F[q+3u]);
  }
  for (var c=0u; c<4u; c++) { Y[g.y*${r}u+j+c] = y[c]; }
}`;

// Y'·Y [r,r] (só a metade de cima) e U = Y·T, com T triangular superior
const wgslGram = (K, r) => vars('Y:array<vec4f>', '>D:array<f32>') + `
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) g:vec3u) {
  if (g.x >= ${r}u || g.y > g.x) { return; }
  var s = 0.0; for (var k=0u; k<${K / 4}u; k++) { s += dot(Y[k*${r}u+g.x], Y[k*${r}u+g.y]); }
  D[g.y*${r}u+g.x] = s;
}`;
const wgslBase = (K, r) => vars('Y:array<vec4f>', 'T:array<f32>', '>U:array<vec4f>') + `
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) g:vec3u) {
  if (g.x >= ${r}u || g.y >= ${K / 4}u) { return; }
  var s = vec4f(); for (var i=0u; i<=g.x; i++) { s += Y[g.y*${r}u+i]*T[i*${r}u+g.x]; }
  U[g.y*${r}u+g.x] = s;
}`;

// S = Y'Y = L·L'  ->  T = (L')^-1, que deixa as colunas de Y·T ortonormais. Coluna que depende das outras vira zero.
// 'menor' é o menor pivô relativo: perto de 0 quer dizer colunas quase paralelas, e vale ortonormalizar outra vez.
function cholesky(S, r) {
  const L = new Float64Array(r * r), T = new Float32Array(r * r), X = new Float64Array(r); let menor = 1;
  for (let j = 0; j < r; j++) for (let i = j; i < r; i++) {
    let s = S[j * r + i]; for (let l = 0; l < j; l++) s -= L[i * r + l] * L[j * r + l];
    if (i === j) { const d = s / (S[j * r + j] || 1); if (d > 1e-5) { L[j * r + j] = Math.sqrt(s); menor = Math.min(menor, d); } }
    else L[i * r + j] = L[j * r + j] && s / L[j * r + j];
  }
  for (let j = 0; j < r; j++) for (let i = j; i < r; i++) { // coluna j de L^-1 = linha j de T
    let s = +(i === j); for (let l = j; l < i; l++) s -= L[i * r + l] * X[l];
    X[i] = L[i * r + i] && s / L[i * r + i]; T[j * r + i] = X[i];
  }
  return {T, menor};
}

export async function quantiza(device, W, K, N, {M = 1, G = 128, r = 64, passes = 20, queda = .001, rodadas = 1, loraAntes = false, C, Cinv, aoPassar} = {}) {
  const lim = device.limits.maxStorageBufferBindingSize, meus = [];
  if (W.length !== K * N) throw Error(`a matriz tem ${W.length} números, mas ${K} x ${N} pede ${K * N}`);
  if (![1, 2, 3, 4].includes(M) || ![32, 64, 128].includes(G) || K % G || N % 4) throw Error('use M de 1 a 4, G = 32, 64 ou 128, K múltiplo de G e N múltiplo de 4');
  if (r % 4 || r < 0 || r > Math.min(K, N)) throw Error('r precisa ser múltiplo de 4 e não passar de K nem de N');
  if (!C !== !Cinv || C && (C.length !== K * K || Cinv.length !== K * K)) throw Error('C e Cinv andam juntas e são [K,K]');
  if (4 * K * Math.max(N, C ? K : 0) > lim) throw Error(`a matriz não cabe num buffer de ${lim} bytes`);
  let w2 = 0; for (let i = 0; i < W.length; i++) w2 += W[i] * W[i];
  if (!(w2 > 0 && w2 < Infinity)) throw Error('a matriz é nula ou tem valores inválidos');

  const {STORAGE, COPY_SRC, COPY_DST, MAP_READ} = GPUBufferUsage;
  const cria = (n, dados) => { // n números de 32 bits
    const b = device.createBuffer({size: 4 * n, usage: STORAGE | COPY_SRC | COPY_DST, mappedAtCreation: !!dados}); meus.push(b);
    if (dados) { new dados.constructor(b.getMappedRange()).set(dados); b.unmap(); }
    return b;
  };
  const grava = f => { const e = device.createCommandEncoder(); f(e); device.queue.submit([e.finish()]); };
  const copia = (a, b) => grava(e => e.copyBufferToBuffer(a, 0, b, 0, a.size));
  const le = async (b, Tipo = Float32Array) => {
    const d = device.createBuffer({size: b.size, usage: MAP_READ | COPY_DST}); meus.push(d);
    copia(b, d); await d.mapAsync(GPUMapMode.READ); const v = new Tipo(d.getMappedRange().slice(0)); d.destroy(); return v;
  };
  const prepara = async (code, bufs, x, y) => { // devolve uma função que despacha o shader
    const p = await device.createComputePipelineAsync({layout: 'auto', compute: {module: device.createShaderModule({code})}});
    const g = device.createBindGroup({layout: p.getBindGroupLayout(0), entries: bufs.map((buffer, binding) => ({binding, resource: {buffer}}))});
    return () => grava(e => { const c = e.beginComputePass(); c.setPipeline(p); c.setBindGroup(0, g); c.dispatchWorkgroups(x, y); c.end(); });
  };
  const produto = (X, k, n, t, F, Y) => prepara(wgslProduto(k, n, r, t), [X, F, Y], Math.ceil(r / 4 / Math.min(16, r / 4)), Math.ceil((t ? n : k) / 32));

  let vigias = 2; device.pushErrorScope('validation'); device.pushErrorScope('out-of-memory');
  const vigia = () => { vigias--; return device.popErrorScope(); };
  try {
    const n64 = Math.ceil(N / 64) * 64, lx = Math.ceil(N * G / 2048), ly = K / G;
    const bW = cria(K * N, W), bE = cria(K * N), bS = cria(K / 32 * M * n64), bA = cria(K / G * M * n64), bD = cria(lx * ly);
    const liga = [bW, bS, bA, bE], forma = {K, N, M, G};
    let bU, bV, bY, bG, bT, bC, bI, bH;
    if (r) {
      const V0 = new Float32Array(N * r); let s = 1; for (let i = 0; i < V0.length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; V0[i] = s < 0 ? -1 : 1; } // ±1 ao acaso, sempre os mesmos
      bV = cria(N * r, V0); [bU, bY, bG, bT] = [K * r, K * r, r * r, r * r].map(n => cria(n));
      if (C) [bC, bI, bH] = [cria(K * K, C), cria(K * K, Cinv), cria(K * r)];
    }
    if (await vigia()) throw Error('faltou memória na placa de vídeo');
    const invalido = await vigia(); if (invalido) throw Error(invalido.message);

    loraAntes &&= r > 0;
    const primeiro = await prepara(wgslBinariza({...forma, r: loraAntes ? r : 0, inicio: true}), loraAntes ? [...liga, bU, bV] : liga, lx, ly);
    const seguinte = r || M > 1 ? await prepara(wgslBinariza({...forma, r, inicio: M === 1}), r ? [...liga, bU, bV] : liga, lx, ly) : primeiro;
    const erro = await prepara(wgslErro(K, N, G, r), r ? [bE, bD, bU, bV] : [bE, bD], lx, ly);
    let passo3 = () => {};
    if (r) {
      const Y = await produto(bE, K, N, false, bV, bY), V = await produto(bE, K, N, true, C ? bH : bU, bV);
      const gram = await prepara(wgslGram(K, r), [bY, bG], Math.ceil(r / 8), Math.ceil(r / 8)), base = await prepara(wgslBase(K, r), [bY, bT, bU], Math.ceil(r / 8), K / 32);
      // GANCHO para pesar o erro pelas entradas da camada. Com C'·C = H = X'X, o passo 3 passa a minimizar ‖C·(E - U·V)‖: entra C·E no lugar
      // de E, e no fim U = C^-1·U. C e Cinv são [K,K] por linhas. Só o passo 3 muda; 'erros' continua sendo o erro sem peso, que aí pode subir.
      const [cY, cU, iU] = C ? await Promise.all([produto(bC, K, K, false, bY, bH), produto(bC, K, K, true, bU, bH), produto(bI, K, K, false, bU, bY)]) : [];
      const ortonormaliza = async () => { // U = Y·T; de novo, se as colunas de Y eram quase paralelas
        for (let v = 0; v < 2; v++) {
          gram(); const {T, menor} = cholesky(await le(bG), r); device.queue.writeBuffer(bT, 0, T); base();
          if (menor > 1e-3) break;
          copia(bU, bY);
        }
      };
      passo3 = async rodadas => {
        for (let v = 0; v < rodadas; v++) { Y(); if (C) { cY(); copia(bH, bY); } await ortonormaliza(); if (C) cU(); V(); }
        if (C) { iU(); copia(bY, bU); }
      };
    }

    const erros = [], ms = [];
    if (!r && M === 1) passes = 1; // já é exato
    if (loraAntes) { copia(bW, bE); await passo3(4); }
    for (let p = 0; p < passes; p++) {
      const t = performance.now();
      if (p) seguinte(); else primeiro();
      await passo3(p || loraAntes ? rodadas : 4); // no 1º passe V ainda é um chute
      erro(); let s = 0; for (const d of await le(bD)) s += d;
      erros.push(Math.sqrt(s / w2)); ms.push(performance.now() - t);
      aoPassar?.(p + 1, passes, erros[p], ms[p]);
      if (p && !C && erros[p - 1] - erros[p] < queda * erros[p - 1]) break; // com C quem não sobe é o erro pesado: aí faz todos os passes
    }
    const U = new Float32Array(K * r), V = new Float32Array(r * N);
    if (r) {
      const u = await le(bU), v = await le(bV), em = (d, j) => ((d >> 2) * r + j) * 4 + (d & 3);
      for (let k = 0; k < K; k++) for (let j = 0; j < r; j++) U[k * r + j] = u[em(k, j)];
      for (let n = 0; n < N; n++) for (let j = 0; j < r; j++) V[j * N + n] = v[em(n, j)];
    }
    return {K, N, M, G, r, passes: erros.length, bits: await le(bS, Uint32Array), alfa: await le(bA), U, V, erros, ms};
  } finally {
    while (vigias) vigia().catch(() => {});
    for (const b of meus) b.destroy();
  }
}

// O caminho de volta, na CPU: Σ α·B + U·V [K,N] em float32. Serve de definição do formato e para conferir.
export function reconstroi({K, N, M, G, r, bits, alfa, U, V}) {
  const W = new Float32Array(K * N);
  for (let k = 0; k < K; k++) for (let n = 0; n < N; n++) {
    const i = n & 63, t = n >> 6; let s = 0;
    for (let m = 0; m < M; m++) {
      const a = alfa[((t * K / G + (k / G | 0)) * M + m) * 64 + i];
      s += bits[((t * K / 32 + (k >> 5)) * M + m) * 64 + i] >>> (k & 31) & 1 ? -a : a;
    }
    for (let j = 0; j < r; j++) s += U[k * r + j] * V[j * N + n];
    W[k * N + n] = s;
  }
  return W;
}
