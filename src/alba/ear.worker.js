import vadUrl from '@ricky0123/vad-web/dist/silero_vad_v6.onnx?url'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import * as ort from 'onnxruntime-web/wasm'
import { load } from './download.js'
import { createEar } from './ear.js'

ort.env.wasm.wasmPaths = { wasm }
const ear = createEar({ ort, load, vadUrl, post: (m, x) => self.postMessage(m, x) })
self.onmessage = e => ear(e.data)
self.postMessage({ t: 'alive' })
