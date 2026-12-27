import { memo, useEffect, useRef, type RefObject } from 'react'
import type { Levels } from './alba'

const PITCH = 3 // px por coluna, com 1 de respiro
const STEP = 60 // ms por coluna
const SIZE = 512
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const dark = matchMedia('(prefers-color-scheme: dark)')

/**
 * As duas vozes, a da pessoa em cima e a da Alba embaixo. O desenho corre para a esquerda; para quem pediu menos
 * movimento, fica parado e só a coluna da vez é redesenhada, como num monitor cardíaco.
 */
export const Timeline = memo(function Timeline({ levels, running }: { levels: RefObject<Levels>; running: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const tape = useRef({ count: 0, lanes: [new Float32Array(SIZE), new Float32Array(SIZE)] })

  useEffect(() => {
    const el = canvas.current!
    const paint = () => {
      const width = el.clientWidth
      const height = el.clientHeight
      const pen = el.getContext('2d')
      if (!width || !pen) return // na outra tela
      const scale = devicePixelRatio
      if (el.width !== Math.round(width * scale) || el.height !== Math.round(height * scale)) {
        el.width = Math.round(width * scale)
        el.height = Math.round(height * scale)
      }
      pen.setTransform(scale, 0, 0, scale, 0, 0)
      pen.clearRect(0, 0, width, height)
      const { count, lanes } = tape.current
      const columns = Math.min(SIZE, Math.floor(width / PITCH))
      const style = getComputedStyle(el)
      lanes.forEach((lane, who) => {
        pen.fillStyle = style.getPropertyValue(who ? '--alba' : '--you')
        for (let column = 0; column < columns; column++) {
          const age = calm.matches ? (count - 1 - column + SIZE * columns) % columns : columns - 1 - column
          if (calm.matches && count && age > columns - 5) continue // o vão à frente da coluna da vez
          const level = age < count ? lane[(count - 1 - age) % SIZE] : 0
          const half = Math.max(1, level * height * 0.23)
          pen.fillRect(width - (columns - column) * PITCH, height * (who ? 0.75 : 0.25) - half, PITCH - 1, half * 2)
        }
      })
    }
    paint()
    const resized = new ResizeObserver(paint)
    resized.observe(el)
    dark.addEventListener('change', paint)
    // parada, a onda não é desenhada: não gasta o processador nem a placa
    let frame = 0
    let last = 0
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick)
      if (time - last < STEP) return
      last = time
      const { now, peak } = levels.current
      const at = tape.current.count++ % SIZE
      for (const who of [0, 1] as const) {
        tape.current.lanes[who][at] = Math.min(1, Math.max(now[who], peak[who]))
        peak[who] = 0
      }
      paint()
    }
    if (running) frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      resized.disconnect()
      dark.removeEventListener('change', paint)
    }
  }, [running, levels])

  return <canvas ref={canvas} role="img" aria-label="Linha do tempo com a sua voz e a da Alba" />
})
