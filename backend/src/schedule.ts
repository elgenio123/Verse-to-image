import type { Settings } from './model.js';
export function localClock(now:Date,timezone:string){const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));return {date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`};}
export function nextDate(date:string){const d=new Date(`${date}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);}
export function weekday(date:string){return new Date(`${date}T12:00:00Z`).getUTCDay()||7;}
export function due(date:string,now:Date,s:Settings['schedule']){const local=localClock(now,s.timezone);return !s.paused&&s.days.includes(weekday(date))&&(date<local.date||(date===local.date&&local.time>=s.time));}
