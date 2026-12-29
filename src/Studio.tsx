import { useState } from "react";
import { Download, Edit3, Save, ShieldCheck, Trash2 } from "lucide-react";
import type { Shared } from "./App";
import { LESSONS } from "../shared/lessons";
import { download, raw } from "./api";

export function Studio(p:Shared & {onDelete:()=>void}) {
 const {state,lesson}=p;
 const [editing,setEditing]=useState<string|null>(null);
 const [text,setText]=useState("");
 const [feedback,setFeedback]=useState(false);
 const [name,setName]=useState("");
 const [filter,setFilter]=useState(false);
 const entries=state.transcripts.filter(t=>!filter||t.lesson===lesson);
 async function exp(format:"srt"|"vtt"|"json") {
  try {
   const r=await raw("/api/export/"+format+(filter?"?lesson="+lesson:""));
   const filename="chiral-"+(filter?lesson:"session")+"."+format;download(filename,await r.text(),format==="json"?"application/json":"text/plain");p.notify("Exported "+filename);
  }catch(e){p.notify(e instanceof Error?e.message:"Export failed.","error");}
 }
 return <div className="wide-panel">
  <div className="wide-heading"><div><span className="eyebrow">TEACHER STUDIO</span><h1>Review, correct and save</h1><p>Refine lesson captions, save a scene, and export accessible learning materials.</p></div><div className="button-row"><button className="btn" onClick={()=>void exp("srt")}><Download size={15}/>Export SRT</button><button className="btn" onClick={()=>void exp("vtt")}><Download size={15}/>Export VTT</button><button className="btn" onClick={()=>void exp("json")}><Download size={15}/>Export lesson JSON</button></div></div>
  <div className="studio-grid">
   <section className="glass panel">
    <div className="list-heading"><h2>Lesson transcript</h2><label className="check"><input type="checkbox" checked={filter} onChange={e=>setFilter(e.target.checked)}/>Current lesson only</label></div>
    {!entries.length&&<div className="empty">No captions yet. Run a lesson command, ask a question, or answer a quiz.</div>}
    {entries.map(t=><div className="studio-row" key={t.id}>
     <div className="time">{t.start.toFixed(1)}–{t.end.toFixed(1)} s</div>
     <div className="grow">
      <div className="question-meta"><span>{t.speaker} · {LESSONS[t.lesson].short}</span><span>{t.source==="live"?"LIVE IRIS 5 API":t.source==="replay"?"REPLAY":"MANUAL"}{t.edited?" · EDITED":""}</span></div>
      {editing===t.id?<div>
       <textarea aria-label="Edit transcript" rows={2} value={text} maxLength={1000} onChange={e=>setText(e.target.value)}/>
       {t.source==="live"&&t.segmentId&&<label className="check"><input type="checkbox" checked={feedback} onChange={e=>setFeedback(e.target.checked)}/>Also send this correction to Sign-Speak</label>}
       <div className="button-row"><button className="btn primary" disabled={!text.trim()} onClick={()=>void p.act("/api/transcripts/"+t.id,{text,sendFeedback:feedback},"PATCH").then(r=>{if(r)setEditing(null);})}>Save correction</button><button className="btn" onClick={()=>setEditing(null)}>Cancel</button></div>
      </div>:<p>{t.text}</p>}
     </div>
     {editing!==t.id&&<div className="button-row"><button className="icon-btn" aria-label="Edit caption" onClick={()=>{setEditing(t.id);setText(t.text);setFeedback(false);}}><Edit3 size={15}/></button><button className="icon-btn" aria-label="Delete caption" onClick={()=>void p.act("/api/transcripts/"+t.id,undefined,"DELETE")}><Trash2 size={15}/></button></div>}
    </div>)}
   </section>
   <div className="stack">
    <section className="glass panel"><h2>Lesson snapshots</h2><p className="muted">Save the current state of all three scenes for this session.</p>
     <form onSubmit={e=>{e.preventDefault();if(name.trim())void p.act("/api/snapshots",{name,lesson}).then(r=>{if(r){setName("");p.notify("Snapshot saved.");}});}}>
      <input aria-label="Snapshot name" placeholder="Snapshot name" value={name} maxLength={80} onChange={e=>setName(e.target.value)}/>
      <button className="btn primary full spacer" disabled={!name.trim()}><Save size={15}/>Save snapshot</button>
     </form>
     {state.snapshots.map(s=><div className="snapshot" key={s.id}><div><strong>{s.name}</strong><small>{LESSONS[s.lesson].title} · {new Date(s.createdAt).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</small></div><div className="button-row"><button className="btn" disabled={p.busy} onClick={()=>void p.act("/api/snapshots/"+s.id+"/restore").then(r=>{if(r){p.notify("Snapshot restored. Return to the classroom to view it.");}})}>Restore</button><button className="icon-btn" aria-label={"Delete snapshot "+s.name} onClick={()=>void p.act("/api/snapshots/"+s.id,undefined,"DELETE")}><Trash2 size={15}/></button></div></div>)}
    </section>
    <section className="glass panel"><h2>Privacy controls</h2><p className="muted">{state.consent?"Consent is active for this session.":"No consent has been given. Live processing is disabled."}</p>
     {!state.consent&&p.health?.liveAllowed&&p.health.apiConfigured&&<button className="btn full" onClick={()=>p.requestConsent(()=>{})}><ShieldCheck size={15}/>Review and give consent</button>}
     <button className="btn danger full spacer" onClick={p.onDelete}><Trash2 size={15}/>Delete video and session data</button>
    </section>
   </div>
  </div>
 </div>;
}
