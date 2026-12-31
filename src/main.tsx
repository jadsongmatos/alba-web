import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { converted, createAlba, LANGS, side, variantInfo } from './alba'
import App from './App'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App createAlba={createAlba} LANGS={LANGS} variantInfo={variantInfo} converted={converted} side={side} />
  </StrictMode>,
)
