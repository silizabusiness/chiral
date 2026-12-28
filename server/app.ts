import express, { type Request, type Response, type NextFunction } from "express";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { ACTION_MAP, DEFAULT_THRESHOLD, LESSON_IDS, QUIZZES, initialState, isActionId, parseCommand, parseQuizAnswer, transition, type CallMetric, type DemoClip, type LessonId, type SceneState } from "../shared/lessons";
import { intentOf, price, runCascade, type IrisModel } from "../shared/cascade";
import { exportCaptions } from "../shared/captions";
import { ApiError, SignSpeak, toRecognition, type Tracked } from "./signspeak";
import type { Job, Media, PendingResult, SessionData } from "./types";

export interface AppOptions {
 apiKey?:()=>string|undefined;
 fetch?:typeof fetch;
 root?:string;
 clips?:DemoClip[];
 pollMs?:number;
 retryMs?:number;
 timeoutMs?:number;
 publicLiveApproved?:boolean;
 publicCaptureApproved?:boolean;
 inferenceLimit?:number;
 requestLimit?:number;
 budgetCredits?:number;
 webhookSecret?:string;
 log?:(entry:Record<string,unknown>)=>void;
 costOverrides?:Record<string,number>;
}

interface Idem {fingerprint:string;response:unknown}
interface Session {
 id:string;data:SessionData;createdAt:number;touched:number;
 tracked:Tracked;media:Map<string,Media>;jobs:Map<string,Job>;
 idem:Map<string,Idem>;tasks:Set<Promise<void>>;controller:AbortController;
 inferenceTimes:number[];requestTimes:number[];deleting:boolean;
 realtime:Map<string,{createdAt:number}>;
}
const lessonSchema=z.enum(["circuit","solar","water"]);
const fresh=():SessionData=>({
 consent:null,scenes:{circuit:initialState("circuit"),solar:initialState("solar"),water:initialState("water")},
 transcripts:[],questions:[],snapshots:[],results:[],metrics:[],quiz:{performed:[],answers:[]}
});
const hash=(v:unknown)=>createHash("sha256").update(typeof v==="string"?v:JSON.stringify(v)).digest("hex");

export function verifyWebhook(raw:Buffer,headers:Record<string,string|undefined>,secret:string,now=Date.now()):boolean {
 const id=headers["webhook-id"],ts=headers["webhook-timestamp"],sig=headers["webhook-signature"];
 if(!id||!ts||!sig||!/^\d+$/.test(ts))return false;
 if(Math.abs(now/1000-Number(ts))>300)return false;
 const key=Buffer.from(secret.startsWith("whsec_")?secret.slice(6):secret,"base64");
 const expected=createHmac("sha256",key).update(id+"."+ts+".").update(raw).digest();
 return sig.split(" ").some(part=>{
  if(!part.startsWith("v1,"))return false;
  const actual=Buffer.from(part.slice(3),"base64");
  return actual.length===expected.length&&timingSafeEqual(actual,expected);
 });
}

export function detectVideo(data:Buffer):string|null {
 if(data.length<12)return null;
 if(data.subarray(4,8).toString("ascii")==="ftyp")return data.subarray(8,12).toString("ascii")==="qt  "?"video/quicktime":"video/mp4";
 if(data[0]===0x1a&&data[1]===0x45&&data[2]===0xdf&&data[3]===0xa3)return "video/webm";
 return null;
}

export function isLocalRequest(req:Request):boolean {
 const addr=req.socket.remoteAddress??"";
 const loopback=addr==="127.0.0.1"||addr==="::1"||addr==="::ffff:127.0.0.1";
 const host=(req.headers.host??"").toLowerCase();
 const localHost=/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
 const forwarded=["forwarded","x-forwarded-for","x-forwarded-host","x-real-ip","cf-connecting-ip"].some(h=>req.headers[h]!==undefined);
 return loopback&&localHost&&!forwarded;
}

export function createApp(options:AppOptions={}) {
 const app=express();
 const root=options.root??process.cwd();
 const client=new SignSpeak({apiKey:options.apiKey??(()=>process.env.SIGN_SPEAK_API_KEY),fetch:options.fetch,pollMs:options.pollMs,retryMs:options.retryMs,timeoutMs:options.timeoutMs});
 const sessions=new Map<string,Session>();
 const webhookSeen=new Map<string,number>();
 const sessionCreations=new Map<string,number[]>();
 const log=options.log??(()=>{});
 let spentCredits=0;
 const budget=options.budgetCredits??20;
 const inferenceLimit=options.inferenceLimit??20;
 const requestLimit=options.requestLimit??600;

 function clips():DemoClip[] {
  if(options.clips)return options.clips;
  const p=resolve(root,"public/demo/manifest.json");
  if(!existsSync(p))return [];
  try{return JSON.parse(readFileSync(p,"utf8")).clips as DemoClip[];}catch{return [];}
 }
 function policy(req:Request) {
  const local=isLocalRequest(req);
  const liveAllowed=local||!!options.publicLiveApproved;
  const captureAllowed=local||(!!options.publicLiveApproved&&!!options.publicCaptureApproved);
  return {local,liveAllowed,captureAllowed};
 }
 function requireLive(req:Request,s:Session,capture=false) {
  const p=policy(req);
  if(!p.liveAllowed||(capture&&!p.captureAllowed))throw new ApiError(403,"public_live_disabled","Live processing is restricted to local mode until Sign-Speak approves public use. Use the recorded demo.");
  if(!client.configured)throw new ApiError(503,"api_not_configured","No Sign-Speak API key is configured on the server.");
  if(!s.data.consent)throw new ApiError(403,"consent_required","Explicit consent is required before sending video or text to Sign-Speak.");
 }
 function rate(times:number[],limit:number,window=60000) {
  const now=Date.now();
  while(times.length&&times[0]<=now-window)times.shift();
  if(times.length>=limit)throw new ApiError(429,"rate_limited","Too many requests. Please wait a moment and try again.");
  times.push(now);
 }
 function cleanupSessions() {
  const now=Date.now();
  for(const [id,s] of sessions)if(now-s.touched>2*60*60*1000&&!s.tasks.size) {
   sessions.delete(id);
   void erase(s).catch(()=>{});
  }
 }
 const timer=setInterval(cleanupSessions,10*60*1000);timer.unref();

 app.disable("x-powered-by");
 app.use((req,res,next)=>{
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Referrer-Policy","no-referrer");
  res.setHeader("X-Frame-Options","DENY");
  res.setHeader("Permissions-Policy","camera=(self), microphone=()");
  res.setHeader("Content-Security-Policy","default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' https://api.sign-speak.com; font-src 'self' data:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if(req.path.startsWith("/api")) {
   res.setHeader("Cache-Control","no-store");
   const origin=req.headers.origin;
   if(origin&&req.path!=="/api/webhooks/sign-speak") {
    let allowed=false;
    try {
     const o=new URL(origin);
     allowed=o.host===req.headers.host;
     if(isLocalRequest(req)&&["localhost","127.0.0.1","[::1]"].includes(o.hostname)&&["5173","4173"].includes(o.port))allowed=true;
    }catch{}
    if(!allowed){res.status(403).json({error:{code:"origin_rejected",message:"Cross-origin requests are not allowed."}});return;}
   }
  }
  next();
 });

 app.post("/api/webhooks/sign-speak",express.raw({type:"application/json",limit:"256kb"}), (req,res)=>{
  const secret=options.webhookSecret??process.env.SIGN_SPEAK_WEBHOOK_SECRET;
  if(!secret)throw new ApiError(503,"webhook_not_configured","Webhook verification is not configured.");
  const headers:Record<string,string|undefined>={};
  for(const h of ["webhook-id","webhook-timestamp","webhook-signature"]){const v=req.headers[h];headers[h]=typeof v==="string"?v:undefined;}
  if(!Buffer.isBuffer(req.body)||!verifyWebhook(req.body,headers,secret))throw new ApiError(401,"invalid_signature","Invalid webhook signature.");
  const id=headers["webhook-id"]!;
  if(webhookSeen.has(id)){res.json({received:true,duplicate:true});return;}
  let event:any;
  try{event=JSON.parse(req.body.toString("utf8"));}catch{throw new ApiError(400,"invalid_json","Invalid webhook JSON.");}
  webhookSeen.set(id,Date.now());
  if(webhookSeen.size>2000)webhookSeen.delete(webhookSeen.keys().next().value!);
  const resource=event?.data;
  if(resource?.id&&["completed","failed","canceled"].includes(resource.status)) {
   for(const s of sessions.values()) {
    const tracked=s.tracked.jobs.get(resource.id);
    if(tracked) {
     tracked.terminal=true;
     if(resource.output?.file_id)s.tracked.files.add(resource.output.file_id);
    }
   }
  }
  res.json({received:true});
 });

 app.use("/api",express.json({limit:"21mb"}));

 app.get("/api/health",(req,res)=>{
  res.json({ok:true,service:"chiral",apiConfigured:client.configured,...policy(req),models:["iris.5.glimpse","iris.5.glance","iris.5.gaze"],threshold:DEFAULT_THRESHOLD,demoClips:clips().length});
 });

 app.post("/api/session",(req,res)=>{
  const ip=req.socket.remoteAddress??"unknown";
  const times=sessionCreations.get(ip)??[];
  rate(times,120);sessionCreations.set(ip,times);
  if(sessions.size>=500)throw new ApiError(503,"capacity","The classroom is at capacity. Try again later.");
  const id=randomBytes(32).toString("base64url");
  sessions.set(id,{id,data:fresh(),createdAt:Date.now(),touched:Date.now(),tracked:{files:new Set(),jobs:new Map()},media:new Map(),jobs:new Map(),idem:new Map(),tasks:new Set(),controller:new AbortController(),inferenceTimes:[],requestTimes:[],deleting:false,realtime:new Map()});
  res.status(201).json({token:id});
 });

 app.use("/api",(req,res,next)=>{
  const auth=req.headers.authorization??"";
  const token=auth.startsWith("Bearer ")?auth.slice(7):"";
  const s=sessions.get(token);
  if(!s)throw new ApiError(401,"session_required","Classroom session expired or missing.");
  s.touched=Date.now();
  if(req.method!=="DELETE")rate(s.requestTimes,requestLimit);
  if(s.deleting)throw new ApiError(409,"deletion_in_progress","Session data is being deleted.");
  res.locals.session=s;next();
 });
 const S=(res:Response):Session=>res.locals.session as Session;

 function publicState(s:Session) {
  return {...s.data,jobs:[...s.jobs.values()].filter(j=>j.status==="running"),pendingRemoteFiles:s.tracked.files.size};
 }
 app.get("/api/state",(_req,res)=>{res.json(publicState(S(res)));});

 app.post("/api/consent",(req,res)=>{
  const body=z.object({accepted:z.literal(true),signerConsent:z.literal(true),terms:z.literal(true)}).strict().parse(req.body);
  const s=S(res);
  s.data.consent={acceptedAt:Date.now(),version:"2026-12-28"};
  void body;
  res.json({consent:s.data.consent});
 });

 async function erase(s:Session) {
  s.deleting=true;
  s.controller.abort();
  try {
   await Promise.allSettled([...s.tasks]);
   let failed=0;
   for(const [id,j] of s.tracked.jobs) {
    if(!j.terminal) {
     try {
      await client.cancel(j.kind,id);
      const current=await client.request<any>("GET","/sign/"+j.kind+"/"+encodeURIComponent(id));
      if(current?.output?.file_id)s.tracked.files.add(current.output.file_id);
      if(current?.caption_file?.file_id)s.tracked.files.add(current.caption_file.file_id);
      j.terminal=true;
     }catch(e){if(!(e instanceof ApiError&&e.status===404))failed++;}
    } else if(j.kind==="generations") {
     // A generation may have completed concurrently with cancellation.
     try {
      const current=await client.request<any>("GET","/sign/generations/"+encodeURIComponent(id));
      if(current?.output?.file_id&&!deletedFiles.has(current.output.file_id))s.tracked.files.add(current.output.file_id);
     }catch(e){if(!(e instanceof ApiError&&e.status===404))failed++;}
    }
   }
   for(const callId of s.realtime.keys()) {
    try{await client.request("DELETE","/realtime/calls/"+encodeURIComponent(callId));s.realtime.delete(callId);}
    catch(e){if(e instanceof ApiError&&e.status===404)s.realtime.delete(callId);else failed++;}
   }
   let remoteDeleted=0;
   for(const id of [...s.tracked.files]) {
    try{await client.deleteFile(id);s.tracked.files.delete(id);deletedFiles.add(id);remoteDeleted++;}
    catch{failed++;}
   }
   for(const [id,j] of s.tracked.jobs)if(j.terminal&&!failed)s.tracked.jobs.delete(id);
   s.data=fresh();s.media.clear();s.jobs.clear();s.idem.clear();
   return {deleted:true,localDeleted:true,remoteDeleted,remoteFailures:failed,remainingRemoteFiles:s.tracked.files.size,consentRevoked:true};
  } finally {
   s.controller=new AbortController();s.deleting=false;
  }
 }
 const deletedFiles=new Set<string>();
 const preparedRealtime=new Map<string,{secret:string;expires:number}>();
 app.delete("/api/session/data",async(_req,res)=>{
  const result=await erase(S(res));
  res.status(result.remoteFailures?207:200).json(result);
 });

 function idempotent(req:Request,res:Response,operation:string,fn:()=>{status:number;body:unknown}) {
  const s=S(res);
  const key=req.headers["idempotency-key"];
  if(typeof key!=="string"||!/^[\x21-\x7e]{1,200}$/.test(key))throw new ApiError(400,"idempotency_required","A valid Idempotency-Key header is required.");
  const fingerprint=hash({operation,body:req.body});
  const old=s.idem.get(key);
  if(old) {
   if(old.fingerprint!==fingerprint)throw new ApiError(422,"idempotency_key_reused","This idempotency key was already used for a different request.");
   res.setHeader("Idempotent-Replayed","true");res.status(200).json(old.response);return;
  }
  if(s.idem.size>=300)throw new ApiError(429,"session_limit","Session limit reached. Delete session data to start again.");
  const out=fn();
  s.idem.set(key,{fingerprint,response:out.body});
  res.status(out.status).json(out.body);
 }

 function beginJob(s:Session,kind:Job["kind"],source:Job["source"]) {
  if([...s.jobs.values()].some(j=>j.status==="running"))throw new ApiError(409,"busy","Wait for the current operation to finish.");
  rate(s.inferenceTimes,inferenceLimit);
  if(source==="live"&&spentCredits>=budget)throw new ApiError(429,"budget_exceeded","The server's live API budget has been reached. Recorded demos remain available.");
  const job:Job={id:randomUUID(),kind,status:"running",source,stage:"Preparing",stages:[],createdAt:Date.now()};
  s.jobs.set(job.id,job);
  if(s.jobs.size>100)for(const [id,j] of s.jobs){if(j.status!=="running"){s.jobs.delete(id);break;}}
  return job;
 }
 function launch(s:Session,job:Job,fn:(signal:AbortSignal)=>Promise<void>) {
  const signal=s.controller.signal;
  const task=(async()=>{
   try{await fn(signal);if(job.status==="running")job.status="completed";}
   catch(e) {
    if(signal.aborted||(e instanceof Error&&e.name==="AbortError")){job.status="canceled";job.stage="Canceled";}
    else {
     job.status="failed";job.stage="Failed";
     job.error=e instanceof ApiError?{code:e.code,message:e.message}:{code:"internal_error",message:"The operation could not be completed."};
     log({event:"job_failed",job:job.id,code:job.error.code});
    }
   }
  })();
  s.tasks.add(task);void task.finally(()=>s.tasks.delete(task));
 }
 function metric(s:Session,m:Omit<CallMetric,"id"|"at"|"costUsd"|"costUnits">):CallMetric {
  const p=price(m.model,m.inputSeconds,options.costOverrides);
  const out:CallMetric={...m,id:randomUUID(),at:Date.now(),costUsd:p.costUsd,costUnits:p.costUnits,credits:p.credits};
  s.data.metrics.push(out);
  if(s.data.metrics.length>1000)s.data.metrics.shift();
  if(m.source==="live")spentCredits+=p.credits;
  log({event:"inference",model:m.model,source:m.source,latencyMs:m.latencyMs,inputSeconds:m.inputSeconds,estimatedUsd:p.costUsd,status:m.status});
  return out;
 }

 function addTranscript(s:Session,t:Omit<import("./types").Transcript,"id"|"start"|"end"|"createdAt"|"edited"|"original"> & {duration?:number}) {
  const last=s.data.transcripts.at(-1);
  const start=last?last.end+.25:0;
  const duration=Math.max(1,t.duration??Math.min(12,t.text.split(/\s+/).length*.45));
  const {duration:_,...rest}=t;
  const entry={...rest,id:randomUUID(),start,end:start+duration,original:t.text,edited:false,createdAt:Date.now()};
  s.data.transcripts.push(entry);
  if(s.data.transcripts.length>500)s.data.transcripts.shift();
  return entry;
 }

 function applyAction(s:Session,lesson:LessonId,action:unknown) {
  const result=transition(s.data.scenes[lesson],action);
  if(result.ok) {
   s.data.scenes[lesson]=result.state;
   if(isActionId(action))for(const q of QUIZZES)if(q.lesson===lesson&&q.setup===action&&!s.data.quiz.performed.includes(q.id))s.data.quiz.performed.push(q.id);
  }
  return result;
 }

 function commit(s:Session,r:PendingResult,text:string,confirmed:boolean) {
  const intent=intentOf(r.lesson,text,r.purpose,r.questionId);
  if(r.purpose!=="question"&&!intent)throw new ApiError(422,"unrecognized_intent","Choose or enter a supported command or answer for this lesson.");
  if(r.purpose==="question"&&!text.trim())throw new ApiError(422,"empty_question","The question is empty.");
  if(r.purpose==="quiz") {
   const q=QUIZZES.find(q=>q.id===r.questionId)!;
   if(!s.data.quiz.performed.includes(q.id))throw new ApiError(409,"quiz_task_required","Complete the 3D experiment before answering.");
   if(s.data.quiz.answers.some(a=>a.questionId===q.id))throw new ApiError(409,"already_scored","This question has already been scored.");
  }
  r.final={...r.final,text};
  r.intent=intent;
  const duration=r.metrics.find(m=>m.inputSeconds>0)?.inputSeconds;
  addTranscript(s,{lesson:r.lesson,text,speaker:r.purpose==="lesson"?"Teacher":"Student",source:r.source,confidence:r.final.confidence,model:r.final.model,segmentId:r.final.segments[0]?.id,duration});
  if(r.purpose==="lesson") {
   const tr=applyAction(s,r.lesson,intent);
   r.disposition=tr.ok?"executed":"blocked";r.message=tr.message;
  } else if(r.purpose==="question") {
   s.data.questions.push({id:randomUUID(),lesson:r.lesson,text,source:r.source,createdAt:Date.now(),status:"open"});
   r.disposition="recorded";r.message="Question added to the teacher's queue.";
  } else {
   const q=QUIZZES.find(q=>q.id===r.questionId)!;
   const correct=intent===q.correct;
   s.data.quiz.answers.push({questionId:q.id,answer:intent!,correct,source:r.source});
   r.disposition="recorded";r.message=(correct?"Correct. ":"Not quite. ")+q.explanation;
  }
  void confirmed;
 }

 const recognitionSchema=z.object({
  mode:z.enum(["live","replay"]),lesson:lessonSchema,
  purpose:z.enum(["lesson","question","quiz"]).default("lesson"),
  questionId:z.string().max(20).optional(),
  clipId:z.string().max(80).optional(),
  video:z.object({data:z.string().max(21*1024*1024),mime:z.string().max(100),duration:z.number().positive().max(120).optional()}).strict().optional(),
  strategy:z.enum(["adaptive","gaze"]).default("adaptive"),
  threshold:z.number().min(.5).max(.99).default(DEFAULT_THRESHOLD),
 }).strict().refine(v=>!!v.clipId!==!!v.video,{message:"Provide exactly one clip or video."});

 app.post("/api/recognize",(req,res)=>{
  const s=S(res);
  const b=recognitionSchema.parse(req.body);
  let video:Buffer|undefined,mime:string|undefined;
  const clip=b.clipId?clips().find(c=>c.id===b.clipId):undefined;
  if(b.clipId&&!clip)throw new ApiError(404,"clip_not_found","Demo clip not found.");
  if(clip&&clip.lesson!==b.lesson)throw new ApiError(422,"clip_lesson_mismatch","This clip belongs to a different lesson.");
  if(b.mode==="replay"&&!clip)throw new ApiError(422,"replay_clip_required","Replay requires a recorded demo clip.");
  if(b.video) {
   if(!/^[A-Za-z0-9+/]+={0,2}$/.test(b.video.data))throw new ApiError(400,"invalid_video","Video data is not valid base64.");
   video=Buffer.from(b.video.data,"base64");
   if(video.length>15*1024*1024)throw new ApiError(413,"video_too_large","Videos must be 15 MB or smaller.");
   mime=detectVideo(video)??undefined;
   if(!mime)throw new ApiError(415,"unsupported_video","Upload an MP4, MOV or WebM video.");
  }
  if(b.mode==="live")requireLive(req,s,!!b.video);
  if(b.purpose==="quiz") {
   const q=QUIZZES.find(q=>q.id===b.questionId&&q.lesson===b.lesson);
   if(!q)throw new ApiError(422,"invalid_question","Unknown quiz question.");
   if(!s.data.quiz.performed.includes(q.id))throw new ApiError(409,"quiz_task_required","Complete the 3D experiment before answering.");
   if(s.data.quiz.answers.some(a=>a.questionId===q.id))throw new ApiError(409,"already_scored","This question has already been scored.");
  }
  if(b.mode==="replay"&&clip) {
   const needed=b.strategy==="gaze"?["iris.5.gaze"]:["iris.5.glimpse","iris.5.glance"];
   if(needed.some(m=>!clip.results[m]))throw new ApiError(422,"replay_unavailable","No recorded recognition is available for this clip.");
  }
  idempotent(req,res,"recognize",()=>{
   if(s.data.results.some(r=>r.disposition==="pending"))throw new ApiError(409,"confirmation_pending","Confirm or discard the pending recognition first.");
   const job=beginJob(s,"recognition",b.mode);
   launch(s,job,async signal=>{
    let fileId:string|undefined;
    let duration=clip?.duration??b.video?.duration??0;
    try {
     if(b.mode==="live") {
      job.stage="Uploading video";
      if(clip) {
       const name=clip.video.split("/").pop()!;
       video=readFileSync(resolve(root,"public/demo",name));mime="video/mp4";
      }
      const uploaded=await client.upload(video!,mime!,s.tracked,signal);
      fileId=uploaded.id;
      if(uploaded.duration!==null)duration=uploaded.duration;
      if(duration>120)throw new ApiError(413,"video_too_long","Classroom videos must be two minutes or shorter.",true);
     }
     const result=await runCascade({lesson:b.lesson,purpose:b.purpose,questionId:b.questionId,source:b.mode,threshold:b.threshold,strategy:b.strategy},async(model:IrisModel)=>{
      if(signal.aborted)throw Object.assign(new Error("Canceled"),{name:"AbortError"});
      job.stage=model;
      const start=performance.now();
      if(b.mode==="replay") {
       const rec=clip!.results[model];
       if(!rec)throw new ApiError(422,"replay_unavailable","Recorded result unavailable.",true);
       await new Promise(r=>setTimeout(r,options.pollMs===0?0:180));
       if(signal.aborted)throw Object.assign(new Error("Canceled"),{name:"AbortError"});
       const m=metric(s,{model,source:"replay",latencyMs:rec.latencyMs,inputSeconds:rec.inputSeconds,status:"completed"});
       return {recognition:{text:rec.text,confidence:rec.confidence,segments:rec.segments,model,jobId:rec.jobId},metric:m};
      }
      try {
       const out=await client.job("translations",{model,input:{file_id:fileId},response_format:"json",metadata:{app:"chiral",lesson:b.lesson}},s.tracked,signal,randomUUID());
       const seconds=out.usage?.input_seconds;
       const m=metric(s,{model,source:"live",latencyMs:Math.round(performance.now()-start),inputSeconds:seconds??duration,status:"completed",usageEstimated:seconds===undefined});
       return {recognition:toRecognition(out,model),metric:m};
      }catch(e) {
       metric(s,{model,source:"live",latencyMs:Math.round(performance.now()-start),inputSeconds:0,status:"failed"});
       throw e;
      }
     },(model,out)=>{
      job.provisional=out.recognition.text;
      job.stages.push({model,text:out.recognition.text,confidence:out.recognition.confidence,latencyMs:out.metric.latencyMs});
     });
     if(signal.aborted)return;
     if(b.mode==="replay")result.totalLatencyMs=result.metrics.reduce((n,m)=>n+m.latencyMs,0);
     const r:PendingResult={...result,disposition:"pending"};
     s.data.results.push(r);
     if(s.data.results.length>100)s.data.results.shift();
     job.resultId=r.id;
     if(!r.needsConfirmation)commit(s,r,r.final.text,false);
     job.stage=r.disposition==="pending"?"Awaiting confirmation":"Completed";
    } finally {
     if(fileId&&!signal.aborted) {
      try{await client.deleteFile(fileId);s.tracked.files.delete(fileId);deletedFiles.add(fileId);}
      catch{log({event:"remote_cleanup_deferred"});}
     }
    }
   });
   return {status:202,body:{jobId:job.id}};
  });
 });

 app.get("/api/jobs/:id",(req,res)=>{
  const s=S(res),job=s.jobs.get(String(req.params.id));
  if(!job)throw new ApiError(404,"job_not_found","Job not found.");
  res.json({job,result:job.resultId?s.data.results.find(r=>r.id===job.resultId):undefined});
 });

 app.post("/api/results/:id/confirm",(req,res)=>{
  const s=S(res),r=s.data.results.find(r=>r.id===req.params.id);
  if(!r)throw new ApiError(404,"result_not_found","Recognition not found.");
  if(r.disposition!=="pending")throw new ApiError(409,"already_resolved","This recognition has already been resolved.");
  const b=z.object({text:z.string().trim().min(1).max(1000)}).strict().parse(req.body);
  commit(s,r,b.text,true);
  res.json({result:r,state:publicState(s)});
 });
 app.post("/api/results/:id/reject",(req,res)=>{
  const s=S(res),r=s.data.results.find(r=>r.id===req.params.id);
  if(!r)throw new ApiError(404,"result_not_found","Recognition not found.");
  if(r.disposition!=="pending")throw new ApiError(409,"already_resolved","This recognition has already been resolved.");
  r.disposition="rejected";r.message="Discarded without changing the lesson or score.";
  res.json({result:r,state:publicState(s)});
 });

 app.post("/api/action",(req,res)=>{
  const s=S(res);
  const b=z.object({lesson:lessonSchema,action:z.string().max(80).optional(),text:z.string().max(300).optional()}).strict().parse(req.body);
  if(s.data.results.some(r=>r.disposition==="pending"))throw new ApiError(409,"confirmation_pending","Confirm or discard the pending recognition first.");
  const action=b.action??(b.text?parseCommand(b.lesson,b.text):null);
  if(!isActionId(action))throw new ApiError(422,"unknown_action","This is not a supported lesson command.");
  const tr=applyAction(s,b.lesson,action);
  if(!tr.ok)throw new ApiError(409,"transition_blocked",tr.message);
  addTranscript(s,{lesson:b.lesson,text:ACTION_MAP[action].label,speaker:"Teacher",source:"manual",confidence:null});
  res.json({state:publicState(s),message:tr.message});
 });

 app.post("/api/quiz/answer",(req,res)=>{
  const s=S(res);
  const b=z.object({questionId:z.string(),answer:z.string().max(300)}).strict().parse(req.body);
  const q=QUIZZES.find(q=>q.id===b.questionId);
  if(!q)throw new ApiError(404,"invalid_question","Unknown quiz question.");
  if(!s.data.quiz.performed.includes(q.id))throw new ApiError(409,"quiz_task_required","Complete the 3D experiment before answering.");
  if(s.data.quiz.answers.some(a=>a.questionId===q.id))throw new ApiError(409,"already_scored","This question has already been scored.");
  if(s.data.results.some(r=>r.disposition==="pending"))throw new ApiError(409,"confirmation_pending","Resolve the pending recognition first.");
  const answer=parseQuizAnswer(q,b.answer);
  if(!answer)throw new ApiError(422,"invalid_answer","Choose one of the available answers.");
  const record={questionId:q.id,answer,correct:answer===q.correct,source:"manual" as const};
  s.data.quiz.answers.push(record);
  addTranscript(s,{lesson:q.lesson,text:q.options.find(o=>o.id===answer)!.text,speaker:"Student",source:"manual",confidence:null});
  res.json({record,state:publicState(s)});
 });
 app.post("/api/quiz/reset",(req,res)=>{
  const s=S(res);const b=z.object({lesson:lessonSchema}).strict().parse(req.body);
  const ids=new Set(QUIZZES.filter(q=>q.lesson===b.lesson).map(q=>q.id));
  if(s.data.results.some(r=>r.disposition==="pending"&&r.purpose==="quiz"))throw new ApiError(409,"confirmation_pending","Resolve the pending quiz answer first.");
  s.data.quiz.answers=s.data.quiz.answers.filter(a=>!ids.has(a.questionId));
  s.data.quiz.performed=s.data.quiz.performed.filter(id=>!ids.has(id));
  res.json({state:publicState(s)});
 });

 app.post("/api/questions",(req,res)=>{
  const s=S(res);
  const b=z.object({lesson:lessonSchema,text:z.string().trim().min(1).max(1000)}).strict().parse(req.body);
  if(s.data.questions.length>=100)throw new ApiError(429,"queue_full","The question queue is full.");
  const q={id:randomUUID(),lesson:b.lesson,text:b.text,source:"manual" as const,createdAt:Date.now(),status:"open" as const};
  s.data.questions.push(q);
  addTranscript(s,{lesson:b.lesson,text:b.text,speaker:"Student",source:"manual",confidence:null});
  res.status(201).json({question:q,state:publicState(s)});
 });
 app.patch("/api/questions/:id",(req,res)=>{
  const s=S(res),q=s.data.questions.find(q=>q.id===req.params.id);
  if(!q)throw new ApiError(404,"question_not_found","Question not found.");
  const b=z.object({status:z.enum(["open","dismissed"]),text:z.string().trim().min(1).max(1000).optional()}).strict().parse(req.body);
  q.status=b.status;if(b.text)q.text=b.text;
  res.json({state:publicState(s)});
 });

 app.post("/api/questions/:id/reply",(req,res)=>{
  const s=S(res),q=s.data.questions.find(q=>q.id===req.params.id);
  if(!q)throw new ApiError(404,"question_not_found","Question not found.");
  const b=z.object({text:z.string().trim().min(1).max(1000),mode:z.enum(["live","replay","text"]),avatar:z.enum(["v2-subject-1","v2-subject-2","v2-subject-3"]).default("v2-subject-2")}).strict().parse(req.body);
  if(b.mode==="live")requireLive(req,s);
  const recorded=b.mode==="replay"?clips().find(c=>c.text===b.text):undefined;
  if(b.mode==="replay"&&!recorded)throw new ApiError(422,"replay_unavailable","No recorded avatar video matches this reply. Choose a recorded reply or send a text reply.");
  idempotent(req,res,"reply:"+q.id,()=>{
   if(b.mode!=="live") {
    q.reply={text:b.text,source:recorded?"replay":"text",video:recorded?.video,createdAt:Date.now(),model:recorded?.generationModel};
    q.status="answered";
    addTranscript(s,{lesson:q.lesson,text:b.text,speaker:recorded?"CHIRAL Avatar":"Teacher",source:recorded?"replay":"manual",confidence:null,duration:recorded?.duration});
    return {status:200,body:{completed:true,questionId:q.id}};
   }
   const job=beginJob(s,"generation","live");job.questionId=q.id;
   launch(s,job,async signal=>{
    job.stage="Selecting avatar model";
    const models=await client.request<{data:{id:string;status:string}[]}>("GET","/models?modality=slg",{signal});
    const active=(models.data??[]).filter(m=>m.status==="active");
    const model=active.find(m=>m.id==="slg.3.md")?.id??active[0]?.id;
    if(!model)throw new ApiError(503,"no_generation_model","No active avatar generation model is available.");
    job.stage="Generating ASL avatar";
    const start=performance.now();
    const out=await client.job("generations",{model,input:{text:b.text},avatar:b.avatar,size:"720p",background:"solid",background_color:"#101216",metadata:{app:"chiral",purpose:"teacher-reply"}},s.tracked,signal,randomUUID());
    if(!out.output?.url)throw new ApiError(502,"missing_output","Sign-Speak completed without a video.");
    const media=await client.download(out.output.url,signal);
    if(signal.aborted)return;
    const mediaId=randomUUID();
    s.media.set(mediaId,media);
    metric(s,{model,source:"live",latencyMs:Math.round(performance.now()-start),inputSeconds:out.usage?.input_seconds??out.output.duration_sec??0,status:"completed"});
    q.reply={text:b.text,source:"live",mediaId,createdAt:Date.now(),model};
    q.status="answered";
    addTranscript(s,{lesson:q.lesson,text:b.text,speaker:"CHIRAL Avatar",source:"live",confidence:null,model,duration:out.output.duration_sec});
    try{await client.deleteFile(out.output.file_id);s.tracked.files.delete(out.output.file_id);deletedFiles.add(out.output.file_id);}catch{}
    job.stage="Completed";
   });
   return {status:202,body:{jobId:job.id}};
  });
 });

 app.get("/api/media/:id",(_req,res)=>{
  const m=S(res).media.get(String(_req.params.id));
  if(!m)throw new ApiError(404,"media_not_found","Video not found.");
  res.setHeader("Content-Type",m.mime);res.send(m.data);
 });

 app.patch("/api/transcripts/:id",async(req,res)=>{
  const s=S(res),t=s.data.transcripts.find(t=>t.id===req.params.id);
  if(!t)throw new ApiError(404,"transcript_not_found","Transcript not found.");
  const b=z.object({text:z.string().trim().min(1).max(1000),sendFeedback:z.boolean().default(false)}).strict().parse(req.body);
  if(b.sendFeedback) {
   requireLive(req,s);
   if(t.source!=="live"||!t.segmentId)throw new ApiError(422,"feedback_unavailable","Feedback can only be sent for a live recognition in this session.");
   await client.request("POST","/feedback",{body:{segment_id:t.segmentId,rating:"bad",correction:b.text},signal:s.controller.signal});
  }
  t.text=b.text;t.edited=t.text!==t.original;
  res.json({state:publicState(s)});
 });
 app.delete("/api/transcripts/:id",(req,res)=>{
  const s=S(res);const before=s.data.transcripts.length;
  s.data.transcripts=s.data.transcripts.filter(t=>t.id!==req.params.id);
  if(before===s.data.transcripts.length)throw new ApiError(404,"transcript_not_found","Transcript not found.");
  res.json({state:publicState(s)});
 });

 app.post("/api/snapshots",(req,res)=>{
  const s=S(res);const b=z.object({name:z.string().trim().min(1).max(80),lesson:lessonSchema}).strict().parse(req.body);
  if(s.data.snapshots.length>=30)throw new ApiError(429,"snapshot_limit","Delete a snapshot before saving another.");
  const snapshot={id:randomUUID(),name:b.name,lesson:b.lesson,createdAt:Date.now(),scenes:structuredClone(s.data.scenes)};
  s.data.snapshots.push(snapshot);res.status(201).json({snapshot,state:publicState(s)});
 });
 app.post("/api/snapshots/:id/restore",(req,res)=>{
  const s=S(res),snap=s.data.snapshots.find(x=>x.id===req.params.id);
  if(!snap)throw new ApiError(404,"snapshot_not_found","Snapshot not found.");
  if(s.data.results.some(r=>r.disposition==="pending")||s.tasks.size)throw new ApiError(409,"busy","Finish the current operation before restoring a snapshot.");
  const scenes={} as Record<LessonId,SceneState>;
  for(const l of LESSON_IDS)scenes[l]=structuredClone(snap.scenes[l]);
  s.data.scenes=scenes;res.json({lesson:snap.lesson,state:publicState(s)});
 });
 app.delete("/api/snapshots/:id",(req,res)=>{
  const s=S(res);s.data.snapshots=s.data.snapshots.filter(x=>x.id!==req.params.id);
  res.json({state:publicState(s)});
 });

 app.get("/api/export/:format",(req,res)=>{
  const s=S(res),format=String(req.params.format);
  const lesson=req.query.lesson;
  const entries=s.data.transcripts.filter(t=>!lesson||t.lesson===lesson);
  if(format==="json"){res.json({app:"CHIRAL",version:1,exportedAt:new Date().toISOString(),scenes:s.data.scenes,transcripts:entries,questions:s.data.questions,snapshots:s.data.snapshots,quiz:s.data.quiz});return;}
  if(format!=="srt"&&format!=="vtt")throw new ApiError(400,"invalid_format","Choose srt, vtt or json.");
  res.setHeader("Content-Type",format==="vtt"?"text/vtt; charset=utf-8":"application/x-subrip; charset=utf-8");
  res.send(exportCaptions(entries,format));
 });


 // WebRTC signaling is proxied through the backend.
 app.post("/api/realtime/ice",async(req,res)=>{
  const s=S(res);requireLive(req,s,true);
  // ICE configuration is obtained together with a single-use client secret.
  // The secret itself remains on the server.
  if(s.realtime.size)throw new ApiError(409,"realtime_active","A live camera session is already open.");
  rate(s.inferenceTimes,inferenceLimit);
  const secret=await client.request<any>("POST","/realtime/client_secrets",{body:{expires_after_seconds:120,session:{modalities:["slr"],slr:{model:"iris.5.glance",interim:{model:"iris.5.glimpse",rate_hz:3},fps:30}}}});
  preparedRealtime.set(s.id,{secret:secret.client_secret.value,expires:Date.now()+110000});
  res.json({iceServers:secret.ice_servers??[]});
 });

 app.post("/api/realtime",async(req,res)=>{
  const s=S(res);requireLive(req,s,true);
  const b=z.object({sdp:z.string().min(10).max(100000)}).strict().parse(req.body);
  if(s.realtime.size)throw new ApiError(409,"realtime_active","A live camera session is already open.");
  rate(s.inferenceTimes,inferenceLimit);
  if(spentCredits>=budget)throw new ApiError(429,"budget_exceeded","The server's live API budget has been reached.");
  const key=req.headers["idempotency-key"];
  if(typeof key!=="string"||!/^[\x21-\x7e]{1,200}$/.test(key))throw new ApiError(400,"idempotency_required","A valid Idempotency-Key header is required.");
  const fingerprint=hash({operation:"realtime",body:b});
  const old=s.idem.get(key);
  if(old) {
   if(old.fingerprint!==fingerprint)throw new ApiError(422,"idempotency_key_reused","This idempotency key was already used for a different request.");
   res.setHeader("Idempotent-Replayed","true");res.json(old.response);return;
  }
  // Reserve a slot to prevent concurrent creation.
  const reservation="pending-"+randomUUID();
  s.realtime.set(reservation,{createdAt:Date.now()});
  try {
   const prepared=preparedRealtime.get(s.id);
   preparedRealtime.delete(s.id);
   if(!prepared||prepared.expires<Date.now())throw new ApiError(409,"realtime_expired","Prepare the live camera connection again.");
   const value=prepared.secret;
   const f=options.fetch??fetch;
   const answer=await f(client.base+"/realtime/calls",{method:"POST",headers:{Authorization:"Bearer "+value,"Content-Type":"application/sdp"},body:b.sdp,signal:AbortSignal.timeout(30000)});
   if(answer.status!==201)throw new ApiError(502,"realtime_failed","Sign-Speak could not open the live camera session.");
   const location=answer.headers.get("Location");
   if(!location)throw new ApiError(502,"realtime_failed","Sign-Speak did not return a call location.");
   const callId=new URL(location,client.base).pathname.split("/").pop()!;
   s.realtime.delete(reservation);
   s.realtime.set(callId,{createdAt:Date.now()});
   if(s.deleting||s.controller.signal.aborted||!s.data.consent) {
    await client.request("DELETE","/realtime/calls/"+encodeURIComponent(callId)).catch(()=>{});
    s.realtime.delete(callId);
    throw new ApiError(409,"consent_revoked","The camera session ended because consent was revoked.");
   }
   const body={callId,sdp:await answer.text()};
   s.idem.set(key,{fingerprint,response:body});
   res.status(201).json(body);
  } finally {s.realtime.delete(reservation);}
 });
 app.delete("/api/realtime/:id",async(req,res)=>{
  const s=S(res),id=String(req.params.id);
  if(!s.realtime.has(id))throw new ApiError(404,"realtime_not_found","Live camera session not found.");
  try{await client.request("DELETE","/realtime/calls/"+encodeURIComponent(id));}
  catch(e){if(!(e instanceof ApiError&&e.status===404))throw e;}
  s.realtime.delete(id);res.json({closed:true});
 });

 app.use("/api",(_req,_res)=>{throw new ApiError(404,"not_found","API endpoint not found.");});
 app.get("/runtime.json",(_req,res)=>{res.setHeader("Cache-Control","no-store");res.json({backend:true});});
 const dist=resolve(root,"dist");
 if(existsSync(dist)) {
  app.use(express.static(dist,{index:"index.html",dotfiles:"deny"}));
  app.get("/",(_req,res)=>{res.sendFile(resolve(dist,"index.html"));});
 }
 app.use((err:any,_req:Request,res:Response,_next:NextFunction)=>{
  if(res.headersSent)return;
  if(err instanceof z.ZodError){res.status(400).json({error:{code:"invalid_request",message:err.issues.map(i=>i.path.join(".")+": "+i.message).join("; ")}});return;}
  if(err instanceof ApiError){
   if(err.status===429)res.setHeader("Retry-After","60");
   res.status(err.status).json({error:{code:err.code,message:err.message}});return;
  }
  if(err?.type==="entity.too.large"){res.status(413).json({error:{code:"payload_too_large",message:"Request is too large."}});return;}
  if(err?.type==="entity.parse.failed"){res.status(400).json({error:{code:"invalid_json",message:"Invalid JSON."}});return;}
  log({event:"server_error",name:err?.name??"Error"});
  res.status(500).json({error:{code:"internal_error",message:"Unexpected server error."}});
 });
 return {app,sessions,close:()=>clearInterval(timer)};
}
