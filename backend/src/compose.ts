import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Appearance,Passage } from './model.js';
import { AppError } from './errors.js';
import { assertGlyphs } from './glyphs.js';
import {selectedPalette} from './palettes.js';
sharp.concurrency(1);sharp.cache({memory:16,files:0,items:32});
export const MAX_IMAGE_BYTES=100000;
const escape=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
export async function compress(image:Buffer):Promise<Buffer>{
 for(const quality of [86,78,68,58,48,38,28,18,10]){
  const encoded=await sharp(image,{limitInputPixels:16000000}).jpeg({quality,mozjpeg:true,chromaSubsampling:'4:2:0'}).toBuffer();
  if(encoded.length<=MAX_IMAGE_BYTES)return encoded;
 }
 throw new AppError('IMAGE_SIZE','This card cannot fit within 100 KB. Choose a smaller format or a simpler background before publishing.');
}
export async function fallback(preset:string,width:number,height:number,a?:Appearance){let svg=await readFile(`assets/${preset}.svg`,'utf8');const palette=a&&selectedPalette(a);if(palette){const [light,primary,accent,dark]=palette.backgroundColors;const tones=preset==='african'?[light,accent,primary,accent,primary,accent,primary,dark,dark,dark,light]:preset==='botanical'?[light,dark,primary,accent]:[light,primary,accent];const replacements=new Map([...new Set(svg.match(/#[0-9a-f]{6}/gi)||[])].map((c,i)=>[c,tones[i%tones.length]]));svg=svg.replace(/#[0-9a-f]{6}/gi,c=>replacements.get(c)||c);}return sharp(Buffer.from(svg)).resize(width,height,{fit:'cover'}).png().toBuffer();}
async function textRaster(text:string,size:number,width:number,a:Appearance,font:'serif'|'sans'=a.font){
 return sharp({text:{text:`<span foreground="${a.textColor}">${escape(text)}</span>`,font:`DejaVu ${font==='serif'?'Serif':'Sans'} ${size}`,fontfile:resolve(`assets/fonts/DejaVu${font==='serif'?'Serif':'Sans'}.ttf`),width,align:a.align,wrap:'word-char',spacing:Math.round(size*.2),rgba:true,dpi:72}}).png().toBuffer({resolveWithObject:true});
}
function ornaments(style:string,w:number,h:number,cx:number,top:number,bottom:number,color:string){
 const leaf='<path d="M0 14Q-22-15-57-14M0 14Q22-15 57-14"/><path d="M-14 1q-2-20-18-21 0 17 18 21m-15-9q-9-19-24-14 6 16 24 14m43 9q2-20 18-21 0 17-18 21m15-9q9-19 24-14-6 16-24 14"/>';
 const rays=Array.from({length:12},(_,i)=>{const t=i*Math.PI/6;return `<path d="M${Math.cos(t)*19} ${Math.sin(t)*19}l${Math.cos(t)*8} ${Math.sin(t)*8}"/>`;}).join('');
 const symbol=style==='sunburst'?`<circle r="11"/>${rays}`:style==='leaves'?leaf:'<path d="M0-23 15 0 0 23-15 0zM-25 0h-12m62 0h12"/><circle r="4"/>';
 const corners=style==='leaves'?`<g transform="translate(85 95) rotate(38)">${leaf}</g><g transform="translate(${w-85} ${h-95}) rotate(218)">${leaf}</g>`:Array.from({length:4},(_,i)=>`<g transform="translate(${i%2?w-54:54} ${i>1?h-54:54}) scale(${i%2?-1:1} ${i>1?-1:1})"><path d="M0 61V0h61M8 37V8h29"/>${style==='sunburst'?'<path d="m17 17 8 8-8 8-8-8z"/>':''}</g>`).join('');
 return `<g fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="28" y="28" width="${w-56}" height="${h-56}" rx="25" opacity=".65"/>${corners}<g transform="translate(${cx} ${top})">${symbol}<path d="M-70 0h-70m210 0h70" opacity=".65"/></g><g transform="translate(${cx} ${bottom})"><path d="M-90 0h61m58 0h61" opacity=".65"/><path d="m0-6 6 6-6 6-6-6z"/></g></g>`;
}
export function cardReference(p:Passage){return !p.translation||['Passage summary','Résumé du passage'].includes(p.translation)?p.reference:`${p.reference}\n${p.translation}`;}
export async function compose(p:Passage,a:Appearance,background:Buffer){
 const reference=cardReference(p);
 assertGlyphs(p.text,a.font);assertGlyphs(reference,'sans');
 const luminance=(hex:string)=>{const [r,g,b]=hex.slice(1).match(/../g)!.map(v=>{const n=parseInt(v,16)/255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;});return .2126*r+.7152*g+.0722*b;};
 const l1=luminance(a.textColor),l2=luminance(a.panelColor);
 if((Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05)<4.5)throw new AppError('CONTRAST','Text and panel colors need a contrast ratio of at least 4.5:1. Choose a darker panel or lighter text in Appearance.');
 const {width,height,margin}=a;
 const compact=a.panelSize!=='roomy';
 const padding=Math.max(20,Math.min(32,Math.round(width*.026)));
 const panelX=Math.max(margin,compact?Math.round(width*.1):margin);
 const panelWidth=width-panelX*2,box=panelWidth-padding*2;
 const maxPanelHeight=Math.floor(Math.min(height-margin*2,height*(compact ? 0.5 : 0.86)));
 const finish=a.decoration||'auto';const style=finish==='auto'?({african:'sunburst',botanical:'leaves',paper:'classic'}[a.preset]):finish;
 const decorated=style!=='none',topSpace=decorated?60:0,bottomSpace=decorated?24:0;
 const ornamentSpace=topSpace+bottomSpace;
 if(box<240||maxPanelHeight-padding*2<160)throw new AppError('TEXT_OVERFLOW','Increase the output dimensions or reduce the margins.');
 const ref=await textRaster(reference,28,box,a,'sans');
 if(ref.info.width>box||ref.info.height>height/3)throw new AppError('TEXT_OVERFLOW','The reference is too long for this layout. Choose a wider format.');
 const gap=28;
 const availableTextHeight=maxPanelHeight-padding*2-ornamentSpace-ref.info.height-gap;
 const overflow=()=>new AppError('TEXT_OVERFLOW','This passage does not fit inside the text panel at the readable minimum size. Choose the vertical format, a Roomy text panel, or smaller margins. Your wording has been preserved.');
 let minimum:Awaited<ReturnType<typeof textRaster>>;
 try{minimum=await textRaster(p.text,a.minFontSize,box,a);}catch{throw overflow();}
 if(minimum.info.height>availableTextHeight||minimum.info.width>box)throw overflow();
 let verse:Awaited<ReturnType<typeof textRaster>>|undefined;let fontSize=a.fontSize;
 for(;fontSize>=a.minFontSize;fontSize--){const candidate=await textRaster(p.text,fontSize,box,a);if(candidate.info.height<=availableTextHeight&&candidate.info.width<=box){verse=candidate;break;}}
 if(!verse)throw overflow();
 const block=verse.info.height+ref.info.height+gap+ornamentSpace;
 const ph=block+padding*2,px=panelX,pw=panelWidth;
 const py=Math.round(a.placement==='top'?margin:a.placement==='bottom'?height-margin-ph:(height-ph)/2);
 const y=py+padding;
 const x=(w:number)=>Math.round(a.align==='left'?px+padding:a.align==='right'?px+pw-padding-w:(width-w)/2);
 const verseY=y+topSpace+(a.referencePlacement==='above'?ref.info.height+gap:0);
 const refY=y+topSpace+(a.referencePlacement==='above'?0:verse.info.height+gap);
 const accent=a.accentColor||'#d9bd83';
 // Opaque text panels retain the selected contrast; ornaments have their own
 // measured space, so no decorative linework can cover the exact scripture.
 const panel=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="${px}" y="${py+9}" width="${pw}" height="${ph}" rx="30" fill="#000000" opacity=".16"/><rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="30" fill="${a.panelColor}"/>${decorated?`<rect x="${px+12}" y="${py+12}" width="${pw-24}" height="${ph-24}" rx="20" fill="none" stroke="${accent}" stroke-opacity=".38"/>${ornaments(style,width,height,width/2,y+30,y+block-12,accent)}`:''}</svg>`);
 const png=await sharp(background,{limitInputPixels:16000000}).resize(width,height,{fit:'cover'}).composite([{input:panel},{input:verse.data,left:x(verse.info.width),top:verseY},{input:ref.data,left:x(ref.info.width),top:refY}]).png().toBuffer();
 return {image:await compress(png),fontSize,layout:{panel:{x:px,y:py,width:pw,height:ph},verse:{x:x(verse.info.width),y:verseY,width:verse.info.width,height:verse.info.height},reference:{x:x(ref.info.width),y:refY,width:ref.info.width,height:ref.info.height}}};
}
