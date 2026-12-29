import { useCallback, useEffect, useRef, useState } from "react";
import {
 Activity, ArrowRight, BookOpen, Check, ChevronRight, CircleHelp, CloudRain, Download,
 Eye, Hand, LockKeyhole, MessagesSquare, Orbit, Play, ShieldCheck, Trash2, X, Zap,
 Accessibility, SlidersHorizontal, GraduationCap, Radio, RotateCcw, AlertTriangle
} from "lucide-react";
import { ACTIONS, ACTION_MAP, LESSONS, LESSON_IDS, QUIZZES, initialState, type DemoClip, type LessonId, type Purpose } from "../shared/lessons";
import { api, post, raw, isStatic, type Health, type State } from "./api";
import { asset, loadManifest } from "./staticClassroom";
import { Viewport, captionFor, type SpatialCaption } from "./Viewport";
import { Capture, stopAllCaptures, type CapturedVideo } from "./Capture";
import { Questions, Quiz, Studio, Telemetry, Badge } from "./Panels";
import type { Job, PendingResult } from "../server/types";

export type Tab="sign"|"questions"|"quiz"|"studio"|"telemetry";
export interface RunOptions {purpose?:Purpose;questionId?:string;strategy?:"adaptive"|"gaze"}
export interface Shared {
 state:State;lesson:LessonId;health:Health|null;clips:DemoClip[];mode:"live"|"replay";
 busy:boolean;job:Job|null;
 run:(input:{clipId?:string;video?:CapturedVideo},opts?:RunOptions)=>Promise<void>;
 act:(path:string,body?:unknown,method?:string)=>Promise<any>;
 refresh:()=>Promise<void>;
 notify:(message:string,kind?:"info"|"error")=>void;
 requestConsent:(next:()=>void)=>void;
 setTab:(t:Tab)=>void;
 stopCapture:()=>void;
}

const empty=():State=>({consent:null,scenes:{circuit:initialState("circuit"),solar:initialState("solar"),water:initialState("water")},transcripts:[],questions:[],snapshots:[],results:[],metrics:[],quiz:{performed:[],answers:[]},jobs:[],pendingRemoteFiles:0});

async function staticHealth():Promise<Health>{
 const m=await loadManifest();
 return {ok:true,apiConfigured:false,local:false,liveAllowed:false,captureAllowed:false,demoClips:m.clips.length,static:true};
}
export default function App() {
 const [state,setState]=useState<State>(empty);
 const [health,setHealth]=useState<Health|null>(null);
 const [clips,setClips]=useState<DemoClip[]>([]);
 const [lesson,setLesson]=useState<LessonId>("circuit");
 const [tab,setTab]=useState<Tab>("sign");
 const [mode,setMode]=useState<"live"|"replay">("replay");
 const [job,setJob]=useState<Job|null>(null);
 const [busy,setBusy]=useState(false);
 const [intro,setIntro]=useState(true);
 const [consentNext,setConsentNext]=useState<(()=>void)|null>(null);
 const [checks,setChecks]=useState([false,false,false]);
 const [captionSize,setCaptionSize]=useState(()=>localStorage.getItem("chiral-caption")||"M");
 const [reduced,setReduced]=useState(()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches);
 const [showLabels,setShowLabels]=useState(true);
 const [highContrast,setHighContrast]=useState(false);
 const [access,setAccess]=useState(false);
 const [toast,setToast]=useState<{message:string;kind:string}|null>(null);
 const [activeClip,setActiveClip]=useState<DemoClip|null>(null);
 const [caption,setCaption]=useState<SpatialCaption|null>(null);
 const [threshold,setThreshold]=useState(.78);
 const [deleteOpen,setDeleteOpen]=useState(false);
 const [privacyOpen,setPrivacyOpen]=useState(false);
 const [outro,setOutro]=useState(false);
 const [typed,setTyped]=useState("");
 const captureStop=useRef<()=>void>(()=>{});
 const epoch=useRef(0);
 const busyRef=useRef(false);

 const notify=useCallback((message:string,kind:"info"|"error"="info")=>setToast({message,kind}),[]);
 useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(null),5500);return()=>clearTimeout(t);},[toast]);
 useEffect(()=>{localStorage.setItem("chiral-caption",captionSize);},[captionSize]);

 const refresh=useCallback(async()=>{setState(await api<State>("/state"));},[]);
 useEffect(()=>{
  let alive=true;
  (async()=>{
   try {
    const staticMode=await isStatic();
    const [h,m]=await Promise.all([
     staticMode?staticHealth():fetch("/api/health").then(r=>{if(!r.ok)throw new Error("Classroom server is unavailable.");return r.json();}),
     loadManifest()
    ]);
    if(!alive)return;
    setHealth(h);setClips(m.clips??[]);await refresh();
   }catch(e){notify(e instanceof Error?e.message:"Could not load the classroom.","error");}
  })();
  return()=>{alive=false;};
 },[refresh,notify]);

 const pending=state.results.find(r=>r.disposition==="pending");
 const [confirmText,setConfirmText]=useState("");
 useEffect(()=>{if(pending)setConfirmText(pending.final.text);},[pending?.id]);

 async function act(path:string,body?:unknown,method?:string) {
  try {
   const out=await api(path,{method:method??"POST",body:method==="DELETE"?undefined:body??{}});
   if(out?.state)setState(out.state);else await refresh();
   return out;
  }catch(e){notify(e instanceof Error?e.message:"Operation failed.","error");return null;}
 }
 function requestConsent(next:()=>void) {
  if(state.consent){next();return;}
  setChecks([false,false,false]);setConsentNext(()=>next);
 }
 async function acceptConsent() {
  try {
   await post("/api/consent",{accepted:true,signerConsent:true,terms:true});
   await refresh();
   const next=consentNext;setConsentNext(null);next?.();
  }catch(e){notify(e instanceof Error?e.message:"Could not save consent.","error");}
 }

 async function run(input:{clipId?:string;video?:CapturedVideo},opts:RunOptions={}) {
  if(busyRef.current)return;
  const selected=input.video?"live":mode;
  if(selected==="live"&&!state.consent){requestConsent(()=>void run(input,opts));return;}
  const clip=input.clipId?clips.find(c=>c.id===input.clipId):undefined;
  if(clip)setActiveClip(clip);else setActiveClip(null);
  busyRef.current=true;setBusy(true);
  const current=epoch.current;
  try {
   const {jobId}=await post("/api/recognize",{mode:selected,lesson,purpose:opts.purpose??"lesson",...(opts.questionId?{questionId:opts.questionId}:{}),...input,strategy:opts.strategy??"adaptive",threshold},true);
   while(current===epoch.current) {
    const out=await api<{job:Job;result?:PendingResult}>("/jobs/"+jobId);
    if(current!==epoch.current)break;
    setJob(out.job);
    if(out.job.status!=="running") {
     if(out.job.status==="failed")notify(out.job.error?.message??"Recognition failed.","error");
     await refresh();
     if(out.result) {
      const st=await api<State>("/state");
      setCaption(captionFor(st.scenes[lesson],out.result));
      if(out.result.disposition==="blocked")notify(out.result.message??"Action blocked.","error");
     }
     break;
    }
    await new Promise(r=>setTimeout(r,250));
   }
  }catch(e){if(current===epoch.current)notify(e instanceof Error?e.message:"Recognition failed.","error");}
  finally{if(current===epoch.current){busyRef.current=false;setBusy(false);}}
 }

 async function manual(action:string) {
  const out=await act("/api/action",{lesson,action});
  if(out)setCaption({text:out.message,target:out.state.scenes[lesson].focus,status:"MANUAL CONTROL"});
 }
 function switchLesson(l:LessonId) {
  if(busy||pending){notify("Finish or discard the current recognition before changing lessons.");return;}
  stopAllCaptures();setLesson(l);setCaption(null);setActiveClip(null);setJob(null);
 }
 async function resolvePending(confirm:boolean) {
  if(!pending)return;
  const out=await act("/api/results/"+pending.id+(confirm?"/confirm":"/reject"),confirm?{text:confirmText}:{});
  if(out)setCaption(captionFor(out.state.scenes[pending.lesson],out.result));
 }
 async function deleteAll() {
  epoch.current++;stopAllCaptures();
  try {
   const out=await api("/session/data",{method:"DELETE"});
   await refresh();setCaption(null);setActiveClip(null);setJob(null);setMode("replay");
   setDeleteOpen(false);
   notify(out.remoteFailures?"Local data deleted. Some remote files could not be deleted; use Delete data again to retry.":"Session videos and data deleted. Consent revoked.",out.remoteFailures?"error":"info");
  }catch(e){notify(e instanceof Error?e.message:"Deletion failed.","error");}
  finally{busyRef.current=false;setBusy(false);}
 }
 function onPick(id:string) {
  const s=state.scenes[lesson];
  if(busy||pending)return;
  if(s.lesson==="circuit") {
   if(id==="switch")void manual(s.tripped?"circuit.reset":s.closed?"circuit.open":"circuit.close");
   else if(id==="resistor")void manual("circuit.resistanceUp");
   else if(id==="battery")void manual("circuit.doubleVoltage");
   else if(id==="ammeter")setCaption({text:"The ammeter measures electric current in amperes.",target:"ammeter",status:"AMMETER"});
   else if(id==="lamp")setCaption({text:"The lamp converts electrical energy into light and heat.",target:"lamp",status:"LAMP"});
  }else if(s.lesson==="solar") {
   const map:Record<string,string>={mars:"solar.mars",earth:"solar.earth",saturn:"solar.saturn",jupiter:"solar.jupiter"};
   if(map[id])void manual(map[id]);
   else setCaption({text:id==="sun"?"The Sun's gravity holds the planets in orbit.":id==="mercury"?"Mercury is the closest planet to the Sun.":"Venus has a dense atmosphere.",target:id,status:id.toUpperCase()});
  }
 }
 async function exportFile(format:"srt"|"vtt") {
  try {
   const text=await (await raw("/api/export/"+format)).text();
   const {download}=await import("./api");const name="chiral-captions."+format;download(name,text,format==="vtt"?"text/vtt":"application/x-subrip");notify("Exported "+name);
  }catch(e){notify(e instanceof Error?e.message:"Export failed.","error");}
 }

 const shared:Shared={state,lesson,health,clips,mode,busy,job,run,act,refresh,notify,requestConsent,setTab,stopCapture:()=>stopAllCaptures()};
 const scene=state.scenes[lesson];
 const actions=ACTIONS.filter(a=>a.lesson===lesson);
 const openQuestions=state.questions.filter(q=>q.status==="open").length;
 const liveAvailable=!!health?.apiConfigured&&!!health.liveAllowed;

 return <div className={"app caption-"+captionSize+(highContrast?" high-contrast":"")+(reduced?" reduced":"")}>
  <header className="topbar">
   <div className="brand"><img src={asset("chiral-logo.png")} alt="CHIRAL logo"/><div><strong>CHIRAL</strong><span>SPATIAL ASL CLASSROOM</span></div></div>
   <nav className="main-nav" aria-label="Classroom views">
    <button className={!["studio","telemetry"].includes(tab)?"":"active"} onClick={()=>setTab("sign")}><BookOpen size={16}/>Classroom</button>
    <button className={tab==="studio"?"active":""} onClick={()=>setTab("studio")}><SlidersHorizontal size={16}/>Teacher Studio</button>
    <button className={tab==="telemetry"?"active":""} onClick={()=>setTab("telemetry")}><Activity size={16}/>IRIS Telemetry</button>
   </nav>
   <div className="top-actions">
    <Badge live={mode==="live"} recorded={!!health?.static}/>
    <div className="popover-wrap">
     <button className="icon-btn" aria-label="Accessibility settings" aria-expanded={access} onClick={()=>setAccess(!access)}><Accessibility size={19}/></button>
     {access&&<div className="popover">
      <div className="popover-title">Accessibility</div>
      <label>Caption size</label>
      <div className="segmented">{["S","M","L","XL"].map(s=><button key={s} className={captionSize===s?"active":""} onClick={()=>setCaptionSize(s)} aria-pressed={captionSize===s}>{s}</button>)}</div>
      <label className="check"><input type="checkbox" checked={highContrast} onChange={e=>setHighContrast(e.target.checked)}/>Maximum contrast</label>
      <label className="check"><input type="checkbox" checked={reduced} onChange={e=>setReduced(e.target.checked)}/>Reduce camera motion</label>
      <label className="check"><input type="checkbox" checked={showLabels} onChange={e=>setShowLabels(e.target.checked)}/>Show object labels</label>
      <p className="fine">All classroom information is visual. No audio is required.</p>
     </div>}
    </div>
    <button className="icon-btn" title="Delete video and session data" aria-label="Delete video and session data" onClick={()=>setDeleteOpen(true)}><Trash2 size={18}/></button>
   </div>
  </header>

  <div className="workspace">
   <aside className="sidebar">
    <div className="section-label">LESSON LIBRARY</div>
    {LESSON_IDS.map(l=>{
     const Icon=l==="circuit"?Zap:l==="solar"?Orbit:CloudRain;
     const answers=state.quiz.answers.filter(a=>QUIZZES.find(q=>q.id===a.questionId)?.lesson===l);
     return <button key={l} className={"lesson-card "+(lesson===l?"active":"")} onClick={()=>switchLesson(l)} aria-pressed={lesson===l}>
      <div className={"lesson-art art-"+l}><Icon size={23}/><span>{LESSONS[l].index}</span></div>
      <div><strong>{LESSONS[l].title}</strong><small>{answers.length}/3 questions answered</small></div>
      <ChevronRight size={15}/>
     </button>;
    })}
    <div className="sidebar-divider"/>
    <div className="section-label">RECOGNITION SOURCE</div>
    <div className="mode-switch">
     <button className={mode==="replay"?"active":""} disabled={busy} onClick={()=>setMode("replay")}><RotateCcw size={15}/><span><strong>Recorded replay</strong><small>No API usage</small></span></button>
     <button className={mode==="live"?"active":""} disabled={busy||!liveAvailable} onClick={()=>requestConsent(()=>setMode("live"))}><Radio size={15}/><span><strong>Live IRIS 5</strong><small>{liveAvailable?"Process clips now":"Local mode required"}</small></span></button>
    </div>
    <p className="fine sidebar-note">{mode==="live"?"Each selected clip is sent to Sign-Speak and processed by the adaptive cascade.":"Replay uses actual recorded Sign-Speak recognition results. No video leaves this browser."}</p>
    <div className="sidebar-divider"/>
    <div className="section-label">DISPLAY</div>
    <div className="caption-setting"><span>Caption size</span><div className="segmented">{["S","M","L","XL"].map(s=><button key={s} aria-label={"Caption size "+s} className={captionSize===s?"active":""} onClick={()=>setCaptionSize(s)}>{s}</button>)}</div></div>
    <div className="sidebar-bottom">
     <div className="privacy-card"><ShieldCheck size={18}/><div><strong>{state.consent?"Consent active":"Privacy protected"}</strong><small>{state.consent?"Live data is deleted remotely after recognition.":"Camera off. Nothing is shared without consent."}</small></div></div>
     <button className="text-btn" onClick={()=>setIntro(true)}><CircleHelp size={14}/>Classroom guide</button>
     <button className="text-btn" onClick={()=>setPrivacyOpen(true)}><LockKeyhole size={14}/>Privacy and consent</button>
     <button className="text-btn" onClick={()=>setOutro(true)}><GraduationCap size={14}/>Finish session</button>
    </div>
   </aside>

   <main className="main">
    <div className={"classroom "+(tab==="studio"||tab==="telemetry"?"hidden-view":"")}>
     <section className="stage-column">
      <Viewport state={scene} caption={caption??captionFor(scene)} onPick={onPick} reduced={reduced} showLabels={showLabels}/>
      <div className="command-deck glass">
       <div className="deck-heading"><div><span className="section-label">LESSON CONTROLS</span><span className="muted">Choose a signed clip or manipulate the scene directly.</span></div><span className="fine">Drag to orbit · Scroll to zoom</span></div>
       <div className="command-grid">
        {actions.map(a=>{
         const clip=clips.find(c=>c.lesson===lesson&&c.command===a.command);
         return <div className="command" key={a.id}>
          <button className="command-main" disabled={busy||!!pending} onClick={()=>clip?void run({clipId:clip.id}):void manual(a.id)} title={clip?"Recognize signed clip: "+clip.text:a.label}>
           {clip?<Hand size={15}/>:<Play size={15}/>}<span>{a.label}</span>
          </button>
          {clip&&<button className="command-manual" disabled={busy||!!pending} onClick={()=>void manual(a.id)} aria-label={"Manually: "+a.label} title={"Apply manually: "+a.label}><ChevronRight size={14}/></button>}
         </div>;
        })}
       </div>
      </div>
      <div className="transcript-strip glass">
       <div className="transcript-title"><Eye size={16}/><strong>Lesson captions</strong><span>{state.transcripts.length}</span></div>
       <div className="transcript-latest" aria-live="polite">{state.transcripts.length?<><span className="speaker">{state.transcripts.at(-1)!.speaker}</span>{state.transcripts.at(-1)!.text}</>:<span className="muted">Your lesson captions will appear here.</span>}</div>
       <button className="text-btn" onClick={()=>void exportFile("srt")} disabled={!state.transcripts.length}><Download size={14}/>SRT</button>
       <button className="text-btn" onClick={()=>void exportFile("vtt")} disabled={!state.transcripts.length}><Download size={14}/>VTT</button>
      </div>
     </section>

     <aside className="inspector glass">
      <div className="tabs" role="tablist">
       <button role="tab" aria-selected={tab==="sign"} className={tab==="sign"?"active":""} onClick={()=>setTab("sign")}><Hand size={15}/>Signing</button>
       <button role="tab" aria-selected={tab==="questions"} className={tab==="questions"?"active":""} onClick={()=>setTab("questions")}><MessagesSquare size={15}/>Q&amp;A{openQuestions>0&&<b>{openQuestions}</b>}</button>
       <button role="tab" aria-selected={tab==="quiz"} className={tab==="quiz"?"active":""} onClick={()=>setTab("quiz")}><GraduationCap size={15}/>Quiz</button>
      </div>
      <div className="inspector-body">
       <div hidden={tab!=="sign"}>
        <div className="panel-heading"><span className="eyebrow">ASL INPUT</span><h2>Sign to the classroom</h2><p>{LESSONS[lesson].description}</p></div>
        <div className="signer">
         {activeClip?<><video key={activeClip.id+String(job?.id??"")} ref={el=>{if(el)el.muted=true;}} onLoadedData={e=>{void e.currentTarget.play().catch(()=>{});}} src={activeClip.video} poster={activeClip.poster} autoPlay muted playsInline controls loop aria-label={"Sign-Speak avatar signing: "+activeClip.text}/><div className="signer-tag">SIGN-SPEAK ASL AVATAR</div></>:
         <div className="signer-empty"><img src={asset("chiral-logo.png")} alt=""/><strong>One visual field. Every learner.</strong><span>Select a signed lesson command to begin.</span></div>}
        </div>
        <div className="cascade-box">
         <div className="cascade-heading"><strong>Adaptive IRIS 5 cascade</strong><span>{busy?"PROCESSING":job?.status==="failed"?"FAILED":"READY"}</span></div>
         <div className="cascade-steps">
          {["iris.5.glimpse","iris.5.glance","iris.5.gaze"].map((m,i)=>{
           const st=job?.stages.find(s=>s.model===m);
           const active=busy&&job?.stage===m;
           return <div key={m} className={"cascade-step "+(active?"active ":"")+(st?"done":"")}>
            <span className="step-index">{st?<Check size={12}/>:i+1}</span>
            <div><strong>{m.split(".")[2][0].toUpperCase()+m.split(".")[2].slice(1)}</strong><small>{st?st.text||"(no text)":active?"Recognizing…":i===0?"Fast first pass":i===1?"If more analysis is needed":"Only when needed"}</small></div>
            {st&&<span className="confidence">{st.confidence===null?"—":Math.round(st.confidence*100)+"%"}</span>}
           </div>;
          })}
         </div>
         {busy&&<div className="progress"><i/></div>}
         <label className="threshold">Escalation threshold <strong>{Math.round(threshold*100)}%</strong><input aria-label="Confidence threshold" type="range" min="50" max="99" value={Math.round(threshold*100)} disabled={busy} onChange={e=>setThreshold(Number(e.target.value)/100)}/></label>
        </div>
        <Capture health={health} consent={!!state.consent} disabled={busy||!!pending} requestConsent={requestConsent} onVideo={v=>void run({video:v})} onError={m=>notify(m,"error")} registerStop={fn=>{captureStop.current=fn;}}/>
        <form className="typed-command" onSubmit={e=>{e.preventDefault();if(typed.trim())void act("/api/action",{lesson,text:typed}).then(out=>{if(out){setTyped("");setCaption({text:out.message,target:out.state.scenes[lesson].focus,status:"TYPED COMMAND"});}});}}>
         <label htmlFor="typed">Or type a lesson command</label>
         <div className="input-row"><input id="typed" value={typed} onChange={e=>setTyped(e.target.value)} placeholder={actions[0].command} maxLength={300}/><button className="btn" disabled={busy||!!pending||!typed.trim()} aria-label="Apply typed command"><ArrowRight size={16}/></button></div>
        </form>
       </div>
       <div hidden={tab!=="questions"}><Questions {...shared} onReply={(text,l)=>setCaption({text,target:state.scenes[l].focus,status:"TEACHER · ASL REPLY"})}/></div>
       <div hidden={tab!=="quiz"}><Quiz {...shared} manual={manual}/></div>
      </div>
     </aside>
    </div>
    {tab==="studio"&&<Studio {...shared} onDelete={()=>setDeleteOpen(true)}/>}
    {tab==="telemetry"&&<Telemetry {...shared}/>}
   </main>
  </div>

  {pending&&<div className="modal-backdrop"><div className="modal confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
   <div className="modal-icon"><AlertTriangle size={23}/></div>
   <span className="eyebrow">CHECK BEFORE {pending.purpose==="quiz"?"SCORING":"CONTINUING"}</span>
   <h2 id="confirm-title">Confirm the recognized signing</h2>
   <p>{pending.reasons.join(". ")||"The recognition needs your confirmation."}. Nothing has changed yet.</p>
   {pending.purpose!=="lesson"&&activeClip&&<div className="confirmation-signing"><video src={activeClip.video} poster={activeClip.poster} autoPlay muted loop playsInline aria-label="Student signing to confirm"/><span>STUDENT · {pending.purpose==="quiz"?"SIGNED ANSWER":"SIGNED QUESTION"}</span></div>}
   <div className="confirm-stages">{pending.stages.map((s,i)=><button key={i} onClick={()=>setConfirmText(s.text)}><span>{s.model}</span><strong>{s.text||"(no text)"}</strong><small>{s.confidence===null?"No confidence":Math.round(s.confidence*100)+"% confidence"}</small></button>)}</div>
   <label className="field-label" htmlFor="confirmation">Transcript to use</label>
   <textarea id="confirmation" value={confirmText} onChange={e=>setConfirmText(e.target.value)} rows={3}/>
   {pending.purpose==="lesson"&&<><label className="field-label" htmlFor="correct-command">Correct to a lesson command</label><select id="correct-command" value="" onChange={e=>{if(e.target.value)setConfirmText(ACTION_MAP[e.target.value].command);}}><option value="">Choose a command…</option>{actions.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select></>}
   {pending.purpose==="quiz"&&<div className="choice-list">{QUIZZES.find(q=>q.id===pending.questionId)?.options.map(o=><button className="btn" key={o.id} onClick={()=>setConfirmText(o.text)}>{o.text}</button>)}</div>}
   <div className="modal-actions"><button className="btn" onClick={()=>void resolvePending(false)}>Discard</button><button className="btn primary" disabled={!confirmText.trim()} onClick={()=>void resolvePending(true)}><Check size={16}/>Confirm</button></div>
  </div></div>}

  {consentNext&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="consent-title">
   <div className="modal-icon"><LockKeyhole size={22}/></div><span className="eyebrow">PRIVACY &amp; CONSENT</span>
   <h2 id="consent-title">Send signing to Sign-Speak?</h2>
   <p>Live recognition and avatar generation send the selected video or reply text to Sign-Speak. CHIRAL keeps session data in server memory and deletes uploaded input files after recognition. Sign-Speak may retain deleted files for up to 14 days.</p>
   {[
    "I agree to send this session's selected videos and replies to Sign-Speak for processing.",
    "I am, or have the consent of, every person appearing in the video. Participants must be at least 13, with guardian consent for minors.",
    "I agree to Sign-Speak's terms and privacy policy for this processing."
   ].map((t,i)=><label className="check consent-check" key={i}><input type="checkbox" checked={checks[i]} onChange={e=>setChecks(checks.map((c,j)=>j===i?e.target.checked:c))}/><span>{t}</span></label>)}
   <p className="fine"><a href="https://www.sign-speak.com/legal/customer" target="_blank" rel="noreferrer">Sign-Speak terms</a> · <a href="https://www.sign-speak.com/legal/privacy" target="_blank" rel="noreferrer">Privacy policy</a>. You can delete all session data and revoke consent at any time.</p>
   <div className="modal-actions"><button className="btn" onClick={()=>setConsentNext(null)}>Cancel</button><button className="btn primary" disabled={!checks.every(Boolean)} onClick={()=>void acceptConsent()}>Give consent and continue</button></div>
  </div></div>}

  {privacyOpen&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="privacy-title">
   <div className="modal-icon"><LockKeyhole size={22}/></div><span className="eyebrow">PRIVACY &amp; CONSENT</span>
   <h2 id="privacy-title">Your signing data stays under your control</h2>
   <p>{health?.static?"This public demo replays videos generated by Sign-Speak's synthetic avatar. Session changes stay in your browser's memory. No camera is opened and no personal video is sent to Sign-Speak.":state.consent?"You have given consent for live processing in this session.":"No consent has been given. The camera is off and no video is sent to Sign-Speak."}</p>
   <p>In local mode, explicit consent is required before live processing. Uploaded input files are deleted with Sign-Speak <code>DELETE /v1/files/{"{id}"}</code> after recognition. Sign-Speak may retain deleted files for up to 14 days.</p>
   <p>Public camera capture and public live processing remain disabled under Sign-Speak Commercial Terms §3.4 unless Sign-Speak gives written approval.</p>
   <p className="fine"><a href="https://www.sign-speak.com/legal/commercial" target="_blank" rel="noreferrer">Commercial terms</a> · <a href="https://www.sign-speak.com/legal/privacy" target="_blank" rel="noreferrer">Privacy policy</a></p>
   <div className="modal-actions">
    <button className="btn danger" onClick={()=>{setPrivacyOpen(false);setDeleteOpen(true);}}>Delete session data</button>
    {!health?.static&&liveAvailable&&!state.consent&&<button className="btn" onClick={()=>{setPrivacyOpen(false);requestConsent(()=>{});}}>Review consent</button>}
    <button className="btn primary" onClick={()=>setPrivacyOpen(false)}>Close</button>
   </div>
  </div></div>}

  {deleteOpen&&<div className="modal-backdrop"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="delete-title">
   <div className="modal-icon red"><Trash2 size={22}/></div><h2 id="delete-title">Delete video and session data?</h2>
   <p>This stops the camera, cancels active processing, and deletes this session's videos, transcripts, questions, snapshots, quiz results and telemetry. Consent will be revoked. Built-in synthetic demo clips remain available.</p>
   <div className="modal-actions"><button className="btn" onClick={()=>setDeleteOpen(false)}>Cancel</button><button className="btn danger" onClick={()=>void deleteAll()}><Trash2 size={16}/>Delete all data</button></div>
  </div></div>}

  {intro&&<div className="modal-backdrop intro-backdrop"><div className="intro" role="dialog" aria-modal="true" aria-labelledby="intro-title">
   <img className="intro-logo" src={asset("chiral-logo.png")} alt="CHIRAL"/>
   <span className="eyebrow">A CLASSROOM BUILT AROUND SIGNING</span>
   <h1 id="intro-title">Science, in the<br/><em>same field of view.</em></h1>
   <p>Teach, ask and learn in American Sign Language. CHIRAL brings recognition, interactive 3D science and captions together, so Deaf learners don't have to divide their attention.</p>
   <div className="intro-features"><div><Zap size={19}/><strong>3 interactive lessons</strong><span>Circuits, planets and water</span></div><div><Hand size={19}/><strong>ASL in both directions</strong><span>IRIS 5 recognition and signing avatars</span></div><div><ShieldCheck size={19}/><strong>Private by design</strong><span>No login or camera needed for the demo</span></div></div>
   <button className="btn primary large" onClick={()=>{setIntro(false);setMode("replay");}}>Enter classroom <ArrowRight size={18}/></button>
   <small>Judge demo · No login · No camera required</small>
  </div></div>}

  {outro&&<div className="modal-backdrop"><div className="intro" role="dialog" aria-modal="true" aria-labelledby="outro-title">
   <img className="intro-logo" src={asset("chiral-logo.png")} alt="CHIRAL"/>
   <span className="eyebrow">SESSION SUMMARY</span><h1 id="outro-title">Every sign.<br/><em>A new understanding.</em></h1>
   <div className="intro-features"><div><strong>{state.transcripts.length}</strong><span>Lesson captions</span></div><div><strong>{state.questions.filter(q=>q.status==="answered").length}</strong><span>Questions answered</span></div><div><strong>{state.quiz.answers.filter(a=>a.correct).length}/9</strong><span>Correct quiz answers</span></div></div>
   <div className="button-row centered"><button className="btn primary" onClick={()=>setOutro(false)}>Return to classroom</button><button className="btn" onClick={()=>{setOutro(false);setDeleteOpen(true);}}>Delete session data</button></div>
  </div></div>}

  {toast&&<div className={"toast "+toast.kind} role={toast.kind==="error"?"alert":"status"}>{toast.kind==="error"?<AlertTriangle size={17}/>:<Check size={17}/>}<span>{toast.message}</span><button aria-label="Dismiss notification" onClick={()=>setToast(null)}><X size={15}/></button></div>}
 </div>;
}
