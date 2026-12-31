"""Encolhe os três modelos auxiliares do LFM3-Audio-2B (ouvir, gerar os códigos da voz e montar o som), de 32 bits para 4 e 8, uma vez só,
fora do navegador, para publicar já prontos.
    python auxiliares.py --saida PASTA      (precisa de gcc, numpy, torch e onnx; roda na CPU)
Cada matriz W [N saídas, K entradas] vira códigos inteiros c de 4 ou 8 bits, com uma escala s por saída e por bloco de 32 entradas, e
algumas ganham uma correção de posto 32:  W ≈ s·c + A·C.  Cada uma tem o seu laço, que para sozinho:
  1. tira de W o que A·C já corrige;
  2. alterna os códigos (o inteiro mais próximo) e as escalas (mínimos quadrados), até nenhum código do bloco mudar;
  3. refaz A·C com o melhor posto 32 do que sobrou, e volta ao 1, até uma volta baixar o quadrado do erro em menos de 0,1%.
Sem A·C, basta o passo 2. Grava três .onnx com os seus .onnx_data, index.json, a licença do modelo e AVISO.md. Se um download, um tamanho ou
um número sair errado, para com erro."""
import argparse,ctypes,hashlib,json,math,os,subprocess,sys,tempfile,time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np,onnx,torch
from onnx import TensorProto as TP,helper as h,numpy_helper as nh
AQUI=Path(__file__).resolve().parent;sys.path.insert(0,str(AQUI))
from converte import MODELO,VERSAO,baixa
from laco import lowrank,orth
G=32 # entradas por bloco, como o MatMulNBits quer
# De cada modelo, quantas posições das tabelas de rotação ficam (a página nunca passa disso) e, pelo nome da matriz, os bits e o posto: vale
# o pedaço de nome mais comprido, e '' é o resto. É a menor mistura que não piorou a voz nem a transcrição: pesquisa/README.md. Matrizes com
# menos de 65.536 pesos, normas e convoluções continuam em 32 bits
PLANO={'audio_encoder':(1024,{'':(4,0),'projector':(8,0)}),
  'depth_decoder':(12,{'':(4,0),'attn':(8,0),'mlp':(4,32),'depth_embeddings':(4,32)}),
  'codec_decoder':(4096,{'':(8,0),'mlp':(4,0),'conv.in_proj':(4,0)})}
TABELA='depth_embeddings.weight' # a dos códigos de voz, [12 livros de 2.017 códigos, 1.024]: é a entrada e também a saída do depth_decoder

SRC=r'''
#include <math.h>
#include <string.h>
// o passo 2 num bloco, a partir da escala s: c = x/s arredondado, s = <x,c>/<c,c>, até nenhum código mudar. Devolve o quadrado do erro
static float alterna(const float*x,float xx,float s,float lo,float hi,int G,float*c,float*fim){
  float v[256],e=1e30f;for(int g=0;g<G;g++)v[g]=1e9f;
  for(int i=0;i<50;i++){float inv=1.f/s,xc=0,cc=0,mudou=0;
    for(int g=0;g<G;g++){float q=__builtin_rintf(x[g]*inv);q=q<lo?lo:q;q=q>hi?hi:q;mudou+=q!=v[g]?1.f:0.f;v[g]=q;xc+=x[g]*q;cc+=q*q;}
    if(mudou==0||cc==0)break;
    s=xc/cc;e=xx-xc*xc/cc;}
  memcpy(c,v,G*sizeof(float));*fim=s;return e;}
// x [nb][G] vira códigos [nb][G] de b bits e escalas a [nb]. frio: tenta várias escalas de partida, da que não corta nenhum peso para baixo;
// se não, segue da escala que já está em a, e de mais duas novas. Fica a melhor de cada bloco
void quantiza(const float*x,signed char*cod,float*a,long nb,int G,int b,int frio){
  const float hi=(1<<(b-1))-1,lo=-(1<<(b-1));
  for(long k=0;k<nb;k++,x+=G,cod+=G){
    float mx=0,xx=0,vm=0,c[256],bc[256],bs=0,be=1e30f,s,e;
    for(int g=0;g<G;g++){float v=fabsf(x[g]);xx+=v*v;mx=v>mx?v:mx;}
    if(mx==0){memset(cod,0,G);a[k]=1;continue;}
    for(int g=0;g<G;g++)if(fabsf(x[g])==mx)vm=x[g];
    float sinal=vm<0?1.f:-1.f;                                            // o maior peso cai no lado que tem um código a mais, o negativo
    if(!frio){e=alterna(x,xx,a[k],lo,hi,G,c,&s);be=e;bs=s;memcpy(bc,c,sizeof c);}
    int n=frio?(b==8?4:10):2;
    for(int t=0;t<n;t++)for(int z=0;z<(frio&&b==4?2:1);z++){
      float f=frio?1.f-(b==8?.02f:.055f)*t:(b==8?1.f:.8f)*(t?(b==8?.98f:.8f):1.f);
      e=alterna(x,xx,(z?-sinal:sinal)*mx*f/(z?hi:-lo),lo,hi,G,c,&s);
      if(e<be){be=e;bs=s;memcpy(bc,c,sizeof c);}}
    a[k]=bs;for(int g=0;g<G;g++)cod[g]=(signed char)bc[g];}}
'''
def compila():
    with tempfile.TemporaryDirectory() as d:
        Path(d,'q.c').write_text(SRC);opcoes=['-O3','-march=native','-mprefer-vector-width=512','-ffast-math','-shared','-fPIC']
        subprocess.check_call(['gcc',*opcoes,f'{d}/q.c','-o',f'{d}/q.so','-lm']);f=ctypes.CDLL(f'{d}/q.so').quantiza
    f.restype=None;f.argtypes=[ctypes.c_void_p]*3+[ctypes.c_long]+[ctypes.c_int]*3;return f
quantiza=compila()
def laco(W,b,r,most=40,tol=1e-3):
    """W [N,K] -> códigos [N,K], escalas [N,K/G], A [N,r] e C [r,K] (None sem posto), quantas voltas e o quadrado do erro"""
    N,K=W.shape;c=torch.empty(N,K,dtype=torch.int8);s=torch.empty(N,K//G);A=C=None;antes=math.inf;quadrado=lambda x:x.pow(2).sum(dtype=torch.float64).item()
    if r:A,C=lowrank(W,r,extra=16)
    for volta in range(1,most+1):
        X=torch.addmm(W,A,C,alpha=-1) if r else W;quantiza(X.data_ptr(),c.data_ptr(),s.data_ptr(),N*K//G,G,b,volta==1)
        E=W-(c.float().view(N,-1,G)*s[...,None]).flatten(1)
        if not r:return c,s,A,C,1,quadrado(E)
        A=orth(E@C.T);C=A.T@E;e=quadrado(E)-quadrado(C) # exato: C são os mínimos quadrados para este A
        if e>antes*(1-tol):break
        antes=e
    return c,s,A,C,volta,e

def troca(g,pesos,feitas,bits,posicoes):
    """põe no grafo g as matrizes já feitas, e devolve o que falta gravar: tensores novos, e vistas, que são os mesmos bytes noutra forma.
    Escalas e correções ficam guardadas em 16 bits; o Cast delas o ONNX Runtime resolve uma vez, ao criar a sessão. TABELA fica em 4 bits também
    na placa, nos dois usos: abri-la ao criar a sessão levaria a memória do wasm a 1,2 GB, e ela não encolhe depois"""
    novos,vistas,antes,nos,deitada={},{},[],[],{TABELA}
    def no(op,de,para,nome,onde=nos,**k):onde.append(h.make_node(op,de,[para] if isinstance(para,str) else para,name=nome,**k));return para
    def meio(k,a=None): # k em 32 bits, dos 16 em que está guardado; sem a, ele já está no arquivo
        if a is not None:novos[k+'_f16']=a.half().numpy()
        return no('Cast',[k+'_f16'],k,k+'_cast',antes,to=TP.FLOAT)
    def vezes(x,q,s,y,nome,b,N,K): # y = x·W, com W em b bits
        return no('MatMulNBits',[x,q,s],y,f'{nome}_Q{b}',domain='com.microsoft',K=K,N=N,bits=b,block_size=G,accuracy_level=1)
    def corrige(x,c,a,y,nome): # y = o que vezes() deu + (x·c)·a
        no('MatMul',[no('MatMul',[x,c],y+'_u',nome+'_U'),a],y+'_v',nome+'_V');no('Add',[y+'_q',y+'_v'],y,nome+'_soma')
    for k,(c,s,A,C) in feitas.items():
        b=bits[k];N,K=c.shape;c=(c.numpy().astype(np.int16)+2**(b-1)).astype(np.uint8);novos[k+'_Q']=c.reshape(N,-1,G) if b==8 else (c[:,0::2]|c[:,1::2]<<4).reshape(N,-1,G//2)
        meio(k+'_S',s)
        if k==TABELA:novos[k+'_Q']=novos[k+'_Q'].reshape(N,-1);meio(k+'_A',A);meio(k+'_C',C)
        elif A is not None:meio(k+'_U',C.T);meio(k+'_V',A.T)
    for n in g.node:
        x,k=(*n.input,'','')[:2];y=n.output[0]
        if n.op_type=='MatMul' and k in feitas:
            c,_,A,_=feitas[k];vezes(x,k+'_Q',k+'_S',y if A is None else y+'_q',n.name,bits[k],*c.shape)
            if A is not None:corrige(x,k+'_U',k+'_V',y,n.name)
        elif n.op_type=='Gather' and x==TABELA: # entrada: a linha de cada código
            no('GatherBlockQuantized',[x+'_Q',k,x+'_S'],y+'_q',n.name+'_Q4',domain='com.microsoft',bits=4,block_size=G,gather_axis=0,quantize_axis=1)
            no('MatMul',[no('Gather',[x+'_A',k],y+'_a',n.name+'_A',axis=0),x+'_C'],y+'_ac',n.name+'_C');no('Add',[y+'_q',y+'_ac'],y,n.name+'_soma')
        elif n.op_type in('Reshape','Transpose') and x in deitada: # [L·V,K] -> [L,V,K] -> [L,K,V]: estes dois saem
            deitada.add(y)
            if n.op_type=='Reshape':L,V,K=map(int,pesos[k])
        elif n.op_type=='MatMul' and k in deitada: # saída: x [B,L,1,K], um para cada livro; o MatMulNBits só aceita uma matriz, então são L nós
            t=TABELA;metades=no('Split',[x],[y+'_m0',y+'_m1'],n.name+'_metades',axis=1,num_outputs=2) # em dois passos: há placas que só aceitam 8 vetores por nó
            partes=[p for m in metades for p in no('Split',[m],[f'{m}_{i}' for i in range(L//2)],f'{n.name}{m[-3:]}',axis=1,num_outputs=L//2)]
            for i,p in enumerate(partes):
                q,s=f'{t}_Q{i}',f'{t}_S{i}';vistas[q]=t+'_Q',(V,K//G,G//2),i*V*K//2;vistas[s+'_f16']=t+'_S_f16',(V,K//G),i*V*K//G*2;meio(s)
                partes[i]=vezes(p,q,s,f'{y}_y{i}',f'{n.name}{i}',4,V,K)
            no('Concat',partes,y+'_q',n.name+'_junta',axis=1);novos[t+'_livros']=np.array([L,V,-1])
            C=no('Transpose',[t+'_C'],t+'_Ct',t+'_Ct_n',antes,perm=[1,0]);A=no('Reshape',[t+'_A',t+'_livros'],t+'_Al',t+'_Al_n',antes)
            corrige(x,C,no('Transpose',[A],t+'_At',t+'_At_n',antes,perm=[0,2,1]),y,n.name)
        else:nos.append(n)
    usos={}
    for n in antes+nos:
        for i in n.input:usos.setdefault(i,set()).add(n.op_type)
    novos.update({k:a[:posicoes] if usos[k]=={'RotaryEmbedding'} else a for k,a in pesos.items() if k in usos})
    falta=usos.keys()-{''}-{o for n in antes+nos for o in n.output}-{i.name for i in g.input}-novos.keys()-vistas.keys()
    if falta:raise ValueError(f'o grafo pede o que não há: {sorted(falta)[:3]}')
    del g.node[:],g.initializer[:];g.node.extend(antes+nos);return novos,vistas

def grava(m,novos,vistas,f):
    """o grafo em f e os pesos, um atrás do outro, em f_data; os de menos de 1 KB ficam no próprio grafo"""
    onde,fim={},0
    def fora(k,dims,tipo,pos,n):
        t=TP(name=k,data_type=tipo,dims=dims,data_location=TP.EXTERNAL)
        for a,b in dict(location=f.name+'_data',offset=pos,length=n).items():t.external_data.add(key=a,value=str(b))
        return t
    with open(f'{f}_data','wb') as dados:
        for k,a in novos.items():
            t=nh.from_array(np.array(a,order='C'),k);n=len(t.raw_data)
            if n>=1024:dados.write(t.raw_data);t=fora(k,t.dims,t.data_type,fim,n);onde[k]=t.data_type,fim;fim+=n
            m.graph.initializer.append(t)
    for k,(base,dims,pos) in vistas.items():
        tipo,p=onde[base];m.graph.initializer.append(fora(k,dims,tipo,p+pos,math.prod(dims)*h.tensor_dtype_to_np_dtype(tipo).itemsize))
    onnx.save(m,f)

def refaz(p,k,N,K,b):
    """a matriz [N,K] que está no arquivo gravado, lida como o ONNX Runtime a lê, sem usar nada de troca()"""
    le=lambda x,fim='':p[k+x+fim] if k!=TABELA else np.concatenate([p[f'{k}{x}{i}{fim}'] for i in range(12)]) # TABELA, pelas doze partes
    q=le('_Q').reshape(N,-1);q=(np.stack([q&15,q>>4],-1).reshape(N,K) if b==4 else q).astype(np.float32)-2**(b-1)
    W=(q.reshape(N,-1,G)*le('_S','_f16').reshape(N,-1,1)).reshape(N,K);f=lambda x:p[k+x+'_f16'].astype(np.float32)
    return W+f('_A')@f('_C') if k==TABELA else W+(f('_U')@f('_V')).T if k+'_U_f16' in p else W

def main():
    p=argparse.ArgumentParser(description=__doc__.split('\n')[0]);p.add_argument('--saida',type=Path,required=True)
    saida=p.parse_args().saida;saida.mkdir(parents=True,exist_ok=True);t0=time.time();arquivos,erros={},{}
    torch.set_num_threads(1);fila=ThreadPoolExecutor(len(os.sched_getaffinity(0))) # uma matriz por núcleo
    (saida/'LICENSE').write_bytes(baixa('LICENSE'));(saida/'AVISO.md').write_text(AVISO.format(MODELO=MODELO,VERSAO=VERSAO),encoding='utf8')
    for nome,(posicoes,plano) in PLANO.items():
        m=onnx.load_model_from_string(baixa(f'onnx/{nome}.onnx'));g=m.graph;lugar={t.name:{e.key:e.value for e in t.external_data} for t in g.initializer}
        n=max(int(e.get('offset',0))+int(e['length']) for e in lugar.values() if e);dados=np.empty(n,np.uint8)
        def parte(i):f=min(i+2**26,n);dados[i:f]=np.frombuffer(baixa(f'onnx/{nome}.onnx_data',i,f-i),np.uint8)
        list(fila.map(parte,range(0,n,2**26)));print(f'{nome}: {n} bytes baixados, aos {time.time()-t0:.0f} s',flush=True)
        def ler(t):
            e=lugar[t.name];return np.frombuffer(dados,h.tensor_dtype_to_np_dtype(t.data_type),math.prod(t.dims),int(e.get('offset',0))).reshape(t.dims) if e else nh.to_array(t)
        pesos={t.name:ler(t) for t in g.initializer};projecoes=dict.fromkeys(n.input[1] for n in g.node if n.op_type=='MatMul')
        lista={k:pesos[k].T for k in projecoes if k in pesos and pesos[k].size>=65536 and min(pesos[k].shape)>=64} # nelas, W está deitada: [K,N]
        if TABELA in pesos:lista[TABELA]=pesos[TABELA]
        ajuste={k:plano[max((c for c in plano if c in k),key=len)] for k in lista};certo,w2={},{}
        def faz(k):
            W=torch.from_numpy(np.array(lista[k],np.float32,order='C'))
            if not W.isfinite().all():raise ValueError(f'{nome} {k}: há números inválidos nos pesos publicados')
            c,s,A,C,voltas,e=laco(W,*ajuste[k]);w2[k]=W.pow(2).sum(dtype=torch.float64).item();certo[k]=(e/w2[k])**.5;quantas=f' em {voltas} voltas' if A is not None else ''
            print(f'{len(certo):4} de {len(lista)}  {k}: erro {certo[k]:.4f}{quantas}, aos {time.time()-t0:.0f} s',flush=True);return k,(c,s,A,C)
        feitas=dict(fila.map(faz,lista));novos,vistas=troca(g,pesos,feitas,{k:b for k,(b,_) in ajuste.items()},posicoes)
        g.doc_string=f'{nome}, do LFM3-Audio-2B da Liquid AI, modificado: 4 e 8 bits no lugar de 32. Feito por pesquisa/auxiliares.py, de github.com/jadsongmatos/alba-web'
        grava(m,novos,vistas,saida/f'{nome}.onnx');del feitas,novos;prontos={t.name:nh.to_array(t) for t in onnx.load(saida/f'{nome}.onnx').graph.initializer};erro=0
        for k,W in lista.items(): # o que foi gravado tem de ter o erro que o laço disse
            e=float(np.linalg.norm((refaz(prontos,k,*W.shape,ajuste[k][0])-W).ravel().astype(np.float64)))/w2[k]**.5;erro+=e*e*w2[k]
            if not abs(e-certo[k])<1e-3:raise ValueError(f'{nome} {k}: o arquivo erra {e:.4f}, e o laço {certo[k]:.4f}')
        erros[nome]=round((erro/sum(w2.values()))**.5,5)
        for f in(f'{nome}.onnx',f'{nome}.onnx_data'):b=(saida/f).read_bytes();arquivos[f]={'size':len(b),'sha256':hashlib.sha256(b).hexdigest()}
        print(f'{nome}: {len(lista)} matrizes, {n} -> {arquivos[f]["size"]} bytes, erro {erros[nome]}, aos {time.time()-t0:.0f} s',flush=True)
    indice={'model':MODELO,'revision':VERSAO,'size':sum(f['size'] for f in arquivos.values()),'files':arquivos,'error':erros}
    (saida/'index.json').write_text(json.dumps(indice,indent=1)+'\n');print(json.dumps(indice))

AVISO='''# Modelos auxiliares do {MODELO} em 4 e 8 bits

Estes arquivos são uma **versão modificada** do [{MODELO}](https://huggingface.co/{MODELO}), da Liquid AI. Nos três modelos auxiliares de
[{MODELO}-ONNX](https://huggingface.co/{MODELO}-ONNX/tree/{VERSAO}) (`audio_encoder`, `depth_decoder` e `codec_decoder`, de 32 bits), as
matrizes grandes foram trocadas por códigos de 4 ou 8 bits com escalas, em parte com uma correção de posto 32, e as tabelas de posições foram
encurtadas. Quem modificou foi o repositório https://github.com/jadsongmatos/alba-web, com `pesquisa/auxiliares.py`; a Liquid AI não
participou. A licença é a LFM Open License v1.0, no arquivo `LICENSE`, que limita o uso comercial.

These files are a **modified version** of [{MODELO}](https://huggingface.co/{MODELO}) by Liquid AI. In the three auxiliary models of
[{MODELO}-ONNX](https://huggingface.co/{MODELO}-ONNX/tree/{VERSAO}) (`audio_encoder`, `depth_decoder` and `codec_decoder`, 32-bit), the large
matrices were replaced by 4- or 8-bit codes with scales, some with a rank-32 correction, and the position tables were shortened. They were
modified by the repository https://github.com/jadsongmatos/alba-web, with `pesquisa/auxiliares.py`; Liquid AI was not involved. They are
licensed under the LFM Open License v1.0, in the file `LICENSE`, which limits commercial use.
'''
if __name__=='__main__':main()
