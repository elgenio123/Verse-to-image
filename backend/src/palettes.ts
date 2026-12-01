import type {Appearance} from './model.js';
import {createHmac} from 'node:crypto';
export type Palette={id:string;name:string;panelColor:string;textColor:string;accentColor:string;backgroundColors:string[]};
export const palettes:Palette[]=[
 {id:'sapphire-gold',name:'Sapphire & sunshine gold',panelColor:'#172b73',textColor:'#fff7df',accentColor:'#ffc93c',backgroundColors:['#fff1bd','#456be8','#ffbf36','#101d52']},
 {id:'teal-coral',name:'Ocean teal & coral',panelColor:'#075360',textColor:'#fffaf1',accentColor:'#ff998a',backgroundColors:['#ffe9dc','#17a6a0','#ff806f','#073b53']},
 {id:'plum-tangerine',name:'Plum & tangerine',panelColor:'#542044',textColor:'#fff4df',accentColor:'#ffb14d',backgroundColors:['#ffe8cb','#9c438b','#ff9b42','#3d173f']},
 {id:'cobalt-fuchsia',name:'Cobalt & fuchsia',panelColor:'#203b93',textColor:'#fff9fb',accentColor:'#ff91d0',backgroundColors:['#f9e1f2','#426be5','#ed58b2','#162559']},
 {id:'berry-mint',name:'Berry & fresh mint',panelColor:'#732448',textColor:'#fff7ef',accentColor:'#8de1ce',backgroundColors:['#fff0dd','#b84479','#79d7bc','#49203f']},
 {id:'indigo-saffron',name:'Indigo & saffron',panelColor:'#352168',textColor:'#fff6dd',accentColor:'#f6c453',backgroundColors:['#fff0ce','#7964cc','#efb62f','#26174e']},
 {id:'terracotta-turquoise',name:'Terracotta & turquoise',panelColor:'#813626',textColor:'#fff5df',accentColor:'#78e5dc',backgroundColors:['#ffe7cc','#cc6b49','#30bfb3','#54281f']},
 {id:'midnight-lemon',name:'Midnight blue & lemon',panelColor:'#162544',textColor:'#fff9e3',accentColor:'#e8f44c',backgroundColors:['#fff6c4','#3b75b2','#e4ec4a','#102035']}
];
// A keyed shuffle gives each installation a random order without adding a
// scheduler or mutable random state. The same local date survives restarts.
// Swapping only the first two entries keeps the prior block's last entry stable.
export function dailyPalette(date:string,seed=process.env.APP_ENCRYPTION_KEY||'daily-word-development-colors'){
 const day=Date.parse(`${date}T00:00:00Z`)/86400000;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isInteger(day))throw new Error('Invalid palette date');
 const block=Math.floor(day/palettes.length),position=((day%palettes.length)+palettes.length)%palettes.length;
 const shuffle=(n:number)=>palettes.map(p=>({p,rank:createHmac('sha256',seed).update(`daily-word:colors:v1:${n}:${p.id}`).digest('hex')})).sort((a,b)=>a.rank.localeCompare(b.rank)).map(x=>x.p);
 const current=shuffle(block),previous=shuffle(block-1);
 if(current[0].id===previous[previous.length-1].id)[current[0],current[1]]=[current[1],current[0]];
 return current[position];
}
export function resolveAppearance(a:Appearance,date:string):Appearance{
 if(a.colorMode==='custom'){const {paletteId,paletteName,paletteDate,...custom}=a;return custom;}
 const p=(a.paletteDate===date&&palettes.find(p=>p.id===a.paletteId))||dailyPalette(date);return {...a,colorMode:'daily',textColor:p.textColor,panelColor:p.panelColor,accentColor:p.accentColor,paletteId:p.id,paletteName:p.name,paletteDate:date};
}
export function selectedPalette(a:Appearance){return a.colorMode!=='custom'?palettes.find(p=>p.id===a.paletteId):undefined;}
