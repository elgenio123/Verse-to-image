import { resolve } from 'node:path';
function required(name:string){const v=process.env[name];if(!v)throw new Error(`Missing server configuration: ${name}`);return v;}
export function config(){
  const key=required('APP_ENCRYPTION_KEY');if(!/^[a-f\d]{64}$/i.test(key))throw new Error('APP_ENCRYPTION_KEY must contain 64 hex characters');
  const origin=required('APP_ORIGIN');if(new URL(origin).origin!==origin)throw new Error('APP_ORIGIN must be an origin without a trailing slash');
  const token=required('INTERNAL_TOKEN');if(token.length<32)throw new Error('INTERNAL_TOKEN must be at least 32 characters');
  return {origin,key,token,passwordHash:required('ADMIN_PASSWORD_HASH'),db:required('DATABASE_URL'),images:resolve(process.env.IMAGE_DIR||'.runtime/images'),port:Number(process.env.PORT||3000)};
}
