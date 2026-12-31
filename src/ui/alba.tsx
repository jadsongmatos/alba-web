import { useRealtimeChat } from '@tanstack/ai-react'
import { createContext, use, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import type { AlbaEvent, AlbaSettings, Bases, CacheBits, Converted, CreateAlba, Language, SideModels, VariantInfo, WeightBits } from '../alba/contract'
import { createEngine } from './engine'
import { percent, size, two } from './format'
import { useGpu } from './gpu'
import { fit, readSettings, saveSettings } from './settings'

export interface AlbaProps {
  createAlba: CreateAlba
  LANGS: Record<string, Language>
  variantInfo: (weights: WeightBits, cache: CacheBits, hasF16: boolean, bases?: Bases, side?: number | null) => VariantInfo
  converted: Converted
  side: SideModels
}

/** Volume da pessoa [0] e da Alba [1]: o de agora e o maior desde a última coluna desenhada */
export interface Levels {
  now: [number, number]
  peak: [number, number]
}

/** reply: quantas respostas da Alba já havia; o pensamento aparece antes da seguinte */
export interface Thought {
  reply: number
  text: string
  ms: number
}

// O que o useRealtimeChat não cobre e chega por alba.on()
interface Extra {
  loaded: { weights: WeightBits; cache: 16 | 32; bases?: Bases } | null
  step: { text: string; since: number } | null
  /** Quanto do carregamento já foi, de 0 a 1. Não volta, mesmo que um arquivo precise vir de novo */
  progress: number
  micless: string | null
  timing: { lag: number; rtf: number } | null
  thoughts: Thought[]
  /** Ela pensa enquanto a pessoa ainda fala */
  pondering: boolean
  replies: number
  /** O ajuste que encerrou a última conversa */
  endedBy: 'lang' | 'bits' | null
}

type Action =
  | (AlbaEvent & { at: number })
  | { type: 'start' }
  | { type: 'reply' }
  | { type: 'changed'; what: 'lang' | 'bits'; ended: boolean }

const nothing: Extra = {
  loaded: null, step: null, progress: 0, micless: null, timing: null, thoughts: [], pondering: false, replies: 0, endedBy: null,
}

function reduce(extra: Extra, action: Action): Extra {
  switch (action.type) {
    case 'start':
      return { ...nothing, loaded: extra.loaded }
    case 'changed':
      return { ...extra, loaded: action.what === 'bits' ? null : extra.loaded, endedBy: action.ended ? action.what : null }
    case 'reply':
      return { ...extra, replies: extra.replies + 1 }
    case 'step':
      return { ...extra, step: { text: action.text, since: action.at } }
    case 'download': {
      const { got, total, file, ready, share, at } = action
      const what = ready ? `Baixando matrizes já convertidas (${ready.done} de ${ready.count})` : `Lendo ${file}`
      const text = `${what}: ${two(got / 1e9)} de ${two(total / 1e9)} GB`
      // depois de uma conversão, a barra conta também o que ela já andou: a porcentagem destes bytes seria outra
      if (share !== undefined) return { ...extra, progress: Math.max(extra.progress, share), step: { text, since: at } }
      return { ...extra, progress: Math.max(extra.progress, got / total), step: { text: `${text} (${Math.floor((100 * got) / total)}%)`, since: at } }
    }
    case 'convert':
      return { ...extra, progress: Math.max(extra.progress, action.share), step: { text: converting(action), since: action.at } }
    case 'loaded':
      return { ...extra, loaded: { weights: action.weights, cache: action.cache, bases: action.bases }, step: null }
    case 'no-microphone':
      return { ...extra, micless: action.text }
    case 'thought':
      return { ...extra, thoughts: [...extra.thoughts, { reply: extra.replies, text: action.text, ms: action.ms }] }
    case 'pondering':
      return { ...extra, pondering: action.active }
    case 'timing':
      return { ...extra, timing: { lag: action.lag, rtf: action.rtf } }
  }
}

const KINDS: Record<string, string> = { attn: 'Atenção', mlp: 'MLP', conv: 'Convolução' }

/** O laço de uma matriz, em palavras: "Convertendo a matriz 12 de 142 (MLP gate_proj, camada 3): passe 5, erro 15,4%" */
function converting({ index, count, id, got, size: whole, pass, error }: Extract<AlbaEvent, { type: 'convert' }>) {
  const [layer, kind, name] = id.split('.')
  const now = pass ? `passe ${pass}, erro ${percent(error)}` : got < whole ? `baixando, ${size(got)} de ${size(whole)}` : 'começando o laço'
  return `Convertendo a matriz ${index} de ${count} (${KINDS[kind] ?? kind} ${name}, camada ${layer}): ${now}`
}

function useAlbaValue({ createAlba, LANGS, variantInfo: sizes, converted, side: sides }: AlbaProps) {
  const [chosen, setChosen] = useState(() => readSettings(LANGS))
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [engine] = useState(() => createEngine(createAlba))
  const [extra, dispatch] = useReducer(reduce, nothing)
  const [dismissed, setDismissed] = useState<Error | null>(null)
  const levels = useRef<Levels>({ now: [0, 0], peak: [0, 0] })
  const lastVoice = useRef(-Infinity)
  const [voiced, setVoiced] = useState(false)
  const [kept, setKept] = useState<Awaited<ReturnType<Converted['look']>> | null>(null)
  const [offer, setOffer] = useState<{ bases: Bases; size: number | null } | null>(null)
  /** Bytes dos modelos auxiliares que o site publica em 4 e 8 bits; null se não publica, undefined enquanto não se sabe */
  const [small, setSmall] = useState<number | null>()
  /** Bytes das cópias deles em 32 bits que este aparelho guarda */
  const [large, setLarge] = useState(0)
  const gpu = useGpu()
  const settings = useMemo(() => fit(chosen, gpu.f16), [chosen, gpu.f16])
  const instructions = edits[settings.lang] ?? LANGS[settings.lang].instructions
  const wanted = settings.weights === 1 ? (settings.bases ?? 3) : null
  /** Bytes das matrizes que o site já tem convertidas com as bases escolhidas; null se não tem, undefined enquanto não se sabe */
  const published = offer?.bases === wanted ? offer?.size : undefined
  /** Os tamanhos de verdade, com os auxiliares que serão usados */
  const variantInfo = useCallback(
    (weights: WeightBits, cache: CacheBits, hasF16: boolean, bases?: Bases) => sizes(weights, cache, hasF16, bases, small),
    [sizes, small],
  )

  const chat = useRealtimeChat({
    adapter: engine.adapter,
    getToken: engine.getToken,
    instructions,
    voice: settings.voice,
    onMessage: ({ role }) => role === 'assistant' && dispatch({ type: 'reply' }),
  })
  const { status, mode, messages, pendingUserTranscript, pendingAssistantTranscript, inputLevel, outputLevel } = chat
  const { connect, disconnect, interrupt, sendText, updateSession } = chat
  const error = chat.error === dismissed ? null : chat.error

  useEffect(() => engine.on((event) => dispatch({ ...event, at: performance.now() })), [engine])
  useEffect(() => () => engine.replace(), [engine])

  const look = useCallback(() => converted.look().then(setKept, () => {}), [converted]) // sem lugar para guardar, não há o que mostrar
  const lookSide = useCallback(() => sides.look().then(setLarge, () => {}), [sides])
  useEffect(() => {
    if (status === 'connecting') return
    void look() // ao abrir a página, e depois de cada carregamento, também o cancelado
    void lookSide()
  }, [status, look, lookSide])
  useEffect(() => void sides.published().then(setSmall, () => setSmall(null)), [sides])
  useEffect(() => {
    if (!wanted) return
    let alive = true
    const found = (size: number | null) => alive && setOffer({ bases: wanted, size })
    converted.published(wanted).then(found, () => found(null))
    return () => {
      alive = false
    }
  }, [wanted, converted])

  // Durante a conversa o hook renderiza a cada quadro, por causa do volume. O valor abaixo não muda junto, então só este
  // componente repete; a linha do tempo lê o volume daqui, no ritmo dela
  useEffect(() => {
    const { now, peak } = levels.current
    now[0] = inputLevel
    now[1] = outputLevel
    peak[0] = Math.max(peak[0], inputLevel)
    peak[1] = Math.max(peak[1], outputLevel)
    // com a Alba falando, o modo não conta se a pessoa também fala: quem conta é o volume, que o motor abaixa quando não é voz
    const time = performance.now()
    if (mode !== 'speaking') lastVoice.current = -Infinity
    else if (inputLevel > 0.4) lastVoice.current = time
    setVoiced(time - lastVoice.current < 600)
  }, [inputLevel, outputLevel, mode])

  return useMemo(() => {
    const loading = status === 'connecting'
    const talking = status === 'connected' || status === 'reconnecting'
    // idle: pode falar; listening: a pessoa está falando
    const speaking = talking && mode === 'speaking'
    const hearing = talking && (mode === 'listening' || (speaking && voiced))

    const label = loading
      ? extra.loaded ? 'Começando' : 'Carregando o modelo'
      : status === 'reconnecting' ? 'Reconectando'
      : !talking ? 'Parada'
      : speaking ? (hearing ? 'Falando, e ouvindo você' : 'Falando')
      : hearing ? (extra.pondering ? 'Ouvindo você, e pensando' : 'Ouvindo você')
      : mode === 'thinking' ? 'Pensando'
      : extra.micless ? 'Pode escrever'
      : 'Pode falar'

    return {
      LANGS, variantInfo, settings, instructions, gpu, levels, extra, kept, published,
      status, messages, pendingUserTranscript, pendingAssistantTranscript, error,
      loading, talking, hearing, speaking, label,
      dismissError: () => setDismissed(chat.error),
      interrupt,
      start() {
        const alba = engine.prepare(settings)
        dispatch({ type: 'start' })
        // o hook só leu estes dois na primeira renderização
        updateSession({ instructions, voice: settings.voice })
        // o motivo da falha já chega em chat.error; um motor que não carregou não serve mais, e a próxima vez cria outro
        connect().catch(() => engine.giveUp(alba))
      },
      stop() {
        if (speaking) interrupt() // sem isto, o que ela já tinha dito sumiria da tela
        disconnect().catch(console.error)
        if (loading) engine.giveUp() // o disconnect só cancela a conexão: isto para o download
      },
      send(text: string) {
        if (speaking) interrupt() // antes, para a fala cortada entrar no registro acima da mensagem nova
        sendText(text)
      },
      /** Tira o modelo da placa; a próxima conversa carrega de novo */
      unload() {
        dispatch({ type: 'changed', what: 'bits', ended: false })
        engine.replace()
      },
      /** Apaga os pesos convertidos que este aparelho guarda */
      erase: () => converted.erase().then(look),
      /** Os modelos auxiliares: os que o site publica em 4 e 8 bits, e as cópias de 32 bits deste aparelho */
      side: { published: small, kept: large, erase: () => sides.erase().then(lookSide) },
      setInstructions: (text: string) => setEdits((old) => ({ ...old, [settings.lang]: text })),
      change(patch: Partial<AlbaSettings>) {
        const next = fit({ ...settings, ...patch }, gpu.f16)
        setChosen(next)
        engine.update(patch)
        if (patch.voice) updateSession({ voice: patch.voice })
        const what = 'lang' in patch ? 'lang' : 'weights' in patch || 'bases' in patch || 'cache' in patch ? 'bits' : null
        if (what || 'think' in patch) saveSettings(next)
        if (!what) return
        setDismissed(chat.error)
        dispatch({ type: 'changed', what, ended: talking })
        const closed = disconnect()
        // o idioma vale na próxima conversa, com o mesmo modelo; os bits pedem outro
        if (what === 'bits') engine.replace(closed)
        else closed.catch(console.error)
      },
    }
  }, [
    LANGS, variantInfo, settings, instructions, gpu, extra, kept, published, engine, converted, look, small, large, sides, lookSide, status, mode, voiced, messages, pendingUserTranscript,
    pendingAssistantTranscript, error, chat.error, connect, disconnect, interrupt, sendText, updateSession,
  ])
}

const AlbaContext = createContext<ReturnType<typeof useAlbaValue> | null>(null)

export function AlbaProvider({ children, ...props }: AlbaProps & { children: ReactNode }) {
  return <AlbaContext value={useAlbaValue(props)}>{children}</AlbaContext>
}

export function useAlba() {
  const alba = use(AlbaContext)
  if (!alba) throw new Error('useAlba fora do AlbaProvider')
  return alba
}
