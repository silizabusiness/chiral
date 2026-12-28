import { useEffect, useState } from "react";
import { Download, Play, Radio } from "lucide-react";
import type { Shared } from "./App";
import { USD_PER_CREDIT, type CallMetric } from "../shared/lessons";
import { download } from "./api";
import { asset } from "./staticClassroom";

const fmt=(n:number)=>n.toFixed(n<.01?4:3);
const sec=(ms:number)=>(ms/1000).toFixed(2)+" s";
interface Summary {calls:number;latencyMs:number;inputSeconds:number;credits:number;costUsd:number;correct?:number}
interface Benchmark {
 recordedAt:string;clipCount:number;escalations:number;
 adaptive:Summary;alwaysGaze:Summary;
 rows:{id:string;lesson:string;expected:string;models:string[];adaptiveText:string;gazeText:string;adaptiveLatencyMs:number;gazeLatencyMs:number;adaptiveCredits:number;gazeCredits:number;escalated:boolean}[];
}
function summarize(metrics:CallMetric[]):Summary {
 return {calls:metrics.length,latencyMs:metrics.reduce((n,m)=>n+m.latencyMs,0),inputSeconds:metrics.reduce((n,m)=>n+m.inputSeconds,0),credits:metrics.reduce((n,m)=>n+(m.credits??0),0),costUsd:metrics.reduce((n,m)=>n+(m.costUsd??0),0)};
}
export function Telemetry(p:Shared) {
 const [bench,setBench]=useState<Benchmark|null>(null);
 const [source,setSource]=useState<"all"|"live"|"replay">("all");
 useEffect(()=>{void fetch(asset("demo/benchmark.json")).then(r=>r.ok?r.json():null).then(setBench).catch(()=>{});},[]);
 const results=p.state.results.filter(r=>source==="all"||r.source===source);
 const adaptive=results.filter(r=>!(r.stages.length===1&&r.stages[0].model==="iris.5.gaze"));
 const gaze=results.filter(r=>r.stages.length===1&&r.stages[0].model==="iris.5.gaze");
 const a=summarize(adaptive.flatMap(r=>r.metrics)),g=summarize(gaze.flatMap(r=>r.metrics));
 const lessonClips=p.clips.filter(c=>c.lesson===p.lesson&&!["reply","question","quiz"].includes(c.command));
 const pending=p.state.results.some(r=>r.disposition==="pending");

 return <div className="wide-panel">
  <div className="wide-heading"><div><span className="eyebrow">IRIS 5 TELEMETRY</span><h1>Adaptive cascade benchmark</h1><p>Measured recognition latency and estimated cost, based on billed input seconds.</p></div>
   <button className="btn" onClick={()=>download("chiral-telemetry.json",JSON.stringify({results:p.state.results,metrics:p.state.metrics,benchmark:bench},null,2),"application/json")}><Download size={15}/>Export telemetry JSON</button>
  </div>
  {bench&&<section className="glass panel">
   <div className="list-heading"><div><h2>Recorded live benchmark</h2><p className="muted">{bench.clipCount} synthetic ASL clips · every clip processed by Glimpse, Glance and Gaze · {new Date(bench.recordedAt).toLocaleString()}</p></div><span className="badge replay"><i/>RECORDED LIVE MEASUREMENTS</span></div>
   <div className="benchmark-cards">
    <BenchCard title="Adaptive Cascade" sub="Glimpse → Glance → Gaze if needed" s={bench.adaptive} n={bench.clipCount} accent/>
    <BenchCard title="Always-Gaze" sub="Gaze for every clip" s={bench.alwaysGaze} n={bench.clipCount}/>
    <div className="bench-card"><span>Escalations to Gaze</span><strong>{bench.escalations}<small> / {bench.clipCount}</small></strong><p>Gaze is called only when confidence is low, models disagree, or the transcript does not match a lesson command.</p></div>
   </div>
   <p className="fine">Clear, high-confidence commands stop after Glimpse. Uncertain commands continue to Glance and, if needed, Gaze. Costs and latency are calculated from recorded API calls. Latency includes API submission and polling. Costs use $0.25 per credit, derived from the hackathon grant.</p>
   <div className="table-wrap"><table><thead><tr><th>Clip</th><th>Adaptive transcript</th><th>Gaze transcript</th><th>Adaptive time</th><th>Gaze time</th><th>Adaptive $</th><th>Gaze $</th></tr></thead>
    <tbody>{bench.rows.map(r=><tr key={r.id}><td><strong>{r.expected}</strong><small>{r.models.map(m=>m.split(".").pop()).join(" → ")}</small></td><td>{r.adaptiveText}</td><td>{r.gazeText}</td><td>{sec(r.adaptiveLatencyMs)}</td><td>{sec(r.gazeLatencyMs)}</td><td>{fmt(r.adaptiveCredits*USD_PER_CREDIT)}</td><td>{fmt(r.gazeCredits*USD_PER_CREDIT)}</td></tr>)}</tbody>
   </table></div>
  </section>}
  <section className="glass panel spacer-lg">
   <div className="list-heading"><h2>Current session</h2><div className="segmented compact">{(["all","live","replay"] as const).map(s=><button key={s} className={source===s?"active":""} onClick={()=>setSource(s)}>{s==="all"?"All":s==="live"?"Live":"Replay"}</button>)}</div></div>
   <div className="benchmark-cards two">
    <BenchCard title="Adaptive Cascade" sub="Current session" s={a} n={adaptive.length} accent/>
    <BenchCard title="Always-Gaze" sub="Current session" s={g} n={gaze.length}/>
   </div>
   <div className="list-heading"><h3>Run a comparison</h3><span className="muted">{p.mode==="live"?"Uses live API credits":"Uses recorded replay"}</span></div>
   <div className="table-wrap"><table><thead><tr><th>Signed clip</th><th>Adaptive</th><th>Always-Gaze</th></tr></thead><tbody>
    {lessonClips.map(c=><tr key={c.id}><td>{c.text}</td><td><button className="btn" disabled={p.busy||pending} onClick={()=>void p.run({clipId:c.id})}><Play size={14}/>Run adaptive</button></td><td><button className="btn" disabled={p.busy||pending} onClick={()=>void p.run({clipId:c.id},{strategy:"gaze"})}><Radio size={14}/>Run Gaze</button></td></tr>)}
   </tbody></table></div>
   {p.busy&&<div className="interim" role="status">Processing: {p.job?.stage??"Preparing"}</div>}
  </section>
  <section className="glass panel spacer-lg"><h2>Inference log</h2>
   {!p.state.metrics.length?<div className="empty">No recognition calls in this session yet.</div>:<div className="table-wrap"><table><thead><tr><th>Time</th><th>Source</th><th>Model</th><th>Latency</th><th>Input seconds</th><th>Estimated USD</th><th>Status</th></tr></thead><tbody>
   {[...p.state.metrics].reverse().map(m=><tr key={m.id}><td>{new Date(m.at).toLocaleTimeString()}</td><td>{m.source==="live"?"LIVE IRIS 5 API":"REPLAY"}</td><td>{m.model}</td><td>{sec(m.latencyMs)}</td><td>{m.inputSeconds.toFixed(2)}</td><td>{m.costUsd===null?"—":"$"+fmt(m.costUsd)}</td><td>{m.status}</td></tr>)}
   </tbody></table></div>}
  </section>
 </div>;
}
function BenchCard({title,sub,s,n,accent}:{title:string;sub:string;s:Summary;n:number;accent?:boolean}) {
 return <div className={"bench-card "+(accent?"accent":"")}><span>{title}</span><strong>{n?sec(s.latencyMs/n):"—"}<small> avg.</small></strong><p>{sub}</p><div className="bench-details"><div><small>Total cost</small><b>{fmt(s.costUsd)} USD</b></div><div><small>API calls</small><b>{s.calls}</b></div>{s.correct!==undefined&&<div><small>Correct commands</small><b>{s.correct}/{n}</b></div>}</div></div>;
}
