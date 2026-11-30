export class ApiError extends Error{constructor(message:string,public status:number){super(message);}}
type Options=RequestInit&{timeoutMs?:number};
export async function request<T>(url:string,options:Options,read:(r:Response)=>Promise<T>):Promise<T>{
 const {timeoutMs=20000,signal,...init}=options,controller=new AbortController();
 const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
 const timer=setTimeout(abort,timeoutMs);
 try{return await read(await fetch(url,{credentials:'same-origin',...init,signal:controller.signal}));}
 catch(e){if(controller.signal.aborted&&!signal?.aborted)throw new ApiError('The request took too long. Please try again. If you queued a card, check the Gallery before generating another.',408);throw e;}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
export async function api<T>(path:string,options:Options={}):Promise<T>{return request(`/api${path}`,{...options,headers:{'Content-Type':'application/json','X-App-Request':'1',...options.headers}},async r=>{let body;try{body=await r.json();}catch(e){if(e instanceof DOMException&&e.name==='AbortError')throw e;throw new ApiError('The server is unavailable. Check the connection and try again.',r.status);}if(!r.ok)throw new ApiError(body.error||'Request failed.',r.status);return body;});}
export const post=<T>(path:string,body:unknown={},options:Options={})=>api<T>(path,{...options,method:'POST',body:JSON.stringify(body)});
export const put=<T>(path:string,body:unknown)=>api<T>(path,{method:'PUT',body:JSON.stringify(body)});
export function imageFile(id:string,name='daily-word.jpg',signal?:AbortSignal){return request(`/media/${id}.jpg`,{signal},async r=>{if(!r.ok)throw new ApiError('The image could not be prepared. Retry or download it to share.',r.status);const blob=await r.blob();if(blob.size>100000)throw new ApiError('The image exceeds the 100 KB limit.',422);return new File([blob],name,{type:'image/jpeg'});});}
