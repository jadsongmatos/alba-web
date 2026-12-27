"""1 bit + LoRA in a loop, fitted to the WEIGHTS ONLY: closed-form linear steps, no gradient, no activation.
     W [K inputs, N outputs]  ~  sum_{m=1..M} alpha_m * B_m  +  U @ V        (y = x @ W)
     B_m in {-1,+1};  alpha_m > 0, one per output column and per block of G consecutive inputs;  U [K,r], V [r,N]
EVERY matrix runs its own loop until its own rule stops it (a pass lowers the squared error by less than `tol`, or `most` passes):
  1. R = W - U V
  2. binarize R.  M=1: B = sign(R), alpha = mean|R| of the block (exact answer, nothing to repeat when r=0).
     M>1: an inner loop: alphas by least squares given the signs (M x M system per block) <-> each weight takes the nearest of the 2^M levels.
  3. U V = best rank r for E = W - sum alpha B: one warm-started subspace iteration, i.e. two linear least squares
     (V from U, then U from V); the only dense algebra is the Cholesky factor of an r x r matrix.
     Over-relaxation: aim at E + beta*(R - sum alpha B). beta = 0 is the plain loop; beta = 1 gets as far in half the passes.
Everything works on T = W^T [N, K], one row per output, so that a block is G neighbours in memory.
GPU port: step 2 is the C function below, one block = one invocation; steps 1 and 3 are matmuls; the r x r factor can stay on the CPU in f64."""
import ctypes,hashlib,os,subprocess
from concurrent.futures import ThreadPoolExecutor
import torch
SRC=r'''
#include <math.h>
static const float IDEAL[4][4]={{.7979f},{.9802f,.5288f},{1.1471f,.6041f,.2997f},{1.1937f,.7237f,.36f,.1986f}};  // best alphas for a Gaussian of rms 1
// one block: `it` rounds of (alphas by least squares, nearest level) from the alphas in a; writes |Q| in q and returns the squared error
static float block(const float*s,float sum,float*a,int G,int M,int it,float*q){
  int H=1<<(M-1);float l[8],P[8][4],t[8],c[9],b[9],A[4][5],e=1e-3f*G,d=0;
  for(int i=0;;i++){
    for(int h=0;h<H;h++){float v=a[0],p[4]={1,1,1,1};                                // the H non-negative levels, kept in ascending order,
      for(int m=1;m<M;m++){p[m]=(h>>(m-1)&1)?-1:1;v+=p[m]*a[m];}                     // and the signs P that build each of them
      float w=fabsf(v),f=v<0?-1:1;int j=h;
      for(;j>0&&l[j-1]>w;j--){l[j]=l[j-1];for(int m=0;m<M;m++)P[j][m]=P[j-1][m];}
      l[j]=w;for(int m=0;m<M;m++)P[j][m]=f*p[m];}
    for(int j=1;j<H;j++)t[j]=(l[j-1]+l[j])/2;                                        // nearest level = how many of these thresholds |x| passes
    if(i==it)break;
    c[0]=G;b[0]=sum;c[H]=b[H]=0;                                                     // how many weights pass each threshold, and their sum
    for(int j=1;j<H;j++){float n=0,u=0,w=t[j];for(int g=0;g<G;g++){float o=s[g]>w?1.f:0.f;n+=o;u+=o*s[g];}c[j]=n;b[j]=u;}
    for(int m=0;m<M;m++){                                                            // normal equations of the M alphas; e is a proximal term:
      for(int n=0;n<M;n++){A[m][n]=m==n?e:0;for(int h=0;h<H;h++)A[m][n]+=(c[h]-c[h+1])*P[h][m]*P[h][n];}  // solvable even with an empty level
      A[m][M]=e*a[m];for(int h=0;h<H;h++)A[m][M]+=(b[h]-b[h+1])*P[h][m];}
    for(int m=0;m<M;m++)for(int n=m+1;n<M;n++){float f=A[n][m]/A[m][m];for(int o=m;o<=M;o++)A[n][o]-=f*A[m][o];}
    for(int m=M-1;m>=0;m--){float v=A[m][M];for(int n=m+1;n<M;n++)v-=A[m][n]*a[n];a[m]=v/A[m][m];}
    for(int m=0;m<M;m++)a[m]=fabsf(a[m]);}                                           // alpha<0 is the same as flipping its B_m
  for(int g=0;g<G;g++)q[g]=l[0];
  for(int j=1;j<H;j++){float u=l[j]-l[j-1],w=t[j];for(int g=0;g<G;g++)q[g]+=s[g]>w?u:0.f;}
  for(int g=0;g<G;g++){float v=s[g]-q[g];d+=v*v;}
  return d;}
// x [nb][G] holds R and is overwritten with Q = sum alpha_m B_m;  a [nb][M] alphas.  cold = 0: go on from the alphas in a;
// cold = 1: try two starts and keep the better one for each block;  cold = 2: only the greedy start (with it = 0: the one-shot answer)
double binarize(float*x,float*a,long nb,int G,int M,int it,int cold){
  double err=0;
  for(long k=0;k<nb;k++,x+=G,a+=M){
    float s[1024],q[1024],z[1024],w[4],sum=0,sq=0,d=INFINITY;
    for(int g=0;g<G;g++){s[g]=fabsf(x[g]);sum+=s[g];sq+=s[g]*s[g];}
    if(M==1){a[0]=sum/G;d=sq-sum*a[0];for(int g=0;g<G;g++)q[g]=a[0];}
    else if(!cold)d=block(s,sum,a,G,M,it,q);
    else for(int o=cold;o<=2;o++){float r=sqrtf(sq/G);
      if(o==1)for(int m=0;m<M;m++)w[m]=r*IDEAL[M-1][m];                              // ideal alphas for the rms of the block
      else{for(int g=0;g<G;g++)z[g]=s[g];                                            // greedy: binarize |x|, then what is left, and so on
        for(int m=0;m<M;m++){float u=0;for(int g=0;g<G;g++)u+=z[g];w[m]=u/=G;for(int g=0;g<G;g++)z[g]=fabsf(z[g]-u);}}
      float d2=block(s,sum,w,G,M,it,z);if(d2<d){d=d2;for(int g=0;g<G;g++)q[g]=z[g];for(int m=0;m<M;m++)a[m]=w[m];}}
    for(int g=0;g<G;g++)x[g]=copysignf(q[g],x[g]);
    err+=d;}
  return err;}
'''
def _lib():
    d=os.path.dirname(os.path.abspath(__file__));f=f'{d}/kernel-{hashlib.md5(SRC.encode()).hexdigest()[:8]}'
    if not os.path.exists(f+'.so'):
        open(f+'.c','w').write(SRC);t=f'{f}.{os.getpid()}'
        subprocess.check_call(['gcc','-O3','-march=native','-mprefer-vector-width=512','-ffast-math','-fno-finite-math-only','-shared','-fPIC',f+'.c','-o',t,'-lm']);os.replace(t,f+'.so')
    c=ctypes.CDLL(f+'.so').binarize;c.restype=ctypes.c_double;c.argtypes=[ctypes.c_void_p,ctypes.c_void_p,ctypes.c_long]+[ctypes.c_int]*4;return c
_bin=_lib()
def binarize(x,a,G,M,it,cold):
    """x [n,K] contiguous, overwritten with Q; a [n,K/G,M] alphas, updated in place -> squared error"""
    return _bin(x.data_ptr(),a.data_ptr(),x.numel()//G,G,M,it,int(cold))

def orth(Y):
    """orthonormal basis of the columns of Y from the Cholesky factor of the r x r matrix Y'Y"""
    S=(Y.T@Y).double();S.diagonal().add_(1e-9*S.trace()/len(S)+1e-30)
    return Y@torch.linalg.solve_triangular(torch.linalg.cholesky(S),torch.eye(len(S),dtype=torch.float64),upper=False).T.float()

def lowrank(T,r,n=8,extra=32,seed=0):
    """best rank r of T [N,K] by n subspace iterations from random vectors: A [N,r] orthonormal, C [r,K], strongest directions first"""
    p=min(r+extra,*T.shape);C=torch.randn(p,T.shape[1],generator=torch.Generator().manual_seed(seed))
    for _ in range(n):A=orth(T@C.T);C=A.T@T
    w,Z=torch.linalg.eigh((C@C.T).double());Z=Z.flip(-1)[:,:r].float();return A@Z,Z.T@C

POOL=ThreadPoolExecutor(2) # rows are independent in steps 1 and 2: two threads take chunks of them (call torch.set_num_threads(1) before fit)
def fit(W,M=1,r=64,G=128,tol=2e-3,most=30,beta=1.,start=None,first_rounds=None,chunk=128):
    """W [K,N] float32 -> alpha [N,K/G,M], Q [N,K] = sum alpha B, U [K,r], V [r,N] and the record of the loop (relative Frobenius errors):
      first = one-shot: U V = best rank r of W, then signs and alphas of the rest, each computed once;  err = after each pass;  stop = 'rule' or 'max';
      passes = turns through steps 1-3 after the one-shot (r > 0), or rounds of alphas <-> signs (r = 0; the first 8 from two starts).
    start: (A [N,r], C [r,K]) = best rank r of W, where U V begins; None: U V begins at 0 (one-shot is then plain binarization)."""
    T=W.T.contiguous();N,K=T.shape;w2=T.pow(2).sum(dtype=torch.float64).item();r=min(r,N,K);D=torch.empty_like(T);a=torch.empty(N,K//G,M);Y=torch.empty(N,r)
    A,C=start if start and r else (None,None);rows=range(0,N,chunk);err=[];first=None;f0=first_rounds or (4 if r else 8)
    for p in range(most+1):
        P=C if C is not None else torch.randn(r,K,generator=torch.Generator().manual_seed(0))
        def part(i):                                                                 # steps 1 and 2; D = W - sum alpha B
            t=T[i:i+chunk];R=torch.addmm(t,A[i:i+chunk],C,alpha=-1) if A is not None else t.clone();f=0.
            if p==0:f=binarize(R.clone(),torch.empty(len(t),K//G,M),G,M,0,2)
            e=binarize(R,a[i:i+chunk],G,M,(2 if r else 1) if p else f0,p==0);d=torch.sub(t,R,out=D[i:i+chunk])
            if r:torch.mm(d,P.T,out=Y[i:i+chunk])
            return e,f
        o=list(POOL.map(part,rows));err.append(sum(x[0] for x in o)/w2)
        if p==0:first=sum(x[1] for x in o)/w2
        if p and err[-2]-err[-1]<tol*err[-2] or p==most:break                        # this matrix's own stopping rule
        if r:                                                                        # step 3
            b=beta if A is not None else 0.
            B=orth((1+b)*Y-b*(A@(C@C.T)) if b else Y);H=torch.cat(list(POOL.map(lambda d:B.T@d,D.chunk(2,1))),1)
            C=(1+b)*H-b*((B.T@A)@C) if b else H;A=B
    return {'alpha':a,'Q':T-D,'U':C.T if r else None,'V':A.T if r else None,'first':round(first**.5,5),'err':[round(e**.5,5) for e in err],'passes':p+(f0 if M>1 and not r else 0),'stop':'rule' if p<most or err[-2]-err[-1]<tol*err[-2] else 'max'}

def rebuild(f):
    """W_hat [K,N] from the stored parts, rounded to float16 as they would be saved"""
    h=lambda t:t.half().float();Q=h(f['Q']);return (torch.addmm(Q,h(f['V']).T,h(f['U']).T) if f['U'] is not None else Q).T

def bits(K,N,M,r,G):
    """stored bits of one matrix: M sign bits per weight, float16 alphas, float16 U and V"""
    return K*N*M+16*M*N*(K//G)+16*r*(K+N)
