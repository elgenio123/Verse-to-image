import { readFileSync,existsSync } from 'node:fs';
import { AppError } from './errors.js';
import {summarySourceLimit,type Passage} from './model.js';
export type Curated = Passage & {theme:string};
type Language='en'|'fr';
type Book={id:string;en:string;fr:string;enAliases:string[];frAliases:string[]};
export const bibleBooks=JSON.parse(readFileSync('assets/books.json','utf8')) as Book[];
const readCorpus=(name:string):Record<string,string[][]>|null=>existsSync(`assets/${name}.json`)?JSON.parse(readFileSync(`assets/${name}.json`,'utf8')):null;
const corpus=readCorpus('web'),frenchCorpus=readCorpus('lsg1910');
export const corpusAvailable=!!corpus,frenchCorpusAvailable=!!frenchCorpus;
export const collection:Curated[]=(JSON.parse(readFileSync('assets/curated.json','utf8')) as Curated[]).map(v=>{
 const m=v.reference.match(/^(.+) (\d+):(\d+)$/);const text=m&&corpus?.[m[1]]?.[Number(m[2])-1]?.[Number(m[3])-1];return text?{...v,text}:v;
});
const normalize=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/^iii\s+/,'3 ').replace(/^ii\s+/,'2 ').replace(/^i\s+/,'1 ').replace(/œ/g,'oe').replace(/[^a-z0-9]/g,'');
const enNames=new Map<string,Book>(),frNames=new Map<string,Book>();
for(const b of bibleBooks){for(const name of [b.en,...b.enAliases])enNames.set(normalize(name),b);for(const name of [b.fr,...b.frAliases])frNames.set(normalize(name),b);}
function resolveBook(name:string){
 const key=normalize(name),en=enNames.get(key),fr=frNames.get(key),book=en||fr;
 if(!book)throw new AppError('REFERENCE','Book not found. Use an English or French name, e.g. John / Jean, Psalms / Psaumes, Isaiah / Ésaïe.');
 const detected:Language|null=fr&&!en?'fr':en&&!fr?'en':null;
 return {book,detected};
}
function parseReference(reference:string){
 const m=reference.trim().match(/^(.+?)\s*(\d+)\s*[:,]\s*(\d+)(?:\s*[-–—]\s*(\d+))?$/u);
 if(!m)throw new AppError('REFERENCE','Use a book, chapter and verse: John 3:16–17 / Jean 3:16–17 / Psaume 23:1.');
 const {book,detected}=resolveBook(m[1]);
 const chapter=Number(m[2]),start=Number(m[3]),end=Number(m[4]||m[3]);
 if(chapter<1||start<1||end<start||end-start>100)throw new AppError('REFERENCE','Use a real chapter and a range of up to 101 verses in one chapter.');
 return {book,chapter,start,end,detected};
}
export function canonicalReference(reference:string){try{const p=parseReference(reference);return `${p.book.en} ${p.chapter}:${p.start}${p.end!==p.start?`–${p.end}`:''}`;}catch{return reference.trim();}}
export function lookup(reference:string,options:{language?:'auto'|Language;defaultLanguage?:Language}={}):Passage{
 const p=parseReference(reference),language:Language=options.language&&options.language!=='auto'?options.language:(p.detected||options.defaultLanguage||'en');
 const data=language==='fr'?frenchCorpus:corpus;
 if(data){
  const chapter=data[p.book.en]?.[p.chapter-1],verses=chapter?.slice(p.start-1,p.end);
  if(!chapter||!chapter[p.end-1]||!verses||verses.length!==p.end-p.start+1||verses.some(v=>!v))throw new AppError('REFERENCE','That chapter or verse does not exist in this translation. / Ce chapitre ou ce verset n’existe pas dans cette traduction.');
  return {text:verses.join(' '),reference:`${p.book[language]} ${p.chapter}:${p.start}${p.end!==p.start?`–${p.end}`:''}`,translation:language==='fr'?'Louis Segond 1910':'World English Bible',language};
 }
 if(language==='fr')throw new AppError('SCRIPTURE_NOT_INSTALLED','French scripture is not installed. Run npm run scripture:fetch in backend, then rebuild the API image.');
 const found=collection.find(v=>v.reference===canonicalReference(reference));if(found)return {...found,language:'en'};
 throw new AppError('REFERENCE','Only curated verses are installed. Run npm run scripture:fetch in backend to install the full English and French Bibles.');
}
// A summary can cover whole chapters or cross a chapter boundary in the same book.
export function lookupSummaryReference(reference:string,language:'auto'|Language,defaultLanguage:Language):Passage|null{
 const line=reference.trim();
 const candidate=line.match(/^([1-3]?\s*[\p{L}\p{M} ’'.-]{1,80}?)\s*(\d[\d\s:,;–—-]*)$/u);
 if(!candidate)return null;
 const [,name,coordinates]=candidate;
 // A prose line ending in a number is also valid input for reading notes.
 if(/^\d+$/.test(coordinates)&&!enNames.has(normalize(name))&&!frNames.has(normalize(name)))return null;
 const {book,detected}=resolveBook(name);
 const range=coordinates.match(/^(\d+)(?:\s*[:,]\s*(\d+))?(?:\s*[-–—]\s*(\d+)(?:\s*[:,]\s*(\d+))?)?$/);
 if(!range)throw new AppError('REFERENCE','Send one continuous range, e.g. John 3:16–4:10. / Envoyez un passage continu, par exemple Jean 3:16–4:10.');
 const [,chapter,verse,rangeEnd,endVerse]=range;
 const lang=language==='auto'?(detected||defaultLanguage):language;
 const data=lang==='fr'?frenchCorpus:corpus;
 if(!data)return lookup(reference,{language:lang});
 const chapters=data[book.en];
 const first=Number(chapter);
 const last=rangeEnd&&(!verse||endVerse)?Number(rangeEnd):first;
 const start=verse?Number(verse):1;
 let end=chapters?.[last-1]?.length;
 if(endVerse)end=Number(endVerse);
 else if(verse)end=Number(rangeEnd||verse);
 if(!chapters?.[first-1]?.[start-1]||!end||!chapters[last-1]?.[end-1]||last<first||(last===first&&end<start))
  throw new AppError('REFERENCE','That passage does not exist in this order in the translation. / Ce passage n’existe pas dans cet ordre dans la traduction.');
 const parts:string[]=[];
 for(let n=first;n<=last;n++){
  const verses=chapters[n-1].slice(n===first?start-1:0,n===last?end:undefined);
  if(!verses.length||verses.some(v=>!v))throw new AppError('REFERENCE','This passage has missing scripture text. / Le texte de ce passage est incomplet.');
  parts.push(verses.join(' '));
 }
 const text=parts.join(' ');
 if(text.length>summarySourceLimit)throw new AppError('REFERENCE','This passage exceeds the 30,000-character summary limit. Send a shorter range. / Ce passage dépasse la limite de 30 000 caractères. Envoyez une portion plus courte.');
 const from=verse?`${first}:${start}`:String(first);
 const to=endVerse?`${last}:${end}`:rangeEnd?String(Number(rangeEnd)):'';
 return {text,reference:`${book[lang]} ${from}${to?'–'+to:''}`,translation:lang==='fr'?'Louis Segond 1910':'World English Bible',language:lang};
}
export function selectVerse(enabled:string[],recent:Set<string>,lastTheme:string|null,history:Map<string,string>=new Map()){
 const order=[...enabled.slice(enabled.indexOf(lastTheme||'')+1),...enabled.slice(0,enabled.indexOf(lastTheme||'')+1)];
 for(const theme of order){const verse=collection.filter(v=>v.theme===theme&&!recent.has(v.reference)).sort((a,b)=>(history.get(a.reference)||'').localeCompare(history.get(b.reference)||''))[0];if(verse)return verse;}
 throw new AppError('REPEAT_WINDOW','Every verse in the selected themes is inside the repeat window. Add themes or shorten the window in Settings.');
}
