import { useId, useState, type ReactNode } from 'react'
import type { AlbaSettings, CacheBits, WeightBits } from '../alba/contract'
import { useAlba } from './alba'
import { one } from './format'
import { cacheBlocked, weightsBlocked } from './settings'

interface Option<T> {
  value: T
  text: string
  disabled?: boolean
}

interface FieldProps<T> {
  label: string
  value: T
  options: Option<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  children?: ReactNode
}

function Field<T extends string | number>({ label, value, options, onChange, disabled, children }: FieldProps<T>) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-describedby={children ? `${id}-hint` : undefined}
        // o DOM só guarda texto: devolve o valor com o tipo que ele tem na lista
        onChange={(event) => onChange(options[event.target.selectedIndex].value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>{option.text}</option>
        ))}
      </select>
      {children && <div id={`${id}-hint`} className="hint">{children}</div>}
    </div>
  )
}

function Check({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  )
}

export function Settings() {
  const { LANGS, settings, instructions, gpu, extra, loading, talking, variantInfo, change, setInstructions } = useAlba()
  const [open] = useState(() => matchMedia('(min-width: 1000px)').matches)
  const { f16 } = gpu
  const { gigabytes, kilobytesPerToken } = variantInfo(settings.weights, settings.cache, f16 !== false)
  const language = LANGS[settings.lang]
  const id = useId()
  return (
    <details className="settings" open={open}>
      <summary><h2>Ajustes</h2></summary>
      <Field
        label="Idioma da conversa"
        value={settings.lang}
        options={Object.entries(LANGS).map(([value, { label }]) => ({ value, text: label }))}
        onChange={(lang) => change({ lang })}
        disabled={loading}
      >
        {talking && <p>Trocar o idioma encerra a conversa atual.</p>}
        {extra.endedBy === 'lang' && <p role="status">A conversa foi encerrada. A próxima será em {language.label}.</p>}
      </Field>
      <Field
        label="Voz"
        value={settings.voice}
        options={[{ value: 'female', text: 'Feminina' }, { value: 'male', text: 'Masculina' }]}
        onChange={(voice) => change({ voice })}
      />
      <Field<WeightBits>
        label="Bits dos pesos do modelo"
        value={settings.weights}
        options={[
          { value: 4, text: '4 bits: menor e mais rápido' },
          { value: 8, text: '8 bits: um pouco mais fiel, maior' },
          { value: 16, text: '16 bits: sem quantização, muito grande', disabled: weightsBlocked(16, f16) },
        ]}
        onChange={(weights) => change({ weights })}
        disabled={loading}
      />
      <Field<CacheBits>
        label="Bits do cache KV"
        value={settings.cache}
        options={[
          { value: 'auto', text: 'Automático' },
          { value: 16, text: '16 bits: metade da memória', disabled: cacheBlocked(16, settings.weights, f16) },
          { value: 32, text: '32 bits', disabled: cacheBlocked(32, settings.weights, f16) },
        ]}
        onChange={(cache) => change({ cache })}
        disabled={loading}
      >
        <p>{one(gigabytes)} GB para baixar; o cache usa {kilobytesPerToken} KB por token.</p>
        {f16 === false && <p className="warn">Esta placa não tem shader-f16, então só há cache de 32 bits.</p>}
        {gigabytes > 2.8 && <p className="warn">Variantes grandes podem não caber na memória do navegador.</p>}
        {extra.loaded && <p>Trocar os bits descarta o modelo carregado{talking && ' e encerra a conversa'}.</p>}
        {extra.endedBy === 'bits' && <p role="status">A conversa foi encerrada, e o modelo anterior, descartado.</p>}
      </Field>
      <Field<AlbaSettings['think']>
        label="Pensar antes de responder (aparece só na tela, nunca é falado)"
        value={settings.think}
        options={[
          { value: 0, text: 'Não: responde mais rápido' },
          { value: 150, text: 'Um pouco' },
          { value: 600, text: 'Bastante: demora mais' },
        ]}
        onChange={(think) => change({ think })}
      />
      <Check
        label="Pensar enquanto eu falo: continuar falando não apaga o que ela já pensou"
        checked={settings.thinkAhead !== false && settings.think > 0}
        disabled={settings.think === 0}
        onChange={(thinkAhead) => change({ thinkAhead })}
      />
      <Check
        label="Estou de fones: interromper fica mais fácil"
        checked={settings.headphones}
        onChange={(headphones) => change({ headphones })}
      />
      <Check
        label="Dizer “aham” baixinho enquanto eu falo"
        checked={settings.backchannel}
        onChange={(backchannel) => change({ backchannel })}
      />
      <div className="field">
        <label htmlFor={id}>Quem é a assistente (vale a partir da próxima conversa)</label>
        <textarea id={id} lang={language.locale} value={instructions} onChange={(event) => setInstructions(event.target.value)} />
      </div>
    </details>
  )
}
