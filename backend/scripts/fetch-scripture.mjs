// Public-domain WEB text. Only run during image builds/setup, never on a request path.
import {writeFile,mkdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const url='https://raw.githubusercontent.com/thiagobodruk/bible/master/json/en_web.json';
// Reuse a previously installed corpus, including one recovered from a running
// application image. UI/compositor rebuilds must not depend on a new download.
if(!process.argv.includes('--refresh')){
 try{const existing=JSON.parse(await readFile('assets/web.json','utf8'));const provenance=JSON.parse(await readFile('assets/web.provenance.json','utf8'));const books=Object.values(existing);if(provenance.url===url&&books.length===66&&books.every(chapters=>Array.isArray(chapters)&&chapters.every(verses=>Array.isArray(verses)&&verses.every(v=>typeof v==='string')))&&existing.Psalms?.[22]?.[0]?.includes('shepherd')){console.log('Using the installed local World English Bible corpus.');process.exit(0);}}catch{}
}
const r=await fetch(url,{signal:AbortSignal.timeout(90000)});if(!r.ok)throw new Error(`Scripture download failed (${r.status})`);
const bytes=Buffer.from(await r.arrayBuffer());const books=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
if(!Array.isArray(books)||books.length<66||!books.every(b=>Array.isArray(b.chapters)))throw new Error('Unexpected WEB corpus format');
const names=['Genesis','Exodus','Leviticus','Numbers','Deuteronomy','Joshua','Judges','Ruth','1 Samuel','2 Samuel','1 Kings','2 Kings','1 Chronicles','2 Chronicles','Ezra','Nehemiah','Esther','Job','Psalms','Proverbs','Ecclesiastes','Song of Solomon','Isaiah','Jeremiah','Lamentations','Ezekiel','Daniel','Hosea','Joel','Amos','Obadiah','Jonah','Micah','Nahum','Habakkuk','Zephaniah','Haggai','Zechariah','Malachi','Matthew','Mark','Luke','John','Acts','Romans','1 Corinthians','2 Corinthians','Galatians','Ephesians','Philippians','Colossians','1 Thessalonians','2 Thessalonians','1 Timothy','2 Timothy','Titus','Philemon','Hebrews','James','1 Peter','2 Peter','1 John','2 John','3 John','Jude','Revelation'];
const corpus=Object.fromEntries(books.slice(0,66).map((b,i)=>[names[i],b.chapters]));
if(!corpus.Psalms[22][0].includes('shepherd'))throw new Error('WEB validation failed');
await mkdir('assets',{recursive:true});await writeFile('assets/web.json',JSON.stringify(corpus));await writeFile('assets/web.provenance.json',JSON.stringify({url,downloadedAt:new Date().toISOString(),sha256:createHash('sha256').update(bytes).digest('hex'),license:'Public domain; World English Bible is a trademark. Source text is not modified.'},null,2));
console.log('Installed local World English Bible (66 books).');
