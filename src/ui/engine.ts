import type { RealtimeAdapter, RealtimeToken } from '@tanstack/ai'
import type { AlbaEvent, AlbaRuntime, AlbaSettings, CreateAlba } from '../alba/contract'

/**
 * O useRealtimeChat fica para sempre com o adapter e o getToken da primeira renderização, mas trocar os bits pede outro
 * motor. O hook recebe então este intermediário, que repassa tudo ao motor da vez: a troca não desmonta a conversa, e o
 * registro, o texto digitado e o foco ficam. O motor só nasce no primeiro "Começar": o StrictMode não cria dois.
 */
export interface Engine {
  readonly adapter: RealtimeAdapter
  readonly getToken: () => Promise<RealtimeToken>
  on(listener: (event: AlbaEvent) => void): () => void
  /** Devolve o motor da vez; cria um com estes ajustes se não houver */
  prepare(settings: AlbaSettings): AlbaRuntime
  update(change: Partial<AlbaSettings>): void
  /** Descarta um motor que não chegou a carregar, se ele ainda for o da vez */
  giveUp(alba?: AlbaRuntime): void
  /** Solta o motor da vez já, e o descarta quando a conversa dele terminar de fechar */
  replace(closed?: Promise<unknown>): void
}

export function createEngine(createAlba: CreateAlba): Engine {
  const listeners = new Set<(event: AlbaEvent) => void>()
  let alba: AlbaRuntime | null = null
  let loaded = false
  const current = () => {
    if (!alba) throw new Error('A conversa foi encerrada antes de começar.')
    return alba
  }
  return {
    adapter: { provider: 'alba', connect: (...args) => current().adapter.connect(...args) },
    getToken: async () => current().getToken(),
    on(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    prepare(settings) {
      if (alba) return alba
      const made = (alba = createAlba(settings))
      loaded = false
      made.on((event) => {
        if (made !== alba) return // resto de um motor já trocado
        if (event.type === 'loaded') loaded = true
        for (const listener of listeners) listener(event)
      })
      return made
    },
    update: (change) => alba?.update(change),
    giveUp(which = alba ?? undefined) {
      if (!which || which !== alba || loaded) return
      alba = null
      which.dispose()
    },
    replace(closed = Promise.resolve()) {
      const old = alba
      alba = null
      if (old) void closed.catch(console.error).finally(() => old.dispose())
    },
  }
}
