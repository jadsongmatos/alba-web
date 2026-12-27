import { Component, lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { AlbaProvider, useAlba, type AlbaProps } from './ui/alba'
import { Composer } from './ui/Composer'
import { Log } from './ui/Log'
import { Settings } from './ui/Settings'
import { Glyph, Info, Stage } from './ui/Stage'

const Loops = lazy(() => import('./loops/Loops'))
const Diagnostic = lazy(() => import('./ui/Diagnostic'))

/** memoryLimit: até quantos bytes o teste de memória do diagnóstico reserva */
type AppProps = AlbaProps & { memoryLimit?: number }

export default function App({ memoryLimit, ...props }: AppProps) {
  return (
    <AlbaProvider {...props}>
      <Shell memoryLimit={memoryLimit} />
    </AlbaProvider>
  )
}

const VIEWS = { conversa: 'Conversa', lacos: 'Laços', diagnostico: 'Diagnóstico' }

// A tela mora no endereço: o gesto de voltar do celular volta para "Conversa", em vez de sair da página
const watchHash = (changed: () => void) => {
  addEventListener('hashchange', changed)
  return () => removeEventListener('hashchange', changed)
}
const currentView = () => (Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : 'conversa')

function Shell({ memoryLimit }: Pick<AppProps, 'memoryLimit'>) {
  const view = useSyncExternalStore(watchHash, currentView)
  const talk = view === 'conversa'
  const [loops, setLoops] = useState(false)
  if (view === 'lacos' && !loops) setLoops(true)
  useEffect(() => {
    if (!talk) scrollTo(0, 0)
  }, [view, talk])
  return (
    <>
      <header>
        <h1><Glyph you alba />Alba</h1>
        <nav aria-label="Telas">
          {Object.entries(VIEWS).map(([id, name]) => (
            <a key={id} href={`#${id}`} aria-current={view === id ? 'page' : undefined}>{name}</a>
          ))}
        </nav>
      </header>
      {!talk && <Running />}
      {/* a conversa só fica escondida, nunca desmontada: desmontar encerraria a ligação */}
      <main hidden={!talk} className="columns">
        <div className="column">
          <p className="mut">Ouve enquanto fala. Tudo roda neste aparelho; o som do microfone não sai dele.</p>
          <Stage visible={talk} />
          <Info />
          <Log visible={talk} />
          <Composer />
        </div>
        <Settings />
      </main>
      {/* depois de aberta, também só se esconde: um laço em andamento continua, e a tabela fica */}
      {loops && (
        <main hidden={view !== 'lacos'}>
          <Page><Loops /></Page>
        </main>
      )}
      {/* esta sai de cena de verdade: é o que devolve a memória de um teste em andamento */}
      {view === 'diagnostico' && (
        <main>
          <Page><Diagnostic limit={memoryLimit} /></Page>
        </main>
      )}
    </>
  )
}

const Page = ({ children }: { children: ReactNode }) => (
  <Boundary>
    <Suspense fallback={<p className="mut">Abrindo…</p>}>{children}</Suspense>
  </Boundary>
)

/** Fora da tela da conversa, avisa que ela continua e deixa encerrar dali mesmo */
function Running() {
  const { loading, talking, hearing, speaking, label, extra, stop } = useAlba()
  if (!loading && !talking) return null
  return (
    <section className="running" aria-label="Conversa em andamento">
      <p role="status">
        <Glyph you={hearing} alba={speaking} />
        <b>{label}</b>
      </p>
      <p className="mut">
        {loading ? 'O carregamento continua.' : extra.micless ? 'A conversa continua.' : 'A conversa continua, com o microfone aberto.'}
      </p>
      <a className="button" href="#conversa">Voltar à conversa</a>
      <button type="button" onClick={stop}>{loading ? 'Cancelar' : 'Encerrar'}</button>
    </section>
  )
}

/** Um erro nas outras telas não pode derrubar a conversa */
class Boundary extends Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null }
  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : String(error) }
  }
  render() {
    if (this.state.message === null) return this.props.children
    return <p role="alert" className="bad">Não consegui abrir esta tela: {this.state.message}. Recarregue a página para tentar de novo.</p>
  }
}
