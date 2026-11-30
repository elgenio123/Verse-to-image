import { readFileSync } from 'node:fs';
import { AppError } from './errors.js';
// Read the bundled TrueType cmap so missing glyphs never silently become boxes.
function coverage(file:string){const b=readFileSync(file);let cmap=0;for(let i=0;i<b.readUInt16BE(4);i++){const offset=12+i*16;if(b.toString('ascii',offset,offset+4)==='cmap')cmap=b.readUInt32BE(offset+8);}if(!cmap)throw new Error('Bundled font has no cmap');const tables:number[]=[];for(let i=0;i<b.readUInt16BE(cmap+2);i++)tables.push(cmap+b.readUInt32BE(cmap+4+i*8+4));
 return (cp:number)=>tables.some(t=>{const format=b.readUInt16BE(t);if(format===12){const n=b.readUInt32BE(t+12);for(let i=0;i<n;i++){const o=t+16+i*12;if(cp>=b.readUInt32BE(o)&&cp<=b.readUInt32BE(o+4))return b.readUInt32BE(o+8)+cp-b.readUInt32BE(o)!==0;}return false;}if(format===4&&cp<=0xffff){const n=b.readUInt16BE(t+6)/2;for(let i=0;i<n;i++){const end=b.readUInt16BE(t+14+i*2),start=b.readUInt16BE(t+16+n*2+i*2);if(cp<start||cp>end)continue;const delta=b.readInt16BE(t+16+n*4+i*2);const ro=t+16+n*6+i*2,range=b.readUInt16BE(ro);if(!range)return ((cp+delta)&0xffff)!==0;const glyph=b.readUInt16BE(ro+range+2*(cp-start));return glyph!==0&&((glyph+delta)&0xffff)!==0;} }return false;});
}
const fonts={serif:coverage('assets/fonts/DejaVuSerif.ttf'),sans:coverage('assets/fonts/DejaVuSans.ttf')};
export function assertGlyphs(text:string,font:'serif'|'sans'){
 for(const char of text){if(/[\n\r\t]/.test(char))continue;const cp=char.codePointAt(0)!;if(!fonts[font](cp))throw new AppError('FONT_GLYPH',`The selected font does not support “${char}” (U+${cp.toString(16).toUpperCase()}). Choose a supported font or wording before publishing; no characters were replaced.`);}
}
