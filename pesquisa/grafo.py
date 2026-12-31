"""Os grafos do decodificador que a página usa com 4 bits e com 1 bit + LoRA, feitos dos de 4 bits da Liquid. Só a estrutura; os pesos ficam fora.
    python grafo.py PASTA      (precisa do pacote onnx)
PASTA tem decoder_fp16.onnx, decoder_q4f16.onnx e decoder_q4.onnx, da pasta onnx/ de https://huggingface.co/LiquidAI/LFM3-Audio-2B-ONNX.
Os .onnx_data não são lidos. Grava public/4bit/decoder-{16,32}.onnx, que usam o .onnx_data publicado como ele é,
public/1bit/decoder-{16,32}-m{1,2,3}.onnx, com 142 projeções trocadas, e src/alba/onebit/parts.json; o formato dos pesos de 1 bit
está em src/alba/onebit/format.js.

Nos oito mudam duas coisas. A tabela de palavras, de 262 MB, fica uma vez só na placa e nenhuma na memória do wasm (o Reshape, abaixo).
E há uma entrada a mais, head_positions: das posições que logits_to_keep guarda, quantas vão para a cabeça, a conta que lê a tabela
inteira para dar uma nota a cada uma das 128 mil palavras. Quem só quer hidden_states passa 0: a cabeça não faz conta, e logits sai vazio.

Cada projeção y = x·W vira y = Σm x·(αm·Bm) + (x·U)·V. As M bases estão uma atrás da outra no arquivo, então um só MatMulNBits de M·N
saídas lê todas, e um ReduceSum as soma. O nó se declara de 2 bits, mas B tem metade dos bytes: só o sombreador trocado por
src/alba/onebit/patch.js o lê direito. accuracy_level 1 com blocos de 128 é o que faz o ONNX Runtime Web usar esse sombreador."""
import json,math,re,sys
from pathlib import Path
import numpy as np,onnx
from onnx import TensorProto as T,helper as h,numpy_helper as nh
G,R=128,64 # os mesmos de format.js
QUANTAS='head_positions' # o nome que src/alba/brain.js procura
RAIZ=Path(__file__).resolve().parent.parent
BYTES={T.UINT8:1,T.FLOAT16:2,T.FLOAT:4}

def ler(nome):return onnx.load(Path(sys.argv[1])/f'{nome}.onnx',load_external_data=False)
def lugar(t):return {e.key:e.value for e in t.external_data} # arquivo, posição e tamanho de um tensor guardado fora
def projecao(nome):
    """'0.conv.in_proj' se o tensor é de uma projeção a trocar; as 11 attn.gate_proj [2048 -> 16] e a tabela de palavras não são"""
    m=re.match(r'model\.layers\.(\d+\.(?!attn\.gate)\w+\.\w+_proj)\.MatMul',nome);return m and m[1]
def curto(nome):
    """nomes internos mais curtos, para arquivos menores; os das entradas e saídas do modelo não mudam"""
    return re.sub(r'^/?model[/.]|layers[/.]|/output_0$|\.MatMul|constants/INT64/','',nome)
def fora(nome,dims,tipo,arquivo,pos):
    t=T(name=nome,data_type=tipo,dims=dims,data_location=T.EXTERNAL)
    for k,v in dict(location=arquivo,offset=pos,length=math.prod(dims)*BYTES[tipo]).items():t.external_data.add(key=k,value=str(v))
    return t

def resto(g):
    """trechos do .onnx_data que continuam em uso, com os vizinhos juntos; a posição de cada tensor em REST; o tamanho de REST"""
    trechos,pos,soma=[],{},0
    for a,n,nome in sorted((int(lugar(t)['offset']),int(lugar(t)['length']),t.name) for t in g.initializer if t.external_data and not projecao(t.name)):
        if trechos and sum(trechos[-1])==a:trechos[-1][1]+=n
        else:trechos.append([a,n])
        pos[nome]=soma;soma+=n
    return trechos,pos,soma

def grafo(nome,M,tipo):
    """M bases de 1 bit em cada projeção; com M=0, as projeções e o arquivo dos pesos são os publicados"""
    m=ler(nome);g=m.graph;pos=resto(g)[1];nos,pesos=[],{}
    def no(op,de,para,**k):nos.append(h.make_node(op,de,[para],para,**k));return para # cada nó novo tem o nome da sua saída
    def lista(*v):pesos.setdefault(str([*v]),nh.from_array(np.array(v,np.int64),str([*v])));return str([*v])
    for t in g.initializer:
        if M and projecao(t.name):continue
        if M and t.external_data:t=fora(t.name,t.dims,t.data_type,'resto',pos[t.name])
        t.name=curto(t.name);pesos[t.name]=t
    for n in g.node:
        i=M and len(n.input)>1 and projecao(n.input[1]);n.name=curto(n.name)
        for nomes in(n.input,n.output):nomes[:]=map(curto,nomes)
        if n.op_type=='Reshape' and n.input[0] in pesos: # a tabela de palavras, que também é a cabeça, em outra forma
            # com a forma constante, o ONNX Runtime faz a conta ao criar a sessão: os 262 MB passam pela memória do wasm, que não encolhe, e a
            # placa guarda duas tabelas. Com a forma feita na hora, a mais um zero, o Reshape só aponta para a que já está na placa
            n.input[1]=no('Add',[n.input[1],no('Mul',[QUANTAS,lista(0)],f'{n.name}/zero')],f'{n.name}/forma')
        if n.name.startswith('/lm_head/'):n.input[0]=no('Slice',[n.input[0],lista(0),QUANTAS,lista(1)],f'{QUANTAS}/Slice')
        if not i:nos.append(n);continue
        a={x.name:x.i for x in n.attribute};K,N=a['K'],a['N'];x,p,at=n.input[0],{},0
        for k,dims,dt in(('B',(M*N,K//G,G//8),T.UINT8),('S',(M*N,K//G),T.FLOAT16),('U',(K,R),T.FLOAT16),('V',(R,N),T.FLOAT16)):
            p[k]=f'{i}.{k}';pesos[p[k]]=fora(p[k],dims,dt,f'laco/{i}',at);at+=math.prod(dims)*BYTES[dt]
            # nas contas de 32 bits: o ONNX Runtime resolve este Cast na CPU ao criar a sessão, e a placa não precisa de shader-f16
            if k!='B' and tipo!=dt:p[k]=no('Cast',[p[k]],p[k]+'32',to=tipo)
        y=no('MatMulNBits',[x,p['B'],p['S']],f'{i}.bases',domain='com.microsoft',K=K,N=M*N,bits=2,block_size=G,accuracy_level=1)
        if M>1:y=no('ReduceSum',[no('Reshape',[y,lista(0,0,M,N)],f'{i}.pilha'),lista(2)],f'{i}.soma',keepdims=0)
        no('Add',[y,no('MatMul',[no('MatMul',[x,p['U']],f'{i}.xU'),p['V']],f'{i}.lora')],n.output[0])
    g.input.append(h.make_tensor_value_info(QUANTAS,T.INT64,[1]));next(o for o in g.output if o.name=='logits').type.tensor_type.shape.dim[1].dim_param=QUANTAS
    doc=f"LFM3-Audio-2B, da Liquid AI, {f'com {M} base(s) de 1 bit + LoRA {R}' if M else 'em 4 bits'}. Feito por pesquisa/grafo.py"
    return h.make_model(h.make_graph(nos,g.name,g.input,g.output,pesos.values(),doc_string=doc),opset_imports=m.opset_import,ir_version=m.ir_version,producer_name='alba-web')

if __name__=='__main__':
    um,quatro=(RAIZ/'public'/p for p in('1bit','4bit'));rest={}
    for p in(um,quatro):p.mkdir(parents=True,exist_ok=True)
    for bits,nome,tipo in((16,'decoder_q4f16',T.FLOAT16),(32,'decoder_q4',T.FLOAT)):
        trechos,_,soma=resto(ler(nome).graph);rest[bits]=dict(file=f'onnx/{nome}.onnx_data',size=soma,segments=trechos)
        onnx.save(grafo(nome,0,tipo),quatro/f'decoder-{bits}.onnx')
        for M in(1,2,3):onnx.save(grafo(nome,M,tipo),um/f'decoder-{bits}-m{M}.onnx')
    source=['decoder_fp16.onnx_data','decoder_fp16.onnx_data_1'];parts=[]
    for t in ler('decoder_fp16').graph.initializer:
        if projecao(t.name):parts.append([projecao(t.name),*t.dims,source.index(lugar(t)['location']),int(lugar(t)['offset'])])
    parts.sort(key=lambda p:p[3:]) # na ordem em que estão nos arquivos
    linhas=lambda v:',\n  '.join(v)
    (RAIZ/'src/alba/onebit/parts.json').write_text(f'''{{
 "source": {json.dumps([f'onnx/{s}' for s in source])},
 "parts": [
  {linhas(map(json.dumps,parts))}
 ],
 "rest": {{
  {linhas(f'"{b}": {json.dumps(r)}' for b,r in rest.items())}
 }}
}}
''')
    print(len(parts),'matrizes; resto:',{b:(r['size'],len(r['segments'])) for b,r in rest.items()},{f.name:f.stat().st_size for p in(quatro,um) for f in sorted(p.glob('*.onnx'))})
