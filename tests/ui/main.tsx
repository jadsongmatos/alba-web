// A página de verdade, com o motor de mentira. Pelo endereço: ?ritmo=40 &microfone=nao &falha=sim (ou o texto da falha) &longo=sim &limite=500000000
// &pronto=3 (bases de 1 bit que o site publica) &pequenos=sim (e os auxiliares) &antigos=sim (o aparelho ainda guarda os de 32 bits)
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../../src/App'
import '../../src/styles.css'
import { converted, createFake, LANGS, side, variantInfo } from './fakeAlba'

const arg = new URLSearchParams(location.search)
const long =
  'Claro! Para um bolo de cenoura fofinho, bata no liquidificador três cenouras médias, três ovos e meia xícara de óleo; depois misture duas xícaras de farinha, uma e meia de açúcar e uma colher de fermento, e asse por quarenta minutos em forno médio. Anote também este endereço, que é comprido de propósito: https://receitas.exemplo.com.br/bolos/bolo-de-cenoura-com-cobertura-de-chocolate-da-vovo'
const { createAlba, stage } = createFake({
  pace: Number(arg.get('ritmo') ?? 40),
  microphone: arg.get('microfone') !== 'nao',
  fail: arg.get('falha') ?? '',
  answer: arg.get('longo') ? long : 'Agora são nove e meia da noite. <b>Boa noite!</b>',
  thought: 'Com isso, ela quer saber as horas. O relógio marca vinte e uma e trinta, então respondo por extenso.',
})
Object.assign(window, { stage })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App createAlba={createAlba} LANGS={LANGS} variantInfo={variantInfo} converted={converted} side={side} memoryLimit={Number(arg.get('limite')) || undefined} />
  </StrictMode>,
)
