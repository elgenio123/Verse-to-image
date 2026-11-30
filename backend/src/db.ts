import pg from 'pg';
import { readFile,readdir } from 'node:fs/promises';
import { defaults,type Settings } from './model.js';
import { decrypt,encrypt } from './crypto.js';
pg.types.setTypeParser(1082,v=>v);
export function database(url:string){return new pg.Pool({connectionString:url,max:4,idleTimeoutMillis:10000});}
export type DB=pg.Pool;
export async function migrate(db:DB){
 const client=await db.connect();try{await client.query('SELECT pg_advisory_lock(71001)');await client.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
 for(const name of (await readdir('migrations')).filter(x=>x.endsWith('.sql')).sort()){
 if((await client.query('SELECT 1 FROM migrations WHERE name=$1',[name])).rowCount)continue;
 await client.query('BEGIN');try{await client.query(await readFile(`migrations/${name}`,'utf8'));await client.query('INSERT INTO migrations(name) VALUES($1)',[name]);await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}}
 await client.query('INSERT INTO settings(id,value) VALUES(true,$1) ON CONFLICT DO NOTHING',[JSON.stringify(defaults)]);
 }finally{await client.query('SELECT pg_advisory_unlock(71001)');client.release();}
}
export async function getSettings(db:DB):Promise<Settings>{return (await db.query('SELECT value FROM settings WHERE id=true')).rows[0].value;}
export async function getSecret(db:DB,name:string,key:string){const row=(await db.query('SELECT encrypted FROM secrets WHERE name=$1',[name])).rows[0];return row?decrypt(row.encrypted,key):'';}
export async function setSecret(db:DB,name:string,value:string,key:string){if(!value){await db.query('DELETE FROM secrets WHERE name=$1',[name]);return;}await db.query('INSERT INTO secrets(name,encrypted) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET encrypted=excluded.encrypted',[name,encrypt(value,key)]);}
export async function transaction<T>(db:DB,fn:(client:pg.PoolClient)=>Promise<T>){const c=await db.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(71002)');const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
