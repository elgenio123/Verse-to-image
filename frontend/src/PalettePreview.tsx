import type {Palette} from './types';
export function PalettePreview({palette}:{palette?:Palette}){
 if(!palette)return null;
 const colors=[palette.panelColor,palette.accentColor,...palette.backgroundColors.slice(0,2)];
 return <div className="palette-preview"><div className="palette-swatches" role="img" aria-label={`Card colors: ${palette.name}`}>{colors.map((color,i)=><span key={`${color}-${i}`} style={{backgroundColor:color}}/>)}</div><div><strong>{palette.name}</strong>{palette.date&&<span className="small muted">{palette.date} · a new combination each day</span>}</div></div>;
}
