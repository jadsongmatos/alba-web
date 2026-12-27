// Baixa com cache e progresso. O nome do cache e os endereços são os da página original: quem já a usou, no mesmo site, não
// baixa de novo
export async function load(url, size, onBytes) {
  const counted = r => {
    if (!r.ok) throw Error(`${r.status} ao baixar ${url}`)
    return r.body.pipeThrough(new TransformStream({ transform(c, k) { onBytes(c.byteLength); k.enqueue(c) } }))
  }
  // em pedaços e direto no lugar final: dá progresso também ao ler o que já está no aparelho
  const read = async (body, tick) => {
    if (!size) { const b = new Uint8Array(await new Response(body).arrayBuffer()); tick(b.length); return b }
    const b = new Uint8Array(size), rd = body.getReader()
    let n = 0
    for (;;) {
      const { done, value } = await rd.read()
      if (done) break
      if (n + value.length > size) { await rd.cancel(); n += value.length; break }
      b.set(value, n)
      n += value.length
      tick(value.length)
    }
    if (n !== size) throw Error(`${url}: vieram ${n} bytes de ${size}`)
    return b
  }
  let got = 0, store = null
  const track = onBytes
  onBytes = n => { got += n; track(n) }
  const undo = async (why, e) => { console.warn(why, url, e); await store.delete(url); track(-got); got = 0 }
  try { store = await caches.open('alba-pt-1') } catch {} // sem cache em origem nula
  if (store) {
    const hit = await store.match(url)
    if (hit) try { return await read(hit.body, onBytes) } catch (e) { await undo('cache ruim para', e) }
    try {
      await store.put(url, new Response(counted(await fetch(url))))
      return await read((await store.match(url)).body, () => {}) // já contado ao baixar
    } catch (e) { await undo('sem cache para', e) }
  }
  return read(counted(await fetch(url)), () => {})
}
