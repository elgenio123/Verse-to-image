// Build/setup only. Both public-domain translations are served offline at runtime.
import {writeFile,mkdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
const books=JSON.parse(await readFile('assets/books.json','utf8'));
const webUrl='https://raw.githubusercontent.com/thiagobodruk/bible/master/json/en_web.json';
const frenchUrl='https://ebible.org/Scriptures/fraLSG_vpl.zip';
const refresh=process.argv.includes('--refresh');
async function installed(name,url,check){
 if(refresh)return false;
 try{const data=JSON.parse(await readFile(`assets/${name}.json`,'utf8')),provenance=JSON.parse(await readFile(`assets/${name}.provenance.json`,'utf8'));return provenance.url===url&&Object.keys(data).length===66&&Object.values(data).every(ch=>Array.isArray(ch)&&ch.every(v=>Array.isArray(v)&&v.length&&v.every(t=>typeof t==='string')))&&check(data);}catch{return false;}
}
async function download(url){const r=await fetch(url,{signal:AbortSignal.timeout(90000)});if(!r.ok)throw new Error(`Scripture download failed (${r.status})`);const bytes=Buffer.from(await r.arrayBuffer());if(bytes.length>30000000)throw new Error('Unexpected scripture archive size');return bytes;}
async function save(name,data,url,bytes,license){await mkdir('assets',{recursive:true});await writeFile(`assets/${name}.json`,JSON.stringify(data));await writeFile(`assets/${name}.provenance.json`,JSON.stringify({url,downloadedAt:new Date().toISOString(),sha256:createHash('sha256').update(bytes).digest('hex'),license},null,2));}
function zipText(zip,name){
 let end=-1;for(let i=zip.length-22;i>=Math.max(0,zip.length-65558);i--)if(zip.readUInt32LE(i)===0x06054b50){end=i;break;}
 if(end<0)throw new Error('Invalid scripture ZIP');let pos=zip.readUInt32LE(end+16);
 for(let i=0;i<zip.readUInt16LE(end+10);i++){
  if(zip.readUInt32LE(pos)!==0x02014b50)throw new Error('Invalid ZIP directory');
  const method=zip.readUInt16LE(pos+10),size=zip.readUInt32LE(pos+20),n=zip.readUInt16LE(pos+28),extra=zip.readUInt16LE(pos+30),comment=zip.readUInt16LE(pos+32),local=zip.readUInt32LE(pos+42),entry=zip.subarray(pos+46,pos+46+n).toString('utf8');
  if(entry===name){const start=local+30+zip.readUInt16LE(local+26)+zip.readUInt16LE(local+28),bytes=zip.subarray(start,start+size);if(method!==0&&method!==8)throw new Error('Unsupported scripture compression');return (method===8?inflateRawSync(bytes,{maxOutputLength:20000000}):bytes).toString('utf8').replace(/^\uFEFF/,'');}
  pos+=46+n+extra+comment;
 }
 throw new Error('Scripture text not found in archive');
}
if(await installed('web',webUrl,data=>data.Psalms?.[22]?.[0]?.includes('shepherd'))){console.log('Using installed World English Bible.');}
else{
 const bytes=await download(webUrl),source=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
 if(!Array.isArray(source)||source.length!==66||!source.every(b=>Array.isArray(b.chapters)))throw new Error('Unexpected WEB corpus format');
 const data=Object.fromEntries(books.map((b,i)=>[b.en,source[i].chapters]));if(!data.Psalms[22][0].includes('shepherd'))throw new Error('WEB validation failed');
 await save('web',data,webUrl,bytes,'Public domain; World English Bible is a trademark. Source text is not modified.');console.log('Installed World English Bible (66 books).');
}
if(await installed('lsg1910',frenchUrl,data=>data.John?.[2]?.[15]?.includes('Dieu a tant aimé'))){console.log('Using installed Louis Segond 1910.');}
else{
 const flag=process.argv.indexOf('--french-zip'),bytes=flag>=0?await readFile(process.argv[flag+1]):await download(frenchUrl);
 const text=zipText(bytes,'fraLSG_vpl.txt'),names=new Map(books.map(b=>[b.vpl||b.id,b.en])),data=Object.fromEntries(books.map(b=>[b.en,[]]));
 for(const line of text.split(/\r?\n/)){const match=line.match(/^(\S+)\s+(\d+):(\d+)\s+(.+)$/u);if(!match||!names.has(match[1]))continue;const name=names.get(match[1]),chapter=Number(match[2])-1,verse=Number(match[3])-1;if(chapter<0||verse<0)continue;data[name][chapter]??=[];data[name][chapter][verse]=match[4];}
 if(!data.John[2][15].includes('Dieu a tant aimé')||books.some(b=>!data[b.en].length))throw new Error('French scripture validation failed');
 // An absent verse remains absent; it must never be invented or shifted.
 for(const chapters of Object.values(data))for(const verses of chapters)for(let i=0;i<verses.length;i++)verses[i]??='';
 await save('lsg1910',data,frenchUrl,bytes,'Louis Segond 1910; public domain. https://ebible.org/Scriptures/details.php?id=fraLSG. Verse text is not modified.');console.log('Installed Louis Segond 1910 (66 books).');
}
