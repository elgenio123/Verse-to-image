import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
type Theme='light'|'dark';
const ThemeContext=createContext({theme:'light' as Theme,toggle:()=>{}});
export function ThemeProvider({children}:{children:ReactNode}){
 const [theme,setTheme]=useState<Theme>(()=>document.documentElement.dataset.theme==='dark'?'dark':'light');
 useEffect(()=>{document.documentElement.dataset.theme=theme;document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='dark'?'#151e19':'#f7f4ec');},[theme]);
 useEffect(()=>{const media=window.matchMedia('(prefers-color-scheme: dark)');const change=(e:MediaQueryListEvent)=>{try{if(localStorage.getItem('daily-word-theme'))return;}catch{}setTheme(e.matches?'dark':'light');};media.addEventListener('change',change);return()=>media.removeEventListener('change',change);},[]);
 function toggle(){const next=theme==='dark'?'light':'dark';try{localStorage.setItem('daily-word-theme',next);}catch{}setTheme(next);}
 return <ThemeContext.Provider value={{theme,toggle}}>{children}</ThemeContext.Provider>;
}
export function ThemeToggle(){const {theme,toggle}=useContext(ThemeContext);return <button type="button" className="theme-toggle" aria-label={`Switch to ${theme==='dark'?'light':'dark'} mode`} aria-pressed={theme==='dark'} title={`Switch to ${theme==='dark'?'light':'dark'} mode`} onClick={toggle}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">{theme==='dark'?<><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></>:<path d="M20.4 14.2A8.5 8.5 0 0 1 9.8 3.6 8.5 8.5 0 1 0 20.4 14.2Z"/>}</svg><span>{theme==='dark'?'Light':'Dark'}</span></button>;}
