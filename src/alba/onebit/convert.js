// O decodificador em 1 bit + LoRA. Cada matriz sai do primeiro lugar que a tiver: este aparelho; o site, já convertida; ou os pesos de
// 16 bits, que se baixam e se convertem aqui, na placa de vídeo, com um laço por matriz. Nos dois últimos casos ela é guardada assim que
// fica pronta: parar no meio não perde as anteriores
import { fetchRange, fromFloat16, Notice } from '../../loops/parts'
import { quantiza } from '../../loops/quantize.js'
import { copyOf, fill, own } from '../download.js'
import { G, graph, layout, R } from './format.js'
import PARTS from './parts.json'
import { patchOneBit } from './patch.js'
import { add, kept, open, plan, published, read, ready, write } from './store.js'

const real = new Float32Array(1), word = new Uint32Array(real.buffer)
/** O float16 mais próximo; no empate, o par. Por conta, porque nem todo navegador tem Float16Array. Não trata NaN */
export function toFloat16(value) {
  real[0] = value
  const x = word[0], sign = x >>> 16 & 0x8000, e = (x >>> 23 & 255) - 112
  if (e > 30) return sign | 0x7c00
  if (e < -10) return sign
  const small = e < 1, shift = small ? 14 - e : 13 // small: abaixo de 2^-14, o 1 que não se escreve entra na conta, e sobram menos bits
  const m = x & 0x7fffff | (small ? 0x800000 : 0), h = (small ? 0 : e << 10) + (m >>> shift), rest = m & (1 << shift) - 1, tie = 1 << shift - 1
  return sign | h + (rest > tie || (rest === tie && h & 1) ? 1 : 0)
}

/** Do que quantiza() devolve, com sinais e escalas em faixas de 64 saídas, para os bytes de format.js */
export function pack({ K, N, M, bits, alfa, U, V }) {
  const at = layout(K, N, M), bytes = new Uint8Array(at.size), part = ([start, size], Type) => new Type(bytes.buffer, start, size / Type.BYTES_PER_ELEMENT)
  const signs = part(at.signs, Uint32Array), scales = part(at.scales, Uint16Array), words = K / 32, blocks = K / G
  let w = 0, b = 0
  for (let m = 0; m < M; m++) for (let n = 0; n < N; n++) {
    const from = (line, lines) => (((n >> 6) * lines + line) * M + m) * 64 + (n & 63)
    for (let k = 0; k < words; k++) signs[w++] = ~bits[from(k, words)] // lá, 1 quer dizer negativo
    for (let k = 0; k < blocks; k++) scales[b++] = toFloat16(alfa[from(k, blocks)])
  }
  part(at.U, Uint16Array).set(U.map(toFloat16))
  part(at.V, Uint16Array).set(V.map(toFloat16))
  return bytes
}

/** A internet falha às vezes: tenta três vezes. Com uma recusa do servidor (Notice sem causa), não insiste */
async function insist(job, signal) {
  for (let n = 1; ; n++) {
    try { return await job() } catch (e) { if (n === 3 || signal?.aborted || (e instanceof Notice && !e.cause)) throw e }
    await new Promise(ok => setTimeout(ok, 1000 * n))
  }
}

/**
 * Baixa do site as matrizes que ele publica já convertidas, quatro por vez, e guarda cada uma. Elas ficam também em data; a que não vier
 * inteira fica de fora. count: quantas matrizes o modelo tem
 */
async function fetchReady(store, M, page, list, count, data, onBytes) {
  const queue = [...list]
  let done = count - list.length, failed = 0
  const work = async () => {
    for (let m; (m = queue.shift());) {
      const url = ready(page, M, m.id)
      let got = 0
      const tick = n => { got += n; onBytes(n, { done, count }) }
      try {
        const bytes = await insist(async () => {
          tick(-got)
          const reply = await fetch(url, { cache: 'no-store' })
          if (!reply.ok) throw new (reply.status === 404 ? Notice : Error)(`${reply.status} ao baixar ${url}`)
          return fill(new Uint8Array(m.size), reply.body, tick, url)
        })
        data.set(m.path, bytes)
        done++
        failed = 0
        await write(store, m, bytes).catch(e => console.warn('sem lugar para guardar', m.key, e)) // roda assim mesmo, e baixa de novo na próxima vez
      } catch (e) {
        tick(-got)
        console.warn('o site não entregou uma matriz já convertida', e)
        if (++failed === 8) queue.length = 0 // tantas seguidas: não vale esperar pelas outras
      }
    }
  }
  await Promise.all([work(), work(), work(), work()])
}

/** Converte as matrizes que faltam e guarda cada uma. onStep recebe a matriz, o passe e quanto da obra toda já foi: done de work, em bytes baixados e convertidos */
async function convert(store, M, all, missing, onStep) {
  const { quota = Infinity, usage = 0 } = await navigator.storage?.estimate?.().catch(() => {}) ?? {}
  if (quota - usage < add(missing.map(m => m.size))) throw Error(FULL) // o Chrome não conta quanto há de verdade: nele, só se descobre ao guardar
  const cost = list => 2 * add(list.map(m => m.bytes)), work = cost(all), before = all.length - missing.length
  const got = missing.map(() => 0), made = missing.map(() => 0)
  let at = 0, pass = 0, error = 0, device, lost = false
  const tell = () => onStep({
    index: before + at + 1, count: all.length, id: missing[at].id, got: got[at], size: missing[at].bytes, pass, error,
    done: work - cost(missing) + add(got) + add(made), work,
  })
  const leave = new AbortController()
  const start16 = i => {
    const { url, start, bytes } = missing[i]
    const raw = insist(async () => {
      const into = new Uint8Array(bytes)
      got[i] = 0
      await fetchRange(url, start, into, leave.signal, more => { got[i] += more; tell() })
      return into
    }, leave.signal)
    raw.catch(() => {}) // se falhar, só importa quando chegar a vez desta matriz
    return raw
  }
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
    device = await adapter.requestDevice() // bastam os limites padrão do WebGPU
    void device.lost.then(() => { lost = true })
    let next = start16(0)
    for (; at < missing.length; at++) {
      const m = missing[at]
      pass = error = 0
      tell()
      const W = fromFloat16(new Uint16Array((await next).buffer))
      next = at + 1 < missing.length ? start16(at + 1) : null // baixa a seguinte enquanto a placa trabalha; nunca há mais de duas na memória
      const q = await quantiza(device, W, m.K, m.N, { M, G, r: R, loraAntes: true, aoPassar(n, most, left) { made[at] = m.bytes * n / most; pass = n; error = left; tell() } })
      if (!(q.erros.at(-1) < 1)) throw Error('a placa de vídeo devolveu números inválidos')
      await write(store, m, pack(q)).catch(cause => { throw new Notice(FULL, { cause }) })
      made[at] = m.bytes
    }
  } catch (cause) {
    await new Promise(ok => setTimeout(ok, 100)) // se a placa caiu, o aviso dela chega logo depois do erro
    throw Error(explain(cause, lost) + (before + at ? ' O que já foi convertido está guardado, e a conversão continua daí.' : ''), { cause })
  } finally {
    leave.abort()
    device?.destroy()
  }
}

const FULL = 'Falta espaço no aparelho para guardar os pesos convertidos. Libere espaço, ou saia da janela anônima, e comece de novo.'
function explain(e, lost) {
  if (e instanceof Notice) return e.message
  if (lost) return 'A placa de vídeo parou de responder enquanto convertia os pesos. Feche outras abas e programas e comece de novo.'
  if (e instanceof RangeError || /memória|memory|alloc/i.test(e.message)) return 'Faltou memória para converter os pesos. Feche outras abas e programas e comece de novo.'
  return `A conversão dos pesos falhou. Detalhe técnico: ${e.message || e}.`
}

/** "resto": trechos do arquivo de 4 bits, um atrás do outro. Saem da cópia da página, se a pessoa já usou os 4 bits, ou da internet */
async function join(store, rest, onBytes) {
  const all = new Uint8Array(rest.size), copy = await copyOf(rest.url)
  let at = 0
  for (const [start, bytes] of rest.segments) {
    const into = all.subarray(at, at += bytes), end = start + bytes
    let got = 0
    const count = n => { got += n; onBytes(n) }
    if (copy?.size >= end) await fill(into, copy.slice(start, end).stream(), count, rest.url)
    else await insist(() => { count(-got); return fetchRange(rest.url, start, into, undefined, count) })
  }
  await write(store, rest, all).catch(e => console.warn('sem lugar para guardar', rest.key, e)) // da próxima vez, junta de novo
  return all
}

/**
 * O que o ONNX Runtime pede para o decodificador com M bases: o grafo (model) e os arquivos externos (data). Baixa ou converte antes o que
 * faltar. onStep: o andamento de uma conversão. onBytes(n, ready): mais n bytes de data; ready só vem com matrizes que o site entrega já
 * convertidas: done de count estão aqui. patched.n: quantos sombreadores de 1 bit o ONNX Runtime criou; depois da primeira conta, 0 é defeito
 */
export async function openDecoder({ list = PARTS, M, half, base, page, onStep, onBytes }) {
  const { matrices, rest } = plan(list, base, M, half), model = await own(graph(M, half), page)

  const store = await open().catch(cause => { throw Error('Neste endereço o navegador não guarda arquivos, e os pesos convertidos se perderiam. Use 4 bits.', { cause }) })
  const data = new Map()
  let index
  const obtain = async missing => {
    if (index === undefined) index = await published(page, base, M)
    if (index) await fetchReady(store, M, page, missing, matrices.length, data, onBytes)
    const left = missing.filter(m => !data.has(m.path))
    if (left.length) await convert(store, M, matrices, left, onStep)
  }
  const have = await kept(store), missing = matrices.filter(m => !have.has(m.key))
  if (missing.length) await obtain(missing)
  data.set(rest.path, await read(store, rest, onBytes) ?? await join(store, rest, onBytes))
  for (const m of matrices) {
    const get = async () => data.get(m.path) ?? await read(store, m, onBytes)
    let bytes = await get()
    if (!bytes) { // estava estragada: consegue só ela de novo
      await obtain([m])
      bytes = await get()
    }
    if (!bytes) throw Error('O aparelho não devolve os pesos que guardou. Apague os pesos de 1 bit em Ajustes e comece de novo.')
    data.set(m.path, bytes)
  }
  return { model, data: [rest, ...matrices].map(({ path }) => ({ path, data: data.get(path) })), patched: patchOneBit() }
}
