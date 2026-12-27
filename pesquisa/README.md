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

- `laco.py`: o laço na CPU (PyTorch e gcc). `src/loops/quantize.js`: o mesmo laço em WebGPU, na tela Laços.
- `onebit.js`: o produto em WebGPU só com somas. Soma as entradas de quatro em quatro numa tabela, e aplica as escalas como potências de dois, no expoente. Só a LoRA multiplica. Teste: `node gpu.cjs . onebit.teste.js '{"partes":["sorteio"]}'`.

## Decodificador (142 matrizes; 11 pequenas ficam em 16 bits)

"Mesma palavra" é a frequência com que a versão escolhe a mesma palavra que o modelo de 16 bits, em 1.185 posições de conversas em português e inglês. "Alba" é a nota na bateria de 102 perguntas do [alba-duplex-research](https://github.com/Echolonius/alba-duplex-research), sem pensar antes; a margem é de uns 4 pontos.

| Versão | MB | Mesma palavra | Perplexidade | Alba |
| --- | --- | --- | --- | --- |
| 16 bits | 2.933 | 100% | 4,26 | 85% |
| 4 bits, a da página | 961 | 93,5% | 4,45 | 78% |
| 4 bases, sem LoRA | 825 | 89,4% | 4,27 | |
| 3 bases + LoRA 64 | 748 | 86,5% | 4,78 | 79% |
| 2 bases + LoRA 64 | 542 | 68,6% | 6,93 | 69% |
| 1 base + LoRA 64 | 336 | 4,2% | 5.137 | 10% |
| 1 base, sem LoRA | 207 | 2,5% | 297.572 | |

Ajustar o laço pela saída de cada camada, em vez de só pelos pesos, ajuda muito com 1 base e pouco com mais:

| Versão | Mesma palavra | Perplexidade |
| --- | --- | --- |
| 3 bases + LoRA 64 | 86,0% | 4,59 |
| 2 bases + LoRA 64 | 71,3% | 7,00 |
| 1 base + LoRA 64 | 23,4% | 140 |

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
| 32 bits, a da página | 1.025 | 4,2% de palavras erradas | 1,2% |
| 8 bits, uma passada | 291 | 4,2% | 1,2% |
| 4 e 8 bits, com laço e LoRA em parte | 148 | 4,2% | 1,2% |

Foram 20 frases lidas (FLEURS, CC BY 4.0) e 6 geradas. Em 5 frases em inglês, a de 148 MB errou uma palavra a mais em 71.

## Conclusão

- **1 bit de verdade não serve**, nem com LoRA e laço: o texto perde o sentido.
- **3 bases + LoRA empatam com os 4 bits da página** nas perguntas do Alba, com 22% menos tamanho.
- **O ganho maior está fora do decodificador:** auxiliares e tabela de palavras caem de 1.312 para 243 MB. O download da página iria de 2,44 para cerca de 1,37 GB sem mexer no decodificador.
- **Somar no lugar de multiplicar não acelera por si só** numa placa de vídeo. O ganho vem de ler menos memória.

## O que não foi medido

- Velocidade em placa de vídeo real: tudo aqui rodou na CPU ou em WebGPU imitado.
- As três reduções juntas no mesmo modelo.
- O modelo completo reduzido dentro da página: os arquivos ainda não estão publicados.
