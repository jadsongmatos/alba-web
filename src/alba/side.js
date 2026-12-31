// Os três modelos auxiliares: ouvir (enc), gerar os códigos da voz (depth) e montar o som (codec). O site pode publicar os três já em 4 e 8
// bits, em aux/, feitos por pesquisa/auxiliares.py. O que faltar lá, ou não chegar inteiro, vem do Hugging Face em 32 bits, cada um por si
import { forget, held } from './download.js'
import { add } from './onebit/store.js'
import { SIDE } from './variants.js'

const NAMES = Object.values(SIDE).map(([name]) => name)
const files = name => [`${name}.onnx`, `${name}.onnx_data`]

/** O índice dos que o site publica, ou null se não há, ou se ele não é desta versão do modelo. page: o endereço da página; base: o dos pesos */
export async function published(page, base) {
  const get = async cache => {
    const reply = await fetch(new URL('aux/index.json', page), { cache, signal: AbortSignal.timeout(10_000) })
    if (reply.status >= 500) throw Error(`${reply.status} ao baixar ${reply.url}`)
    return reply
  }
  try {
    const reply = await get('no-cache').catch(() => get('force-cache')) // sem resposta do site, serve o que o navegador tiver
    const index = await reply.json()
    return index.revision === /\/resolve\/([^/]+)/.exec(base)?.[1] && NAMES.flatMap(files).every(file => index.files[file].size > 0) ? index : null
  } catch { return null }
}
/** Como SIDE, com os bytes que os do site têm */
export const sized = index => Object.fromEntries(Object.entries(SIDE).map(([k, [name]]) => [k, [name, [index.files[files(name)[1]].size]]]))

const sum = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')

/**
 * Um arquivo do site, conferido; insiste, porque o de 32 bits é bem maior. O endereço muda com o conteúdo: a cópia guardada nunca é a de uma
 * conversão anterior
 */
async function exact(url, { size, sha256 }, load, onBytes) {
  const mine = `${url}?sha256=${sha256}`
  for (let n = 1; ; n++) {
    let got = 0
    try {
      const bytes = await load(mine, size, n => { got += n; onBytes(n) }, { cache: 'no-store' })
      if (await sum(bytes) === sha256) {
        await forget(await held(other => other.startsWith(`${url}?`) && other !== mine))
        return bytes
      }
      await forget([mine])
      throw Error(`${mine}: os bytes não são os que o índice diz`)
    } catch (e) {
      onBytes(-got)
      if (n === 3 || /^4\d\d /.test(e.message)) throw e // com uma recusa do site, não adianta
    }
    await new Promise(ok => setTimeout(ok, 1000 * n))
  }
}

/**
 * O que o ONNX Runtime pede para o auxiliar k: o grafo (model) e os pesos (data). Com index, tenta o do site; se ele não vem inteiro, onMore
 * recebe quantos bytes o de 32 bits tem a mais
 */
export async function openSide(k, { index, page, base, load, onBytes, onMore }) {
  const [name, [size]] = SIDE[k], [graph, weights] = files(name), give = (model, data) => ({ model, data: [{ path: weights, data }] })
  if (index) try {
    const get = (file, tick) => exact(new URL(`aux/${file}`, page).href, index.files[file], load, tick)
    return give(await get(graph, () => {}), await get(weights, onBytes))
  } catch (e) {
    console.warn(`o site não entregou o ${name} inteiro: vem o de 32 bits`, e)
    onMore(size - index.files[weights].size)
  }
  return give(await load(`${base}onnx/${graph}`, 0, () => {}), await load(`${base}onnx/${weights}`, size, onBytes))
}

/** As cópias dos de 32 bits que este aparelho guarda: quantos bytes são, e como apagá-las */
export async function look(base) {
  const here = await held(url => url.startsWith(`${base}onnx/`))
  return add(Object.values(SIDE).filter(([name]) => here.includes(`${base}onnx/${files(name)[1]}`)).map(([, sizes]) => add(sizes)))
}
export const erase = base => forget(NAMES.flatMap(files).map(file => `${base}onnx/${file}`))
