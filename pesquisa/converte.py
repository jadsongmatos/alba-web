"""Faz os pesos de 1 bit + LoRA fora do navegador, uma vez só, para publicar já prontos.
    python converte.py --bases 3 --saida PASTA      (precisa de gcc, numpy e torch; roda na CPU)
De cada matriz de src/alba/onebit/parts.json, baixa do Hugging Face só o trecho dela, em 16 bits, sem passar pelo disco. Cada uma tem
o seu laço (laco.py), que para sozinho, e vira um arquivo com os bytes de src/alba/onebit/format.js. Grava também index.json, a licença
do modelo e AVISO.md. Se um download, um tamanho ou um número sair errado, para com erro."""
import argparse,http.client,json,os,sys,time,urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np,torch
AQUI=Path(__file__).resolve().parent;sys.path.insert(0,str(AQUI))
import laco
MODELO,VERSAO='LiquidAI/LFM3-Audio-2B','ac6eed2a1d6b16c785bfc1edc06b623164a22477' # a mesma versão que a página usa
G,R=128,64 # os mesmos de format.js

def baixa(arquivo,pos=0,n=0):
    """n bytes a partir de pos, ou o arquivo inteiro. A internet falha às vezes: tenta cinco vezes"""
    pedido=urllib.request.Request(f'https://huggingface.co/{MODELO}-ONNX/resolve/{VERSAO}/{arquivo}',headers={'Range':f'bytes={pos}-{pos+n-1}'} if n else {})
    for vez in range(5):
        time.sleep(3*vez)
        try:
            with urllib.request.urlopen(pedido,timeout=60) as r:
                if n and r.status!=206:raise OSError(f'o servidor respondeu {r.status}, e não só o trecho pedido')
                b=r.read()
            if n and len(b)!=n:raise OSError(f'vieram {len(b)} bytes de {n}')
            return b
        except (OSError,http.client.HTTPException) as e:erro=e
    raise RuntimeError(f'não deu para baixar {arquivo}: {erro!r}')

def junta(f,K,N,M):
    """do que o laço devolve para os bytes de format.js"""
    a,Q=f['alpha'],f['Q'].contiguous().view(N,K//G,G);sinais=torch.tensor([[1. if c>>m&1 else -1. for m in range(M)] for c in range(2**M)]);bits=np.empty((M,N,K//8),np.uint8)
    for i in range(0,N,512): # cada peso de Q é um dos 2^M níveis do seu bloco, e o número do nível diz o sinal em cada base
        nivel=(Q[i:i+512,:,:,None]-(a[i:i+512]@sinais.T)[:,:,None]).abs().argmin(-1).numpy().reshape(-1,K)
        for m in range(M):bits[m,i:i+512]=np.packbits(nivel>>m&1,axis=1,bitorder='little')
    f16=lambda t:t.contiguous().half().numpy().astype('<f2').tobytes()
    return bits.tobytes()+f16(a.permute(2,0,1))+f16(f['U'])+f16(f['V'])

def refaz(b,K,N,M):
    """a matriz [K,N] que está nos bytes, lida como format.js descreve, sem usar nada de junta()"""
    s=M*N*K//8;f=np.frombuffer(b,'<f2',offset=s).astype(np.float32);e,u=M*N*K//G,K*R
    sinal=np.unpackbits(np.frombuffer(b,np.uint8,s).reshape(M,N,K//8),axis=2,bitorder='little').astype(np.float32)*2-1
    U,V=(torch.from_numpy(x) for x in(f[e:e+u].reshape(K,R),f[e+u:].reshape(R,N)))
    return torch.from_numpy((sinal*f[:e].reshape(M,N,K//G).repeat(G,2)).sum(0).T)+U@V

def main():
    p=argparse.ArgumentParser(description=__doc__.split('\n')[0]);p.add_argument('--bases',type=int,choices=(1,2,3),default=3);p.add_argument('--saida',type=Path,required=True)
    o=p.parse_args();M,saida=o.bases,o.saida;lista=json.loads((AQUI.parent/'src/alba/onebit/parts.json').read_text());partes=lista['parts'];saida.mkdir(parents=True,exist_ok=True)
    tamanho=lambda K,N:M*N*K//8+2*M*N*K//G+2*R*(K+N);feitas=[];t0=time.time()
    (saida/'LICENSE').write_bytes(baixa('LICENSE'))
    laco.POOL=ThreadPoolExecutor(os.cpu_count());torch.set_num_threads(1) # as contas pesadas de todas as matrizes dividem estas linhas de execução
    def faz(parte):
        i,K,N,fonte,pos=parte;W=torch.from_numpy(np.frombuffer(baixa(lista['source'][fonte],pos,2*K*N),'<f2').astype(np.float32).reshape(K,N))
        if not W.isfinite().all():raise ValueError(f'{i}: há números inválidos nos pesos publicados')
        f=laco.fit(W,M,R,G,start=laco.lowrank(W.T.contiguous(),R));b=junta(f,K,N,M);D=refaz(b,K,N,M)
        if len(b)!=tamanho(K,N):raise ValueError(f'{i}: {len(b)} bytes, e deviam ser {tamanho(K,N)}')
        if not D.isfinite().all():raise ValueError(f'{i}: há números inválidos no resultado')
        w2,d2=(x.pow(2).sum(dtype=torch.float64).item() for x in(W,D.sub_(W)));erro=(d2/w2)**.5
        if abs(erro-f['err'][-1])>1e-3:raise ValueError(f'{i}: o arquivo erra {erro:.4f}, e o laço {f["err"][-1]:.4f}')
        (saida/i).write_bytes(b);feitas.append((w2,d2));print(f'{len(feitas):3} de {len(partes)}  {i}: erro {erro:.4f} em {f["passes"]} voltas, aos {time.time()-t0:.0f} s',flush=True)
    fila=ThreadPoolExecutor(3) # três matrizes por vez: enquanto uma chega, as outras são convertidas
    try:list(fila.map(faz,partes))
    except BaseException:fila.shutdown(wait=False,cancel_futures=True);raise
    for i,K,N,*_ in partes:
        if (saida/i).stat().st_size!=tamanho(K,N):raise ValueError(f'{i}: o arquivo gravado tem o tamanho errado')
    w2,d2=map(sum,zip(*feitas));indice={'model':MODELO,'revision':VERSAO,'bases':M,'G':G,'R':R,'parts':len(partes),'size':sum(tamanho(K,N) for _,K,N,*_ in partes),'error':round((d2/w2)**.5,5)}
    (saida/'AVISO.md').write_text(AVISO.format(M=M,R=R,MODELO=MODELO,VERSAO=VERSAO),encoding='utf8');(saida/'index.json').write_text(json.dumps(indice,indent=1)+'\n');print(json.dumps(indice))

AVISO='''# {MODELO} em 1 bit + LoRA

Estes arquivos são uma **versão modificada** do [{MODELO}](https://huggingface.co/{MODELO}), da Liquid AI. As 142 matrizes de projeção do
decodificador, dos pesos de 16 bits de [{MODELO}-ONNX](https://huggingface.co/{MODELO}-ONNX/tree/{VERSAO}), foram trocadas por {M} base(s) de
1 bit mais uma correção de posto {R}. Quem modificou foi o repositório https://github.com/jadsongmatos/alba-web, com `pesquisa/converte.py`;
a Liquid AI não participou. A licença é a LFM Open License v1.0, no arquivo `LICENSE`, que limita o uso comercial.

These files are a **modified version** of [{MODELO}](https://huggingface.co/{MODELO}) by Liquid AI. The decoder's 142 projection matrices, from
the 16-bit weights of [{MODELO}-ONNX](https://huggingface.co/{MODELO}-ONNX/tree/{VERSAO}), were replaced by {M} one-bit base(s) plus a rank-{R}
correction. They were modified by the repository https://github.com/jadsongmatos/alba-web, with `pesquisa/converte.py`; Liquid AI was not
involved. They are licensed under the LFM Open License v1.0, in the file `LICENSE`, which limits commercial use.
'''
if __name__=='__main__':main()
