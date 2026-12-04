import { z } from 'zod';
export const themes = ['peace','hope','love','strength','gratitude','wisdom'] as const;
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const appearanceSchema = z.object({
  preset:z.enum(['african','botanical','paper']), instructions:z.string().max(1500),
  width:z.number().int().min(720).max(1600), height:z.number().int().min(720).max(2400),
  font:z.enum(['serif','sans']), fontSize:z.number().int().min(28).max(100),
  minFontSize:z.number().int().min(28).max(60), textColor:color, panelColor:color,
  align:z.enum(['left','center','right']), margin:z.number().int().min(40).max(180),
  placement:z.enum(['top','middle','bottom']), referencePlacement:z.enum(['above','below']),
  decoration:z.enum(['auto','sunburst','leaves','classic','none']).default('auto'), accentColor:color.default('#d9bd83'),panelSize:z.enum(['compact','roomy']).default('compact'),
  colorMode:z.enum(['daily','custom']).default('daily'),paletteId:z.string().max(60).optional(),paletteName:z.string().max(100).optional(),paletteDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
}).refine(x=>x.minFontSize<=x.fontSize,{message:'Minimum font size must be no larger than preferred size.'});
export const settingsSchema = z.object({
  schedule:z.object({timezone:z.string().refine(x=>{try{new Intl.DateTimeFormat('en',{timeZone:x});return true;}catch{return false;}},'Use an IANA timezone, e.g. Africa/Kigali'),time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),days:z.array(z.number().int().min(1).max(7)).max(7),paused:z.boolean()}),
  scripture:z.object({source:z.enum(['web','lsg1910']),translation:z.enum(['World English Bible','Louis Segond 1910']),themes:z.array(z.enum(themes)).min(1),repeatDays:z.number().int().min(0).max(3650)}).refine(s=>s.translation===(s.source==='lsg1910'?'Louis Segond 1910':'World English Bible'),{message:'Choose the translation matching the scripture source.'}),
  appearance:appearanceSchema,
  openrouter:z.object({model:z.string().min(1).max(160),api:z.enum(['images','chat']),fallback:z.enum(['off','on-error','always']),summaryModel:z.string().min(1).max(160).default('openai/gpt-4.1-mini')}),
  telegram:z.object({chatId:z.string().max(100),caption:z.string().max(2000),automatic:z.boolean(),incomingUserId:z.string().trim().max(20).regex(/^([1-9]\d*)?$/,'Use a positive numeric Telegram user ID.').default('')}),
  gallery:z.object({visibility:z.enum(['private','public']),publication:z.enum(['automatic','approval'])})
});
export type Settings = z.infer<typeof settingsSchema>;
export type Appearance = Settings['appearance'];
export const defaults:Settings={
  schedule:{timezone:'Africa/Kigali',time:'07:00',days:[1,2,3,4,5,6,7],paused:false},
  scripture:{source:'lsg1910',translation:'Louis Segond 1910',themes:[...themes],repeatDays:21},
  appearance:{preset:'african',instructions:'Quiet, contemplative light. No people. Keep the composition uncluttered.',width:1080,height:1080,font:'serif',fontSize:58,minFontSize:28,textColor:'#fff9ec',panelColor:'#253c32',align:'center',margin:96,placement:'middle',referencePlacement:'below',decoration:'auto',accentColor:'#d9bd83',panelSize:'compact',colorMode:'daily'},
  openrouter:{model:'bytedance-seed/seedream-4.5',api:'images',fallback:'off',summaryModel:'openai/gpt-4.1-mini'},
  telegram:{chatId:'',caption:'{verse}\n\n{reference} · {translation}',automatic:true,incomingUserId:''},
  gallery:{visibility:'private',publication:'approval'}
};
export const passageSchema=z.object({text:z.string().min(1).max(12000).refine(x=>x.trim().length>0,'Enter verse text'),reference:z.string().min(1).max(180),translation:z.string().min(1).max(120),language:z.enum(['en','fr']).optional()});
export type Passage=z.infer<typeof passageSchema>;
export const summarySourceLimit=30000;
export const summaryInputSchema=z.object({source:z.string().trim().min(20,'Paste a passage or reading notes (at least 20 characters).').max(summarySourceLimit),reference:z.string().trim().max(180).default(''),language:z.enum(['auto','en','fr']).default('auto'),requestKey:z.string().uuid()});
export type SummaryInput=z.infer<typeof summaryInputSchema>;
export type Card = Passage & {id:string;kind:'daily'|'manual'|'preview'|'test'|'summary';local_date:string|null;status:string;error:string|null;delivery_status:string;delivery_error:string|null;visibility:'private'|'public';published:boolean;created_at:string;background_source:string|null;appearance:Appearance;image_bytes:number|null;summary_language?:'auto'|'en'|'fr'|null};
