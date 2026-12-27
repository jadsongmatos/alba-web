// A página original, de um arquivo só, que este projeto substituiu. Ela vem do histórico do git na hora do teste, e os blocos
// <script> dela são executados como estão
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const COMMIT = '9261566'
const history = () => {
  try {
    return execFileSync('git', ['show', `${COMMIT}:index.html`], { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch { return null } // clone raso, pasta baixada em .zip ou máquina sem git
}
const cut = (text, a, b) => {
  const i = text.indexOf(a), j = text.indexOf(b, i)
  if (i < 0 || j < 0) throw Error(`a página original mudou: não achei "${i < 0 ? a : b}"`)
  return text.slice(i, j)
}

/** null quando o histórico não tem a página */
export function openOriginal() {
  const html = history()
  if (!html) return null
  const block = id => { const tag = `<script type="text/plain" id="${id}">`; return cut(html, tag, '</script>').slice(tag.length) }

  const dsp = new Function(block('src-dsp') + ';return{FFT,hann,melBank,logMel}')()
  const { VARIANTS, variant } = new Function(block('src-var') + ';return{VARIANTS,variant}')()
  const { LANGS } = new Function(block('src-lang') + ';return{LANGS}')()

  /** Um worker da página, com a biblioteca, o download e o postMessage de quem testa */
  const worker = (ids, extra) => ({ ort, Tokenizer, load, post }) => new Function('ort', 'Tokenizer', 'CDN', '__depsReady', 'postMessage', '__load',
    `let onmessage;${ids.map(block).join('')};load=__load;return{onmessage:d=>onmessage({data:d})${extra}}`)(ort, Tokenizer, { base: '', vad: 'vad' }, Promise.resolve(), post, load)
  const createBrain = worker(['src-dsp', 'src-var', 'src-lang', 'src-brain'], ',clean,words,number,spoken,piece,circling')
  const createEar = worker(['src-dsp', 'src-ear'], '')
  const text = createBrain({})

  /** Os dois processadores de som: {mic, voz} */
  const processors = (code = block('src-audio')) => {
    const found = {}
    new Function('registerProcessor', 'AudioWorkletProcessor', 'sampleRate', code)((n, c) => found[n] = c, class { port = { postMessage: m => this.port.sent.push(m), sent: [] } }, 24000)
    return found
  }

  /** O condutor da página: das constantes K até a parte da tela, com a tela trocada por anotações */
  const conductor = cut(html, 'const K={', '/* ---------- tela ---------- */')
  const K = new Function('setInterval', conductor + ';return K')(() => {})
  function createConductor({ settings, ear, brain, out, soft, view, ms }) {
    const box = { lang: 'lang', voice: 'voice', think: 'think', phones: 'headphones', aham: 'backchannel' }, port = f => ({ postMessage: f })
    const $ = id => ({ get value() { return String(settings[box[id]]) }, get checked() { return settings[box[id]] } })
    const show = (who, t) => { const e = { who, textContent: t, classList: { add() {} } }; view.shown.push(e); return e }
    const names = 'live,on,hits,voiced,silence,from,epoch,asked,score,commit,reply,recent,ducked,burst,overFrom,burstFrom,lastAham,rtf'
    const c = new Function('$', 'LANGS', 'performance', 'setInterval', 'lane', 'state', 'fail', 'showThought', 'show', 'draw_text', conductor +
      `;return{log,onFrame,onTurn,onBrain,onOut,peek:()=>({${names}}),plug(x){({ear,brain,out,soft}=x)},
        start(s){system=s.system;log.length=0;reply=null;on=false;hits=0;silence=9;newTurn();live=true},say(t){if(reply&&reply.out)interrupt();newTurn();begin({text:t})}}`)(
      $, LANGS, { now: ms }, () => {}, () => {}, () => {}, view.fail, () => {}, show,
      r => { if (r.el) r.el.textContent = r.lines.map(l => l.text).join(LANGS[settings.lang].join) })
    c.plug({ ear: port(ear), brain: port(brain), out: { port: port(out) }, soft: { port: port(soft) } })
    return c
  }
  return { dsp, VARIANTS, variant, LANGS, createBrain, createEar, text, processors, K, createConductor }
}
