import { useEffect, useId, useRef, useState } from 'react'
import { testSound } from '../alba/audio'
import { useAlba } from './alba'
import { one } from './format'
import { gpuProblem } from './gpu'
import { lastTest, testMemory, type MemoryTest } from './memory'

const GB = 1e9
// O maior bloco de dados que o modelo usa numa operação; variantInfo não traz este número
const BLOCK = 263 * 2 ** 20
// Folga além do modelo, para o cache, as contas e a página. Com shader-f16, dá a mesma exigência da página original
const ROOM = 1.25 * GB
const COPY = 'Copiar resultado'

type Tone = 'good' | 'poor' | 'bad' | 'none'

interface Check {
  name: string
  tone: Tone
  mark: string
  text: string
}

const size = (bytes: number) => `${one(bytes / GB)} GB`
const fit = (bytes: number, gigabytes: number): Tone =>
  bytes >= gigabytes * GB + ROOM ? 'good' : bytes >= gigabytes * GB ? 'poor' : 'bad'

/** limit: até quantos bytes o teste reserva */
export default function Diagnostic({ limit = 4 * GB }: { limit?: number }) {
  const { gpu, variantInfo, side, settings, extra, loading, talking, unload } = useAlba()
  const facts = useFacts()
  const [memory, setMemory] = useState(lastTest)
  const [reserved, setReserved] = useState<number | null>(null) // null: sem teste em andamento
  const [problem, setProblem] = useState('')
  const [copied, setCopied] = useState(COPY)
  const running = useRef<AbortController>(null)
  const id = useId()
  useEffect(() => () => running.current?.abort(), []) // sair desta tela devolve a memória

  if (side.published === undefined) return <p className="mut">Vendo o tamanho do modelo…</p>
  const testing = reserved !== null
  const small = variantInfo(4, 'auto', gpu.f16 !== false).gigabytes
  const need = `${one(small)} GB`

  const test = async () => {
    const control = (running.current = new AbortController())
    setProblem('')
    setCopied(COPY)
    setReserved(0)
    if (extra.loaded) unload()
    try {
      setMemory(await testMemory(limit, control.signal, setReserved))
    } catch (error) {
      if (!control.signal.aborted) setProblem(`O teste falhou: ${error instanceof Error ? error.message : error}.`)
    } finally {
      setReserved(null)
    }
  }

  const checks: Check[] = [
    webgpu(gpu, gpuProblem(gpu)),
    video(),
    block(),
    {
      name: 'Contas em 16 bits (shader-f16)',
      ...(gpu.f16 === null
        ? { tone: 'none', mark: 'Não informado', text: 'Só dá para saber com o WebGPU.' }
        : gpu.f16
          ? { tone: 'good', mark: 'Tem', text: `A Alba usa a versão de ${need}, com metade da memória no cache.` }
          : { tone: 'poor', mark: 'Falta, mas roda', text: `A Alba usa sozinha a versão com cache de 32 bits, de ${need}. Não há nada a fazer.` }),
    },
    disk(),
    ram(),
    microphone(),
    { name: 'Navegador', tone: 'none', mark: '', text: navigator.userAgent },
  ]
  const { tone, answer, why } = verdict()
  const report = [`Este aparelho roda a Alba? ${answer} ${why}`]
    .concat(checks.map(({ name, mark, text }) => `${name}: ${mark && `${mark}. `}${text}`))
    .join('\n')

  function verdict(): { tone: Tone; answer: string; why: string } {
    const problem = gpuProblem(gpu)
    if (gpu.state === 'checking') return { tone: 'none', answer: 'Verificando…', why: '' }
    if (problem) return { tone: 'bad', answer: 'Não neste navegador.', why: problem }
    if (gpu.binding < BLOCK)
      return { tone: 'bad', answer: 'Não.', why: 'A placa de vídeo não aceita blocos de dados do tamanho que o modelo usa.' }
    if (testing) return { tone: 'none', answer: 'Testando a memória…', why: 'Leva menos de um minuto. Deixe esta tela aberta.' }
    if (extra.loaded) return { tone: 'good', answer: 'Sim.', why: 'O modelo está carregado neste aparelho agora mesmo.' }
    if (!memory)
      return { tone: 'none', answer: 'Falta testar a memória.', why: `O navegador e a placa de vídeo servem. O teste diz se o modelo, de ${need}, cabe.` }
    const room = fit(memory.bytes, small)
    if (room === 'good') return { tone: 'good', answer: 'Provavelmente sim.', why: 'A memória de vídeo basta para a Alba com pesos de 4 bits.' }
    if (!memory.done)
      return { tone: 'poor', answer: 'Talvez não.', why: 'No último teste, a aba fechou ou recarregou antes do fim. Se ela fechou sozinha, falta memória; se não, teste de novo.' }
    return room === 'poor'
      ? { tone: 'poor', answer: 'No limite.', why: 'O modelo pode carregar, mas a aba pode fechar no meio da conversa.' }
      : { tone: 'bad', answer: 'Provavelmente não.', why: 'A memória de vídeo não chega para o modelo atual, nem na versão menor. Só um modelo menor caberia.' }
  }

  function video(): Check {
    const name = 'Memória de vídeo'
    if (testing) return { name, tone: 'none', mark: 'Testando', text: `${size(reserved)} reservados até agora.` }
    if (!memory) return { name, tone: 'none', mark: 'Não testada', text: 'O navegador não informa quanto há. Use o botão “Testar memória”.' }
    return { name, ...measured(memory) }
  }

  function measured({ bytes, done }: MemoryTest): Omit<Check, 'name'> {
    const tone = fit(bytes, small)
    const got = size(bytes)
    const { weights, cache, bases } = settings
    const chosen = variantInfo(weights, cache, gpu.f16 !== false, bases).gigabytes
    const version = weights === 1 ? '1 bit + LoRA' : `${weights} bits`
    const also =
      weights === 4 ? '' : ` Nos ajustes está a versão de ${version}, de ${one(chosen)} GB: ${{ good: 'também cabe', poor: 'fica no limite', bad: 'não cabe', none: '' }[fit(bytes, chosen)]}.`
    if (!done)
      return { tone: tone === 'good' ? 'good' : 'poor', mark: 'Interrompido', text: `O último teste parou em ${got}: a aba fechou ou recarregou aí. O modelo menor ocupa ${need}.${also}` }
    if (tone === 'good')
      return { tone, mark: 'Basta', text: `O teste reservou ${got}${bytes >= limit ? ' e chegou ao fim sem faltar' : ''}. O modelo menor ocupa ${need}.${also}` }
    return tone === 'poor'
      ? { tone, mark: 'No limite', text: `Couberam ${got}, e o modelo menor ocupa ${need}: sobra pouco para trabalhar. Feche outros programas e abas antes de começar.${also}` }
      : { tone, mark: 'Pouco', text: `Couberam ${got}, e o modelo menor ocupa ${need}. Feche outros programas e abas e teste de novo. Se der o mesmo, só num aparelho com mais memória.${also}` }
  }

  function block(): Check {
    const name = 'Maior bloco de dados por operação'
    if (gpu.state !== 'ok') return { name, tone: 'none', mark: 'Não informado', text: 'Só dá para saber com o WebGPU.' }
    const text = `A placa aceita ${Math.floor(gpu.binding / 2 ** 20)} MB de uma vez, e o modelo precisa de ${BLOCK / 2 ** 20} MB.`
    return gpu.binding >= BLOCK
      ? { name, tone: 'good', mark: 'Basta', text }
      : { name, tone: 'bad', mark: 'Pouco', text: `${text} Não há ajuste que resolva: use outro aparelho.` }
  }

  function disk(): Check {
    const name = 'Espaço para guardar o modelo'
    if (!facts?.storage) return { name, tone: 'none', mark: facts ? 'Não informado' : 'Verificando', text: 'Se faltar espaço, a Alba roda, mas baixa tudo de novo a cada visita.' }
    const { free, used } = facts.storage
    if (used >= small * GB) return { name, tone: 'good', mark: 'Basta', text: `Este site já guarda ${size(used)} no navegador: o modelo deve estar aí.` }
    const text = `Há ${size(free)}, e o modelo pede ${need}.`
    return free >= 1.2 * small * GB
      ? { name, tone: 'good', mark: 'Basta', text }
      : { name, tone: 'poor', mark: 'Pouco', text: `${text} Libere espaço no aparelho ou saia da janela anônima. Sem isso a Alba roda, mas baixa tudo de novo a cada visita.` }
  }

  function ram(): Check {
    const name = 'Memória do aparelho (RAM)'
    const { deviceMemory } = navigator as Navigator & { deviceMemory?: number } // só no Chrome e nos parentes dele
    if (!deviceMemory) return { name, tone: 'none', mark: 'Não informado', text: `Este navegador não diz. Ao carregar, o modelo também usa memória comum, até ${need}.` }
    const text = `O navegador informa ${deviceMemory} GB, um valor arredondado e limitado por ele.`
    return deviceMemory >= 2 * small
      ? { name, tone: 'good', mark: 'Basta', text }
      : { name, tone: 'poor', mark: 'Pouco', text: `${text} Ao carregar, o modelo usa até ${need} dela: feche outros programas e abas antes de começar.` }
  }

  function microphone(): Check {
    const name = 'Microfone'
    if (!isSecureContext || !navigator.mediaDevices)
      return { name, tone: 'bad', mark: 'Falta', text: 'Neste endereço o navegador não pode pedir o microfone. Abra a página por https:// ou por http://localhost.' }
    return facts?.blocked
      ? { name, tone: 'poor', mark: 'Bloqueado', text: 'Libere no cadeado ao lado do endereço. Sem ele, a conversa segue por escrito.' }
      : { name, tone: 'good', mark: 'Pode pedir', text: 'O navegador pergunta quando a conversa começa. Sem ele, a conversa segue por escrito.' }
  }

  const busy = loading || talking
  return (
    <div className="diagnostic">
      <section className="stage" aria-labelledby={id}>
        <h2 id={id}>Este aparelho roda a Alba?</h2>
        <div role="status">
          <p className={`answer ${tone}`}>{answer}</p>
          <p>{why}</p>
        </div>
        {testing && <progress max={limit} value={reserved} aria-label="Andamento do teste de memória" />}
        <div className="controls">
          <button
            type="button"
            className={memory?.done || testing || extra.loaded ? '' : 'main'}
            disabled={busy || gpu.state !== 'ok'}
            onClick={() => (testing ? running.current?.abort() : void test())}
          >
            {testing ? 'Parar o teste' : extra.loaded && !busy ? 'Descarregar o modelo e testar' : 'Testar memória'}
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(report)
                setCopied('Copiado')
              } catch {
                setCopied('Não deu: selecione o texto')
              }
            }}
          >
            {copied}
          </button>
        </div>
        {problem && <p role="alert" className="bad">{problem}</p>}
        {busy ? (
          <p className="warn">
            {loading ? 'O modelo está sendo carregado na' : 'A conversa está usando a'} placa de vídeo. O teste disputaria a memória com
            ela, e a aba poderia fechar. {loading ? 'Espere ou cancele' : 'Encerre a conversa'} para testar.
          </p>
        ) : (
          <p className="mut">
            {extra.loaded && 'O modelo ocupa a placa, e o teste precisa dela livre: a próxima conversa carrega o modelo de novo. '}
            O teste reserva até {(limit / GB).toLocaleString('pt-BR')} GB na placa de vídeo, aos poucos, e devolve tudo no fim. Feche outros programas antes. Se a aba
            fechar ou recarregar, abra esta tela de novo: ela mostra até onde chegou.
          </p>
        )}
        {memory && !testing && (
          <p className="mut">É uma estimativa: ao carregar, o modelo também usa memória comum, e este teste não mede a velocidade.</p>
        )}
      </section>
      <Sound />
      <ul className="checks" aria-label="O que foi verificado">
        {checks.map(({ name, tone, mark, text }) => (
          <li key={name}>
            <b>{name}</b>
            {mark && <span className={`chip ${tone}`}>{mark}</span>}
            <p>{text}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Duas notas pelo mesmo caminho da voz da Alba: se elas tocam e a voz não, o problema não é o alto-falante */
function Sound() {
  const [said, say] = useState('Sem ouvir a Alba? Toque duas notas para saber se o som deste aparelho chega até você.')
  const [playing, play] = useState(false)
  return (
    <section className="sound">
      <button
        type="button"
        disabled={playing}
        onClick={async () => {
          play(true)
          say('Tocando…')
          try {
            await testSound()
            say('Ouviu duas notas? Então o som funciona, e o problema está na voz gerada pela placa. Não ouviu? Veja o volume, a saída de som escolhida no sistema e se a aba está silenciada.')
          } catch (error) {
            say(`O navegador não conseguiu tocar: ${error instanceof Error ? error.message : error}`)
          }
          play(false)
        }}
      >
        Testar o som
      </button>
      <p role="status" className="mut">{said}</p>
    </section>
  )
}

function webgpu({ state, name: card }: ReturnType<typeof useAlba>['gpu'], problem: string | null): Check {
  const name = 'Placa de vídeo no navegador (WebGPU)'
  if (state === 'checking') return { name, tone: 'none', mark: 'Verificando', text: 'Perguntando ao navegador.' }
  if (problem) return { name, tone: 'bad', mark: 'Falta', text: problem }
  return { name, tone: 'good', mark: 'Tem', text: card ? `Placa: ${card}.` : 'O navegador não informa o nome da placa.' }
}

/** O que só dá para saber perguntando; null enquanto não responde */
function useFacts() {
  const [facts, setFacts] = useState<{ storage: { free: number; used: number } | null; blocked: boolean } | null>(null)
  useEffect(() => {
    let alive = true
    const storage = async () => {
      const { quota, usage = 0 } = await navigator.storage.estimate()
      return quota ? { free: quota - usage, used: usage } : null
    }
    const blocked = async () => (await navigator.permissions.query({ name: 'microphone' })).state === 'denied'
    void Promise.all([storage().catch(() => null), blocked().catch(() => false)]).then(([storage, blocked]) => {
      if (alive) setFacts({ storage, blocked })
    })
    return () => {
      alive = false
    }
  }, [])
  return facts
}
