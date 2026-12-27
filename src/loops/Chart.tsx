import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { duration, number, percent } from './format'

const HEIGHT = 230
const LEFT = 40
const RIGHT = 18
const TOP = 28
const BOTTOM = 40

interface Props {
  /** Um valor por passe */
  errors: number[]
  ms: number[]
  /** Erro da mesma matriz nos 4 bits de hoje */
  today: number
}

export function Chart({ errors, ms, today }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [near, setNear] = useState<number | null>(null)
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])

  const last = errors.length - 1
  const slots = Math.max(5, last)
  const top = Math.max(...errors) * 1.1
  const gap = top > 0.44 ? 0.2 : top > 0.22 ? 0.1 : 0.05
  const x = (pass: number) => LEFT + 14 + ((width - LEFT - RIGHT - 14) * pass) / slots
  const y = (error: number) => HEIGHT - BOTTOM - ((HEIGHT - BOTTOM - TOP) * error) / top
  const skip = x(1) - x(0) < 22 ? 2 : 1
  const at = near === null ? null : Math.min(near, last)
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const pass = Math.round((event.clientX - event.currentTarget.getBoundingClientRect().left - x(0)) / (x(1) - x(0)))
    setNear(Math.min(last, Math.max(0, pass)))
  }

  return (
    <div ref={box} className="plot" style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg
          width={width} height={HEIGHT} role="img"
          aria-label={`Erro por passe: ${errors.map(percent).join(', ')}. Nos 4 bits de hoje: ${percent(today)}.`}
          onPointerMove={move} onPointerDown={move} onPointerLeave={() => setNear(null)}
        >
          {Array.from({ length: Math.floor(top / gap) + 1 }, (_, i) => i * gap).map((v) => (
            <g key={v}>
              <line x1={LEFT} x2={width} y1={y(v)} y2={y(v)} className="grid" />
              <text x={LEFT - 8} y={y(v) + 4} textAnchor="end">{number(100 * v)}%</text>
            </g>
          ))}
          {Array.from({ length: slots + 1 }, (_, i) => i).filter((i) => i % skip === 0).map((i) => (
            <text key={i} x={x(i)} y={HEIGHT - BOTTOM + 18} textAnchor="middle">{i + 1}</text>
          ))}
          <text x={(LEFT + width) / 2} y={HEIGHT - 4} textAnchor="middle">passe</text>
          <line x1={LEFT} x2={width} y1={y(today)} y2={y(today)} className="today" />
          <text x={LEFT + 6} y={y(today) - 6}>4 bits, hoje: {percent(today)}</text>
          {at !== null && <line x1={x(at)} x2={x(at)} y1={TOP} y2={HEIGHT - BOTTOM} className="cross" />}
          <polyline points={errors.map((error, i) => `${x(i)},${y(error)}`).join(' ')} />
          {errors.map((error, i) => <circle key={i} cx={x(i)} cy={y(error)} r={5} />)}
          <text className="end" x={x(last) + (last ? 6 : -6)} y={y(errors[last]) - 12} textAnchor={last ? 'end' : 'start'}>
            {percent(errors[last])}
          </text>
        </svg>
      )}
      {at !== null && (
        <div
          className="tip"
          style={{ left: Math.min(width - 72, Math.max(72, x(at))), top: y(errors[at]) > 100 ? y(errors[at]) - 74 : y(errors[at]) + 16 }}
        >
          <b>{percent(errors[at])}</b>
          passe {at + 1}, {duration(ms[at])}
        </div>
      )}
    </div>
  )
}
