# 1 bit + LoRA em laço, sem gradiente

Quanto dá para encolher o LFM3-Audio-2B sem treinar, só com aproximação linear. Medido em dezembro de 2026.

## O método

Cada matriz de pesos `W` vira uma soma de bases de 1 bit mais uma correção de posto baixo (LoRA):

`W ≈ α₁·B₁ + … + α_M·B_M + U·V`, com `B` só de −1 e +1, uma escala `α` por saída e por bloco de 128 entradas

Cada matriz tem o seu próprio laço. Todos os passos têm solução fechada:

1. tira de `W` o que a LoRA já corrige;
2. binariza o resto e acha as escalas por mínimos quadrados;
3. refaz a LoRA com a melhor aproximação de posto baixo do que sobrou;
4. repete até uma volta quase não baixar mais o erro.

- `converte.py`: converte o modelo inteiro e grava os arquivos que a página lê (formato em `src/alba/onebit/format.js`). Quem o roda é o GitHub, em `.github/workflows/modelo.yml`; levou 4 min e meio numa máquina de 4 núcleos.
- `grafo.py`: faz os grafos de `public/4bit` e `public/1bit` e a lista das 142 matrizes. Neles, a placa guarda uma tabela de palavras só, e a voz pula a conta das palavras.
- `laco.py`: o laço na CPU (PyTorch e gcc). `src/loops/quantize.js`: o mesmo laço em WebGPU, na tela Laços.
- `auxiliares.py`: converte os três modelos auxiliares para 4 e 8 bits, também com um laço por matriz, e grava os `.onnx` que a página lê. O mesmo `modelo.yml` o roda; levou menos de 1 minuto e meio em 2 núcleos, com o download.
- `onebit.js`: o produto em WebGPU só com somas. Soma as entradas de quatro em quatro numa tabela, e aplica as escalas como potências de dois, no expoente. Só a LoRA multiplica. Teste: `node gpu.cjs . onebit.teste.js '{"partes":["sorteio"]}'`.

## Decodificador (142 matrizes; 11 pequenas ficam em 16 bits)

"Mesma palavra" é a frequência com que a versão escolhe a mesma palavra que o modelo de 16 bits, em 1.185 posições de conversas em português e inglês. "Alba" é a nota na bateria de 102 perguntas do [alba-duplex-research](https://github.com/Echolonius/alba-duplex-research), sem pensar antes; a margem é de uns 4 pontos.

| Versão | MB | Mesma palavra | Perplexidade | Alba |
| --- | --- | --- | --- | --- |
| 16 bits | 2.933 | 100% | 4,26 | 85% |
| 4 bits, a da página | 961 | 93,5% | 4,45 | 78% |
| 4 bases, sem LoRA | 825 | 89,4% | 4,27 | |
| 3 bases + LoRA 64 | 748 | 86,5% | 4,78 | 79% |
| 3 bases + LoRA 64, o modelo publicado | 747 | 88,1% | 4,28 | 77% |
| 2 bases + LoRA 64 | 542 | 68,6% | 6,93 | 69% |
| 1 base + LoRA 64 | 336 | 4,2% | 5.137 | 10% |
| 1 base, sem LoRA | 207 | 2,5% | 297.572 | |

Ajustar o laço pela saída de cada camada, em vez de só pelos pesos, ajuda muito com 1 base e pouco com mais:

| Versão | Mesma palavra | Perplexidade |
| --- | --- | --- |
| 3 bases + LoRA 64 | 86,0% | 4,59 |
| 2 bases + LoRA 64 | 71,3% | 7,00 |
| 1 base + LoRA 64 | 23,4% | 140 |

A voz do modelo publicado, de 3 bases, se entende tão bem quanto a de 4 bits: em 8 frases geradas e transcritas de volta, 1 palavra diferente em 115 nos dois casos. Foi feita com os mesmos pesos, abertos em 16 bits na CPU, e com os auxiliares de 148 MB.

O que o laço ganha, em erro relativo dos pesos (primeira passada → fim, voltas): 1 base + LoRA 0,568 → 0,544 (9); 2 bases + LoRA 0,347 → 0,290 (16); 3 bases + LoRA 0,238 → 0,154 (21); 4 bases 0,198 → 0,103 (14).

## Tabela de palavras (entrada e saída)

| Versão | MB | Mesma palavra |
| --- | --- | --- |
| 8 bits, a da página | 287 | 99,8% |
| por faixa do vocabulário: 8 bits nas 4 mil primeiras entradas (as mais comuns), 4 nas 28 mil seguintes, 2 bases no resto | 95 | 97,7% |
| 2 bases + LoRA 16 em tudo | 72 | 86,8% |
| 1 base + LoRA 16 em tudo | 38 | 70,0% |

## Modelos auxiliares (ouvir, gerar a voz, montar o som)

| Versão | MB | Transcrição, português | Voz transcrita de volta |
| --- | --- | --- | --- |
| 32 bits, a publicada | 1.025 | 4,2% de palavras erradas | 1,2% |
| 8 bits, uma passada | 291 | 4,2% | 1,2% |
| 4 e 8 bits, com laço e LoRA em parte: a da página | 148 | 4,2% | 1,2% |

Foram 20 frases lidas (FLEURS, CC BY 4.0) e 6 geradas. Em 5 frases em inglês, a de 148 MB errou uma palavra a mais em 71.

O que muda no aparelho, com o ONNX Runtime Web 1.31.1:

| Versão | Na placa | Memória do WebAssembly | Pesos lidos por quadro de voz (80 ms) |
| --- | --- | --- | --- |
| 32 bits | 1.124 MB | 311 MB | 1.031 MB |
| 4 e 8 bits | 186 MB | 60 MB | 188 MB |

A tabela dos códigos de voz é a entrada e a saída do `depth_decoder`, e fica em 4 bits também na placa. Aberta em 32 bits ao criar a sessão, ela
levava a memória do WebAssembly a 1.238 MB, e essa memória não encolhe depois. O preço são mais operações por chamada, 142 no lugar de 92:
menos bytes não garantem mais velocidade em toda placa.

## Tempo de resposta

Quatro mudanças na página, nenhuma com mais memória. Contas para uma placa com `shader-f16`, com os pesos de 4 bits:

| | Antes | Agora |
| --- | --- | --- |
| Pesos na placa | 2.800 MB | 1.599 MB |
| Pesos lidos por quadro de voz (80 ms) | 2.280 MB | 1.150 MB |
| Passos do modelo até a voz, numa frase simples (mediana) | 85 | 9 |

- **Auxiliares em 4 e 8 bits:** 843 MB a menos por quadro, pela tabela de cima.
- **Grafos de 4 bits próprios** (`grafo.py`): o publicado dá uma nota a cada uma das 128 mil palavras em todo quadro de voz, e joga fora. São 287 MB lidos à toa; o novo pula essa conta. Ele também guarda a tabela de palavras uma vez só: 262 MB a menos na placa, e 17 MB de memória do WebAssembly no lugar de 801. As saídas são iguais bit a bit na CPU; em WebGPU imitado, o passo de voz ficou 13% mais curto.
- **Pensar só quando a pergunta pede** (`deep()`, em `src/alba/text.js`): decide pelas palavras, sem custo. Em 69 perguntas minhas, em nove idiomas, pensar subiu o acerto das difíceis de 61% para 75% e não ajudou as simples (87% sem pensar, 78% pensando). Nas 102 perguntas do Alba, a página acerta 83% assim, 84% pensando sempre e 78% sem pensar; a voz começa em 10 passos (mediana).
- **Começar a falar na primeira pausa** (`opening()`): ajuda pouco, porque as frases já são curtas. Adiantou 14% das respostas; nas de mais de 12 tokens, 43%, em 9 tokens cada. A fala cortada se entende tão bem quanto a inteira: 10 palavras erradas em 246, contra 9 em 239.

No teste público de tempos do Alba, com 12 gravações de conversas reais em inglês e uma placa simulada (25 ms por palavra do modelo, 40 ms por quadro de voz, nas duas versões), a resposta começa em 1,5 s (mediana), e antes começava em 2,9 s. Ela responde às mesmas 35% das vezes e corta a pessoa nas mesmas 0,3%. A leitura menor de pesos não entra nessa conta.

Sem pensar, a forma oficial de abrir a resposta vai mal neste modelo em 4 bits: ele pensa em voz alta ou só repete a pessoa. Em 68 frases simples, em nove idiomas:

| Como a resposta começa | Pensou em voz alta | Repetiu a pessoa | Passos até a voz |
| --- | --- | --- | --- |
| `<think></think>`, a oficial | 15 | 22 | 7 |
| um pensamento já escrito (67 frases) | 0 | 14 | 7 |
| o mesmo, e outra tentativa se ela só repetiu: a da página | 1 | 3 | 9 |
| pensando sempre, como a página fazia | 0 | 8 | 85 |

Das 3 repetições que sobram, 2 são cumprimentos e 1 é em japonês. Em japonês, chinês e coreano as respostas ainda são piores que nos outros idiomas, pensando ou não.

**Texto e voz intercalados, não usado.** O modelo também sabe escrever 6 tokens, falar 0,96 s e seguir assim. Em 22 frases em português, por texto, acertou 17; a página acerta 18. Uma vez respondeu em inglês e uma vez repetiu a pergunta, e ele não pensa antes das contas. A voz começaria uns 4 passos antes. Mandar o som direto, sem transcrever, não foi testado.

## Conclusão

- **1 bit de verdade não serve**, nem com LoRA e laço: o texto perde o sentido.
- **3 bases + LoRA empatam com os 4 bits da página** nas perguntas do Alba, com 22% menos tamanho.
- **O ganho maior está fora do decodificador:** auxiliares e tabela de palavras caem de 1.312 para 243 MB. Só com os auxiliares, o download da página vai de 2,44 para 1,56 GB; com a tabela, iria para cerca de 1,37 GB, sem mexer no decodificador.
- **Somar no lugar de multiplicar não acelera por si só** numa placa de vídeo. O ganho vem de ler menos memória.

## O que não foi medido

- Velocidade em placa de vídeo real: tudo aqui rodou na CPU ou em WebGPU imitado.
- As três reduções juntas no mesmo modelo. A página já usa a dos auxiliares e, se a pessoa escolher, a do decodificador; a da tabela de palavras, não.
