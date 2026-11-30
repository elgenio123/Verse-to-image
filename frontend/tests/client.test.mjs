import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const source=await readFile(new URL('../src/api.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const {api,post,request,imageFile}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
test('requests settle when headers or an image body stall',async()=>{
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async(_url,init)=>new Promise((_resolve,reject)=>init.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError'))));
  await assert.rejects(api('/settings',{timeoutMs:10}),e=>e.status===408&&e.message.includes('took too long'));
  globalThis.fetch=async(_url,init)=>({ok:true,status:200,json:()=>new Promise((_resolve,reject)=>init.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError'))))});
  await assert.rejects(api('/settings',{timeoutMs:10}),e=>e.status===408);
  const signal=AbortSignal.timeout(10);await assert.rejects(request('/image',{signal},async r=>r.json()),e=>e.name==='AbortError');
 }finally{globalThis.fetch=original;}
});
test('mutations preserve CSRF headers and surface actionable server errors',async()=>{
 const original=globalThis.fetch;
 try{globalThis.fetch=async(url,init)=>{assert.equal(url,'/api/cards');assert.equal(init.headers['X-App-Request'],'1');assert.equal(init.credentials,'same-origin');assert.equal(init.method,'POST');assert.deepEqual(JSON.parse(init.body),{confirmed:true});return Response.json({error:'Review the verse first.'},{status:400});};
 await assert.rejects(post('/cards',{confirmed:true}),/Review the verse first/);
 }finally{globalThis.fetch=original;}
});
test('sharing prepares real image files and rejects oversized responses',async()=>{
 const original=globalThis.fetch;
 try{globalThis.fetch=async()=>new Response(new Uint8Array([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}});const file=await imageFile('test','verse.jpg');assert.equal(file.name,'verse.jpg');assert.equal(file.type,'image/jpeg');assert.equal(file.size,4);
 globalThis.fetch=async()=>new Response(new Uint8Array(100001));await assert.rejects(imageFile('test'),/100 KB/);
 }finally{globalThis.fetch=original;}
});
test('theme bootstrap honors saved choice, system preference and restricted storage',async()=>{
 const code=await readFile(new URL('../public/theme-init.js',import.meta.url),'utf8');
 for(const [saved,system,expected] of [['dark',false,'dark'],['light',true,'light'],[null,true,'dark'],['invalid',false,'light']]){const document={documentElement:{dataset:{}}};vm.runInNewContext(code,{document,localStorage:{getItem:()=>saved},window:{matchMedia:()=>({matches:system})}});assert.equal(document.documentElement.dataset.theme,expected);}
 const document={documentElement:{dataset:{}}};vm.runInNewContext(code,{document,localStorage:{getItem(){throw Error('Unavailable');}},window:{matchMedia:()=>({matches:true})}});assert.equal(document.documentElement.dataset.theme,'dark');
});
