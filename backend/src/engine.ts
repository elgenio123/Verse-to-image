import { randomUUID } from 'node:crypto';
import { readFile,writeFile,rename,mkdir,unlink } from 'node:fs/promises';
import sharp from 'sharp';
import { getSettings,getSecret,transaction,type DB } from './db.js';
import { defaults,type Settings,type Passage,type Card,type SummaryInput } from './model.js';
import { localClock,nextDate,due } from './schedule.js';
import { selectVerse,lookup,canonicalReference } from './scripture.js';
import {resolveAppearance} from './palettes.js';
import { compose,compress,fallback } from './compose.js';
import { generateBackground,telegramPhoto,summarizePassage } from './providers.js';
import { AppError,message } from './errors.js';
export type Job={id:string;lease:string;action:'generate'|'deliver'|'summarize'};
type Queryable=Pick<DB,'query'>;
export class Engine {
 constructor(public db:DB,public images:string,public key:string){}
 path(id:string,background=false){return `${this.images}/${id}${background?'.background':''}.jpg`;}
 async init(){await mkdir(this.images,{recursive:true});
 // A crashed external request may have been billed/delivered. Require explicit retry.
 const interrupted=await this.db.query("UPDATE cards SET status='failed',error='Generation was interrupted. Retry explicitly; a provider request may already have been billed.' WHERE status IN ('claimed','generating','composing','rendering','summarizing') RETURNING id,error");
 const uncertain=await this.db.query("UPDATE cards SET delivery_status='uncertain',delivery_error='Delivery was interrupted. Check Telegram before retrying.' WHERE delivery_status='sending' RETURNING id,delivery_error");
 await this.db.query('UPDATE worker SET card_id=NULL,lease=NULL,expires_at=NULL');
 await this.db.query("UPDATE telegram_requests SET reply_status='failed',reply_error='Reply was interrupted. Send /status to check the saved card.' WHERE reply_status='sending'");
 await this.db.query('UPDATE telegram_receiver SET lease=NULL,lease_expires_at=NULL WHERE id=true');
 for(const card of interrupted.rows)await this.notifyTelegramFailure(card.id,card.error);
 for(const card of uncertain.rows)await this.notifyTelegramFailure(card.id,card.delivery_error,true);
 }
 async insert(db:Queryable,p:Passage,settings:Settings,kind:Card['kind'],date:string|null=null,requestKey:string|null=null,theme:string|null=null,artDirection:string|null=null){
 settings={...settings,appearance:resolveAppearance(settings.appearance,date||localClock(new Date(),settings.schedule.timezone).date)};
 const id=randomUUID();const preview=kind==='preview'||kind==='test';
 const row=await db.query(`INSERT INTO cards(id,request_key,kind,text,reference,translation,theme,local_date,appearance,generation_config,visibility,published,art_direction)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(request_key) DO UPDATE SET request_key=excluded.request_key RETURNING *`,[id,requestKey,kind,p.text,p.reference,p.translation,theme,date,JSON.stringify(settings.appearance),JSON.stringify({...settings,openrouter:{...settings.openrouter,fallback:preview?'always':settings.openrouter.fallback}}),preview?'private':settings.gallery.visibility,!preview&&settings.gallery.visibility==='public'&&settings.gallery.publication==='automatic',artDirection]);
 return row.rows[0] as Card;
 }
 async insertSummary(input:SummaryInput,settings:Settings,db:Queryable=this.db){
  const row=await db.query(`INSERT INTO cards(id,request_key,kind,text,reference,translation,appearance,generation_config,source_text,summary_language)
  VALUES($1,$2,'summary','',$3,'Passage summary',$4,$5,$6,$7) ON CONFLICT(request_key) DO UPDATE SET request_key=excluded.request_key RETURNING *`,[randomUUID(),input.requestKey,input.reference,JSON.stringify(settings.appearance),JSON.stringify(settings),input.source,input.language]);
  return row.rows[0] as Card;
 }
 async enqueueDaily(now=new Date()){
 return transaction(this.db,async c=>{
 const s=(await c.query('SELECT value FROM settings WHERE id=true')).rows[0].value as Settings;
 const local=localClock(now,s.schedule.timezone);
 await c.query('INSERT INTO scheduler(id,cursor_date) VALUES(true,$1) ON CONFLICT DO NOTHING',[local.date]);
 await c.query('UPDATE scheduler SET last_tick=$1,error=NULL WHERE id=true',[now]);
 if(s.schedule.paused)return;
 let cursor=(await c.query('SELECT cursor_date::text FROM scheduler WHERE id=true')).rows[0].cursor_date as string;
 for(let count=0;cursor<=local.date&&count<31;count++){
  if(cursor===local.date&&local.time<s.schedule.time)break;
  if(due(cursor,now,s.schedule)&&!(await c.query('SELECT 1 FROM daily_cards WHERE local_date=$1',[cursor])).rowCount){
   const override=(await c.query('SELECT passage FROM overrides WHERE local_date=$1',[cursor])).rows[0];let passage:Passage;let theme:string|null=null;
   if(override)passage=override.passage;
   else {
    const recent=(await c.query(`SELECT c.reference,c.theme FROM cards c JOIN daily_cards d ON d.card_id=c.id WHERE d.local_date>=$1::date-$2::integer AND d.local_date<=$1::date ORDER BY d.local_date DESC`,[cursor,s.scripture.repeatDays])).rows;
    const last=(await c.query('SELECT c.theme FROM cards c JOIN daily_cards d ON d.card_id=c.id WHERE d.local_date<$1 ORDER BY d.local_date DESC LIMIT 1',[cursor])).rows[0];
    const history=(await c.query('SELECT c.reference,max(d.local_date)::text AS last_used FROM cards c JOIN daily_cards d ON d.card_id=c.id GROUP BY c.reference')).rows;
    try{const used=new Map<string,string>();for(const row of history){const ref=canonicalReference(row.reference);const previous=used.get(ref);if(!previous||previous<row.last_used)used.set(ref,row.last_used);}const verse=selectVerse(s.scripture.themes,new Set(recent.map(r=>canonicalReference(r.reference))),last?.theme||null,used);passage=lookup(verse.reference,{language:s.scripture.source==='lsg1910'?'fr':'en'});theme=verse.theme;}catch(e){await c.query('UPDATE scheduler SET error=$1 WHERE id=true',[message(e)]);break;}
   }
   const card=await this.insert(c as unknown as Queryable,passage,s,'daily',cursor,null,theme);
   await c.query('INSERT INTO daily_cards(local_date,card_id) VALUES($1,$2)',[cursor,card.id]);
  }
  cursor=nextDate(cursor);await c.query('UPDATE scheduler SET cursor_date=$1 WHERE id=true',[cursor]);
 }
 });
 }
 async next():Promise<Job|{id:null}>{
 await this.enqueueDaily();
 return transaction(this.db,async c=>{
 const worker=(await c.query('SELECT *,expires_at<now() AS expired FROM worker WHERE id=true FOR UPDATE')).rows[0];
 if(worker.card_id&&!worker.expired)return {id:null};
 if(worker.card_id){await c.query("UPDATE cards SET status=CASE WHEN status='ready' THEN status ELSE 'failed' END,error=CASE WHEN status='ready' THEN error ELSE 'Worker timed out. Retry explicitly; a provider may have billed the request.' END,delivery_status=CASE WHEN delivery_status='sending' THEN 'uncertain' ELSE delivery_status END WHERE id=$1",[worker.card_id]);await c.query("UPDATE telegram_requests SET reply_text=$2,reply_status='pending',reply_version=reply_version+1 WHERE card_id=$1 AND kind='generate'",[worker.card_id,`The worker was interrupted. Check the card in the app before retrying. / La création a été interrompue. Consultez la carte dans l’application avant de réessayer.\n${worker.card_id}`]);}
 const queued=(await c.query("SELECT id,status,kind FROM cards WHERE status='queued' OR (status='ready' AND delivery_status='queued') ORDER BY CASE WHEN delivery_status='queued' THEN 0 ELSE 1 END,created_at LIMIT 1 FOR UPDATE SKIP LOCKED")).rows[0];
 if(!queued){await c.query('UPDATE worker SET card_id=NULL,lease=NULL,expires_at=NULL');return {id:null};}
 const lease=randomUUID(),action=queued.status==='ready'?'deliver':queued.kind==='summary'?'summarize':'generate';
 await c.query("UPDATE worker SET card_id=$1,lease=$2,expires_at=now()+interval '10 minutes' WHERE id=true",[queued.id,lease]);
 if(action!=='deliver')await c.query("UPDATE cards SET status='claimed',updated_at=now() WHERE id=$1",[queued.id]);
 return {id:queued.id,lease,action};
 });
 }
 async card(id:string){const card=(await this.db.query('SELECT * FROM cards WHERE id=$1',[id])).rows[0];if(!card)throw new AppError('NOT_FOUND','Card not found.',404);return card as Card & {generation_config:Settings;source_text:string|null;summary_language:'auto'|'en'|'fr'|null;art_direction:string|null};}
 async validate(job:Job){const row=(await this.db.query('SELECT 1 FROM worker WHERE card_id=$1 AND lease=$2 AND expires_at>now()',[job.id,job.lease])).rowCount;if(!row)throw new AppError('LEASE','This job is no longer active.',409);return this.card(job.id);}
 async release(job:Job){await this.db.query('UPDATE worker SET card_id=NULL,lease=NULL,expires_at=NULL WHERE card_id=$1 AND lease=$2',[job.id,job.lease]);}
 async atomic(path:string,bytes:Buffer){const tmp=`${path}.tmp`;await writeFile(tmp,bytes,{mode:0o600});await rename(tmp,path);}
 async notifyTelegramFailure(cardId:string,error:string,delivery=false){await this.db.query("UPDATE telegram_requests SET reply_text=$2,reply_status='pending',reply_version=reply_version+1,reply_error=NULL WHERE card_id=$1 AND kind='generate'",[cardId,`${delivery?'The image is saved, but Telegram delivery failed. / La carte est enregistrée, mais l’envoi a échoué.':'Card creation failed. / La création de la carte a échoué.'}\n${error}\n${cardId}\n${delivery?'Use /retry '+cardId+' (add confirm for an uncertain send). / Utilisez /retry pour renvoyer la photo.':'Open the card in the app to change its layout or retry. / Ouvrez la carte dans l’application pour réessayer.'}`]);}
 async fail(job:Job,e:unknown){await this.db.query("UPDATE cards SET status='failed',error=$2,updated_at=now() WHERE id=$1 AND status<>'ready'",[job.id,message(e)]);await this.notifyTelegramFailure(job.id,message(e));await this.release(job);return {...job,ok:false,error:message(e)};}
 async summarize(job:Job){
  const card=await this.validate(job);
  if(card.kind!=='summary'||!(await this.db.query("UPDATE cards SET status='summarizing',updated_at=now() WHERE id=$1 AND status='claimed' RETURNING id",[job.id])).rowCount)throw new AppError('STAGE','Summarization is already started or finished.',409);
  try{
   if(!card.source_text)throw new AppError('SUMMARY_SOURCE','The source passage is missing. Paste it again.');
   const result=await summarizePassage(await getSecret(this.db,'openrouter',this.key),{source:card.source_text,language:card.summary_language||'auto'},card.generation_config.openrouter.summaryModel||defaults.openrouter.summaryModel);
   const fromTelegram=!!(await this.db.query("SELECT 1 FROM telegram_requests WHERE card_id=$1 AND kind='generate'",[card.id])).rowCount;
   await this.db.query("UPDATE cards SET text=$2,translation=$3,reference=$4,summary_language=$5,art_direction=$6,status=$7,kind=$8,source_text=CASE WHEN $9 THEN NULL ELSE source_text END,error=NULL,updated_at=now() WHERE id=$1",[card.id,result.text,result.language==='fr'?'Résumé du passage':'Passage summary',card.reference||(result.language==='fr'?'Réflexion de lecture':'Reading reflection'),result.language,result.artDirection,fromTelegram?'queued':'review',fromTelegram?'manual':'summary',fromTelegram]);
   await this.release(job);return {...job,ok:true};
  }catch(e){return this.fail(job,e);}
 }
 async background(job:Job){
 const card=await this.validate(job);
 if(!(await this.db.query("UPDATE cards SET status='generating' WHERE id=$1 AND status='claimed' RETURNING id",[job.id])).rowCount)throw new AppError('STAGE','Background generation is already started or finished.',409);
 try{
  const s=card.generation_config;let bytes:Buffer;let source=card.background_source;
  if(source){bytes=await readFile(this.path(job.id,true));}
  else if(s.openrouter.fallback==='always'){bytes=await fallback(s.appearance.preset,s.appearance.width,s.appearance.height,s.appearance);source='local';}
  else {try{bytes=await generateBackground(await getSecret(this.db,'openrouter',this.key),card,s,card.art_direction);source='openrouter';}catch(e){if(s.openrouter.fallback!=='on-error')throw e;bytes=await fallback(s.appearance.preset,s.appearance.width,s.appearance.height,s.appearance);source='local-fallback';}}
  const meta=await sharp(bytes,{limitInputPixels:16000000}).metadata();if(!['png','jpeg','webp'].includes(meta.format||''))throw new AppError('IMAGE_FORMAT','The model returned an unsupported image. Select a raster image model.');
  await this.atomic(this.path(job.id,true),await compress(await sharp(bytes,{limitInputPixels:16000000}).resize(s.appearance.width,s.appearance.height,{fit:'cover'}).png().toBuffer()));
  await this.db.query("UPDATE cards SET background_source=$2,status='composing',updated_at=now() WHERE id=$1",[job.id,source]);return {...job,ok:true};
 }catch(e){return this.fail(job,e);}
 }
 async render(job:Job){
 const card=await this.validate(job);if(!(await this.db.query("UPDATE cards SET status='rendering' WHERE id=$1 AND status='composing' RETURNING id",[job.id])).rowCount)throw new AppError('STAGE','Composition is already started or finished.',409);
 try{const output=await compose(card,card.appearance,await readFile(this.path(job.id,true)));await this.atomic(this.path(job.id),output.image);
 const current=await getSettings(this.db);const isDaily=!!(await this.db.query('SELECT 1 FROM daily_cards WHERE card_id=$1',[card.id])).rowCount;
 const fromTelegram=!!(await this.db.query("SELECT 1 FROM telegram_requests WHERE card_id=$1 AND kind='generate'",[card.id])).rowCount;
 const send=fromTelegram||card.kind==='test'||(card.kind==='daily'&&isDaily&&current.telegram.automatic);
 await this.db.query("UPDATE cards SET status='ready',error=NULL,image_bytes=$2,delivery_status=$3,updated_at=now() WHERE id=$1",[card.id,output.image.length,send?'queued':'none']);return {...job,ok:true};
 }catch(e){return this.fail(job,e);}
 }
 async deliver(job:Job){const card=await this.validate(job);
 if(card.status!=='ready'){await this.release(job);return {...job,ok:false};}
 if(card.kind==='preview'||card.delivery_status!=='queued'){await this.release(job);return {...job,ok:true,skipped:true};}
 if(!(await this.db.query("UPDATE cards SET delivery_status='sending',delivery_error=NULL WHERE id=$1 AND delivery_status='queued' RETURNING id",[job.id])).rowCount)throw new AppError('DELIVERY','Delivery is already started.',409);
 try{const s=await getSettings(this.db);const origin=(await this.db.query("SELECT chat_id,message_id FROM telegram_requests WHERE card_id=$1 AND kind='generate'",[card.id])).rows[0];const id=await telegramPhoto(await getSecret(this.db,'telegram',this.key),origin?.chat_id||s.telegram.chatId,await readFile(this.path(job.id)),card,s.telegram.caption,origin?Number(origin.message_id):undefined);await this.db.query("UPDATE cards SET delivery_status='sent',telegram_message_id=$2,delivery_error=NULL WHERE id=$1",[job.id,id]);return {...job,ok:true};}
 catch(e){await this.db.query("UPDATE cards SET delivery_status=$2,delivery_error=$3 WHERE id=$1",[job.id,e instanceof AppError&&e.code==='TELEGRAM_UNCERTAIN'?'uncertain':'failed',message(e)]);await this.notifyTelegramFailure(job.id,message(e),true);return {...job,ok:false,error:message(e)};}
 finally{await this.release(job);}
 }
 async prune(){await this.db.query('DELETE FROM sessions WHERE expires_at<now()');await this.db.query("DELETE FROM telegram_requests WHERE card_id IS NULL AND created_at<now()-interval '30 days'");const old=await this.db.query("DELETE FROM cards WHERE kind IN ('preview','summary') AND created_at<now()-interval '1 day' AND status IN ('ready','review','failed') AND NOT EXISTS(SELECT 1 FROM worker WHERE worker.card_id=cards.id) RETURNING id");for(const c of old.rows)for(const b of [false,true])await unlink(this.path(c.id,b)).catch(()=>{});}
}
