export interface Cue {start:number;end:number;text:string;speaker?:string}

export function timestamp(seconds:number,format:"srt"|"vtt"):string {
 const ms=Math.max(0,Math.round((Number.isFinite(seconds)?seconds:0)*1000));
 const h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),s=Math.floor(ms%60000/1000),r=ms%1000;
 const p=(n:number,w=2)=>String(n).padStart(w,"0");
 return p(h)+":"+p(m)+":"+p(s)+(format==="srt"?",":".")+p(r,3);
}
function clean(text:string,format:"srt"|"vtt"):string {
 let t=text.replace(/\r\n?/g,"\n").replace(/-->/g,"→").replace(/\u0000/g,"");
 t=t.split("\n").map(l=>l.trim()).filter(Boolean).join("\n");
 if(format==="vtt")t=t.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
 else t=t.replace(/</g,"‹").replace(/>/g,"›");
 return t;
}
export function normalizeCues(cues:Cue[]):Cue[] {
 return cues.filter(c=>c.text.trim()&&Number.isFinite(c.start)&&Number.isFinite(c.end))
 .map(c=>{const start=Math.max(0,c.start);return {...c,start,end:Math.max(start+.001,c.end)};})
 .sort((a,b)=>a.start-b.start);
}
export function exportCaptions(cues:Cue[],format:"srt"|"vtt"):string {
 const blocks=normalizeCues(cues).map((c,i)=>{
  const text=clean((c.speaker?c.speaker+": ":"")+c.text,format);
  return (format==="srt"?String(i+1)+"\n":"")+timestamp(c.start,format)+" --> "+timestamp(c.end,format)+"\n"+text;
 });
 return (format==="vtt"?"WEBVTT\n\n":"")+blocks.join("\n\n")+(blocks.length?"\n":"");
}
