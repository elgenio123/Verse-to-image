import { createCipheriv,createDecipheriv,randomBytes,scryptSync,timingSafeEqual,createHash } from 'node:crypto';
export const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
export function encrypt(value:string,key:string){const iv=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return [iv,cipher.getAuthTag(),data].map(b=>b.toString('base64')).join('.');}
export function decrypt(value:string,key:string){const [iv,tag,data]=value.split('.').map(x=>Buffer.from(x,'base64'));const cipher=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);cipher.setAuthTag(tag);return Buffer.concat([cipher.update(data),cipher.final()]).toString('utf8');}
export function verifyPassword(password:string,encoded:string){try{const [salt,hash]=encoded.split(':');const expected=Buffer.from(hash,'hex');const actual=scryptSync(password,salt,64);return actual.length===expected.length&&timingSafeEqual(expected,actual);}catch{return false;}}
export function constantEqual(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
