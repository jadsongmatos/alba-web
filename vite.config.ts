import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base relativa: a pasta dist/ funciona em qualquer endereço, inclusive numa subpasta do GitHub Pages
export default defineConfig({ base: './', plugins: [react()], worker: { format: 'es' } })
