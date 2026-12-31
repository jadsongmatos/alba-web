import { useId, useState, type ReactNode } from 'react'
import type { AlbaSettings, Bases, CacheBits, WeightBits } from '../alba/contract'
import { useAlba } from './alba'
import { one, size } from './format'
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

interface KeptProps {
  bytes: number
  /** Quem ocupa o espaço, como em "Os pesos de 1 bit" */
  what: string
  why?: string
  /** O que apagar custa */
  cost: string
  label: string
  erase: () => Promise<void>
}

/** O que fica no aparelho mesmo sem estar em uso: aqui se vê quanto ocupa, e se apaga */
function Kept({ bytes, what, why, cost, label, erase }: KeptProps) {
  const { loading } = useAlba()
  const [asking, ask] = useState(false)
  const [erased, setErased] = useState(false)
  if (!bytes) return erased && <p role="status" className="hint">{what} foram apagados.</p>
  return (
    <div className="field">
      <p className="hint">
        {what} ocupam {size(bytes)} deste aparelho.{why && ` ${why}`}
        {asking && ` ${cost}`}
      </p>
      <div className="controls">
        <button
          type="button"
          disabled={loading}
          onClick={(event) => {
            if (event.detail > 1) return // o segundo toque de um toque duplo não confirma nada
            ask(!asking)
            if (asking) void erase().then(() => setErased(true))
          }}
        >
          {asking ? 'Apagar mesmo assim' : label}
        </button>
        {asking && <button type="button" onClick={() => ask(false)}>Manter</button>}
      </div>
    </div>
  )
}

export function Settings() {
  const { LANGS, settings, instructions, gpu, extra, kept, published, erase, side, loading, talking, variantInfo, change, setInstructions } = useAlba()
  const [open] = useState(() => matchMedia('(min-width: 1000px)').matches)
  const { f16 } = gpu
  const { bases = 3 } = settings
  const { gigabytes, kilobytesPerToken, first } = variantInfo(settings.weights, settings.cache, f16 !== false, bases)
  const ready = kept?.ready[bases] ?? 0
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
          { value: 1, text: '1 bit + LoRA, com um laço por matriz' },
          { value: 4, text: '4 bits: o padrão, menor que 8 e 16' },
          { value: 8, text: '8 bits: um pouco mais fiel, maior' },
          { value: 16, text: '16 bits: sem quantização, muito grande', disabled: weightsBlocked(16, f16) },
        ]}
        onChange={(weights) => change({ weights })}
        disabled={loading}
      >
        {(first || side.published) && (
          <>
            {first && <p>Cada matriz do modelo vira bases só de sinais, somadas, mais uma correção pequena (LoRA), achadas num laço só dela.</p>}
            {side.published && <p>Com qualquer escolha, os modelos de ouvir e de falar vêm em 4 e 8 bits: {size(side.published)}.</p>}
          </>
        )}
      </Field>
      {first && (
        <Field<Bases>
          label="Bases de 1 bit"
          value={bases}
          options={[
            { value: 3, text: '3 (recomendado)' },
            { value: 2, text: '2: responde pior' },
            { value: 1, text: '1: só para experimentar' },
          ]}
          onChange={(bases) => change({ bases })}
          disabled={loading}
        >
          <p>
            Nas perguntas de teste da Alba, feitas fora desta página, 3 bases acertaram 77%, tanto quanto os 4 bits (78%). Com 2 bases
            foram 69%. Com 1 foram 10%, e o texto não fazia sentido.
          </p>
          {kept && ready === kept.total ? (
            <p>As {ready} matrizes já estão neste aparelho: não é preciso baixar nem converter de novo.</p>
          ) : published === undefined ? (
            <p>Vendo se o site já tem estes pesos convertidos…</p>
          ) : published !== null ? (
            <p>
              {ready > 0
                ? `Já há ${ready} de ${kept!.total} matrizes neste aparelho. Ao começar, baixa só as que faltam, já convertidas. `
                : `A primeira vez baixa ${size(published)} já convertidos, além de ${one(first.rest)} GB do resto. `}
              Nas próximas, vem tudo do aparelho.
            </p>
          ) : (
            <p className="warn">
              {ready > 0
                ? `Já há ${ready} de ${kept!.total} matrizes neste aparelho. Ao começar, baixa e converte só as que faltam. `
                : `A primeira vez baixa ${one(first.source)} GB de pesos de 16 bits, além de ${one(first.rest)} GB do resto, e converte neste aparelho. `}
              Pode levar vários minutos; se parar no meio, continua depois. Nas próximas, vem tudo do aparelho.
            </p>
          )}
        </Field>
      )}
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
        <p>
          {side.published === undefined
            ? 'Vendo o tamanho do download'
            : `${one(gigabytes)} GB ${first && !published ? 'depois de converter' : 'para baixar'}`}; o cache usa {kilobytesPerToken} KB por token.
        </p>
        {f16 === false && <p className="warn">Esta placa não tem shader-f16, então só há cache de 32 bits.</p>}
        {gigabytes > 2.8 && <p className="warn">Variantes grandes podem não caber na memória do navegador.</p>}
        {extra.loaded && <p>Trocar os bits descarta o modelo carregado{talking && ' e encerra a conversa'}.</p>}
        {extra.endedBy === 'bits' && <p role="status">A conversa foi encerrada, e o modelo anterior, descartado.</p>}
      </Field>
      <Kept
        bytes={kept?.bytes ?? 0}
        what="Os pesos de 1 bit"
        cost="Para usar 1 bit de novo, será preciso baixar tudo outra vez."
        label="Apagar os pesos de 1 bit"
        erase={erase}
      />
      <Kept
        bytes={side.published ? side.kept : 0}
        what="Os modelos de ouvir e de falar em 32 bits"
        why="O site já tem versões menores, e a página usa essas."
        cost="Eles só serão baixados de novo se as menores faltarem."
        label="Apagar os modelos de 32 bits"
        erase={side.erase}
      />
      <Field<AlbaSettings['think']>
        label="Pensar antes de responder (aparece só na tela, nunca é falado)"
        value={settings.think}
        options={[
          { value: 'auto', text: 'Só quando precisa (recomendado)' },
          { value: 0, text: 'Nunca: responde mais rápido' },
          { value: 150, text: 'Sempre, um pouco' },
          { value: 600, text: 'Sempre, bastante: demora mais' },
        ]}
        onChange={(think) => change({ think })}
      >
        {settings.think === 'auto' && (
          <p>Cumprimentos e perguntas simples ela responde na hora. Antes de contas, datas, comparações, porquês e conselhos, pensa um pouco.</p>
        )}
      </Field>
      <Check
        label="Pensar enquanto eu falo: continuar falando não apaga o que ela já pensou"
        checked={settings.thinkAhead !== false && settings.think !== 0}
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
