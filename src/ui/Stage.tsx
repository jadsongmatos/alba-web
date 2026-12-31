import { useEffect, useState } from 'react'
import { useAlba } from './alba'
import { one } from './format'
import { gpuProblem, lacksMemory } from './gpu'
import { Timeline } from './Timeline'

/** As duas barras da marca: cada uma acende quando a pessoa ou a Alba está falando */
export function Glyph({ you, alba }: { you: boolean; alba: boolean }) {
  return (
    <span className="glyph" aria-hidden="true">
      <i className={you ? 'you' : ''} />
      <i className={alba ? 'alba' : ''} />
    </span>
  )
}

export function Stage({ visible }: { visible: boolean }) {
  const { extra, gpu, levels, label, error, loading, talking, hearing, speaking, ...alba } = useAlba()
  const problem = gpuProblem(gpu)
  return (
    <section className={talking ? 'stage live' : 'stage'} aria-label="Conversa por voz">
      <div className="lanes">
        <span className="you" aria-hidden="true">Você</span>
        <span className="alba" aria-hidden="true">Alba</span>
        <Timeline levels={levels} running={talking && visible} />
      </div>
      <div className="controls">
        <p className="state" role="status">
          <Glyph you={hearing} alba={speaking} />
          {label}
        </p>
        {/* um botão só, que muda de função: assim o foco do teclado não se perde. detail > 1 é o segundo toque de um
            toque duplo, que cancelaria o que o primeiro acabou de começar */}
        <button
          type="button"
          className={loading || talking ? '' : 'main'}
          disabled={gpu.state === 'missing'}
          onClick={(event) => event.detail < 2 && (loading || talking ? alba.stop() : alba.start())}
        >
          {talking ? 'Encerrar' : loading ? 'Cancelar' : extra.loaded ? 'Começar' : 'Baixar o modelo e começar'}
        </button>
        {talking && (
          <button type="button" aria-disabled={!speaking} onClick={() => speaking && alba.interrupt()}>
            Interromper
          </button>
        )}
      </div>
      {loading && !extra.loaded && <progress max={1} value={extra.progress} aria-label="Carregamento do modelo" />}
      <div role="alert">
        {problem && <p className="bad">{problem} <Diagnosis /></p>}
        {error && (
          <div className="bad">
            <p>{error.message}{!extra.loaded && lacksMemory(error.message) && <> <Diagnosis /></>}</p>
            <button type="button" className="plain" onClick={alba.dismissError}>Fechar aviso</button>
          </div>
        )}
        {extra.micless && (loading || talking) && <p className="warn">{extra.micless}</p>}
      </div>
    </section>
  )
}

const Diagnosis = () => <a href="#diagnostico">Ver o que este aparelho aguenta</a>

/** O passo do carregamento, ou o que se precisa saber antes de começar */
export function Info() {
  const { extra, kept, published, side, loading, settings, variantInfo, gpu } = useAlba()
  if (loading && extra.step) return <Step key={extra.step.since} {...extra.step} />
  if (extra.loaded) {
    const { weights, bases, cache } = extra.loaded
    const how = bases ? `1 bit + LoRA, com ${bases} ${bases > 1 ? 'bases' : 'base'}` : `${weights} bits`
    return <p className="mut">Modelo pronto. Pesos em {how}, cache KV em {cache} bits.</p>
  }
  const { weights, cache, bases = 3 } = settings
  const { gigabytes, first } = variantInfo(weights, cache, gpu.f16 !== false, bases)
  if (first && kept && kept.ready[bases] === kept.total) return <p className="mut">Os pesos de 1 bit já estão neste aparelho.</p>
  if (first && published === undefined) return <p className="mut">Vendo se o site já tem estes pesos convertidos…</p>
  if (side.published === undefined) return <p className="mut">Vendo o tamanho do download…</p>
  return (
    <p className="mut">
      {first && published === null
        ? `A primeira vez baixa cerca de ${one(first.source + first.rest)} GB e converte os pesos neste aparelho, o que pode levar vários minutos.`
        : `A primeira vez baixa cerca de ${one(gigabytes)} GB${first ? ', com os pesos já convertidos' : ''}.`}{' '}
      Depois, os arquivos vêm do cache.
    </p>
  )
}

// numa etapa demorada, conta os segundos: dá para ver que não travou, e onde parou
function Step({ text, since }: { text: string; since: number }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor((performance.now() - since) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [since])
  return <p className="mut step">{seconds < 3 ? text : `${text} há ${seconds} s`}</p>
}
