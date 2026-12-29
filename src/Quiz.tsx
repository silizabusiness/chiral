import { useEffect, useState } from "react";
import { Check, Play, RotateCcw, ShieldCheck, X } from "lucide-react";
import type { Shared } from "./App";
import { LESSONS, QUIZZES } from "../shared/lessons";
import { Capture } from "./Capture";

export function Quiz(p:Shared & {manual:(action:string)=>Promise<void>}) {
 const {state,lesson,busy,clips}=p;
 const questions=QUIZZES.filter(q=>q.lesson===lesson);
 const [index,setIndex]=useState(0);
 const [showSigned,setShowSigned]=useState(false);
 useEffect(()=>{setIndex(0);setShowSigned(false);},[lesson]);
 const q=questions[index];
 const performed=state.quiz.performed.includes(q.id);
 const answer=state.quiz.answers.find(a=>a.questionId===q.id);
 const pending=state.results.some(r=>r.disposition==="pending");
 const scored=questions.filter(q=>state.quiz.answers.some(a=>a.questionId===q.id));
 const correct=state.quiz.answers.filter(a=>questions.some(q=>q.id===a.questionId)&&a.correct).length;
 const clip=clips.find(c=>c.id==="quiz-circuit");

 async function experiment() {
  const s=state.scenes[lesson];
  if(s.lesson==="circuit") {
   if(s.tripped){const r=await p.act("/api/action",{lesson,action:"circuit.reset"});if(!r)return;}
   if(q.id==="c2"&&(!s.closed||s.tripped)){const r=await p.act("/api/action",{lesson,action:"circuit.close"});if(!r)return;}
  }
  if(q.id==="w3"&&s.lesson==="water"&&!s.raining){const r=await p.act("/api/action",{lesson,action:"water.rain"});if(!r)return;}
  await p.manual(q.setup);
 }
 return <div>
  <div className="panel-heading"><span className="eyebrow">CHECK YOUR UNDERSTANDING</span><h2>Interactive assessment</h2><p>Perform each experiment, observe the result, then answer in ASL or select an option.</p></div>
  <div className="quiz-nav">{questions.map((item,i)=>{const a=state.quiz.answers.find(a=>a.questionId===item.id);return <button key={item.id} className={(i===index?"active ":"")+(a?(a.correct?"correct":"incorrect"):"")} onClick={()=>{setIndex(i);setShowSigned(false);}}>Question {i+1}{a&&(a.correct?<Check size={13}/>:<X size={13}/>)}</button>;})}</div>
  <div className="score"><span>{LESSONS[lesson].short}</span><strong>{correct} / {questions.length}</strong></div>
  <div className={"quiz-task "+(performed?"done":"")}>
   <span className="eyebrow">{performed?"EXPERIMENT COMPLETED":"STEP 1 · EXPERIMENT"}</span>
   <p>{q.task}</p>
   <button className="btn full" disabled={busy||pending} onClick={()=>void experiment()}>{performed?<RotateCcw size={15}/>:<Play size={15}/>} {q.taskLabel}</button>
  </div>
  <span className="eyebrow">STEP 2 · ANSWER</span>
  <h3 className="quiz-question">{q.prompt}</h3>
  <div className="choice-list">{q.options.map(o=><button key={o.id} className={"quiz-option "+(answer?(o.id===q.correct?"correct":o.id===answer.answer?"incorrect":""):"")} disabled={!performed||!!answer||busy||pending} onClick={()=>void p.act("/api/quiz/answer",{questionId:q.id,answer:o.text})}><span>{o.id.toUpperCase()}</span>{o.text}</button>)}</div>
  {answer&&<div className={"feedback "+(answer.correct?"correct":"incorrect")} role="status"><strong>{answer.correct?"Correct":"Not quite"}</strong><p>{q.explanation}</p></div>}
  {clip&&showSigned&&!answer&&q.id==="c2"&&<div className="question-signing"><div className="eyebrow">STUDENT · SIGNED ANSWER</div><video className="student-question-video" src={clip.video} poster={clip.poster} autoPlay muted loop playsInline controls aria-label="Student answering in ASL"/></div>}
  {!answer&&<div className="quiz-sign">
   <span className="eyebrow">OR ANSWER IN ASL</span>
   {clip&&q.id==="c2"&&<button className="btn full" disabled={!performed||busy||pending} onClick={()=>{setShowSigned(true);void p.run({clipId:clip.id},{purpose:"quiz",questionId:q.id});}}><Play size={15}/>Play signed answer</button>}
   <Capture health={p.health} consent={!!state.consent} disabled={!performed||busy||pending} requestConsent={p.requestConsent} onVideo={video=>void p.run({video},{purpose:"quiz",questionId:q.id})} onError={m=>p.notify(m,"error")} registerStop={()=>{}}/>
   <p className="fine"><ShieldCheck size={13}/>Uncertain or conflicting answers require confirmation before scoring.</p>
  </div>}
  <div className="button-row spacer">
   {index<questions.length-1?<button className="btn primary full" onClick={()=>setIndex(index+1)}>Next question</button>:<span className="fine">{scored.length===questions.length?"Assessment complete.":"Complete the remaining questions."}</span>}
  </div>
  <button className="text-btn spacer" disabled={busy||pending} onClick={()=>void p.act("/api/quiz/reset",{lesson}).then(()=>setIndex(0))}><RotateCcw size={14}/>Restart this lesson's assessment</button>
 </div>;
}
