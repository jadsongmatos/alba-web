# alba-web

Assistente de voz em português que roda inteiro no navegador, com WebGPU: https://jadsongmatos.github.io/alba-web/

- Abra no Chrome ou Edge atualizados e toque em **Começar**.
- Na primeira vez, baixa cerca de 2,4 GB de pesos do Hugging Face e os guarda no navegador. Use Wi-Fi.
- Precisa de uma placa de vídeo com memória para o modelo. Muitos celulares não aguentam.
- O áudio é processado no aparelho; a página não o envia a nenhum servidor.

Tudo está em `index.html`. Os tempos de conversa e as regras de turno vêm do
[Alba](https://github.com/Echolonius/alba-duplex-research); o modelo é o
[LFM3-Audio-2B](https://huggingface.co/LiquidAI/LFM3-Audio-2B-ONNX), da Liquid AI, sujeito à licença dele.
