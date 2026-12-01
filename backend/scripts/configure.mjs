#!/usr/bin/env node
import {randomBytes,scryptSync} from 'node:crypto';
import {writeFile,readFile,rename,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,dirname,delimiter} from 'node:path';
const args=process.argv.slice(2),local=args.includes('--local');
const option=name=>args.includes(name)?args[args.indexOf(name)+1]:undefined;
const port=option('--port')||'5173';
if(local&&(!/^[1-9]\d{0,4}$/.test(port)||Number(port)>65535))throw new Error('Choose a local port from 1 to 65535.');
if(local&&args.includes('--origin'))throw new Error('Choose either --local or --origin.');
const origin=local?`http://localhost:${port}`:option('--origin');
if(!origin){console.error('Usage: node backend/scripts/configure.mjs --local [--port 5173]\n   or: node backend/scripts/configure.mjs --origin https://ELASTIC_IP [--update-origin]');process.exit(1);}
const url=new URL(origin);if(!['http:','https:'].includes(url.protocol)||url.origin!==origin)throw new Error('Use an HTTP(S) origin with no path or trailing slash.');
const target=resolve(dirname(fileURLToPath(import.meta.url)),'../..','.env');
const addresses={APP_ORIGIN:origin,SITE_ADDRESS:origin,TLS_SERVER_NAME:url.hostname};
// Persist file selection so ordinary Compose commands keep the selected mode.
const mode=local?{COMPOSE_FILE:['compose.yaml','compose.local.yaml'].join(delimiter),LOCAL_HTTP_PORT:port}:{COMPOSE_FILE:'compose.yaml'};
let existing;try{existing=await readFile(target,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
if(existing!==undefined){
 if(!local&&!args.includes('--update-origin'))throw new Error('.env already exists. Use --update-origin to change the address while preserving passwords and encryption keys.');
 let updated=existing;
 // Local runtime URLs come from compose.local.yaml; keep saved EC2 addresses.
 for(const [name,value] of Object.entries(local?mode:{...addresses,...mode})){
  const pattern=new RegExp(`^${name}=.*$`,'gm');
  updated=pattern.test(updated)?updated.replace(pattern,`${name}=${value}`):`${updated}${updated.endsWith('\n')?'':'\n'}${name}=${value}\n`;
 }
 const temporary=`${target}.${randomBytes(6).toString('hex')}.tmp`;
 try{await writeFile(temporary,updated,{mode:0o600,flag:'wx'});await rename(temporary,target);}finally{await rm(temporary,{force:true});}
 console.log(local?`Local Docker mode saved: ${origin}. Existing EC2 addresses, credentials and encryption keys preserved.`:`EC2 Docker mode saved: ${origin}. Existing credentials and encryption keys preserved.`);
}else{
 const hex=()=>randomBytes(32).toString('hex');const salt=hex(),password=randomBytes(18).toString('base64url');
 const vars={...addresses,...mode,ADMIN_PASSWORD_HASH:`${salt}:${scryptSync(password,salt,64).toString('hex')}`,APP_ENCRYPTION_KEY:hex(),INTERNAL_TOKEN:hex(),POSTGRES_PASSWORD:hex(),APP_DB_PASSWORD:hex(),N8N_DB_PASSWORD:hex(),N8N_ENCRYPTION_KEY:hex()};
 await writeFile(target,Object.entries(vars).map(([k,v])=>`${k}=${v}`).join('\n')+'\n',{mode:0o600,flag:'wx'});
 console.log(`Created ${target}\nAdministrator password (save now): ${password}\nBack up .env securely. Provider credentials are configured in the private Settings screen.`);
}
