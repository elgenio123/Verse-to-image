// Runs before the app/CSS to avoid a bright flash for a saved dark preference.
(()=>{let saved;try{saved=localStorage.getItem('daily-word-theme');}catch{}const theme=saved==='light'||saved==='dark'?saved:window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=theme;})();
