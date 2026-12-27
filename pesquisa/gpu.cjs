// Roda um módulo num Chromium sem janela, com WebGPU imitado na CPU (SwiftShader): serve para conferir contas, não velocidade.
//   node gpu.cjs <pasta> <modulo.js> ['{"json":"args"}'] [pasta servida em /data/]        (precisa do Playwright)
// O módulo exporta  async default({device, adapter, args, load, log}). Sai com código 1 se houver erro de GPU ou shader que não compila.
const http=require('http'),fs=require('fs'),path=require('path'),{chromium}=require('playwright');
const [,,dir,mod,args='{}',data]=process.argv;
const T={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html; charset=utf-8','.wasm':'application/wasm','.json':'application/json'};
const srv=http.createServer((q,r)=>{let p=decodeURIComponent(new URL(q.url,'http://x').pathname);if(p==='/'){r.setHeader('content-type','text/html');return r.end('<!doctype html><title>gpu</title>')}
  const base=p.startsWith('/data/')&&data?data:dir,f=path.join(base,p.startsWith('/data/')&&data?p.slice(5):p);
  fs.stat(f,(e,s)=>{if(e){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':T[path.extname(f)]||'application/octet-stream','content-length':s.size,'cross-origin-opener-policy':'same-origin','cross-origin-embedder-policy':'require-corp'});fs.createReadStream(f).pipe(r)})});
srv.listen(0,'127.0.0.1',async()=>{let code=0;const b=await chromium.launch({args:['--enable-unsafe-webgpu','--use-webgpu-adapter=swiftshader','--enable-features=Vulkan','--js-flags=--max-old-space-size=3000']});
  try{const p=await b.newPage();p.on('console',m=>console.log(m.text()));p.on('pageerror',e=>{console.log('pageerror',e.message);code=1});
    await p.goto(`http://127.0.0.1:${srv.address().port}/`);
    const out=await p.evaluate(async({mod,args})=>{const adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});if(!adapter)throw Error('no adapter');
      const l=adapter.limits,device=await adapter.requestDevice({requiredFeatures:[...adapter.features].filter(f=>['shader-f16','subgroups','timestamp-query'].includes(f)),requiredLimits:{maxStorageBufferBindingSize:l.maxStorageBufferBindingSize,maxBufferSize:l.maxBufferSize,maxComputeWorkgroupStorageSize:l.maxComputeWorkgroupStorageSize,maxComputeInvocationsPerWorkgroup:l.maxComputeInvocationsPerWorkgroup,maxComputeWorkgroupSizeX:l.maxComputeWorkgroupSizeX}});
      const errs=[];device.onuncapturederror=e=>errs.push(e.error.message);
      const load=async u=>{const r=await fetch(u);if(!r.ok)throw Error(r.status+' '+u);return r.arrayBuffer()};
      const m=await import('/'+mod),t=performance.now(),res=await m.default({device,adapter,args,load,log:(...a)=>console.log(...a)});await device.queue.onSubmittedWorkDone();
      return{res,errs,ms:performance.now()-t}},{mod,args:JSON.parse(args)});
    if(out.errs.length){console.log('GPU ERRORS:\n'+[...new Set(out.errs)].join('\n').slice(0,4000));code=1}
    console.log(JSON.stringify(out.res,null,1));console.log(`[${(out.ms/1000).toFixed(2)} s]`)}
  catch(e){console.log('FAILED',String(e.message).slice(0,3000));code=1}finally{await b.close();srv.close();process.exit(code)}});
