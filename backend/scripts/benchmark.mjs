// Measure the composer itself, separately from Docker/n8n/Postgres.
import {resourceUsage} from 'node:process';
import {writeFile,mkdir} from 'node:fs/promises';
import {defaults} from '../build/model.js';
import {compose,fallback} from '../build/compose.js';
import {lookup} from '../build/scripture.js';
const results=[];
await mkdir('.runtime',{recursive:true});
for(const preset of ['african','botanical','paper'])for(const height of [1080,1920]){
 const a={...defaults.appearance,preset,height};const start=performance.now();const {image,fontSize}=await compose(lookup('Isaiah 40:31'),a,await fallback(preset,1080,height));await writeFile(`.runtime/${preset}-${height}.jpg`,image);
 results.push({preset,width:1080,height,bytes:image.length,fontSize,durationMs:Math.round(performance.now()-start)});
}
console.log(JSON.stringify({node:process.version,platform:process.platform,architecture:process.arch,scope:'Single Node.js + Sharp process, six sequential local compositions; excludes API HTTP server, Postgres, n8n, proxy, and Docker',peakRssMiB:Math.round(resourceUsage().maxRSS/1024*10)/10,finalRssMiB:Math.round(process.memoryUsage().rss/1048576*10)/10,cards:results},null,2));
