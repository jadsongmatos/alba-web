import { useGeneration } from '@tanstack/ai-react'
import { useId, useState, type ReactNode } from 'react'
import { Chart } from './Chart'
import { loopConnection, NO_WEBGPU, PASS, type LoopInput, type LoopResult, type Row } from './connection'
import { duration, megabytes, number, percent } from './format'
import { DROP, PARTS, PASSES, sizeAfter, type Options, type Part } from './parts'
import './loops.css'

const ALL = PARTS.map(({ id }) => id)
const TODAY = PARTS.map(({ error4 }) => error4)
const sum = (parts: Part[], size: (part: Part) => number) => parts.reduce((total, part) => total + size(part), 0)
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Converte partes do modelo para 1 bit + LoRA. Cada parte tem o seu laço, a sua parada e a sua linha na tabela */
export default function Loops() {
  const [options, setOptions] = useState<Options>({ M: 1, r: 64, G: 128 })
  const [chosen, setChosen] = useState(ALL)
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [step, setStep] = useState<{ percent: number; text: string } | null>(null)
  /** Parte mostrada no gráfico: a que a pessoa escolheu ou, se não escolheu, a que mudou por último */
  const [picked, setPicked] = useState<string | null>(null)
  const [latest, setLatest] = useState('')

  const { generate, result, isLoading, error, status, stop, reset } = useGeneration<LoopInput, LoopResult>({
    threadId: 'lacos',
    connection: loopConnection,
    onProgress: (percent, text = '') => setStep({ percent, text }),
    onChunk: (chunk) => {
      if (chunk.type !== 'CUSTOM' || chunk.name !== PASS) return
      const row: Row = chunk.value
      setRows((rows) => ({ ...rows, [row.id]: row }))
      setLatest(row.id)
    },
  })

  const parts = PARTS.filter(({ id }) => chosen.includes(id))
  const shown = PARTS.find(({ id }) => id === (picked ?? latest))
  const problem = error?.message ?? (navigator.gpu ? null : NO_WEBGPU)

  const convert = () => {
    setRows((rows) => Object.fromEntries(Object.entries(rows).filter(([id]) => !chosen.includes(id))))
    setPicked(null)
    setLatest('')
    setStep(null)
    void generate({ ...options, parts: parts.map(({ id }) => id) })
  }
  // os números da tabela valem só para as opções com que foram feitos
  const change = (next: Partial<Options>) => {
    setOptions({ ...options, ...next })
    setRows({})
    setStep(null)
    reset()
  }
  const toggle = (id: string) => setChosen(chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id])
  const choice = (key: keyof Options, label: string, values: number[]) => (
    <Field label={label}>
      {(id) => (
        <select id={id} value={options[key]} disabled={isLoading} onChange={(event) => change({ [key]: Number(event.target.value) })}>
          {values.map((value) => <option key={value} value={value}>{value || '0 (sem LoRA)'}</option>)}
        </select>
      )}
    </Field>
  )

  return (
    <div className="loops">
      <div>
        <h2>1 bit + LoRA, em laço</h2>
        <p>
          Cada peso de uma parte do modelo vira só um sinal, + ou −. Uma matriz pequena (LoRA) corrige parte do que se perdeu. Cada
          parte repete as duas contas no seu próprio laço, sem treino e sem gradiente, na placa de vídeo deste aparelho.
        </p>
      </div>
      <p className="box">
        <b>O que esta tela não faz:</b> ela converte partes avulsas do LFM3-Audio-2B, para mostrar o método, e não muda a Alba. Também
        não mede a qualidade da fala: mede só a distância entre os pesos novos e os originais. Para conversar com o modelo inteiro
        convertido assim, escolha “1 bit + LoRA” nos <a href="#conversa">Ajustes da conversa</a>.
      </p>

      <form onSubmit={(event) => { event.preventDefault(); convert() }}>
        <div className="fields">
          {choice('M', 'Bits por peso (M)', [1, 2, 3])}
          {choice('r', 'Tamanho do LoRA (r)', [0, 16, 32, 64, 128])}
          {choice('G', 'Pesos por escala (G)', [32, 64, 128])}
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">
                  <label className="check">
                    <input
                      type="checkbox" checked={parts.length === ALL.length} disabled={isLoading}
                      ref={(box) => { if (box) box.indeterminate = parts.length > 0 && parts.length < ALL.length }}
                      onChange={() => setChosen(parts.length === ALL.length ? [] : ALL)}
                    />
                    Todas
                  </label>
                </th>
                <th scope="col">Erro no 1º passe</th>
                <th scope="col">Erro final</th>
                <th scope="col">Passes</th>
                <th scope="col">MB antes</th>
                <th scope="col">MB depois</th>
              </tr>
            </thead>
            <tbody>
              {PARTS.map((part) => {
                const row = rows[part.id]
                const soft = row?.done ? undefined : 'unfinished'
                return (
                  <tr key={part.id}>
                    <th scope="row">
                      <label className="check">
                        <input type="checkbox" checked={chosen.includes(part.id)} disabled={isLoading} onChange={() => toggle(part.id)} />
                        {part.name}
                      </label>
                    </th>
                    <td className={row ? undefined : soft}>{row ? percent(row.errors[0]) : '–'}</td>
                    <td className={soft}>{row ? percent(row.errors.at(-1)!) : '–'}</td>
                    <td className={soft}>{row ? `${row.errors.length}${row.done ? '' : '…'}` : '–'}</td>
                    <td>{number(part.bytes16 / 1e6, 1)}</td>
                    <td>{number(sizeAfter(part, options) / 1e6, 2)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="mut">
          Erro é o tamanho da diferença entre a parte convertida e a original, dividido pelo tamanho da original: 0% é igual à
          original, 100% é o mesmo que trocar tudo por zero. Nos 4 bits que a Alba usa hoje, o erro destas partes vai
          de {percent(Math.min(...TODAY))} a {percent(Math.max(...TODAY))}.
        </p>
        <p className="mut">
          Cada laço para sozinho quando um passe baixa o erro em menos de {number(100 * DROP, 1)}%, ou depois de {PASSES} passes.
        </p>
        <div className="controls">
          <button className="main" disabled={isLoading || !parts.length || !navigator.gpu}>
            {parts.length ? `Converter ${count(parts.length, 'parte')} (baixa ${megabytes(sum(parts, ({ bytes16 }) => bytes16))})` : 'Escolha uma parte'}
          </button>
          {isLoading && <button type="button" onClick={stop}>Parar</button>}
        </div>
      </form>

      {isLoading && (
        <div className="step">
          <p>{step?.text ?? 'Preparando…'}</p>
          <progress max={100} value={step?.percent ?? 0} aria-label="Andamento da conversão" />
        </div>
      )}
      <p role="status">
        {status === 'idle' && step && 'Parado. O que já foi medido continua na tabela.'}
        {status === 'success' && result && <Summary rows={result.rows} options={options} />}
      </p>
      {problem && <p role="alert" className="bad">{problem}</p>}

      {shown && rows[shown.id] && (
        <Detail part={shown} row={rows[shown.id]} options={options} gpu={status === 'success' ? result?.gpu : undefined}>
          <Field label="Passe a passe de">
            {(id) => (
              <select id={id} value={shown.id} onChange={(event) => setPicked(event.target.value)}>
                {PARTS.filter(({ id }) => rows[id]).map(({ id, name, layer }) => <option key={id} value={id}>{name}, camada {layer}</option>)}
              </select>
            )}
          </Field>
        </Detail>
      )}
      <How />
    </div>
  )
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return <div className="field"><label htmlFor={id}>{label}</label>{children(id)}</div>
}

/** O total das partes convertidas nesta rodada */
function Summary({ rows, options }: { rows: Row[]; options: Options }) {
  const parts = rows.map((row) => PARTS.find(({ id }) => id === row.id)!)
  return (
    <>
      Pronto, com {count(rows.reduce((total, { errors }) => total + errors.length, 0), 'passe')} em {count(rows.length, 'laço')}. Tamanho
      somado: {megabytes(sum(parts, ({ bytes16 }) => bytes16))} em 16 bits, {megabytes(sum(parts, ({ bytes4 }) => bytes4))} nos
      4 bits de hoje e {megabytes(sum(parts, (part) => sizeAfter(part, options)))} na versão nova.
    </>
  )
}

interface DetailProps {
  part: Part
  row: Row
  options: Options
  gpu?: string
  children: ReactNode
}

function Detail({ part, row: { errors, ms, done }, options, gpu, children }: DetailProps) {
  const error = errors.at(-1)!
  const exact = options.M === 1 && options.r === 0
  return (
    <section className="box">
      {children}
      <p>
        {done ? 'Depois de' : 'Até aqui, com'} {count(errors.length, 'passe')}, o erro é {percent(error)}.
        {exact && ' Com 1 bit e sem LoRA, um passe já dá a melhor resposta possível.'} Nos 4 bits de hoje, o erro desta mesma parte
        é {percent(part.error4)}. A versão nova ocupa {number((100 * sizeAfter(part, options)) / part.bytes4)}% do espaço da de 4 bits,
        com {number(error / part.error4, 1)} vezes o erro.
      </p>
      {!exact && <Chart errors={errors} ms={ms} today={part.error4} />}
      <details>
        <summary>Ver os números</summary>
        <table>
          <thead><tr><th scope="col">Passe</th><th scope="col">Erro</th><th scope="col">Tempo</th></tr></thead>
          <tbody>
            {errors.map((value, i) => <tr key={i}><td>{i + 1}</td><td>{percent(value)}</td><td>{duration(ms[i])}</td></tr>)}
          </tbody>
        </table>
        <p className="mut">Os tempos são deste aparelho e não contam o download.{gpu && ` Placa de vídeo: ${gpu}.`}</p>
      </details>
    </section>
  )
}

function How() {
  return (
    <details>
      <summary>Como funciona</summary>
      <p>
        A matriz W vira α·B + U·V. B guarda só sinais, 1 bit por peso (com M = 2 ou 3, são duas ou três dessas parcelas somadas). α é
        uma escala para cada G pesos seguidos. U e V são o LoRA. Cada passe faz três contas:
      </p>
      <ol>
        <li>Tira de W o que o LoRA já explica.</li>
        <li>Guarda o sinal de cada peso que sobrou; a escala é a média dos valores sem sinal.</li>
        <li>Refaz o LoRA: a melhor matriz de posto r para o que os sinais não explicam.</li>
      </ol>
      <p>
        Cada conta é a melhor aproximação linear com o resto parado. Por isso o erro nunca sobe. Ele também para de cair, porque 1 bit
        guarda pouca informação.
      </p>
      <p>
        No uso, multiplicar por +1 ou −1 é só trocar o sinal, então a parte de 1 bit vira somas. Sobra uma multiplicação para cada G
        pesos, mais as do LoRA.
      </p>
      <p className="mut">
        Pesos do <a href="https://huggingface.co/LiquidAI/LFM3-Audio-2B-ONNX">LFM3-Audio-2B</a>, da Liquid AI, baixados do Hugging Face
        e guardados neste navegador, para não baixar de novo. O tamanho depois conta tudo: sinais, escalas e LoRA, com escalas e LoRA em
        16 bits.
      </p>
    </details>
  )
}
