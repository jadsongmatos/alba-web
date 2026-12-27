import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base relativa: a pasta dist/ funciona em qualquer endereço, inclusive numa subpasta do GitHub Pages
export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  // só os workers usam estas: sem avisar antes, "npm run dev" recarrega a página no primeiro Começar
  optimizeDeps: { include: ['onnxruntime-web/webgpu', 'onnxruntime-web/wasm', '@huggingface/tokenizers'] },
})
