// O que este aparelho guarda do modelo de 1 bit: um arquivo por matriz convertida, mais "resto". O endereço de cada um diz de quais
// bytes do modelo publicado ele saiu e como foi feito. Se algo disso mudar, o que está guardado não é achado, e é feito de novo
import { fill } from '../download.js'
import { file, G, layout, R, REST } from './format.js'

const STORE = 'alba-1bit-1', SUM = 'x-soma'
export const add = numbers => numbers.reduce((sum, n) => sum + n, 0)
const range = ([start, bytes]) => `${start}-${start + bytes - 1}`

/** Os arquivos que o decodificador com M bases pede. bytes: o que se baixa para fazer cada matriz; size: o que fica guardado */
export function plan({ source, parts, rest }, base, M, half) {
  const matrices = parts.map(([id, K, N, from, start]) => {
    const url = base + source[from], bytes = 2 * K * N, { size } = layout(K, N, M)
    return { id, path: file(id), K, N, url, start, bytes, size, key: `${url}?bytes=${range([start, bytes])}&bases=${M}&bloco=${G}&posto=${R}&size=${size}` }
  })
  const { file: name, segments } = rest[half ? 16 : 32], url = base + name, size = add(segments.map(([, bytes]) => bytes))
  return { matrices, rest: { path: REST, url, segments, size, key: `${url}?bytes=${segments.map(range)}&size=${size}` } }
}

/** Onde o site publica uma matriz, ou o índice, do modelo já convertido com M bases. page: o endereço da página */
export const ready = (page, M, name) => new URL(`1bit/m${M}/${name}`, page).href
/** O índice do modelo que o site publica já convertido com M bases, ou null se não há ou se ele não é o desta página */
export async function published(page, base, M) {
  try {
    const reply = await fetch(ready(page, M, 'index.json'), { cache: 'no-store' }), index = reply.ok ? await reply.json() : {}
    return index.bases === M && index.G === G && index.R === R && index.revision === /\/resolve\/([^/]+)/.exec(base)?.[1] ? index : null
  } catch { return null } // sem resposta, ou um servidor que responde a página no lugar do que não tem
}

export const open = () => caches.open(STORE)
export const erase = () => caches.delete(STORE)
/** Os endereços do que está guardado, sem ler os arquivos */
export const kept = async store => new Set((await store.keys()).map(({ url }) => url))

/** Quantos bytes há guardados, com quaisquer bases, e quantas matrizes de cada número de bases já estão neste aparelho */
export async function look(list, base) {
  const keys = await caches.has(STORE) ? await kept(await open()) : new Set()
  const count = M => plan(list, base, M, true).matrices.filter(({ key }) => keys.has(key)).length
  return { bytes: add([...keys].map(key => Number(new URL(key).searchParams.get('size')))), ready: { 1: count(1), 2: count(2), 3: count(3) }, total: list.parts.length }
}

function sum(bytes) { // FNV-1a, de 4 em 4 bytes: qualquer palavra trocada muda o resultado
  const words = new Uint32Array(bytes.buffer, 0, bytes.length >> 2)
  let h = 0x811c9dc5
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i], 0x01000193)
  for (let i = 4 * words.length; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193)
  return String(h >>> 0)
}

export const write = (store, { key }, bytes) => store.put(key, new Response(bytes, { headers: { [SUM]: sum(bytes) } }))

/** Os bytes guardados, ou null se não há. Um arquivo incompleto ou estragado é apagado, e conta como se não houvesse */
export async function read(store, { key, size }, onBytes) {
  const hit = await store.match(key)
  if (!hit) return null
  let got = 0
  try {
    const bytes = await fill(new Uint8Array(size), hit.body, n => { got += n; onBytes(n) }, key)
    if (sum(bytes) === hit.headers.get(SUM)) return bytes
    throw Error('os bytes mudaram depois de guardados')
  } catch (e) {
    console.warn('peso guardado estragado', key, e)
    onBytes(-got)
    await store.delete(key)
    return null
  }
}
