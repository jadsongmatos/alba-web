import { useState } from 'react'
import { useAlba } from './alba'

export function Composer() {
  const { talking, send } = useAlba()
  const [text, setText] = useState('')
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault()
        if (!talking || !text.trim()) return
        send(text.trim())
        setText('')
      }}
    >
      <input
        type="text"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Ou escreva aqui"
        aria-label="Mensagem escrita"
        autoComplete="off"
        enterKeyHint="send"
        disabled={!talking}
      />
      <button type="submit" disabled={!talking}>Enviar</button>
    </form>
  )
}
