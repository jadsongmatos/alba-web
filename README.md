# alba-web

Assistente de voz (português e mais oito idiomas) que roda inteiro no navegador, com WebGPU: https://jadsongmatos.github.io/alba-web/

- Abra no Chrome ou Edge atualizados e toque em **Começar**.
- Na primeira vez, baixa cerca de 2,4 GB de pesos do Hugging Face e os guarda no navegador. Use Wi-Fi.
- Precisa de uma placa de vídeo com memória para o modelo. Muitos celulares não aguentam: a tela **Diagnóstico** diz se o seu aguenta.
- Em **Ajustes** dá para escolher o idioma, a voz, os bits dos pesos (4, 8 ou 16) e os do cache KV (16 ou 32).
- Ela pode pensar enquanto você fala: uma pausa sua não apaga o que ela já ouviu e pensou.
- O áudio é processado no aparelho; a página não o envia a nenhum servidor.
- A tela **Laços** mostra o método "1 bit + LoRA" em partes do modelo. Ela não muda a Alba.

## Rodar no seu computador

Precisa do [Node.js](https://nodejs.org) 22 ou mais novo.

```bash
npm install
npm run dev
```

`npm run build` gera o site em `dist/`, e `npm test` roda os testes. Os da tela só rodam se o Playwright estiver instalado.

## Publicar

`.github/workflows/deploy.yml` compila e publica a cada envio ao `main`. Antes, em **Settings > Pages**, troque **Source** para **GitHub Actions**.

## Como é feita

React com o [TanStack AI](https://tanstack.com/ai/latest) (`@tanstack/ai-react`), sem servidor.

| Pasta | O que tem |
| --- | --- |
| `src/alba` | O motor: o modelo, o ouvido e as regras de vez, como um adaptador de `useRealtimeChat` que roda neste aparelho |
| `src/ui` | As telas Conversa e Diagnóstico |
| `src/loops` | A tela Laços: o quantizador em WebGPU, dentro de `useGeneration` |
| `pesquisa` | Quanto o modelo encolhe com 1 bit + LoRA: método, resultados e o produto só com somas. A página não usa |

Os tempos de conversa e as regras de turno vêm do [Alba](https://github.com/Echolonius/alba-duplex-research); o modelo é o
[LFM3-Audio-2B](https://huggingface.co/LiquidAI/LFM3-Audio-2B-ONNX), da Liquid AI, sujeito à licença dele.
