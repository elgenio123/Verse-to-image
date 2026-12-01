import {useEffect,useRef,useState} from 'react';
import {api,post,put} from './api';
import {CardView} from './CardView';
import {PalettePreview} from './PalettePreview';
import type {Appearance,Card,Passage,Settings,SettingsResult,Palette} from './types';

export function Create({onToday}:{onToday:()=>void}){
 const [settings,setSettings]=useState<Settings|null>(null);
 const [appearance,setAppearance]=useState<Appearance|null>(null);
 const [mode,setMode]=useState<'lookup'|'summary'>('lookup');
 const [reference,setReference]=useState('Psalm 23:1');
 const [lookupLanguage,setLookupLanguage]=useState<'auto'|'en'|'fr'>('auto');
 const [palette,setPalette]=useState<Palette>();
 const [source,setSource]=useState('');
 const [language,setLanguage]=useState<'auto'|'en'|'fr'>('auto');
 const [passage,setPassage]=useState<Passage|null>(null);
 const [summary,setSummary]=useState<Card|null>(null);
 const [intent,setIntent]=useState<'now'|'date'>('now');
 const [date,setDate]=useState('');
 const [result,setResult]=useState<Card|null>(null);
 const [preview,setPreview]=useState<Card|null>(null);
 const [operation,setOperation]=useState('');
 const [error,setError]=useState('');
 const [message,setMessage]=useState('');
 const requestKey=useRef(crypto.randomUUID()),summaryKey=useRef(crypto.randomUUID());
 const editVersion=useRef(0);
 const summarizing=!!summary&&!['review','failed'].includes(summary.status);
 const working=!!operation||summarizing;

 useEffect(()=>{api<SettingsResult>('/settings').then(r=>{setSettings(r.settings);setAppearance(r.settings.appearance);setPalette(r.todayPalette);if(editVersion.current===0&&r.settings.scripture.source==='lsg1910')setLookupLanguage('fr');}).catch(e=>setError(e.message));},[]);
 useEffect(()=>{
  let id:string|null=null;try{id=sessionStorage.getItem('daily-word-summary-draft');}catch{}
  if(!id)return;
  let cancelled=false;const version=editVersion.current;
  api<{card:Card;source:string}>(`/summaries/${id}`).then(({card,source})=>{
   if(cancelled||editVersion.current!==version)return;
   setMode('summary');setSource(source);setReference(card.reference);setLanguage(card.summary_language||'auto');receiveSummary(card);setMessage('Your previous summary draft has been restored.');
  }).catch(e=>{if(!cancelled&&editVersion.current===version){if(e.status===404)rememberDraft(null);else setError(e.message);}});
  return()=>{cancelled=true;};
 },[]);
 useEffect(()=>{
  if(!summary||!summarizing)return;
  let cancelled=false;
  const timer=setInterval(()=>{api<Card>(`/cards/${summary.id}`).then(card=>{
   if(cancelled)return;
   receiveSummary(card);
  }).catch(e=>{if(!cancelled)setError(e.message);});},2500);
  return()=>{cancelled=true;clearInterval(timer);};
 },[summary?.id,summarizing]);

 function receiveSummary(card:Card){setSummary(card);if(card.status==='review'&&card.requires_resummary){setPassage(null);setError('This saved draft uses the previous format. Click Summarize again to create two short AI-written sentences.');}else if(card.status==='review'){setPassage({text:card.text,reference:card.reference,translation:card.translation});requestKey.current=crypto.randomUUID();setError('');}}
 function rememberDraft(id:string|null){try{if(id)sessionStorage.setItem('daily-word-summary-draft',id);else sessionStorage.removeItem('daily-word-summary-draft');}catch{}}
 function changeAppearance(value:Appearance){setAppearance(value);setResult(null);setPreview(null);requestKey.current=crypto.randomUUID();}
 function changed(){editVersion.current++;rememberDraft(null);setPassage(null);setSummary(null);setPreview(null);setResult(null);setMessage('');setError('');requestKey.current=crypto.randomUUID();summaryKey.current=crypto.randomUUID();}
 function selectMode(next:'lookup'|'summary'){setMode(next);setReference(next==='lookup'?(settings?.scripture.source==='lsg1910'?'Psaume 23:1':'Psalm 23:1'):'');changed();}
 async function review(){
  setError('');setOperation('review');
  try{
   if(mode==='summary'){
    if(source.trim().length<20)throw new Error('Paste a passage or your reading notes in English or French (at least 20 characters).');
    const queued=summary?.status==='failed'
     ?await post<{id:string}>(`/cards/${summary.id}/retry`)
     :await post<{id:string}>('/summaries',{source,reference,language,requestKey:summaryKey.current});
    rememberDraft(queued.id);setPassage(null);setPreview(null);setResult(null);receiveSummary(await api<Card>(`/cards/${queued.id}`));
    summaryKey.current=crypto.randomUUID();
   }else{
    setPassage(await api<Passage>(`/lookup?reference=${encodeURIComponent(reference)}&language=${lookupLanguage}`));
    requestKey.current=crypto.randomUUID();
   }
  }catch(e){setError((e as Error).message);}finally{setOperation('');}
 }
 async function queue(previewOnly=false){
  if(!passage||!appearance)return;
  setError('');setOperation(previewOnly?'preview':intent==='date'?'override':'generate');
  try{
   if(intent==='date'&&!previewOnly){await put(`/overrides/${date}`,{reference:passage.reference,language:passage.language,confirmed:true});setMessage(`Confirmed for ${date}. Automatic selection resumes afterward.`);return;}
   const summaryId=mode==='summary'?summary?.id:undefined;
   const queued=await post<{id:string}>(previewOnly?'/preview':'/cards',previewOnly
    ?{passage,appearance,summaryId}
    :{mode,passage,appearance,summaryId,requestKey:requestKey.current,confirmed:true});
   const card=await api<Card>(`/cards/${queued.id}`);
   if(previewOnly)setPreview(card);else setResult(card);
  }catch(e){setError((e as Error).message);}finally{setOperation('');}
 }
 const reason=summarizing?'Your passage is being summarized. The result will appear automatically for review.':operation?'Please wait for the current request to finish.':summary?.requires_resummary?'Click “Summarize again” to update this saved draft to two short sentences.':!passage
  ?mode==='summary'?'Paste your passage or notes, then click “Summarize passage”. Review the short summary to unlock card creation.':`Click “Look up & review” above to unlock ${intent==='date'?'Confirm dated verse':'Preview layout and Generate my card'}. Editing the verse requires another review.`
  :!appearance?'Card settings have not loaded. Refresh the page and try again.':intent==='date'&&!date?'Choose a scheduled date to unlock Confirm dated verse.':'';

 return <>
  <div className="page-intro"><div><p className="eyebrow">YOUR WORDS, YOUR MOMENT</p><h1>Create a little encouragement.</h1><p className="muted">A verse, a whole passage, or the meaning you carried away.</p></div></div>
  <div className="create-layout"><div className="form-panel">
   <div className="segment" aria-label="Card purpose">
    <button disabled={working} className={intent==='now'?'selected':''} onClick={()=>setIntent('now')}>Create now</button>
    <button disabled={working} className={intent==='date'?'selected':''} onClick={()=>{setIntent('date');selectMode('lookup');}}>Set a verse for a date</button>
   </div>
   {intent==='date'&&<label>Scheduled date<input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label>}
   {intent==='now'&&<div className="text-tabs">
    <button disabled={working} className={mode==='lookup'?'selected':''} onClick={()=>selectMode('lookup')}>Look up scripture</button>
    <button disabled={working} className={mode==='summary'?'selected':''} onClick={()=>selectMode('summary')}>Summarize a passage</button>
   </div>}
   <label>{mode==='summary'?'Passage reference or title (optional)':'Verse reference · English or French'}<input disabled={working} maxLength={180} value={reference} placeholder={mode==='summary'?'John 15:1–17 / Jean 15:1–17':'Jean 3:16 / Psaume 23:1 / John 3:16'} onChange={e=>{setReference(e.target.value);changed();}}/></label>
   {mode==='lookup'&&<><label>Verse language<select disabled={working} value={lookupLanguage} onChange={e=>{setLookupLanguage(e.target.value as typeof lookupLanguage);changed();}}><option value="auto">Automatic · from the reference</option><option value="fr">Français · Louis Segond 1910</option><option value="en">English · World English Bible</option></select></label><p className="small muted">French names such as Jean, Psaumes and Ésaïe resolve in French automatically. Choose the language for names shared by both languages, such as Job or Daniel.</p></>}
   {mode==='summary'&&<>
    <label>Your passage or reading notes<textarea disabled={working} rows={9} maxLength={30000} value={source} onChange={e=>{setSource(e.target.value);changed();}} placeholder="Paste a whole passage or describe what you read, in English or French. / Collez un passage entier ou vos notes de lecture en français ou en anglais."/></label>
    <label>Summary language<select disabled={working} value={language} onChange={e=>{setLanguage(e.target.value as typeof language);changed();}}><option value="auto">Same as my passage · English or French</option><option value="en">English</option><option value="fr">Français</option></select></label>
    <p className="small muted">An AI model paraphrases the meaning into exactly two short sentences, up to 400 characters. Review it before generating. Summarization uses your saved OpenRouter key; text usage is billed separately from artwork.</p>
   </>}
   <button className="button secondary" disabled={working} aria-busy={operation==='review'||summarizing} onClick={()=>void review()}>{operation==='review'?'Preparing…':summarizing?'Summarizing passage…':mode==='lookup'?'Look up & review':summary?.status==='failed'?'Retry summary':summary?.status==='review'?'Summarize again':'Summarize passage'}</button>
   {summarizing&&<div className="notice" role="status"><strong>{summary.status==='summarizing'?'Finding the heart of your passage…':'Your passage is in the queue.'}</strong><p>The summary will appear here automatically. One task runs at a time; it may wait up to a minute before starting.</p></div>}
   {summary?.status==='failed'&&<p className="error" role="alert">{summary.error} Use Retry summary to try again.</p>}
   {passage&&<section className="verse-review"><p className="eyebrow">{mode==='summary'?'REVIEW YOUR SUMMARY · TWO SENTENCES':'REVIEW BEFORE YOU CREATE'}</p><blockquote>{passage.text}</blockquote><p>{passage.reference} · {passage.translation}</p>{mode==='summary'&&<p className="small muted">AI paraphrase of your reading, not a direct Bible quotation. Generating the card confirms this summary.</p>}</section>}
   {intent==='now'&&appearance&&<>
    <label>Card colors<select disabled={working} value={appearance.colorMode||'daily'} onChange={e=>changeAppearance({...appearance,colorMode:e.target.value as Appearance['colorMode']})}><option value="daily">Random daily color combinations</option><option value="custom">My custom colors from Settings</option></select></label>
    {appearance.colorMode!=='custom'&&<PalettePreview palette={palette}/>}
    <label>Art direction<select disabled={working} value={appearance.preset} onChange={e=>changeAppearance({...appearance,preset:e.target.value as Appearance['preset']})}><option value="african">African landscapes</option><option value="botanical">Botanical illustration</option><option value="paper">Minimal paper</option></select></label>
    <label>Card finish<select disabled={working} value={appearance.decoration||'auto'} onChange={e=>changeAppearance({...appearance,decoration:e.target.value as Appearance['decoration']})}><option value="auto">Match the artwork</option><option value="sunburst">Sunburst & woven corners</option><option value="leaves">Botanical flourishes</option><option value="classic">Classic fine linework</option><option value="none">Simple · no ornaments</option></select></label>
    <label>Format<select disabled={working} value={`${appearance.width}x${appearance.height}`} onChange={e=>{const [width,height]=e.target.value.split('x').map(Number);changeAppearance({...appearance,width,height});}}><option value="1080x1080">Square · 1080 × 1080</option><option value="1080x1920">WhatsApp Status · 1080 × 1920</option>{!['1080x1080','1080x1920'].includes(`${appearance.width}x${appearance.height}`)&&<option value={`${appearance.width}x${appearance.height}`}>Settings format · {appearance.width} × {appearance.height}</option>}</select></label>
    <label>Text panel size<select disabled={working} value={appearance.panelSize||'compact'} onChange={e=>changeAppearance({...appearance,panelSize:e.target.value as Appearance['panelSize']})}><option value="compact">Compact · more artwork visible</option><option value="roomy">Roomy · for longer passages</option></select></label>
    <label>Text placement<select disabled={working} value={appearance.placement} onChange={e=>changeAppearance({...appearance,placement:e.target.value as Appearance['placement']})}><option value="top">Top</option><option value="middle">Middle</option><option value="bottom">Bottom</option></select></label>
    <p className="small muted">All finished images are compressed to 100 KB or less. Your one-off card preserves the daily schedule.</p>
   </>}
   <p id="create-next-step" className={reason?'notice':'small muted'} role="status">{reason||(mode==='summary'?'Summary ready. Preview the layout or generate your card.':intent==='date'?'Verse reviewed and date selected. You can confirm this dated verse.':'Verse reviewed. Preview layout and Generate my card are ready.')}</p>
   {error&&<p className="error" role="alert">{error}</p>}{message&&<p className="notice" role="status">{message}</p>}
   <div className="action-row">
    {intent==='now'&&<button className="button secondary" disabled={!passage||!appearance||working} title={reason||undefined} aria-describedby="create-next-step" aria-busy={operation==='preview'} onClick={()=>void queue(true)}>{operation==='preview'?'Queueing preview…':'Preview layout'}</button>}
    <button className="button" disabled={!passage||!appearance||working||(intent==='date'&&!date)} title={reason||undefined} aria-describedby="create-next-step" aria-busy={operation==='generate'||operation==='override'} onClick={()=>void queue()}>{operation==='generate'||operation==='override'?'Queueing…':intent==='date'?'Confirm dated verse':'Generate my card'}</button>
   </div>
   {intent==='now'&&<p className="small muted">{settings?.openrouter.fallback==='always'?'Local backgrounds are enabled. Passage summaries still use the text model.':'Artwork uses your saved OpenRouter account. Layout previews use local artwork.'}</p>}
  </div><section aria-label="Card preview">
   {result?<CardView key={result.id} card={result} onToday={onToday} appearance={appearance||undefined}/>:preview?<CardView key={preview.id} card={preview}/>:<div className="preview-placeholder"><img src="/landscape.svg" alt="Rolling hills, a quiet place for your words"/><div><p className="eyebrow">ROOM FOR YOUR WORDS</p><h2>A small canvas.<br/>An enduring word.</h2><p>{mode==='summary'?'Summarize your reading to begin.':'Review your verse to begin.'}</p></div></div>}
  </section></div>
 </>;
}
