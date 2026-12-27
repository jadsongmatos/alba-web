import { Tokenizer } from '@huggingface/tokenizers'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import * as ort from 'onnxruntime-web/webgpu'
import { createBrain } from './brain.js'
import { load } from './download.js'

ort.env.wasm.wasmPaths = { wasm }
const brain = createBrain({ ort, Tokenizer, load, post: (m, x) => self.postMessage(m, x) })
self.onmessage = e => brain(e.data)
self.postMessage({ t: 'alive' })
