import { ACTION_MAP, DEFAULT_THRESHOLD, LESSON_IDS, QUIZZES, initialState, isActionId, parseCommand, parseQuizAnswer, transition, type DemoClip, type LessonId, type Purpose } from "../shared/lessons";
import { intentOf, price, runCascade } from "../shared/cascade";
import { exportCaptions } from "../shared/captions";
import type { Job, PendingResult, SessionData } from "../server/types";

export function asset(path:string):string {
 return import.meta.env.BASE_URL+path.replace(/^\/+/,"");
}
export function loadManifest():Promise<{clips:DemoClip[]}> {
 if(!manifest)manifest=fetch(asset("demo/manifest.json")).then(async r=>{
  if(!r.ok)throw new Error("Could not load the recorded ASL lessons.");
  const m=await r.json();
  return {clips:(m.clips as DemoClip[]).map(c=>({...c,video:asset(c.video),poster:asset(c.poster)}))};
 }).catch(e=>{manifest=null;throw e;});
 return manifest;
}
let manifest:Promise<{clips:DemoClip[]}>|null=null;

const fresh=():SessionData=>({
 consent:null,scenes:{circuit:initialState("circuit"),solar:initialState("solar"),water:initialState("water")},
 transcripts:[],questions:[],snapshots:[],results:[],metrics:[],quiz:{performed:[],answers:[]}
});
class Fail extends Error {
 constructor(public code:string,message:string,public status=422){super(message);}
}
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
const uid=()=>crypto.randomUUID();
const text=(v:unknown,max=1000)=>{
 if(typeof v!=="string"||!v.trim()||v.trim().length>max)throw new Fail("invalid_input","Enter valid text.");
 return v.trim();
};
const lessonOf=(v:unknown):LessonId=>{
 if(!LESSON_IDS.includes(v as LessonId))throw new Fail("invalid_lesson","Unknown lesson.");
 return v as LessonId;
};

/** Browser-only classroom used by static hosting. It never calls Sign-Speak or opens a camera. */
export class StaticClassroom {
 private data=fresh();
 private jobs=new Map<string,Job>();
 private idem=new Map<string,{body:string;response:unknown}>();
 private generation=0;
 constructor(private clips:()=>Promise<DemoClip[]>,private delay=180){}

 private state(){return {...structuredClone(this.data),jobs:[...this.jobs.values()].filter(j=>j.status==="running"),pendingRemoteFiles:0};}
 private addTranscript(t:Omit<SessionData["transcripts"][number],"id"|"start"|"end"|"createdAt"|"edited"|"original"> & {duration?:number}) {
  const last=this.data.transcripts.at(-1);
  const start=last?last.end+.25:0;
  const duration=Math.max(1,t.duration??Math.min(12,t.text.split(/\s+/).length*.45));
  const {duration:_,...rest}=t;
  void _;
  this.data.transcripts.push({...rest,id:uid(),start,end:start+duration,original:t.text,edited:false,createdAt:Date.now()});
  if(this.data.transcripts.length>500)this.data.transcripts.shift();
 }
 private apply(lesson:LessonId,action:unknown) {
  const r=transition(this.data.scenes[lesson],action);
  if(r.ok) {
   this.data.scenes[lesson]=r.state;
   for(const q of QUIZZES)if(q.lesson===lesson&&q.setup===action&&!this.data.quiz.performed.includes(q.id))this.data.quiz.performed.push(q.id);
  }
  return r;
 }
 private checkQuiz(lesson:LessonId,id?:string) {
  const q=QUIZZES.find(q=>q.id===id&&q.lesson===lesson);
  if(!q)throw new Fail("invalid_question","Unknown quiz question.");
  if(!this.data.quiz.performed.includes(q.id))throw new Fail("quiz_task_required","Complete the 3D experiment before answering.",409);
  if(this.data.quiz.answers.some(a=>a.questionId===q.id))throw new Fail("already_scored","This question has already been scored.",409);
  return q;
 }
 private commit(r:PendingResult,value:string) {
  const intent=intentOf(r.lesson,value,r.purpose,r.questionId);
  if(r.purpose!=="question"&&!intent)throw new Fail("unrecognized_intent","Choose or enter a supported command or answer for this lesson.");
  if(r.purpose==="question"&&!value.trim())throw new Fail("empty_question","The question is empty.");
  if(r.purpose==="quiz")this.checkQuiz(r.lesson,r.questionId);
  r.final={...r.final,text:value};r.intent=intent;
  this.addTranscript({lesson:r.lesson,text:value,speaker:r.purpose==="lesson"?"Teacher":"Student",source:"replay",
   confidence:r.final.confidence,model:r.final.model,segmentId:r.final.segments[0]?.id,duration:r.metrics.find(m=>m.inputSeconds>0)?.inputSeconds});
  if(r.purpose==="lesson") {
   const tr=this.apply(r.lesson,intent);
   r.disposition=tr.ok?"executed":"blocked";r.message=tr.message;
  }else if(r.purpose==="question") {
   this.data.questions.push({id:uid(),lesson:r.lesson,text:value,source:"replay",createdAt:Date.now(),status:"open"});
   r.disposition="recorded";r.message="Question added to the teacher's queue.";
  }else {
   const q=QUIZZES.find(q=>q.id===r.questionId)!;
   const correct=intent===q.correct;
   this.data.quiz.answers.push({questionId:q.id,answer:intent!,correct,source:"replay"});
   r.disposition="recorded";r.message=(correct?"Correct. ":"Not quite. ")+q.explanation;
  }
 }

 async request(path:string,options:{method?:string;body?:unknown;key?:string}={}):Promise<Response> {
  try{return await this.handle(path,options);}
  catch(e) {
   if(e instanceof Fail)return json({error:{code:e.code,message:e.message}},e.status);
   throw e;
  }
 }
 private async handle(path:string,o:{method?:string;body?:unknown;key?:string}):Promise<Response> {
  const method=o.method??(o.body!==undefined?"POST":"GET");
  const url=new URL(path.replace(/^\/api(?=\/)/,""),"http://static.local");
  const p=url.pathname;
  const b=(o.body??{}) as Record<string,any>;
  const d=this.data;
  const pending=()=>d.results.some(r=>r.disposition==="pending");
  const running=()=>[...this.jobs.values()].some(j=>j.status==="running");

  if(p==="/health")return json({ok:true,service:"chiral",apiConfigured:false,local:false,liveAllowed:false,captureAllowed:false,demoClips:(await this.clips()).length,static:true});
  if(p==="/state")return json(this.state());
  if(p==="/session/data"&&method==="DELETE") {
   this.generation++;this.data=fresh();this.jobs.clear();this.idem.clear();
   return json({deleted:true,localDeleted:true,remoteDeleted:0,remoteFailures:0,remainingRemoteFiles:0,consentRevoked:true});
  }
  if(p==="/consent")throw new Fail("public_live_disabled","The public demo uses recorded Sign-Speak videos only.",403);
  if(p.startsWith("/realtime")||p.startsWith("/media"))throw new Fail("public_live_disabled","Camera and live processing are available in local mode only.",403);

  if(p==="/action"&&method==="POST") {
   if(pending()||running())throw new Fail("confirmation_pending","Confirm or discard the pending recognition first.",409);
   const lesson=lessonOf(b.lesson);
   const action=b.action??(typeof b.text==="string"?parseCommand(lesson,b.text):null);
   if(!isActionId(action))throw new Fail("unknown_action","This is not a supported lesson command.");
   const r=this.apply(lesson,action);
   if(!r.ok)throw new Fail("transition_blocked",r.message,409);
   this.addTranscript({lesson,text:ACTION_MAP[action].label,speaker:"Teacher",source:"manual",confidence:null});
   return json({state:this.state(),message:r.message});
  }

  if(p==="/recognize"&&method==="POST") {
   if(b.mode!=="replay"||b.video)throw new Fail("public_live_disabled","The public demo only replays recorded Sign-Speak ASL clips.",403);
   const fingerprint=JSON.stringify(b);
   if(o.key&&this.idem.has(o.key)) {
    const old=this.idem.get(o.key)!;
    if(old.body!==fingerprint)throw new Fail("idempotency_conflict","This request key was already used.",409);
    return json(old.response);
   }
   if(pending()||running())throw new Fail("confirmation_pending","Confirm or discard the pending recognition first.",409);
   const lesson=lessonOf(b.lesson);
   const clip=(await this.clips()).find(c=>c.id===b.clipId);
   if(!clip||clip.lesson!==lesson)throw new Fail("clip_not_found","Demo clip not found for this lesson.",404);
   const purpose=(b.purpose??"lesson") as Purpose;
   if(!["lesson","question","quiz"].includes(purpose))throw new Fail("invalid_purpose","Unknown recognition purpose.");
   if(purpose==="quiz")this.checkQuiz(lesson,b.questionId);
   if(this.data!==d)throw new Fail("canceled","Session data was deleted.",409);
   if(pending()||running())throw new Fail("busy","Finish the current operation first.",409);
   const threshold=typeof b.threshold==="number"&&b.threshold>=.5&&b.threshold<=.99?b.threshold:DEFAULT_THRESHOLD;
   const job:Job={id:uid(),kind:"recognition",status:"running",source:"replay",stage:"Preparing",stages:[],createdAt:Date.now()};
   this.jobs.set(job.id,job);
   const generation=this.generation;
   void (async()=>{
    try {
     const result=await runCascade({lesson,purpose,questionId:b.questionId,source:"replay",threshold,strategy:b.strategy==="gaze"?"gaze":"adaptive"},async model=>{
      if(this.delay)await new Promise(r=>setTimeout(r,this.delay));
      if(generation!==this.generation)throw new Error("Canceled");
      const rec=clip.results[model];
      if(!rec)throw new Error("Recorded result unavailable.");
      const cost=price(model,rec.inputSeconds);
      const metric={id:uid(),model,source:"replay" as const,latencyMs:rec.latencyMs,inputSeconds:rec.inputSeconds,costUsd:cost.costUsd,costUnits:cost.costUnits,credits:cost.credits,at:Date.now(),status:"completed" as const};
      this.data.metrics.push(metric);
      job.stage=model;
      return {recognition:{text:rec.text,confidence:rec.confidence,segments:rec.segments,model,jobId:rec.jobId},metric};
     },(model,out)=>{
      job.provisional=out.recognition.text;
      job.stages.push({model,text:out.recognition.text,confidence:out.recognition.confidence,latencyMs:out.metric.latencyMs});
     },uid());
     if(generation!==this.generation)return;
     result.totalLatencyMs=result.metrics.reduce((n,m)=>n+m.latencyMs,0);
     const r:PendingResult={...result,disposition:"pending"};
     this.data.results.push(r);
     if(this.data.results.length>100)this.data.results.shift();
     job.resultId=r.id;
     if(!r.needsConfirmation)this.commit(r,r.final.text);
     job.status="completed";job.stage=r.disposition==="pending"?"Awaiting confirmation":"Completed";
    }catch(e) {
     job.status=generation!==this.generation?"canceled":"failed";
     job.error={code:"replay_failed",message:e instanceof Error?e.message:"Replay failed."};
    }
   })();
   const response={jobId:job.id};
   if(o.key)this.idem.set(o.key,{body:fingerprint,response});
   return json(response,202);
  }

  let m=p.match(/^\/jobs\/([^/]+)$/);
  if(m) {
   const job=this.jobs.get(m[1]);
   if(!job)throw new Fail("not_found","Operation not found.",404);
   return json({job,result:job.resultId?d.results.find(r=>r.id===job.resultId):undefined});
  }
  m=p.match(/^\/results\/([^/]+)\/(confirm|reject)$/);
  if(m&&method==="POST") {
   const r=d.results.find(r=>r.id===m![1]);
   if(!r)throw new Fail("not_found","Recognition not found.",404);
   if(r.disposition!=="pending")throw new Fail("already_resolved","This recognition was already resolved.",409);
   if(m[2]==="confirm")this.commit(r,text(b.text));
   else{r.disposition="rejected";r.message="Discarded without changing the lesson or score.";}
   return json({result:r,state:this.state()});
  }

  if(p==="/quiz/answer"&&method==="POST") {
   if(pending())throw new Fail("confirmation_pending","Resolve the pending recognition first.",409);
   const q=QUIZZES.find(q=>q.id===b.questionId);
   if(!q)throw new Fail("invalid_question","Choose one of the available questions.");
   this.checkQuiz(q.lesson,q.id);
   const answer=parseQuizAnswer(q,text(b.answer));
   if(!answer)throw new Fail("invalid_answer","Choose one of the available answers.");
   const record={questionId:q.id,answer,correct:answer===q.correct,source:"manual" as const};
   d.quiz.answers.push(record);
   this.addTranscript({lesson:q.lesson,text:q.options.find(o=>o.id===answer)!.text,speaker:"Student",source:"manual",confidence:null});
   return json({record,state:this.state()});
  }
  if(p==="/quiz/reset"&&method==="POST") {
   const lesson=lessonOf(b.lesson);
   if(pending())throw new Fail("confirmation_pending","Resolve the pending recognition first.",409);
   const ids=new Set(QUIZZES.filter(q=>q.lesson===lesson).map(q=>q.id));
   d.quiz.answers=d.quiz.answers.filter(a=>!ids.has(a.questionId));
   d.quiz.performed=d.quiz.performed.filter(id=>!ids.has(id));
   return json({state:this.state()});
  }

  if(p==="/questions"&&method==="POST") {
   const lesson=lessonOf(b.lesson),value=text(b.text);
   const question={id:uid(),lesson,text:value,source:"manual" as const,createdAt:Date.now(),status:"open" as const};
   d.questions.push(question);
   this.addTranscript({lesson,text:value,speaker:"Student",source:"manual",confidence:null});
   return json({question,state:this.state()});
  }
  m=p.match(/^\/questions\/([^/]+)$/);
  if(m&&method==="PATCH") {
   const q=d.questions.find(q=>q.id===m![1]);
   if(!q)throw new Fail("not_found","Question not found.",404);
   if(b.text!==undefined)q.text=text(b.text);
   if(b.status==="open"||b.status==="dismissed")q.status=b.status;
   return json({state:this.state()});
  }
  m=p.match(/^\/questions\/([^/]+)\/reply$/);
  if(m&&method==="POST") {
   const q=d.questions.find(q=>q.id===m![1]);
   if(!q)throw new Fail("not_found","Question not found.",404);
   const value=text(b.text);
   if(b.mode==="live")throw new Fail("public_live_disabled","Live avatar generation is available in local mode only.",403);
   const clip=b.mode==="replay"?(await this.clips()).find(c=>c.text===value):undefined;
   if(b.mode==="replay"&&!clip)throw new Fail("replay_unavailable","Choose a recorded reply or send a text reply.");
   if(this.data!==d)throw new Fail("canceled","Session data was deleted.",409);
   q.reply={text:value,source:clip?"replay":"text",video:clip?.video,createdAt:Date.now(),model:clip?.generationModel};
   q.status="answered";
   this.addTranscript({lesson:q.lesson,text:value,speaker:clip?"CHIRAL Avatar":"Teacher",source:clip?"replay":"manual",confidence:null,model:clip?.generationModel,duration:clip?.duration});
   return json({completed:true,questionId:q.id,state:this.state()});
  }

  m=p.match(/^\/transcripts\/([^/]+)$/);
  if(m) {
   const t=d.transcripts.find(t=>t.id===m![1]);
   if(!t)throw new Fail("not_found","Transcript not found.",404);
   if(method==="DELETE")d.transcripts=d.transcripts.filter(x=>x.id!==t.id);
   else if(method==="PATCH") {
    if(b.sendFeedback)throw new Fail("feedback_unavailable","Feedback can only be sent from a live local session.");
    t.text=text(b.text);t.edited=t.text!==t.original;
   }else throw new Fail("method_not_allowed","Unsupported operation.",405);
   return json({state:this.state()});
  }
  if(p==="/snapshots"&&method==="POST") {
   if(d.snapshots.length>=30)throw new Fail("limit","Delete a snapshot before saving another.",429);
   const snapshot={id:uid(),name:text(b.name,80),lesson:lessonOf(b.lesson),createdAt:Date.now(),scenes:structuredClone(d.scenes)};
   d.snapshots.push(snapshot);
   return json({snapshot,state:this.state()},201);
  }
  m=p.match(/^\/snapshots\/([^/]+)(\/restore)?$/);
  if(m) {
   const s=d.snapshots.find(s=>s.id===m![1]);
   if(!s)throw new Fail("not_found","Snapshot not found.",404);
   if(method==="DELETE"&&!m[2])d.snapshots=d.snapshots.filter(x=>x.id!==s.id);
   else if(method==="POST"&&m[2]) {
    if(pending()||running())throw new Fail("busy","Finish the current operation before restoring a snapshot.",409);
    d.scenes=structuredClone(s.scenes);
   }else throw new Fail("method_not_allowed","Unsupported operation.",405);
   return json({state:this.state()});
  }
  m=p.match(/^\/export\/(srt|vtt|json)$/);
  if(m) {
   const lesson=url.searchParams.get("lesson");
   const entries=d.transcripts.filter(t=>!lesson||t.lesson===lesson);
   if(m[1]==="json")return json({app:"CHIRAL",version:1,exportedAt:new Date().toISOString(),scenes:d.scenes,transcripts:entries,questions:d.questions,snapshots:d.snapshots,quiz:d.quiz});
   const format=m[1] as "srt"|"vtt";
   return new Response(exportCaptions(entries,format),{headers:{"Content-Type":format==="vtt"?"text/vtt":"application/x-subrip"}});
  }
  throw new Fail("not_supported","This operation is not available in the recorded demo.",501);
 }
}
