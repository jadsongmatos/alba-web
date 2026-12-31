# alba-web

Assistente de voz (português e mais oito idiomas) que roda inteiro no navegador, com WebGPU: https://jadsongmatos.github.io/alba-web/

- Abra no Chrome ou Edge atualizados e toque em **Começar**.
- Na primeira vez, baixa cerca de 1,6 GB de pesos, do Hugging Face e deste site, e os guarda no navegador. Use Wi-Fi. São 2,4 GB se o site ainda não tiver os modelos de ouvir e de falar em 4 e 8 bits: a página diz qual é o caso antes de começar.
- Precisa de uma placa de vídeo com memória para o modelo. Muitos celulares não aguentam: a tela **Diagnóstico** diz se o seu aguenta.
- Em **Ajustes** dá para escolher o idioma, a voz, os bits dos pesos (4, 8 ou 16) e os do cache KV (16 ou 32).
- Há também pesos de **1 bit + LoRA**, com um laço por matriz. Se o site já os tem convertidos, é só baixar. Se não, a sua placa de vídeo os converte na primeira vez: são cerca de 2,9 GB a mais e vários minutos, e dá para parar e continuar depois.
- Ela pode pensar enquanto você fala: uma pausa sua não apaga o que ela já ouviu e pensou.
- Cumprimentos e perguntas simples ela responde na hora. Antes de contas, datas, comparações, porquês e conselhos, pensa um pouco. Em **Ajustes** dá para pensar sempre ou nunca.
- O áudio é processado no aparelho; a página não o envia a nenhum servidor.
- A tela **Laços** mostra o método "1 bit + LoRA", passe a passe, em partes do modelo. Ela não muda a Alba.

## Rodar no seu computador

Precisa do [Node.js](https://nodejs.org) 22 ou mais novo.

```bash
npm install
npm run dev
```

`npm run build` gera o site em `dist/`, e `npm test` roda os testes. Os da tela só rodam se o Playwright estiver instalado.

## Publicar

`.github/workflows/deploy.yml` compila e publica a cada envio ao `main`. Antes, em **Settings > Pages**, troque **Source** para **GitHub Actions**.

Os modelos convertidos não ficam no repositório, e sim no Release `modelo-1bit`: o principal em 1 bit + LoRA (750 MB) e os três auxiliares, de ouvir e de falar, em 4 e 8 bits (148 MB). Para fazer ou refazer os dois, rode `gh workflow run modelo.yml`; para um só, junte `-f fazer=principal` ou `-f fazer=auxiliares`. O GitHub baixa os pesos originais, converte cada matriz com o laço dela, guarda o Release e publica o site com ele. São versões modificadas do LFM3-Audio-2B, sob a mesma licença. O site inteiro fica com uns 945 MB, e o GitHub Pages aceita até 1 GB.

## Como é feita

React com o [TanStack AI](https://tanstack.com/ai/latest) (`@tanstack/ai-react`), sem servidor.

| Pasta | O que tem |
| --- | --- |
| `src/alba` | O motor: o modelo, o ouvido e as regras de vez, como um adaptador de `useRealtimeChat` que roda neste aparelho |
| `src/alba/onebit` | Os pesos de 1 bit + LoRA: baixa cada matriz já convertida, ou a converte na placa, guarda no aparelho e entrega ao ONNX Runtime, com os grafos de `public/1bit` |
| `src/ui` | As telas Conversa e Diagnóstico |
| `src/loops` | A tela Laços: o quantizador em WebGPU, dentro de `useGeneration` |
| `pesquisa` | Quanto o modelo encolhe com 1 bit + LoRA: método, resultados, o gerador dos grafos de `public/4bit` e `public/1bit` e o produto só com somas |

Os tempos de conversa e as regras de turno vêm do [Alba](https://github.com/Echolonius/alba-duplex-research); o modelo é o
[LFM3-Audio-2B](https://huggingface.co/LiquidAI/LFM3-Audio-2B-ONNX), da Liquid AI, sujeito à licença dele.
