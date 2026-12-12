import {useState} from 'react';
type Theme='dark'|'light';
export const themeName = {dark: '工业黄', light: '瓷石蓝'} as const;
const KEY='a4g-theme';
function initial():Theme {try {return localStorage.getItem(KEY)==='dark'?'dark':'light';}catch{return 'light';}}
function applyTheme(theme:Theme){
 document.documentElement.dataset.theme=theme;
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='dark'?'#101110':'#F4F4F2');
}
const first=initial();applyTheme(first);
export function useTheme():[Theme,()=>void]{
 const [theme,setTheme]=useState<Theme>(first);
 const toggle=()=>setTheme(current=>{const next=current==='dark'?'light':'dark';applyTheme(next);try{localStorage.setItem(KEY,next);}catch{/* Storage may be unavailable; switching still works. */}return next;});
 return [theme,toggle];
}
export function ThemeToggle({theme,onToggle}:{theme:Theme;onToggle:()=>void}){
 const target=theme==='dark'?'light':'dark';
 const label='切换到'+themeName[target]+(target==='dark'?'深色主题':'浅色主题');
 return <button type="button" className="theme-toggle" aria-label={label} title={label} onClick={onToggle}>
 <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">{theme==='dark'?<><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></>:<path d="M20.5 13.5A9 9 0 0 1 10.5 3.4a9 9 0 1 0 10 10.1Z"/>}</svg><span>{themeName[target]}</span></button>;
}

export function ThemeSwitch({theme,onToggle}:{theme:Theme;onToggle:()=>void}){
 return <button type="button" role="switch" aria-checked={theme==='dark'} aria-label="工业黄深色主题" title={'切换到'+themeName[theme==='dark'?'light':'dark']} className="theme-switch" onClick={onToggle}><span aria-hidden="true"/></button>;
}
