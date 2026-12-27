import type { RealtimeMessage } from '@tanstack/ai'
import { memo, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useAlba, type Thought } from './alba'
import { one, two } from './format'

const textOf = ({ parts, interrupted }: RealtimeMessage) => {
  const text = parts
    .map((part) => (part.type === 'text' ? part.content : part.type === 'audio' ? part.transcript : ''))
    .join(' ')
    .trim()
  if (!interrupted) return text
  const heard = text.replace(/\s*(\.{3}|…)$/, '')
  return heard ? `${heard}… (interrompida)` : '(interrompida)'
}

interface LineProps {
  who: 'you' | 'alba'
  text: string
  lang: string
  look?: string
}

const Line = memo(function Line({ who, text, lang, look = '' }: LineProps) {
  return (
    <div className={`line ${who} ${look}`}>
      <b>{who === 'you' ? 'Você' : 'Alba'}</b>
      <p lang={lang}>{text}</p>
    </div>
  )
})

const Thinking = ({ text, ms, lang }: Thought & { lang: string }) => (
  <details className="thought">
    <summary>Pensou por {one(ms / 1000)} s</summary>
    <p lang={lang}>{text}</p>
  </details>
)

export function Log({ visible }: { visible: boolean }) {
  const { messages, extra, LANGS, settings, talking, ...alba } = useAlba()
  const { pendingUserTranscript: heard, pendingAssistantTranscript: said } = alba
  const lang = LANGS[settings.lang].locale
  const end = useRef<HTMLDivElement>(null)
  const following = useRef(true)

  // acompanha a conversa, menos quando a pessoa rolou para reler: aí a tela fica onde ela deixou
  useEffect(() => {
    const watcher = new IntersectionObserver(([entry]) => {
      following.current = entry.isIntersecting
    })
    watcher.observe(end.current!)
    return () => watcher.disconnect()
  }, [])
  useEffect(() => {
    if (talking && following.current) end.current!.scrollIntoView({ block: 'nearest' })
  }, [messages, extra.thoughts, heard, said, talking])
  useLayoutEffect(() => {
    if (visible && talking) end.current!.scrollIntoView({ block: 'nearest' })
    // só ao voltar para esta tela
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  const rows: ReactNode[] = []
  let replies = 0
  const addThoughts = (from: number, to: number) =>
    extra.thoughts.forEach((thought, i) => {
      if (thought.reply >= from && thought.reply <= to) rows.push(<Thinking key={`t${i}`} {...thought} lang={lang} />)
    })
  for (const message of messages) {
    if (message.role === 'assistant') addThoughts(replies, replies++)
    rows.push(
      <Line
        key={message.id}
        who={message.role === 'user' ? 'you' : 'alba'}
        text={textOf(message)}
        lang={lang}
        look={message.interrupted ? 'cut' : ''}
      />,
    )
  }
  addThoughts(replies, Infinity)

  return (
    <div className="talk">
      {!rows.length && !heard && !said && <p className="mut">O que você e a Alba disserem aparece aqui.</p>}
      <div role="log" aria-live="polite" aria-label="Conversa" className="lines">
        {rows}
        {/* o que ainda está sendo dito muda a cada palavra: o leitor de tela só lê quando fica pronto */}
        <div className="lines" aria-live="off">
          {heard && <Line who="you" text={`${heard}…`} lang={lang} look="now" />}
          {said && <Line who="alba" text={said} lang={lang} look="now" />}
        </div>
      </div>
      {extra.timing && (
        <p className="mut perf">
          Resposta {two(extra.timing.lag)} s depois de você parar. Gerar 1 s de voz leva {two(extra.timing.rtf)} s.
        </p>
      )}
      <div ref={end} className="log-end" />
    </div>
  )
}
