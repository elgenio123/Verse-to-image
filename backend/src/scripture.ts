import { readFileSync,existsSync } from 'node:fs';
import { AppError } from './errors.js';
import type { Passage } from './model.js';
export type Curated = Passage & {theme:string};
const corpus:Record<string,string[][]>|null=existsSync('assets/web.json')?JSON.parse(readFileSync('assets/web.json','utf8')):null;
export const collection:Curated[]=(JSON.parse(readFileSync('assets/curated.json','utf8')) as Curated[]).map(v=>{
 const m=v.reference.match(/^(.+) (\d+):(\d+)$/);const text=m&&corpus?.[m[1]]?.[Number(m[2])-1]?.[Number(m[3])-1];return text?{...v,text}:v;
});
export const corpusAvailable=!!corpus;
export function lookup(reference:string):Passage{
 const m=reference.trim().match(/^(.+?)\s+(\d+):(\d+)(?:\s*[-–]\s*(\d+))?$/);if(!m)throw new AppError('REFERENCE','Use a book, chapter and verse, e.g. Psalm 23:1 or John 3:16–17.');
 const requested=m[1].toLowerCase().replace(/^psalm$/,'psalms');const names=corpus?Object.keys(corpus):[];const name=names.find(n=>n.toLowerCase()===requested);
 const ch=Number(m[2]),start=Number(m[3]),end=Number(m[4]||m[3]);if(end<start||end-start>100)throw new AppError('REFERENCE','Use a range of up to 101 verses in one chapter.');
 if(name&&corpus){const verses=corpus[name][ch-1];if(!verses||start<1||!verses[end-1])throw new AppError('REFERENCE','That chapter or verse does not exist.');return {text:verses.slice(start-1,end).join(' '),reference:`${name} ${ch}:${start}${end!==start?`–${end}`:''}`,translation:'World English Bible'};}
 const found=collection.find(v=>v.reference.toLowerCase().replace(/^psalm /,'psalms ')===`${requested} ${ch}:${start}`&&start===end);if(found)return {...found};
 throw new AppError('REFERENCE',corpus?'Book not found. Use its full English name.':'Only the bundled curated verses are installed. Build the production image to install all 66 WEB books, or paste exact wording.');
}
export function selectVerse(enabled:string[],recent:Set<string>,lastTheme:string|null,history:Map<string,string>=new Map()){
 const order=[...enabled.slice(enabled.indexOf(lastTheme||'')+1),...enabled.slice(0,enabled.indexOf(lastTheme||'')+1)];
 for(const theme of order){const verse=collection.filter(v=>v.theme===theme&&!recent.has(v.reference)).sort((a,b)=>(history.get(a.reference)||'').localeCompare(history.get(b.reference)||''))[0];if(verse)return verse;}
 throw new AppError('REPEAT_WINDOW','Every verse in the selected themes is inside the repeat window. Add themes or shorten the window in Settings.');
}
