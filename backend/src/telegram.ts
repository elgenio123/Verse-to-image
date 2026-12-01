import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {digest} from './crypto.js';
import {getSettings,getSecret,transaction,type DB} from './db.js';
import {Engine} from './engine.js';
import {AppError,message} from './errors.js';
import type {Settings,Passage} from './model.js';
import {resolveAppearance} from './palettes.js';
import {telegramIdentity,telegramText,telegramUpdates} from './providers.js';
import {localClock} from './schedule.js';
import {lookup} from './scripture.js';

const id=z.number().int().safe().positive();
const incoming=z.object({update_id:z.number().int().safe().nonnegative(),message:z.object({message_id:id,chat:z.object({id:id,type:z.literal('private')}),from:z.object({id,is_bot:z.boolean().optional()}),text:z.string().max(4096).optional()})});
const uuid=z.string().uuid();
export const telegramHelp=`Send a verse or passage / Envoyez un verset ou un passage :
John 3:16
Jean 3:16
/fr Daniel 1:1
/en Psaume 23:1

Paste a passage or reading notes in English or French to create a two-sentence AI summary card. / Collez un passage ou vos notes pour créer une carte résumée en deux phrases.
/summary John 15:1–17
/resume Jean 15:1–17

/status CARD_ID — check progress / suivre la création
/retry CARD_ID — resend a failed photo without generating again / renvoyer une photo en échec
/retry CARD_ID confirm — confirm an uncertain resend / confirmer un renvoi incertain
/help or /aide — this help / cette aide

Cards stay private in your app Gallery. Your daily schedule is preserved. / Les cartes restent privées dans la galerie. Le programme quotidien est conservé.`;

type Parsed={kind:'help'}|{kind:'status';id:string;confirm:boolean}|{kind:'retry';id:string;confirm:boolean}|{kind:'verse';passage:Passage}|{kind:'summary';source:string;reference:string;language:'auto'|'en'|'fr'};
const referenceShape=/^[\p{L}\p{M}\d ’'.-]{1,80}\s*\d+\s*[:,]\s*\d+(?:\s*[-–—]\s*\d+)?$/u;
export function parseTelegramText(text:string,defaultLanguage:'en'|'fr'):Parsed{
 let content=text.trim(),language:'auto'|'en'|'fr'='auto',forceSummary=false,forceVerse=false;
 const command=content.match(/^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/u);
 if(command){const name=command[1].toLowerCase();content=(command[2]||'').trim();
  if(['start','help','aide'].includes(name))return {kind:'help'};
  if(name==='status'||name==='retry'){const [value,confirmation,...rest]=content.split(/\s+/);if(!uuid.safeParse(value).success||rest.length||(confirmation&&confirmation!=='confirm'))throw new AppError('TELEGRAM_COMMAND','Use /status CARD_ID or /retry CARD_ID [confirm]. / Utilisez /status ID ou /retry ID [confirm].');return {kind:name,id:value,confirm:confirmation==='confirm'};}
  if(name==='en'||name==='fr')language=name;
  else if(name==='summary'||name==='resume')forceSummary=true;
  else if(name==='verse'||name==='verset')forceVerse=true;
  else throw new AppError('TELEGRAM_COMMAND','Unknown command. Send /help or /aide. / Commande inconnue.');
 }
 if(!content)throw new AppError('TELEGRAM_INPUT','Add a Bible reference or paste your passage. / Ajoutez une référence biblique ou un passage.');
 let passage:Passage|undefined;
 try{passage=lookup(content,{language,defaultLanguage});}catch(e){if(forceVerse||referenceShape.test(content))throw e;}
 if(passage&&!forceSummary)return {kind:'verse',passage};
 let source=passage?.text||content,reference=passage?.reference||'';
 if(passage&&language==='auto')language=passage.language||defaultLanguage;
 if(!passage){const [first,...lines]=content.split(/\r?\n/);if(lines.join('\n').trim()&&referenceShape.test(first.trim())){const p=lookup(first.trim(),{language,defaultLanguage});reference=p.reference;source=lines.join('\n').trim();if(language==='auto')language=p.language||defaultLanguage;}}
 if(source.length<20)throw new AppError('TELEGRAM_INPUT','Send a reference such as Jean 3:16, or a passage of at least 20 characters. / Envoyez une référence ou un passage de 20 caractères minimum.');
 return {kind:'summary',source,reference,language};
}

export class TelegramReceiver {
 constructor(private db:DB,private engine:Engine,private key:string){}
 async poll(){
  const settings=await getSettings(this.db);
  const owner=settings.telegram.incomingUserId||settings.telegram.chatId.trim();
  if(!/^[1-9]\d*$/.test(owner))return {ok:true,enabled:false};
  const lease=randomUUID();
  const locked=await this.db.query("UPDATE telegram_receiver SET lease=$1,lease_expires_at=now()+interval '2 minutes' WHERE id=true AND (lease IS NULL OR lease_expires_at<now()) RETURNING *",[lease]);
  if(!locked.rowCount)return {ok:true,busy:true};
  try{
   const token=await getSecret(this.db,'telegram',this.key);
   if(!token)return {ok:true,enabled:false};
   let state=locked.rows[0];
   if(state.token_hash!==digest(token)||!state.bot_id){const info=await telegramIdentity(token);if(!id.safeParse(info?.id).success||info?.is_bot!==true)throw new AppError('TELEGRAM_CONFIG','Telegram returned no valid bot identity. Check the bot token.');
    state=(await this.db.query('UPDATE telegram_receiver SET next_offset=CASE WHEN bot_id=$1 THEN next_offset ELSE 0 END,bot_id=$1,token_hash=$2 WHERE id=true AND lease=$3 RETURNING *',[String(info.id),digest(token),lease])).rows[0];
   }
   const updates=await telegramUpdates(token,Number(state.next_offset));
   if(!Array.isArray(updates))throw new AppError('TELEGRAM_RESPONSE','Telegram returned no message list. The next poll will retry.');
   const hasOpenrouter=!!(await getSecret(this.db,'openrouter',this.key));let received=0;
   for(const update of updates){
    if(!z.number().int().safe().nonnegative().safeParse(update?.update_id).success)throw new AppError('TELEGRAM_RESPONSE','Telegram returned an invalid update identifier.');
    if(update.update_id<Number(state.next_offset))continue;
    await transaction(this.db,async c=>{
     // Processing and advancing the cursor commit together, before Telegram is acknowledged.
     const parsed=incoming.safeParse(update);
     if(parsed.success&&String(parsed.data.message.chat.id)===owner&&String(parsed.data.message.from.id)===owner&&!parsed.data.message.from.is_bot){
      const m=parsed.data.message;
      const inserted=await c.query("INSERT INTO telegram_requests(bot_id,update_id,chat_id,user_id,message_id,kind) VALUES($1,$2,$3,$3,$4,'command') ON CONFLICT DO NOTHING RETURNING update_id",[state.bot_id,update.update_id,owner,m.message_id]);
      if(inserted.rowCount){
       let reply:string,cardId:string|null=null,kind='command';
       try{
        const input=parseTelegramText(m.text||'',settings.scripture.source==='lsg1910'?'fr':'en');
        if(input.kind==='help')reply=telegramHelp;
        else if(input.kind==='status'||input.kind==='retry'){
         const card=(await c.query("SELECT c.* FROM cards c JOIN telegram_requests t ON t.card_id=c.id WHERE c.id=$1 AND t.bot_id=$2 AND t.user_id=$3 AND t.kind='generate'",[input.id,state.bot_id,owner])).rows[0];
         if(!card)throw new AppError('NOT_FOUND','Card not found in your bot requests. / Carte introuvable parmi vos demandes.');
         if(input.kind==='retry'&&card.status==='ready'&&['failed','uncertain'].includes(card.delivery_status)){
          if(card.delivery_status==='uncertain'&&!input.confirm)reply=`Check whether the photo already arrived, then send /retry ${card.id} confirm. / Vérifiez le chat avant de confirmer le renvoi.`;
          else {await c.query("UPDATE cards SET delivery_status='queued',delivery_error=NULL WHERE id=$1 AND status='ready' AND delivery_status IN ('failed','uncertain')",[card.id]);reply='Saved photo queued for delivery. No new generation. / Photo enregistrée en attente de renvoi, sans nouvelle génération.';}
         }else reply=`${card.reference}\nCreation / Création : ${card.status}\nTelegram : ${card.delivery_status}${card.error?'\n'+card.error:''}${card.delivery_error?'\n'+card.delivery_error:''}\n${card.id}\nGeneration retries and layout changes are available in the app. / Réessayez la création ou modifiez la mise en page dans l’application.`;
        }else{
         const pending=(await c.query("SELECT count(*) FROM cards WHERE status IN ('queued','claimed','generating','composing','rendering','summarizing')")).rows[0].count;
         if(Number(pending)>=50)throw new AppError('QUEUE_FULL','The queue is full. Try later. / La file est pleine. Réessayez plus tard.');
         if((input.kind==='summary'||settings.openrouter.fallback==='off')&&!hasOpenrouter)throw new AppError('OPENROUTER_AUTH','Save your OpenRouter API key in the app. Summaries need a text model even with local artwork. / Enregistrez votre clé OpenRouter dans l’application.');
         const privateSettings:Settings={...settings,appearance:resolveAppearance(settings.appearance,localClock(new Date(),settings.schedule.timezone).date),gallery:{visibility:'private',publication:'approval'}};
         const card=input.kind==='verse'?await this.engine.insert(c as unknown as Pick<DB,'query'>,input.passage,privateSettings,'manual',null,randomUUID()):await this.engine.insertSummary({source:input.source,reference:input.reference,language:input.language,requestKey:randomUUID()},privateSettings,c as unknown as Pick<DB,'query'>);
         cardId=card.id;kind='generate';received++;
         reply=`Your ${input.kind==='summary'?'two-sentence summary and card are':'card is'} queued. / Votre ${input.kind==='summary'?'résumé en deux phrases et votre carte sont':'carte est'} en attente.\n${card.id}\nUse /status ${card.id} to follow progress. / Pour suivre la création.`;
        }
       }catch(e){if(!(e instanceof AppError))throw e;reply=message(e);}
       await c.query('UPDATE telegram_requests SET kind=$3,card_id=$4,reply_text=$5 WHERE bot_id=$1 AND update_id=$2',[state.bot_id,update.update_id,kind,cardId,reply]);
      }
     }
     await c.query('UPDATE telegram_receiver SET next_offset=GREATEST(next_offset,$1) WHERE id=true AND lease=$2',[update.update_id+1,lease]);
    });
   }
   // Only messages addressed to the current owner/bot may leave this outbox.
   const replies=(await this.db.query("SELECT * FROM telegram_requests WHERE bot_id=$1 AND user_id=$2 AND reply_status='pending' ORDER BY created_at LIMIT 2",[state.bot_id,owner])).rows;
   for(const reply of replies){
    const claimed=await this.db.query("UPDATE telegram_requests SET reply_status='sending' WHERE bot_id=$1 AND update_id=$2 AND reply_status='pending' AND reply_version=$3 RETURNING update_id",[reply.bot_id,reply.update_id,reply.reply_version]);if(!claimed.rowCount)continue;
    try{await telegramText(token,reply.chat_id,reply.reply_text,Number(reply.message_id));await this.db.query("UPDATE telegram_requests SET reply_status='sent',reply_error=NULL WHERE bot_id=$1 AND update_id=$2 AND reply_version=$3",[reply.bot_id,reply.update_id,reply.reply_version]);}
    catch(e){await this.db.query("UPDATE telegram_requests SET reply_status='failed',reply_error=$4 WHERE bot_id=$1 AND update_id=$2 AND reply_version=$3",[reply.bot_id,reply.update_id,reply.reply_version,message(e)]);}
   }
   await this.db.query('UPDATE telegram_receiver SET error=NULL,last_polled_at=now() WHERE id=true AND lease=$1',[lease]);
   return {ok:true,enabled:true,queued:received};
  }catch(e){return this.error(message(e));}
  finally{await this.db.query('UPDATE telegram_receiver SET lease=NULL,lease_expires_at=NULL WHERE id=true AND lease=$1',[lease]);}
 }
 private async error(error:string){await this.db.query('UPDATE telegram_receiver SET error=$1,last_polled_at=now() WHERE id=true',[error]);return {ok:false,error};}
}
