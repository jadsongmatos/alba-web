import { Tokenizer } from '@huggingface/tokenizers'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import * as ort from 'onnxruntime-web/webgpu'
import { createBrain } from './brain.js'
import { load, own } from './download.js'
import { openDecoder } from './onebit/convert.js'

ort.env.wasm.wasmPaths = { wasm }
const brain = createBrain({ ort, Tokenizer, load, own, openDecoder, post: (m, x) => self.postMessage(m, x) })
self.onmessage = e => brain(e.data)
self.postMessage({ t: 'alive' })
