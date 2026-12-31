// Baixa com cache e progresso. O nome do cache e os endereços são os da página original: quem já a usou, no mesmo site, não
// baixa de novo
const STORE = 'alba-pt-1'

/** Enche b com o que vem de body, em pedaços e direto no lugar final; falha se vier de mais ou de menos. from: de onde, para o erro */
export async function fill(b, body, tick, from) {
  const rd = body.getReader()
  let n = 0
  for (;;) {
    const { done, value } = await rd.read()
    if (done) break
    if (n + value.length > b.length) { await rd.cancel(); n += value.length; break }
    b.set(value, n)
    n += value.length
    tick(value.length)
  }
  if (n !== b.length) throw Error(`${from}: vieram ${n} bytes de ${b.length}`)
  return b
}

/** Um arquivo que vem com a página. O endereço não muda quando ele muda: confere sempre, e só sem internet usa o que o navegador tiver */
export async function own(path, page) {
  const url = new URL(path, page), reply = await fetch(url, { cache: 'no-cache' }).catch(() => fetch(url, { cache: 'force-cache' }))
  if (!reply.ok) throw Error(`${reply.status} ao baixar ${url}`)
  return new Uint8Array(await reply.arrayBuffer())
}

/** A cópia de um arquivo que a página já baixou, ou null. O Blob só lê do aparelho os trechos que se pedem a ele */
export async function copyOf(url) {
  try { return await (await (await caches.open(STORE)).match(url)).blob() } catch { return null }
}

/** Dos endereços que a página já baixou, os que passam em which */
export async function held(which) {
  try { return await caches.has(STORE) ? (await (await caches.open(STORE)).keys()).map(({ url }) => url).filter(which) : [] } catch { return [] }
}

/** Apaga as cópias destes endereços */
export async function forget(urls) {
  try {
    const store = await caches.open(STORE)
    for (const url of urls) await store.delete(url)
  } catch {} // sem cache, não há o que apagar
}

/** init: as opções do fetch, se houver */
export async function load(url, size, onBytes, init) {
  const counted = r => {
    if (!r.ok) throw Error(`${r.status} ao baixar ${url}`)
    return r.body.pipeThrough(new TransformStream({ transform(c, k) { onBytes(c.byteLength); k.enqueue(c) } }))
  }
  // sabendo o tamanho, dá progresso também ao ler o que já está no aparelho
  const read = async (body, tick) => {
    if (!size) { const b = new Uint8Array(await new Response(body).arrayBuffer()); tick(b.length); return b }
    return fill(new Uint8Array(size), body, tick, url)
  }
  let got = 0, store = null
  const track = onBytes
  onBytes = n => { got += n; track(n) }
  const undo = async (why, e) => { console.warn(why, url, e); await store.delete(url); track(-got); got = 0 }
  try { store = await caches.open(STORE) } catch {} // sem cache em origem nula
  if (store) {
    const hit = await store.match(url)
    if (hit) try { return await read(hit.body, onBytes) } catch (e) { await undo('cache ruim para', e) }
    try {
      await store.put(url, new Response(counted(await fetch(url, init))))
      return await read((await store.match(url)).body, () => {}) // já contado ao baixar
    } catch (e) { await undo('sem cache para', e) }
  }
  return read(counted(await fetch(url, init)), () => {})
}
