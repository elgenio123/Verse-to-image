import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {scryptSync} from 'node:crypto';
import {Duplex} from 'node:stream';
import {IncomingMessage,ServerResponse} from 'node:http';
import sharp from 'sharp';
import {PGlite} from '@electric-sql/pglite';
import {defaults} from '../build/model.js';
import {localClock,due} from '../build/schedule.js';
import {lookup,selectVerse,collection,canonicalReference,bibleBooks,frenchCorpusAvailable} from '../build/scripture.js';
import {palettes,dailyPalette,resolveAppearance} from '../build/palettes.js';
import {compose,fallback,compress,cardReference} from '../build/compose.js';
import {encrypt,decrypt,verifyPassword} from '../build/crypto.js';
import {caption,generateBackground,testOpenrouter,summarizePassage,artPrompt} from '../build/providers.js';
import {validateSummary} from '../build/summary.js';
import {Engine} from '../build/engine.js';
import {TelegramReceiver,parseTelegramText} from '../build/telegram.js';
import {setSecret} from '../build/db.js';
import {createApp} from '../build/app.js';
function request(app,path,{method='GET',body,headers={}}={}){return new Promise((resolve,reject)=>{
 const socket=new Duplex({read(){},write(_chunk,_encoding,cb){cb();}});socket.remoteAddress='127.0.0.1';
 const req=new IncomingMessage(socket);req.url=path;req.method=method;req.headers={host:'localhost','content-type':'application/json',...headers};const bytes=body===undefined?null:Buffer.from(JSON.stringify(body));if(bytes)req.headers['content-length']=String(bytes.length);
 const res=new ServerResponse(req);const chunks=[];const timeout=setTimeout(()=>reject(new Error(`No response for ${method} ${path}`)),5000);
 res.write=function(chunk){chunks.push(Buffer.from(chunk));return true;};
 res.end=function(chunk){if(chunk)chunks.push(Buffer.from(chunk));clearTimeout(timeout);const payload=Buffer.concat(chunks);let json;try{json=JSON.parse(payload.toString());}catch{}resolve({status:res.statusCode,headers:res.getHeaders(),body:payload,json});return res;};
 app(req,res);if(bytes)req.push(bytes);req.push(null);
 });}
async function setup(){
 const pg=new PGlite();await pg.exec(await readFile('migrations/001_initial.sql','utf8'));
 const s=structuredClone(defaults);s.schedule.paused=true;s.openrouter.fallback='always';s.telegram.automatic=false;
 await pg.query('INSERT INTO settings(value) VALUES($1)',[JSON.stringify(s)]);
 await pg.exec(await readFile('migrations/003_passage_summaries.sql','utf8'));
 await pg.exec(await readFile('migrations/006_telegram_requests.sql','utf8'));
 await pg.exec(await readFile('migrations/007_automatic_telegram_inbox.sql','utf8'));
 let tail=Promise.resolve();
 const query=async(sql,args=[])=>{if(sql.includes('pg_advisory'))return {rows:[],rowCount:1};const r=await pg.query(sql,args);return {...r,rowCount:/^\s*SELECT\b/i.test(sql)||/\bRETURNING\b/i.test(sql)?r.rows.length:r.affectedRows};};
 const db={query,connect:async()=>{let release;const prev=tail;tail=new Promise(r=>release=r);await prev;return {query,release};}};
 const dir=await mkdtemp(tmpdir()+'/daily-word-test-');const engine=new Engine(db,dir,'a'.repeat(64));await engine.init();
 return {pg,db,engine,dir,s,close:async()=>{await pg.close();await rm(dir,{recursive:true,force:true});}};
}
test('local dates, changed timezones, active days and DST fallbacks',()=>{
 assert.deepEqual(localClock(new Date('2026-11-30T05:00:00Z'),'Africa/Kigali'),{date:'2026-11-30',time:'07:00'});
 assert.equal(due('2026-11-30',new Date('2026-11-30T05:00:00Z'),defaults.schedule),true);
 assert.equal(due('2026-11-30',new Date('2026-11-30T04:59:00Z'),defaults.schedule),false);
 assert.equal(due('2026-11-30',new Date('2026-11-30T07:00:00Z'),{...defaults.schedule,days:[2]}),false);
 const schedule={...defaults.schedule,timezone:'America/New_York',time:'01:30'};
 assert.equal(due('2026-11-01',new Date('2026-11-01T05:30:00Z'),schedule),true);
 assert.equal(due('2026-11-01',new Date('2026-11-01T06:30:00Z'),schedule),true);
});
test('lookup aliases, exact custom wording and strict repeat rotation',()=>{
 assert.equal(lookup('Psalm 23:1').reference,'Psalms 23:1');
 assert.throws(()=>lookup('John 3'),/book, chapter/);
 const first=selectVerse([...defaults.scripture.themes],new Set(),null);assert.equal(first.theme,'peace');
 assert.equal(selectVerse([...defaults.scripture.themes],new Set([first.reference]),first.theme).theme,'hope');
 assert.notEqual(selectVerse(['peace'],new Set(),null,new Map([[first.reference,'2026-01-01']])).reference,first.reference);
 assert.throws(()=>selectVerse(['peace'],new Set(collection.map(v=>v.reference)),null),/repeat window/);
});
test('French references resolve offline to exact Louis Segond text, including ranges and shared names',()=>{
 assert.ok(frenchCorpusAvailable);assert.equal(bibleBooks.length,66);
 const jean=lookup('Jean 3:16');assert.equal(jean.language,'fr');assert.equal(jean.translation,'Louis Segond 1910');assert.equal(jean.reference,'Jean 3:16');assert.ok(jean.text.startsWith('Car Dieu a tant aimé le monde'));
 assert.equal(lookup('Psaume 23:1').reference,'Psaumes 23:1');assert.ok(lookup('Psaumes 23:1').text.includes('mon berger'));
 assert.equal(lookup('Esaie40:31').reference,'Ésaïe 40:31');assert.equal(lookup('I Jean 4:8').reference,'1 Jean 4:8');assert.equal(lookup('1Corinthiens13,4').language,'fr');
 assert.equal(lookup('Jean 3:16–17').text,lookup('Jean 3:16').text+' '+lookup('Jean 3:17').text);
 assert.equal(lookup('Daniel 1:1',{language:'fr'}).language,'fr');assert.equal(lookup('Job 1:1',{defaultLanguage:'fr'}).language,'fr');assert.equal(lookup('John 3:16',{language:'fr'}).reference,'Jean 3:16');
 assert.equal(canonicalReference('Jean 3:16'),'John 3:16');assert.equal(canonicalReference('Psaume 23:1'),'Psalms 23:1');assert.equal(lookup('John 3:16').language,'en');
 assert.throws(()=>lookup('Jean 3:999'),/does not exist/);assert.throws(()=>lookup('Unknown 1:1'),/Book not found/);
});
test('daily palettes change by local date, preserve custom colors and keep readable contrast',async()=>{
 const luminance=hex=>{const rgb=hex.slice(1).match(/../g).map(v=>{const s=parseInt(v,16)/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;});return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];};
 const all=new Set();
 const firstDay=Math.floor(Date.parse('2026-12-01T00:00:00Z')/86400000/palettes.length)*palettes.length;
 const dateAt=n=>new Date((firstDay+n)*86400000).toISOString().slice(0,10);
 for(let day=0;day<palettes.length;day++){const date=dateAt(day),a=resolveAppearance(defaults.appearance,date);all.add(a.paletteId);assert.equal(a.paletteDate,date);assert.deepEqual(resolveAppearance(defaults.appearance,date),a);const values=[luminance(a.textColor),luminance(a.panelColor)].sort((a,b)=>a-b);assert.ok((values[1]+.05)/(values[0]+.05)>=4.5);}
 for(let day=0;day<40;day++)assert.notEqual(dailyPalette(dateAt(day),'installation-a').id,dailyPalette(dateAt(day+1),'installation-a').id);
 const order=(offset,seed)=>Array.from({length:palettes.length},(_,n)=>dailyPalette(dateAt(n+offset),seed).id);
 assert.notDeepEqual(order(0,'installation-a'),order(8,'installation-a'));assert.notDeepEqual(order(0,'installation-a'),order(0,'installation-b'));assert.deepEqual(order(0,'installation-a'),order(0,'installation-a'));
 const saved=resolveAppearance({...defaults.appearance,paletteId:'sapphire-gold',paletteDate:dateAt(0)},dateAt(0));assert.equal(saved.paletteId,'sapphire-gold');
 assert.equal(all.size,palettes.length);assert.deepEqual(resolveAppearance({...defaults.appearance,colorMode:'custom'},'2026-12-01'),{...defaults.appearance,colorMode:'custom'});
 const p=lookup('Jean 3:16'),a=resolveAppearance(defaults.appearance,'2026-12-01'),b=resolveAppearance(defaults.appearance,'2026-12-02');
 const bgA=await fallback('botanical',1080,1080,a),bgB=await fallback('botanical',1080,1080,b);assert.notDeepEqual(bgA,bgB);
 for(const appearance of [a,b]){const r=await compose(p,appearance,await fallback('african',1080,1080,appearance));assert.ok(r.image.length<=100000);assert.ok(r.fontSize>=28);assert.ok(artPrompt(p,{...defaults,appearance}).includes(appearance.accentColor));}
});
test('credentials are authenticated ciphertext and tampering fails',()=>{
 const key='b'.repeat(64),secret='not-a-real-provider-key';const sealed=encrypt(secret,key);
 assert.ok(!sealed.includes(secret));assert.equal(decrypt(sealed,key),secret);assert.throws(()=>decrypt(sealed,'c'.repeat(64)));
 assert.equal(verifyPassword('wrong','bad:hash'),false);
});
test('Telegram captions preserve full short passages and bound UTF-16 length',()=>{
 const p={text:'Éternel, garde-moi — “amahoro”.',reference:'Psalm 23:1',translation:'Custom wording'};
 assert.equal(caption(p,'{verse}\n{reference}'),p.text+'\n'+p.reference);
 assert.equal(caption({...p,text:'Keep {reference} literally.'},'{verse}'),'Keep {reference} literally.');
 const long=caption({...p,text:'Peace 🌿 '.repeat(400)},'{verse} {reference}');assert.ok(long.length<=1024);assert.ok(long.includes(p.reference));assert.ok(!/[\uD800-\uDBFF]$/.test(long));
});
test('OpenRouter Images and chat contracts, image payload and error mapping',async()=>{
 const original=globalThis.fetch;const p=lookup('Psalm 23:1');let captured;
 try{globalThis.fetch=async(url,init)=>{captured={url,body:JSON.parse(init.body)};return Response.json({data:[{b64_json:Buffer.from('image').toString('base64')}]});};
 assert.equal((await generateBackground('fake',p,defaults)).toString(),'image');assert.ok(captured.url.endsWith('/images'));assert.equal(captured.body.response_format,'b64_json');assert.ok(captured.body.prompt.includes('Absolutely no text'));
 globalThis.fetch=async()=>Response.json({error:{}},{status:401});await assert.rejects(generateBackground('fake',p,defaults),/rejected the API key/);
 globalThis.fetch=async()=>Response.json({error:{}},{status:429});await assert.rejects(generateBackground('fake',p,defaults),/rate limited/);
 let calls=0;globalThis.fetch=async()=>++calls===1?Response.json({data:{}}):Response.json({data:[{id:'text-only'}]});await assert.rejects(testOpenrouter('fake',defaults.openrouter),/not listed as image capable/);
 globalThis.fetch=async(url,init)=>{captured=JSON.parse(init.body);return Response.json({choices:[{message:{images:[{image_url:{url:'data:image/png;base64,aW1hZ2U='}}]}}]});};
 assert.equal((await generateBackground('fake',p,{...defaults,openrouter:{...defaults.openrouter,api:'chat'}})).toString(),'image');assert.deepEqual(captured.modalities,['image','text']);
 }finally{globalThis.fetch=original;}
});
test('AI English and French summaries contain exactly two short sentences with passage-specific art',async()=>{
 const original=globalThis.fetch;
 const source='J’ai lu un passage où le berger veille sur ses brebis, les conduit vers une eau paisible et les protège dans les moments difficiles. Cela m’encourage à lui faire confiance.';
 const result={language:'fr',sentences:['Dieu nous guide avec douceur et nous offre le repos.','Même dans les difficultés, sa présence nous invite à la confiance.'],artDirection:'Still water, a winding sheltered path, olive leaves and delicate gold flourishes in warm dawn light.'};
 let captured;
 try{
  globalThis.fetch=async(url,init)=>{assert.ok(url.endsWith('/chat/completions'));captured=JSON.parse(init.body);return Response.json({choices:[{message:{content:JSON.stringify(result)},finish_reason:'stop'}]});};
  const summary=await summarizePassage('fake',{source,language:'auto'},defaults.openrouter.summaryModel);
  assert.equal(summary.text,result.sentences.join(' '));assert.equal(summary.language,'fr');assert.notEqual(summary.text,source);
  assert.equal(captured.messages[0].role,'system');assert.ok(captured.messages[0].content.includes('NEW wording'));assert.equal(JSON.parse(captured.messages[1].content).source,source);assert.equal(captured.response_format.type,'json_schema');assert.equal(captured.provider.require_parameters,true);
  assert.equal(captured.model,defaults.openrouter.summaryModel);assert.equal(captured.response_format.json_schema.schema.properties.sentences.minItems,2);assert.equal(captured.response_format.json_schema.schema.properties.sentences.maxItems,2);
  const english=validateSummary({language:'en',sentences:['God’s care offers rest.','His presence gives us hope in difficult seasons.'],artDirection:result.artDirection},source,'en');assert.equal(english.language,'en');
  assert.throws(()=>validateSummary({...result,sentences:['One. Two. Three.','Four.']},source,'auto'),/two short sentences/);
  assert.throws(()=>validateSummary({...result,sentences:['First.','Second.','Third.']},source,'fr'),/two short sentences/);
  assert.throws(()=>validateSummary({...result,sentences:['Only one sentence.']},source,'en'),/two short sentences/);
  assert.throws(()=>validateSummary({...result,sentences:[source]},source,'fr'),/two short sentences|copied/);
  assert.throws(()=>validateSummary({...result,sentences:['Ce texte est inchangé.','Il reste identique.']},'Ce texte est inchangé. Il reste identique.','fr'),/copied/);
  assert.throws(()=>validateSummary(result,source,'en'),/wrong language/);
  assert.throws(()=>validateSummary({...result,sentences:['Très '.repeat(100)+'.','Une autre phrase.']},source,'fr'),/two short sentences/);
  const prompt=artPrompt({text:summary.text,reference:'Psaume 23',translation:'Résumé du passage'},defaults,summary.artDirection);assert.ok(prompt.includes(result.artDirection));assert.ok(prompt.includes('two or three'));assert.ok(prompt.includes('Absolutely no text'));assert.ok(prompt.includes('negative space'));
  globalThis.fetch=async()=>Response.json({choices:[{message:{content:'not JSON'},finish_reason:'stop'}]});await assert.rejects(summarizePassage('fake',{source,language:'fr'},'model'),/unreadable summary/);
  globalThis.fetch=async()=>Response.json({error:{}},{status:400});await assert.rejects(summarizePassage('fake',{source,language:'fr'},'image-only'),/summary model/);
 }finally{globalThis.fetch=original;}
});
test('summary images omit the summary label and keep the reference in both formats',async()=>{
 for(const [translation,height] of [['Passage summary',1080],['Résumé du passage',1920]]){
  const p={text:'Dieu nous conduit avec douceur vers le repos. Sa présence nous donne du courage.',reference:'Psaume 23',translation};
  const a={...defaults.appearance,preset:'botanical',height},background=await fallback('botanical',1080,height);
  assert.equal(cardReference(p),'Psaume 23');
  const summary=await compose(p,a,background),referenceOnly=await compose({...p,translation:''},a,background);
  assert.deepEqual(summary.image,referenceOnly.image);assert.ok(summary.image.length<=100000);
  const scripture={...p,translation:'World English Bible'};assert.equal(cardReference(scripture),'Psaume 23\nWorld English Bible');
  assert.notDeepEqual(summary.image,(await compose(scripture,a,background)).image);
 }
});
test('compact text panels stay centered and leave most of the artwork visible',async()=>{
 const p={text:'Le berger conduit ses brebis vers des eaux tranquilles et veille sur elles même dans la vallée sombre, assurant leur repos et leur sécurité. Cette lecture rappelle que la confiance en Dieu n’élimine pas les épreuves, mais sa présence apporte courage et paix au cœur des difficultés.',reference:'Psaume 23',translation:'Résumé du passage'};
 for(const height of [1080,1920]){
  const a={...defaults.appearance,height,placement:'middle'},r=await compose(p,a,await fallback('african',1080,height)),panel=r.layout.panel;
  assert.ok(panel.width<=1080*.8);assert.ok(panel.height<=height*.5);assert.ok(panel.width*panel.height<=1080*height*.4);
  assert.ok(Math.abs(panel.x+panel.width/2-540)<=1);assert.ok(Math.abs(panel.y+panel.height/2-height/2)<=1);
  for(const part of [r.layout.verse,r.layout.reference]){assert.ok(part.x>panel.x);assert.ok(part.y>panel.y);assert.ok(part.x+part.width<panel.x+panel.width);assert.ok(part.y+part.height<panel.y+panel.height);}
  assert.ok(r.fontSize>=a.minFontSize);assert.ok(r.image.length<=100000);
 }
 const x=await setup();try{const prior=structuredClone(x.s);delete prior.appearance.panelSize;await x.db.query('UPDATE settings SET value=$1',[JSON.stringify(prior)]);await x.db.query("INSERT INTO secrets(name,encrypted) VALUES('openrouter','keep-this-ciphertext')");await x.pg.exec(await readFile('migrations/004_compact_text_panel.sql','utf8'));const current=(await x.db.query('SELECT value FROM settings')).rows[0].value;assert.deepEqual(current,{...prior,appearance:{...prior.appearance,panelSize:'compact'}});assert.equal((await x.db.query('SELECT encrypted FROM secrets')).rows[0].encrypted,'keep-this-ciphertext');}finally{await x.close();}
});
test('summary queue shares the worker, stays private, survives duplicates, and creates cards only after review',async()=>{
 const x=await setup(),original=globalThis.fetch;
 try{
  const {setSecret}=await import('../build/db.js');await setSecret(x.db,'openrouter','fake-summary-key',x.engine.key);
  const input={source:'I read about a shepherd who leads his sheep to quiet water and protects them through dark valleys. This reminds me to trust God during difficult days.',reference:'Psalm 23',language:'en',requestKey:'77777777-7777-4777-8777-777777777777'};
  const before=(await x.db.query('SELECT count(*) FROM daily_cards')).rows[0].count;
  const draft=await x.engine.insertSummary(input,x.s);assert.equal((await x.engine.insertSummary(input,x.s)).id,draft.id);
  const job=await x.engine.next();assert.equal(job.action,'summarize');assert.deepEqual(await x.engine.next(),{id:null});
  globalThis.fetch=async()=>Response.json({choices:[{message:{content:JSON.stringify({language:'en',sentences:['God’s steady care brings rest and courage.','We can trust his guidance through uncertain days.'],artDirection:'Quiet water and a protected winding path with olive branches and soft gold accents.'})},finish_reason:'stop'}]});
  assert.equal((await x.engine.summarize(job)).ok,true);const summary=await x.engine.card(draft.id);assert.equal(summary.status,'review');assert.equal(summary.translation,'Passage summary');assert.equal(summary.visibility,'private');assert.equal(summary.published,false);assert.equal(summary.delivery_status,'none');assert.equal(summary.image_bytes,null);
  assert.deepEqual(await x.engine.next(),{id:null});assert.equal((await x.db.query('SELECT count(*) FROM daily_cards')).rows[0].count,before);
  const image=await x.engine.insert(x.db,summary,x.s,'manual',null,null,null,summary.art_direction);assert.equal((await x.engine.card(image.id)).art_direction,summary.art_direction);
  const generate=await x.engine.next();await x.engine.background(generate);await x.engine.render(generate);await x.engine.deliver(generate);const ready=await x.engine.card(image.id);assert.equal(ready.text,summary.text);assert.equal(ready.translation,'Passage summary');assert.equal(ready.status,'ready');assert.ok(ready.image_bytes<=100000);
  const retry=await x.engine.insertSummary({...input,requestKey:'88888888-8888-4888-8888-888888888888'},x.s);globalThis.fetch=async()=>Response.json({error:{}},{status:429});const failed=await x.engine.summarize(await x.engine.next());assert.equal(failed.ok,false);assert.equal((await x.engine.card(retry.id)).status,'failed');assert.deepEqual(await x.engine.next(),{id:null});
 }finally{globalThis.fetch=original;await x.close();}
});
test('Sharp preserves layouts, accents and the 100,000-byte invariant',async()=>{
 for(const preset of ['african','botanical','paper'])for(const height of [1080,1920]){
 const a={...defaults.appearance,preset,height};const p={text:'Yahweh is my shepherd: I shall lack nothing.\nÉternel — “amahoro”, lumière & espérance.',reference:'Psalms 23:1',translation:'Custom wording'};
 const result=await compose(p,a,await fallback(preset,a.width,height));assert.ok(result.image.length<=100000);assert.ok(result.fontSize>=28);const meta=await sharp(result.image).metadata();assert.equal(meta.width,1080);assert.equal(meta.height,height);assert.equal(meta.format,'jpeg');
 }
 await assert.rejects(compose({...lookup('Psalm 23:1'),text:'Long exact text. '.repeat(1000)},defaults.appearance,await fallback('paper',1080,1080)),/does not fit/);
 const noise=await sharp(randomBytes(720*720*3),{raw:{width:720,height:720,channels:3}}).png().toBuffer();assert.ok((await compress(noise)).length<=100000);
});
test('ornamental finishes preserve wording and fit both formats below 100 KB',async()=>{
 const p={text:'Uwiteka ni we mwungeri wanjye.\nÉternel — “amahoro”, lumière & espérance.',reference:'Psalms 23:1',translation:'Custom wording'},original=structuredClone(p),outputs=new Set();
 for(const decoration of ['sunburst','leaves','classic','none'])for(const height of [1080,1920]){const a={...defaults.appearance,decoration,height,referencePlacement:height===1920?'above':'below',align:decoration==='leaves'?'left':'center'};const r=await compose(p,a,await fallback('paper',1080,height));assert.ok(r.image.length<=100000);assert.ok(r.fontSize>=a.minFontSize);outputs.add(r.image.toString('base64'));}
 assert.equal(outputs.size,8);assert.deepEqual(p,original);
});
test('finish migration preserves existing settings, credentials and saved cards',async()=>{
 const x=await setup();try{const original=structuredClone(x.s);delete original.appearance.decoration;delete original.appearance.accentColor;await x.db.query('UPDATE settings SET value=$1',[JSON.stringify(original)]);await x.db.query("INSERT INTO secrets(name,encrypted) VALUES('openrouter','existing-ciphertext')");const card=await x.engine.insert(x.db,lookup('Psalm 23:1'),original,'manual');
 const sql=await readFile('migrations/002_card_finishes.sql','utf8');await x.pg.exec(sql);await x.pg.exec(sql);const current=(await x.db.query('SELECT value FROM settings')).rows[0].value;
 assert.deepEqual(current,{...original,appearance:{...original.appearance,decoration:'auto',accentColor:'#d9bd83'}});assert.equal((await x.db.query('SELECT encrypted FROM secrets')).rows[0].encrypted,'existing-ciphertext');assert.deepEqual((await x.engine.card(card.id)).appearance,card.appearance);
 }finally{await x.close();}
});
test('daily reservations survive duplicate ticks, restart, overrides and downtime',async()=>{
 const x=await setup();try{
 const s={...x.s,schedule:defaults.schedule};await x.db.query('UPDATE settings SET value=$1',[JSON.stringify(s)]);
 await x.db.query("INSERT INTO overrides(local_date,passage) VALUES('2026-11-30',$1)",[JSON.stringify(lookup('Psalm 23:1'))]);
 await x.engine.enqueueDaily(new Date('2026-11-30T05:00:00Z'));await x.engine.enqueueDaily(new Date('2026-11-30T05:01:00Z'));
 assert.equal((await x.db.query('SELECT count(*)::int AS n FROM daily_cards')).rows[0].n,1);
 assert.equal((await x.db.query('SELECT reference FROM cards')).rows[0].reference,'Psalms 23:1');
 await x.engine.init();await x.engine.enqueueDaily(new Date('2026-12-02T05:10:00Z'));
 assert.equal((await x.db.query('SELECT count(*)::int AS n FROM daily_cards')).rows[0].n,3);
 const rows=(await x.db.query('SELECT reference FROM cards')).rows;assert.equal(new Set(rows.map(r=>r.reference)).size,3);
 }finally{await x.close();}
});
test('French daily cards rotate stable date palettes and keep repeat history across translations',async()=>{
 const x=await setup();try{
  const s={...x.s,scripture:{...x.s.scripture,themes:['peace']},schedule:defaults.schedule};
  await x.db.query('UPDATE settings SET value=$1',[JSON.stringify(s)]);
  const previous=await x.engine.insert(x.db,lookup('Psalm 23:1'),x.s,'daily','2026-11-29',null,'peace');await x.db.query("INSERT INTO daily_cards(local_date,card_id) VALUES('2026-11-29',$1)",[previous.id]);
  await x.engine.enqueueDaily(new Date('2026-11-30T05:00:00Z'));await x.engine.enqueueDaily(new Date('2026-11-30T05:01:00Z'));
  const daily=(await x.db.query("SELECT c.* FROM cards c JOIN daily_cards d ON d.card_id=c.id WHERE d.local_date='2026-11-30'")).rows[0];assert.equal(daily.translation,'Louis Segond 1910');assert.notEqual(canonicalReference(daily.reference),'Psalms 23:1');assert.equal(daily.text,lookup(daily.reference,{language:'fr'}).text);assert.deepEqual(daily.appearance,resolveAppearance(s.appearance,'2026-11-30'));
  s.scripture.source='web';s.scripture.translation='World English Bible';
  await x.db.query('UPDATE settings SET value=$1',[JSON.stringify(s)]);
  await x.engine.init();await x.engine.enqueueDaily(new Date('2026-12-01T05:00:00Z'));
  const next=(await x.db.query("SELECT c.* FROM cards c JOIN daily_cards d ON d.card_id=c.id WHERE d.local_date='2026-12-01'")).rows[0];assert.equal(next.translation,'World English Bible');assert.equal(next.text,lookup(next.reference,{language:'en'}).text);assert.notEqual(next.appearance.paletteId,daily.appearance.paletteId);assert.equal(next.appearance.paletteDate,'2026-12-01');assert.equal((await x.engine.card(daily.id)).appearance.paletteId,daily.appearance.paletteId);
  const settingsBefore=structuredClone(s);delete settingsBefore.appearance.colorMode;await x.db.query('UPDATE settings SET value=$1',[JSON.stringify(settingsBefore)]);await x.pg.exec(await readFile('migrations/005_daily_card_colors.sql','utf8'));assert.deepEqual((await x.db.query('SELECT value FROM settings')).rows[0].value,{...settingsBefore,appearance:{...settingsBefore.appearance,colorMode:'daily'}});
 }finally{await x.close();}
});
test('one worker, idempotent manual requests, private previews and saved-image Telegram retries',async()=>{
 const x=await setup();const original=globalThis.fetch;try{
 const p=lookup('Psalm 23:1'),requestKey='11111111-1111-4111-8111-111111111111';
 const card=await x.engine.insert(x.db,p,x.s,'manual',null,requestKey);assert.equal((await x.engine.insert(x.db,p,x.s,'manual',null,requestKey)).id,card.id);
 const job=await x.engine.next();assert.ok(job.id);assert.equal((await x.engine.next()).id,null);
 assert.equal((await x.engine.background(job)).ok,true);assert.equal((await x.engine.render(job)).ok,true);await x.engine.deliver(job);
 assert.equal((await x.engine.card(card.id)).status,'ready');assert.ok((await readFile(x.engine.path(card.id))).length<=100000);
 assert.equal((await x.db.query('SELECT count(*)::int AS n FROM daily_cards')).rows[0].n,0);
 await x.db.query("UPDATE cards SET delivery_status='queued' WHERE id=$1",[card.id]);
 const delivery=await x.engine.next();assert.equal(delivery.action,'deliver');await x.engine.deliver(delivery);assert.equal((await x.engine.card(card.id)).delivery_status,'failed');assert.equal((await x.engine.card(card.id)).status,'ready');
 const {setSecret}=await import('../build/db.js');await setSecret(x.db,'telegram','fake',x.engine.key);x.s.telegram.chatId='123';await x.db.query('UPDATE settings SET value=$1',[JSON.stringify(x.s)]);
 await x.db.query("UPDATE cards SET delivery_status='queued' WHERE id=$1",[card.id]);globalThis.fetch=async(url,init)=>{assert.ok(url.endsWith('/sendPhoto'));assert.ok(init.body.get('photo').size<=100000);return Response.json({ok:true,result:{message_id:42}});};
 await x.engine.deliver(await x.engine.next());assert.equal((await x.engine.card(card.id)).delivery_status,'sent');
 const preview=await x.engine.insert(x.db,p,{...x.s,gallery:{visibility:'public',publication:'automatic'}},'preview');const pj=await x.engine.next();await x.engine.background(pj);await x.engine.render(pj);await x.engine.deliver(pj);const pc=await x.engine.card(preview.id);assert.equal(pc.visibility,'private');assert.equal(pc.published,false);assert.equal(pc.delivery_status,'none');
 }finally{globalThis.fetch=original;await x.close();}
});

function telegramHarness(){
 const calls=[];let updates=[],photoStatus=200,updateStatus=200,hold=null,summary=null;
 const fetch=async(url,init)=>{
  const method=url.slice(url.lastIndexOf('/')+1);calls.push({method,body:init.body});
  if(method==='getMe')return Response.json({ok:true,result:{id:900,is_bot:true,username:'test_bot'}});
  if(method==='getUpdates'){
   if(hold)await hold;
   if(updateStatus!==200)return Response.json({ok:false,error_code:updateStatus},{status:updateStatus});
   const input=JSON.parse(init.body);return Response.json({ok:true,result:updates.filter(x=>x.update_id>=input.offset)});
  }
  if(method==='sendMessage')return Response.json({ok:true,result:{message_id:1001}});
  if(method==='sendPhoto')return Response.json(photoStatus===200?{ok:true,result:{message_id:1002}}:{ok:false,error_code:photoStatus},{status:photoStatus});
  if(method==='completions'&&summary)return Response.json({choices:[{message:{content:JSON.stringify(summary)},finish_reason:'stop'}]});
  throw Error('Unexpected provider request in Telegram test');
 };
 return {calls,fetch,setUpdates:value=>updates=value,setPhotoStatus:value=>photoStatus=value,setUpdateStatus:value=>updateStatus=value,setHold:value=>hold=value,setSummary:value=>summary=value};
}
const telegramUpdate=(update_id,text,user=123,chatType='private')=>({update_id,message:{message_id:update_id+10,from:{id:user,is_bot:false},chat:{id:user,type:chatType},text}});
async function configureTelegram(x,chatId='123',incomingUserId=''){
 x.s.telegram={...x.s.telegram,chatId,incomingUserId,automatic:false};await x.db.query('UPDATE settings SET value=$1',[JSON.stringify(x.s)]);await setSecret(x.db,'telegram','900:fake',x.engine.key);
 await setSecret(x.db,'openrouter','fake',x.engine.key);
 return new TelegramReceiver(x.db,x.engine,x.engine.key);
}
test('Telegram parses English/French references, forced languages, ranges and two-sentence passage requests',()=>{
 assert.equal(parseTelegramText('Jean 3:16','en').language,'fr');assert.equal(parseTelegramText('John 3:16','fr').language,'en');
 assert.equal(parseTelegramText('/fr Daniel 1:1','en').language,'fr');assert.equal(parseTelegramText('/en Psaume 23:1','fr').language,'en');assert.equal(parseTelegramText('/verset Ésaïe 40:31','en').kind,'summary');
 const summary=parseTelegramText('/resume Jean 15:1–17','en');assert.equal(summary.kind,'summary');assert.equal(summary.language,'fr');assert.equal(summary.reference,'Jean 15:1–17');assert.ok(summary.source.length>200);
 const chapter=parseTelegramText('Jean 3','en');assert.equal(chapter.reference,'Jean 3');assert.equal(chapter.source,lookup('Jean 3:1–36').text);
 const across=parseTelegramText('John 3:35–4:2','fr');assert.equal(across.source,[lookup('John 3:35–36').text,lookup('John 4:1–2').text].join(' '));assert.equal(across.language,'en');
 assert.equal(parseTelegramText('Psaumes 23–24','en').source,[lookup('Psaume 23:1–6').text,lookup('Psaume 24:1–10').text].join(' '));
 assert.equal(parseTelegramText('John 11:35','en').source,lookup('John 11:35').text);
 assert.throws(()=>parseTelegramText('John 4:1–3:35','fr'),/does not exist/);assert.throws(()=>parseTelegramText('Psalms 1–150','en'),/shorter range/);
 const notes='Je lis que Dieu prend soin de nous avec patience et nous conduit vers le repos dans les moments difficiles.';assert.equal(parseTelegramText(notes,'en').source,notes);
 const titled=parseTelegramText('Psaume 23:1\n'+notes,'en');assert.equal(titled.reference,'Psaumes 23:1');assert.equal(titled.language,'fr');assert.equal(titled.source,notes);
 assert.equal(parseTelegramText('/start','en').kind,'help');assert.throws(()=>parseTelegramText('Jean 3:999','en'),/does not exist/);assert.throws(()=>parseTelegramText('/delete all','en'),/Unknown command/);assert.throws(()=>parseTelegramText('hello','en'),/20 characters/);
});
test('Telegram accepts only the allowed private user, stays private and survives duplicate updates and restarts',async()=>{
 const x=await setup(),h=telegramHarness(),original=globalThis.fetch;try{
 const receiver=await configureTelegram(x);globalThis.fetch=h.fetch;
 h.setUpdates([telegramUpdate(1,'Jean 3:16',999),telegramUpdate(2,'John 3:16',123,'group'),telegramUpdate(3,'Jean 3:16')]);
 assert.equal((await receiver.poll()).queued,1);assert.equal((await receiver.poll()).queued,0);
 const saved=(await x.db.query('SELECT * FROM cards')).rows;assert.equal(saved.length,1);assert.equal(saved[0].reference,'Jean 3:16');assert.equal(saved[0].kind,'summary');assert.equal(saved[0].source_text,lookup('Jean 3:16').text);assert.equal(saved[0].summary_language,'fr');assert.equal(saved[0].visibility,'private');assert.equal(saved[0].published,false);
 assert.equal((await x.db.query('SELECT count(*)::int AS n FROM daily_cards')).rows[0].n,0);assert.equal((await x.db.query('SELECT next_offset FROM telegram_receiver')).rows[0].next_offset,4);
 const keyBefore=(await x.db.query('SELECT encrypted FROM secrets')).rows[0].encrypted;await x.engine.init();const nextReceiver=new TelegramReceiver(x.db,x.engine,x.engine.key);assert.equal((await nextReceiver.poll()).queued,0);assert.equal((await x.db.query('SELECT encrypted FROM secrets')).rows[0].encrypted,keyBefore);
 assert.equal(h.calls.filter(c=>c.method==='sendMessage').length,1);assert.equal(h.calls.filter(c=>c.method==='getMe').length,1);assert.deepEqual((await x.db.query('SELECT value FROM settings')).rows[0].value.schedule,x.s.schedule);
 }finally{globalThis.fetch=original;await x.close();}
});
test('Telegram-origin cards are private even when Gallery defaults automatically publish new cards',async()=>{
 const x=await setup(),h=telegramHarness(),original=globalThis.fetch;try{
 x.s.gallery={visibility:'public',publication:'automatic'};const receiver=await configureTelegram(x);globalThis.fetch=h.fetch;h.setUpdates([telegramUpdate(1,'John 3:16')]);await receiver.poll();const c=(await x.db.query('SELECT * FROM cards')).rows[0];assert.equal(c.visibility,'private');assert.equal(c.published,false);assert.equal(c.generation_config.gallery.visibility,'private');
 }finally{globalThis.fetch=original;await x.close();}
});
async function summarizeReference(engine,h,language='en'){
 const sentences=language==='fr'?['Dieu accueille le monde avec amour.','La foi invite chacun à recevoir la vie.']:['The shepherd leads his flock with care.','His presence gives them rest.'];
 h.setSummary({language,sentences,artDirection:'A sunlit path through a quiet garden.'});
 const job=await engine.next();assert.equal(job.action,'summarize');assert.equal((await engine.summarize(job)).ok,true);
 assert.equal((await engine.card(job.id)).text,sentences.join(' '));
 return engine.next();
}
test('Telegram renders below 100 KB and replies to the originating private chat instead of the daily destination',async()=>{
 const x=await setup(),h=telegramHarness(),original=globalThis.fetch;try{
 const receiver=await configureTelegram(x,'-100456','123');globalThis.fetch=h.fetch;h.setUpdates([telegramUpdate(1,'Jean 3:16–4:10')]);await receiver.poll();
 const job=await summarizeReference(x.engine,h,'fr');
 const payload=JSON.parse(h.calls.find(c=>c.method==='completions').body);
 assert.deepEqual(JSON.parse(payload.messages[1].content),{outputLanguage:'fr',source:[lookup('Jean 3:16–36').text,lookup('Jean 4:1–10').text].join(' ')});
 assert.equal(job.action,'generate');assert.equal((await x.engine.background(job)).ok,true);assert.equal((await x.engine.render(job)).ok,true);const ready=await x.engine.card(job.id);assert.equal(ready.delivery_status,'queued');assert.ok(ready.image_bytes<=100000);
 assert.equal((await x.engine.deliver(job)).ok,true);const photo=h.calls.find(c=>c.method==='sendPhoto').body;assert.equal(photo.get('chat_id'),'123');assert.equal(JSON.parse(photo.get('reply_parameters')).message_id,11);assert.ok(photo.get('photo').size<=100000);assert.ok(photo.get('caption').includes('Jean 3:16–4:10'));
 assert.equal((await x.engine.card(job.id)).delivery_status,'sent');assert.equal((await x.db.query('SELECT count(*)::int AS n FROM daily_cards')).rows[0].n,0);
 }finally{globalThis.fetch=original;await x.close();}
});
test('French Telegram reading notes are summarized once then automatically queued for a card',async()=>{
 const x=await setup(),h=telegramHarness(),original=globalThis.fetch;try{
 const receiver=await configureTelegram(x);await setSecret(x.db,'openrouter','fake',x.engine.key);globalThis.fetch=h.fetch;
 h.setUpdates([telegramUpdate(1,'J’ai lu que le berger conduit ses brebis vers des eaux paisibles, les protège dans les difficultés et les invite à trouver du repos auprès de lui.')]);
 h.setSummary({language:'fr',sentences:['Dieu nous guide avec douceur vers le repos.','Sa présence nous donne du courage dans les difficultés.'],artDirection:'Still water, a sheltered path and warm dawn light.'});
 await receiver.poll();const summaryJob=await x.engine.next();assert.equal(summaryJob.action,'summarize');assert.equal((await x.engine.summarize(summaryJob)).ok,true);
 const summarized=await x.engine.card(summaryJob.id);assert.equal(summarized.kind,'manual');assert.equal(summarized.status,'queued');assert.equal(summarized.translation,'Résumé du passage');assert.equal(summarized.reference,'Réflexion de lecture');assert.equal(summarized.source_text,null);
 const imageJob=await x.engine.next();assert.equal(imageJob.id,summaryJob.id);assert.equal(imageJob.action,'generate');assert.equal((await x.engine.background(imageJob)).ok,true);assert.equal((await x.engine.render(imageJob)).ok,true);assert.equal((await x.engine.deliver(imageJob)).ok,true);assert.equal(h.calls.filter(c=>c.method==='completions').length,1);assert.equal((await receiver.poll()).queued,0);
 }finally{globalThis.fetch=original;await x.close();}
});
test('Telegram delivery retry uses the saved image without a new generation and checks ownership',async()=>{
 const x=await setup(),h=telegramHarness(),original=globalThis.fetch;try{
 const receiver=await configureTelegram(x);globalThis.fetch=h.fetch;h.setUpdates([telegramUpdate(1,'Psalm 23:1')]);await receiver.poll();const job=await summarizeReference(x.engine,h);await x.engine.background(job);await x.engine.render(job);h.setPhotoStatus(403);assert.equal((await x.engine.deliver(job)).ok,false);const before=await readFile(x.engine.path(job.id));
 h.setUpdates([telegramUpdate(2,'/retry '+job.id,999),telegramUpdate(3,'/retry '+job.id)]);h.setPhotoStatus(200);await receiver.poll();const delivery=await x.engine.next();assert.equal(delivery.id,job.id);assert.equal(delivery.action,'deliver');assert.equal((await x.engine.deliver(delivery)).ok,true);assert.deepEqual(await readFile(x.engine.path(job.id)),before);assert.equal(h.calls.filter(c=>c.method==='sendPhoto').length,2);assert.equal((await x.db.query('SELECT count(*)::int AS n FROM cards')).rows[0].n,1);
 await x.db.query("UPDATE cards SET delivery_status='uncertain' WHERE id=$1",[job.id]);h.setUpdates([telegramUpdate(4,'/retry '+job.id)]);await receiver.poll();assert.equal((await x.engine.card(job.id)).delivery_status,'uncertain');h.setUpdates([telegramUpdate(5,'/retry '+job.id+' confirm')]);await receiver.poll();assert.equal((await x.engine.card(job.id)).delivery_status,'queued');
 }finally{globalThis.fetch=original;await x.close();}
});
test('Telegram reports invalid references without generating and receiver conflicts do not stop the app queue',async()=>{
 const x=await setup(),h=telegramHarness(),original=globalThis.fetch;try{
 const receiver=await configureTelegram(x);globalThis.fetch=h.fetch;h.setUpdates([telegramUpdate(1,'Jean 3:999')]);assert.equal((await receiver.poll()).queued,0);assert.equal((await x.db.query('SELECT count(*)::int AS n FROM cards')).rows[0].n,0);assert.ok(JSON.parse(h.calls.find(c=>c.method==='sendMessage').body).text.includes('does not exist'));
 h.setUpdateStatus(409);const conflict=await receiver.poll();assert.equal(conflict.ok,false);assert.ok(conflict.error.includes('Another Telegram receiver'));const error=(await x.db.query('SELECT error,lease FROM telegram_receiver')).rows[0];assert.equal(error.lease,null);assert.ok(error.error.includes('webhook'));await x.engine.insert(x.db,lookup('Psalm 23:1'),x.s,'manual');assert.equal((await x.engine.next()).action,'generate');
 }finally{globalThis.fetch=original;await x.close();}
});
test('automatic Telegram inbox waits for credentials and a private owner, and concurrent polls share a durable lease',async()=>{
 const x=await setup(),h=telegramHarness(),original=globalThis.fetch;try{
 globalThis.fetch=h.fetch;let receiver=new TelegramReceiver(x.db,x.engine,x.engine.key);assert.equal((await receiver.poll()).enabled,false);assert.equal(h.calls.length,0);
 receiver=await configureTelegram(x,'-100456');assert.equal((await receiver.poll()).enabled,false);
 receiver=await configureTelegram(x);await setSecret(x.db,'telegram','',x.engine.key);assert.equal((await receiver.poll()).enabled,false);assert.equal(h.calls.length,0);
 receiver=await configureTelegram(x);let unblock;h.setHold(new Promise(r=>unblock=r));const active=receiver.poll();while(!h.calls.some(c=>c.method==='getUpdates'))await new Promise(r=>setTimeout(r,2));assert.equal((await receiver.poll()).busy,true);unblock();await active;assert.equal((await x.db.query('SELECT lease FROM telegram_receiver')).rows[0].lease,null);
 }finally{globalThis.fetch=original;await x.close();}
});
test('Telegram requests and replies survive interrupted generation without being silently regenerated',async()=>{
 const x=await setup(),h=telegramHarness(),original=globalThis.fetch;try{
 const receiver=await configureTelegram(x);globalThis.fetch=h.fetch;h.setUpdates([telegramUpdate(1,'John 3:16')]);await receiver.poll();const job=await x.engine.next();await x.engine.init();assert.equal((await x.engine.card(job.id)).status,'failed');assert.equal((await x.engine.next()).id,null);const reply=(await x.db.query('SELECT reply_status,reply_text FROM telegram_requests')).rows[0];assert.equal(reply.reply_status,'pending');assert.ok(reply.reply_text.includes('interrupted'));await receiver.poll();assert.equal((await x.db.query('SELECT reply_status FROM telegram_requests')).rows[0].reply_status,'sent');
 }finally{globalThis.fetch=original;await x.close();}
});
test('Telegram photo delivery with a lost response is uncertain and keeps the saved image',async()=>{
 const x=await setup(),h=telegramHarness(),original=globalThis.fetch;try{
 const receiver=await configureTelegram(x);globalThis.fetch=h.fetch;h.setUpdates([telegramUpdate(1,'Psalm 23:1')]);await receiver.poll();const job=await summarizeReference(x.engine,h);await x.engine.background(job);await x.engine.render(job);
 globalThis.fetch=async(url,init)=>url.endsWith('/sendPhoto')?new Response('lost acknowledgement',{status:200}):h.fetch(url,init);
 assert.equal((await x.engine.deliver(job)).ok,false);assert.equal((await x.engine.card(job.id)).delivery_status,'uncertain');assert.ok((await readFile(x.engine.path(job.id))).length<=100000);
 }finally{globalThis.fetch=original;await x.close();}
});
test('Telegram receiver migration preserves existing credentials and Telegram delivery settings',async()=>{
 const pg=new PGlite();try{
 await pg.exec(await readFile('migrations/001_initial.sql','utf8'));const old=structuredClone(defaults);delete old.telegram.incomingUserId;old.telegram.chatId='-100123';old.telegram.automatic=false;await pg.query('INSERT INTO settings(value) VALUES($1)',[JSON.stringify(old)]);await pg.query("INSERT INTO secrets(name,encrypted) VALUES('telegram','existing-encrypted-token')");
 await pg.exec(await readFile('migrations/006_telegram_requests.sql','utf8'));const after=(await pg.query('SELECT value FROM settings')).rows[0].value;assert.deepEqual(after,{...old,telegram:{...old.telegram,incomingEnabled:false,incomingUserId:''}});await pg.exec(await readFile('migrations/007_automatic_telegram_inbox.sql','utf8'));assert.deepEqual((await pg.query('SELECT value FROM settings')).rows[0].value,{...old,telegram:{...old.telegram,incomingUserId:''}});assert.equal((await pg.query('SELECT encrypted FROM secrets')).rows[0].encrypted,'existing-encrypted-token');
 }finally{await pg.close();}
});

test('HTTP authentication, CSRF, masked secrets, private images and publication controls',async()=>{
 const x=await setup();try{const password='test-password';const cfg={origin:'https://cards.example.test',key:x.engine.key,token:'t'.repeat(64),passwordHash:`salt:${scryptSync(password,'salt',64).toString('hex')}`,db:'unused',images:x.dir,port:3000};const app=createApp(cfg,x.db,x.engine);
 assert.equal((await request(app,'/api/settings')).status,401);assert.equal((await request(app,'/internal/telegram/poll',{method:'POST',body:{}})).status,401);
 assert.equal((await request(app,'/api/login',{method:'POST',body:{password}})).status,403);
 const login=await request(app,'/api/login',{method:'POST',body:{password},headers:{'x-app-request':'1',origin:cfg.origin}});assert.equal(login.status,200);
 const setCookie=Array.isArray(login.headers['set-cookie'])?login.headers['set-cookie'][0]:login.headers['set-cookie'];const cookie=setCookie.split(';')[0];assert.ok(setCookie.includes('HttpOnly'));assert.ok(setCookie.includes('Secure'));
 const headers={cookie,'x-app-request':'1',origin:cfg.origin};
 const frLookup=await request(app,'/api/lookup?reference=Jean%203%3A16',{headers});assert.equal(frLookup.status,200);assert.equal(frLookup.json.language,'fr');assert.equal(frLookup.json.translation,'Louis Segond 1910');
 const frCard=await request(app,'/api/cards',{method:'POST',headers,body:{mode:'lookup',passage:{...frLookup.json,text:'Do not trust this client text.'},confirmed:true,requestKey:'dddddddd-dddd-4ddd-8ddd-dddddddddddd'}});assert.equal(frCard.status,202);const savedFrench=await x.engine.card(frCard.json.id);assert.equal(savedFrench.text,frLookup.json.text);assert.equal(savedFrench.translation,'Louis Segond 1910');await x.db.query("UPDATE cards SET status='failed' WHERE id=$1",[savedFrench.id]);
 const retriedFrench=await request(app,`/api/cards/${savedFrench.id}/retry`,{method:'POST',headers,body:{appearance:{...x.s.appearance,colorMode:'daily',panelColor:'#123456'}}});assert.equal(retriedFrench.status,200);const retryCard=await x.engine.card(savedFrench.id);assert.deepEqual(retryCard.appearance,retryCard.generation_config.appearance);assert.equal(retryCard.appearance.paletteDate,savedFrench.appearance.paletteDate);assert.equal(retryCard.appearance.panelColor,savedFrench.appearance.panelColor);await x.db.query("UPDATE cards SET status='failed' WHERE id=$1",[savedFrench.id]);
 assert.equal((await request(app,'/api/credentials/openrouter',{method:'PUT',body:{value:'secret-provider-value'},headers:{...headers,origin:'https://attacker.test'}})).status,403);
 assert.equal((await request(app,'/api/credentials/openrouter',{method:'PUT',body:{value:'secret-provider-value'},headers})).status,200);
 const settings=await request(app,'/api/settings',{headers});assert.equal(settings.status,200);assert.equal(settings.json.credentials.openrouter,true);assert.ok(!settings.body.includes('secret-provider-value'));
 assert.ok(!(await x.db.query('SELECT encrypted FROM secrets')).rows[0].encrypted.includes('secret-provider-value'));
 const summaryInput={source:'Nous avons lu un passage qui parle du repos, de la confiance et de la présence de Dieu dans les moments difficiles.',reference:'Psaume 23',language:'fr',requestKey:'99999999-9999-4999-8999-999999999999'};
 assert.equal((await request(app,'/api/summaries',{method:'POST',body:summaryInput,headers:{'x-app-request':'1'}})).status,401);
 const queuedSummary=await request(app,'/api/summaries',{method:'POST',body:summaryInput,headers});assert.equal(queuedSummary.status,202);
 const summaryId=queuedSummary.json.id;const draftResponse=await request(app,`/api/cards/${summaryId}`,{headers});assert.ok(!draftResponse.body.includes(summaryInput.source));assert.ok(!('source_text' in draftResponse.json));
 assert.equal((await request(app,`/api/summaries/${summaryId}`)).status,401);const restored=await request(app,`/api/summaries/${summaryId}`,{headers});assert.equal(restored.status,200);assert.equal(restored.json.source,summaryInput.source);assert.ok(!('generation_config' in restored.json.card));assert.ok(!('art_direction' in restored.json.card));
 assert.equal((await request(app,'/api/cards',{method:'POST',headers,body:{mode:'summary',summaryId,passage:{text:'Injected wording.',reference:'Invented',translation:'Fake'},confirmed:true,requestKey:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}})).status,409);
 await x.db.query("UPDATE cards SET status='review',text='Dieu nous offre le repos. Sa présence nous guide. Il renouvelle notre confiance.' WHERE id=$1",[summaryId]);
 assert.equal((await request(app,`/api/cards/${summaryId}`,{headers})).json.requires_resummary,true);
 const oldFormat=await request(app,'/api/preview',{method:'POST',headers,body:{summaryId}});assert.equal(oldFormat.status,409);assert.equal(oldFormat.json.code,'SUMMARY_FORMAT');
 await x.db.query("UPDATE cards SET status='review',text='Dieu nous invite au repos et à la confiance. Sa présence guide nos pas.',translation='Résumé du passage',art_direction='Quiet water and gold leaf flourishes.' WHERE id=$1",[summaryId]);
 assert.equal((await request(app,`/api/cards/${summaryId}`,{headers})).json.requires_resummary,false);
 const approved=await request(app,'/api/cards',{method:'POST',headers,body:{mode:'summary',summaryId,passage:{text:'Injected wording.',reference:'Invented',translation:'Fake'},confirmed:true,requestKey:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}});assert.equal(approved.status,202);const approvedCard=await x.engine.card(approved.json.id);assert.equal(approvedCard.text,'Dieu nous invite au repos et à la confiance. Sa présence guide nos pas.');assert.equal(approvedCard.translation,'Résumé du passage');assert.equal(approvedCard.art_direction,'Quiet water and gold leaf flourishes.');
 await x.db.query("UPDATE cards SET status='failed' WHERE id=$1",[approved.json.id]);
 assert.equal((await request(app,'/internal/next',{method:'POST',body:{}})).status,401);
 const p=lookup('Psalm 23:1');
 const legacy=await request(app,'/api/cards',{method:'POST',headers,body:{mode:'custom',passage:p,confirmed:true,requestKey:'22222222-2222-4222-8222-222222222222'}});assert.equal(legacy.status,409);assert.ok(legacy.json.error.includes('Summarize a passage'));
 const created=await request(app,'/api/cards',{method:'POST',headers,body:{mode:'lookup',passage:p,confirmed:true,requestKey:'22222222-2222-4222-8222-222222222222'}});assert.equal(created.status,202);const id=created.json.id;assert.equal((await x.engine.card(id)).text,p.text);
 const job=await x.engine.next();await x.engine.background(job);await x.engine.render(job);await x.engine.deliver(job);
 assert.equal((await request(app,`/media/${id}.jpg`)).status,404);assert.equal((await request(app,`/api/public/cards/${id}`)).status,404);
 const privateImage=await request(app,`/media/${id}.jpg`,{headers});assert.equal(privateImage.status,200);assert.ok(privateImage.body.length<=100000);
 assert.equal((await request(app,`/api/cards/${id}/visibility`,{method:'POST',headers,body:{visibility:'public'}})).status,200);
 assert.equal((await request(app,`/media/${id}.jpg`)).status,200);assert.equal((await request(app,`/api/public/cards/${id}`)).json.text,p.text);
 const preview=await x.engine.insert(x.db,lookup('Psalm 23:1'),x.s,'preview');await x.db.query("UPDATE cards SET status='ready' WHERE id=$1",[preview.id]);
 assert.equal((await request(app,`/api/cards/${preview.id}/visibility`,{method:'POST',headers,body:{visibility:'public'}})).status,400);assert.equal((await request(app,`/api/cards/${preview.id}/telegram`,{method:'POST',headers,body:{}})).status,400);
 await request(app,`/api/cards/${id}/visibility`,{method:'POST',headers,body:{visibility:'private'}});assert.equal((await request(app,`/media/${id}.jpg`)).status,404);
 }finally{await x.close();}
});
