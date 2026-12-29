import { useEffect, useState } from "react";
import { Play, Send, Sparkles } from "lucide-react";
import type { Shared } from "./App";
import { LESSONS } from "../shared/lessons";
import { api, post, raw } from "./api";
import { Capture } from "./Capture";

export function Badge({live,recorded=false}:{live:boolean;recorded?:boolean}) {
 return <span className={"badge "+(live?"live":"replay")}><i/>{live?"LIVE IRIS 5 API":recorded?"RECORDED IRIS 5 DATA (REPLAY)":"REPLAY / OFFLINE FALLBACK"}</span>;
}

function PrivateVideo({id}:{id:string}) {
 const [url,setUrl]=useState("");
 useEffect(()=>{let u="",alive=true;void raw("/api/media/"+id).then(r=>r.blob()).then(b=>{if(alive){u=URL.createObjectURL(b);setUrl(u);}});return()=>{alive=false;if(u)URL.revokeObjectURL(u);};},[id]);
 return url?<video className="reply-video" src={url} controls autoPlay muted playsInline/>:null;
}

export function Questions(p:Shared & {onReply:(text:string,lesson:Shared["lesson"])=>void}) {
 const [showQuestionVideo,setShowQuestionVideo]=useState(false);
 const {state,lesson,clips,mode,busy}=p;
 const [text,setText]=useState("");
 const [selected,setSelected]=useState<string|null>(null);
 const [reply,setReply]=useState("");
 const [avatar,setAvatar]=useState("v2-subject-2");
 const [replyMode,setReplyMode]=useState<"live"|"replay"|"text">("replay");
 const [sending,setSending]=useState(false);
 const [filter,setFilter]=useState<"all"|"open">("all");
 const replies=clips.filter(c=>c.command==="reply");
 const questionClip=clips.find(c=>c.command==="question");
 const pending=state.results.some(r=>r.disposition==="pending");

 useEffect(()=>{setReplyMode(mode);},[mode]);
 const questions=[...state.questions].reverse().filter(q=>filter==="all"||q.status==="open");

 async function send(id:string) {
  const submit=async()=>{
   setSending(true);
   try {
    const out=await post("/api/questions/"+id+"/reply",{text:reply,mode:replyMode,avatar},true);
    if(out.jobId) {
     while(true) {
      await new Promise(r=>setTimeout(r,500));
      const j=await api("/jobs/"+out.jobId);
      if(j.job.status!=="running") {
       if(j.job.status==="failed")throw new Error(j.job.error?.message??"Avatar generation failed.");
       break;
      }
     }
    }
    await p.refresh();setReply("");setSelected(null);setShowQuestionVideo(false);p.onReply(reply,lesson);p.notify("Reply sent to the student.");
   }catch(e){p.notify(e instanceof Error?e.message:"Could not send reply.","error");}
   finally{setSending(false);}
  };
  if(replyMode==="live")p.requestConsent(()=>void submit());else await submit();
 }

 return <div>
  <div className="panel-heading"><span className="eyebrow">TWO-WAY COMMUNICATION</span><h2>Student questions</h2><p>Students ask in ASL. Teachers answer with a signing avatar.</p></div>
  {questionClip&&<button className="btn full" disabled={busy||pending||lesson!==questionClip.lesson} onClick={()=>{setShowQuestionVideo(true);void p.run({clipId:questionClip.id},{purpose:"question"});}}><Play size={15}/>Play signed student question</button>}
   {questionClip&&showQuestionVideo&&lesson===questionClip.lesson&&<div className="question-signing"><div className="eyebrow">STUDENT · SIGNED QUESTION</div><video className="student-question-video" src={questionClip.video} poster={questionClip.poster} autoPlay muted loop playsInline controls aria-label="Student asking a question in ASL"/></div>}
  {questionClip&&lesson!==questionClip.lesson&&<p className="fine">The recorded student question is available in Electric Circuit Lab.</p>}
  <div className="spacer"/>
  <Capture {...{health:p.health,consent:!!state.consent}} disabled={busy||pending} requestConsent={p.requestConsent} onVideo={video=>void p.run({video},{purpose:"question"})} onError={m=>p.notify(m,"error")} registerStop={()=>{}}/>
  <form onSubmit={e=>{e.preventDefault();if(text.trim())void p.act("/api/questions",{lesson,text}).then(out=>{if(out)setText("");});}}>
   <label className="field-label" htmlFor="question-text">Write a question</label>
   <div className="input-row"><input id="question-text" value={text} maxLength={1000} onChange={e=>setText(e.target.value)} placeholder="Ask the teacher…"/><button className="btn" disabled={!text.trim()} aria-label="Submit question"><Send size={15}/></button></div>
  </form>
  <div className="list-heading"><strong>Queue ({state.questions.filter(q=>q.status==="open").length} open)</strong><button className="text-btn" onClick={()=>setFilter(filter==="all"?"open":"all")}>{filter==="all"?"Show open only":"Show all"}</button></div>
  {!questions.length&&<div className="empty">No questions yet.</div>}
  {questions.map(q=><article className={"question "+(q.status==="dismissed"?"dismissed":"")} key={q.id}>
   <div className="question-meta"><span>{LESSONS[q.lesson].short}</span><span className={"pill "+q.status}>{q.status}</span></div>
   <p>{q.text}</p><small className="muted">{q.source==="live"?"LIVE IRIS 5 API":q.source==="replay"?"REPLAY":"Typed question"}</small>
   {q.reply&&<div className="reply"><div className="eyebrow">{q.reply.source==="live"?"LIVE SIGN-SPEAK AVATAR":q.reply.source==="replay"?"RECORDED SIGN-SPEAK AVATAR":"TEXT REPLY"}</div><p>{q.reply.text}</p>{q.reply.video&&<video key={q.id+":"+q.reply.createdAt} className="reply-video" src={q.reply.video} poster={replies.find(c=>c.video===q.reply?.video)?.poster} ref={el=>{if(el)el.muted=true;}} onLoadedData={e=>{void e.currentTarget.play().catch(()=>{});}} autoPlay loop controls muted playsInline aria-label={"Teacher reply in ASL: "+q.reply.text}/>}{q.reply.mediaId&&<PrivateVideo id={q.reply.mediaId}/>}</div>}
   {selected===q.id?<div className="reply-editor">
    <label className="field-label" htmlFor={"reply-"+q.id}>Teacher reply</label>
    <textarea id={"reply-"+q.id} rows={3} maxLength={1000} value={reply} onChange={e=>setReply(e.target.value)} placeholder="Write your answer…"/>
    <div className="reply-presets">{replies.map(c=><button key={c.id} className="chip" onClick={()=>setReply(c.text)}>{c.lesson==="circuit"?"Use recorded circuit answer":"Use recorded water answer"}</button>)}</div>
    <label className="field-label" htmlFor={"reply-mode-"+q.id}>Reply format</label>
    <select id={"reply-mode-"+q.id} value={replyMode} onChange={e=>setReplyMode(e.target.value as typeof replyMode)}>
     <option value="live" disabled={!p.health?.apiConfigured||!p.health.liveAllowed}>Generate live ASL avatar</option>
     <option value="replay">Use recorded ASL avatar</option>
     <option value="text">Text only</option>
    </select>
    {replyMode==="live"&&<><label className="field-label" htmlFor={"avatar-"+q.id}>Avatar</label><select id={"avatar-"+q.id} value={avatar} onChange={e=>setAvatar(e.target.value)}><option value="v2-subject-2">Signer 2</option><option value="v2-subject-1">Signer 1</option><option value="v2-subject-3">Signer 3</option></select></>}
    {replyMode==="replay"&&<p className="fine">Select one of the recorded answers above, or choose live generation for a custom reply.</p>}
    <div className="button-row"><button className="btn primary grow" disabled={sending||busy||!reply.trim()||(replyMode==="replay"&&!replies.some(c=>c.text===reply))} onClick={()=>void send(q.id)}>{sending?"Generating…":<><Sparkles size={15}/>Send reply</>}</button><button className="btn" onClick={()=>setSelected(null)}>Close</button></div>
   </div>:<div className="button-row"><button className="btn grow" onClick={()=>{setSelected(q.id);setReply("");}}>{q.reply?"Reply again":"Review and reply"}</button><button className="btn" onClick={()=>void p.act("/api/questions/"+q.id,{status:q.status==="dismissed"?"open":"dismissed"},"PATCH")}>{q.status==="dismissed"?"Reopen":"Dismiss"}</button></div>}
  </article>)}
 </div>;
 }

export { Quiz } from "./Quiz";
export { Studio } from "./Studio";
export { Telemetry } from "./Telemetry";
