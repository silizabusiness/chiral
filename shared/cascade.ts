import { analyzeCommand, DEFAULT_THRESHOLD, QUIZZES, USD_PER_CREDIT, normalize, parseCommand, parseQuizAnswer, type CascadeResult, type LessonId, type Purpose, type Recognition, type CallMetric, type Source } from "./lessons";

export const IRIS = ["iris.5.glimpse","iris.5.glance","iris.5.gaze"] as const;
export type IrisModel = typeof IRIS[number];

/** Credits per input second, derived from the account's live usage report on 28 Dec 2026. */
export const CREDIT_RATES:Record<string,number>={
 "iris.5.glimpse":0.003333,
 "iris.5.glance":0.008333,
 "iris.5.gaze":0.020000,
 "slg.3.md":0.026667,
};

export function intentOf(lesson:LessonId,text:string,purpose:Purpose="lesson",questionId?:string):string|null {
 if(purpose==="lesson")return parseCommand(lesson,text);
 if(purpose==="quiz") {
  const q=QUIZZES.find(q=>q.id===questionId&&q.lesson===lesson);
  return q?parseQuizAnswer(q,text):null;
 }
 return normalize(text)||null;
}

function similarity(a:string,b:string):number {
 const x=new Set(normalize(a).split(" ").filter(Boolean));
 const y=new Set(normalize(b).split(" ").filter(Boolean));
 if(!x.size&&!y.size)return 1;
 let n=0;for(const w of x)if(y.has(w))n++;
 return n/(x.size+y.size-n);
}
export function agree(a:Recognition,b:Recognition,lesson:LessonId,purpose:Purpose,questionId?:string):boolean {
 if(purpose==="question")return similarity(a.text,b.text)>=.6;
 const ia=intentOf(lesson,a.text,purpose,questionId),ib=intentOf(lesson,b.text,purpose,questionId);
 if(ia!==null||ib!==null)return ia===ib;
 return normalize(a.text)===normalize(b.text);
}
export function lowConfidence(r:Recognition,threshold=DEFAULT_THRESHOLD):boolean {
 return r.confidence===null||!Number.isFinite(r.confidence)||r.confidence<threshold;
}
export function escalationReasons(glimpse:Recognition|null,glance:Recognition,lesson:LessonId,purpose:Purpose,questionId?:string,threshold=DEFAULT_THRESHOLD):string[] {
 const reasons:string[]=[];
 if(lowConfidence(glance,threshold))reasons.push(glance.confidence===null?"Glance returned no confidence score":"Glance confidence is below the threshold");
 if(!glimpse)reasons.push("Provisional Glimpse result is unavailable");
 else if(!agree(glimpse,glance,lesson,purpose,questionId))reasons.push("Glimpse and Glance disagree");
 if(purpose!=="question"&&intentOf(lesson,glance.text,purpose,questionId)===null)reasons.push("Glance did not match a supported classroom intent");
 if(!glance.text.trim())reasons.push("No signing was recognized");
 return reasons;
}

export interface CascadeContext {
 lesson:LessonId;purpose:Purpose;questionId?:string;source:Source;threshold?:number;
 strategy?:"adaptive"|"gaze";
}
export interface StageOutput {recognition:Recognition;metric:CallMetric}

/** Early exit requires a higher score than the minimum acceptance threshold. */
export const FAST_THRESHOLD=.9;

function inferred(r:Recognition,ctx:CascadeContext):boolean {
 return ctx.purpose==="lesson"&&!!analyzeCommand(ctx.lesson,r.text)?.inferred;
}

export async function runCascade(
 ctx:CascadeContext,
 recognize:(model:IrisModel)=>Promise<StageOutput>,
 onStage?:(model:IrisModel,output:StageOutput)=>void,
 id:string=crypto.randomUUID(),
):Promise<CascadeResult> {
 const threshold=ctx.threshold??DEFAULT_THRESHOLD;
 const stages:Recognition[]=[],metrics:CallMetric[]=[];
 const started=performance.now();
 const call=async(m:IrisModel)=>{
  const o=await recognize(m);
  stages.push(o.recognition);metrics.push(o.metric);onStage?.(m,o);
  return o.recognition;
 };
 let final:Recognition,reasons:string[]=[],escalated=false;
 let first:Recognition|null=null,second:Recognition|null=null;
 const intent=(r:Recognition)=>intentOf(ctx.lesson,r.text,ctx.purpose,ctx.questionId);
 const clear=(r:Recognition,min:number)=>
  !!r.text.trim()&&!lowConfidence(r,min)&&intent(r)!==null&&!inferred(r,ctx);

 if(ctx.strategy==="gaze") {
  final=await call("iris.5.gaze");
 } else {
  try {first=await call("iris.5.glimpse");}
  catch(e) {
   if(e instanceof Error&&(e.name==="AbortError"||(e as any).fatal))throw e;
   first=null;
  }

  // A clear, direct structured intent can finish after the least expensive call.
  // Open-ended student questions still require corroboration by a second model.
  if(first&&ctx.purpose!=="question"&&clear(first,Math.max(threshold,FAST_THRESHOLD))) {
   final=first;
  } else {
   if(!first)reasons.push("Provisional Glimpse result is unavailable");
   else if(lowConfidence(first,ctx.purpose==="question"?threshold:Math.max(threshold,FAST_THRESHOLD)))reasons.push("Glimpse confidence is below the early-exit threshold");
   else if(inferred(first,ctx))reasons.push("Glimpse intent was inferred from lesson context");
   else if(intent(first)===null)reasons.push("Glimpse did not match a supported classroom intent");

   second=await call("iris.5.glance");
   final=second;
   let needGaze=false;

   if(ctx.purpose==="question") {
    const legacy=escalationReasons(first,second,ctx.lesson,ctx.purpose,ctx.questionId,threshold);
    for(const r of legacy)if(!reasons.includes(r))reasons.push(r);
    needGaze=legacy.length>0;
   } else {
    const a=first?intent(first):null,b=intent(second);
    if(lowConfidence(second,threshold)){reasons.push("Glance confidence is low or unavailable");needGaze=true;}
    if(b===null||!second.text.trim()){reasons.push("Glance did not match a supported classroom intent");needGaze=true;}
    if(a!==null&&b!==null&&a!==b){reasons.push("Glimpse and Glance disagree");needGaze=true;}
    // An indirect interpretation needs corroboration from an earlier model or Gaze.
    if(inferred(second,ctx)&&a!==b){reasons.push("Glance intent was inferred from lesson context");needGaze=true;}
   }

   if(needGaze) {
    escalated=true;
    final=await call("iris.5.gaze");
    // If Gaze cannot map the utterance, retain an earlier inferred interpretation only after confirmation.
    if(ctx.purpose==="lesson"&&intent(final)===null) {
     const fallback=[second,first].find(r=>r&&intent(r)!==null);
     if(fallback) {
      final=fallback;
      reasons.push("Gaze did not match an intent; earlier candidate requires confirmation");
     }
    }
   }
  }
 }

 const finalIntent=intent(final);
 let needsConfirmation=lowConfidence(final,threshold)||!final.text.trim()||inferred(final,ctx);
 if(ctx.purpose!=="question"&&finalIntent===null)needsConfirmation=true;

 if(ctx.strategy!=="gaze"&&stages.length>1) {
  if(ctx.purpose==="question") {
   if(escalated) {
    const support=[first,second].some(r=>r!==null&&agree(r,final,ctx.lesson,ctx.purpose,ctx.questionId));
    if(!support)needsConfirmation=true;
   }
  } else {
   const recognized=new Set(stages.map(intent).filter((x):x is string=>x!==null));
   if(recognized.size>1) {
    needsConfirmation=true;
    if(!reasons.some(r=>r.includes("disagree")))reasons.push("IRIS 5 models disagree");
   }
   if(reasons.some(r=>r.startsWith("Gaze did not match")))needsConfirmation=true;
   // Ordinary low confidence is checked on the selected final result.
   if(escalated&&stages.length===3&&final===stages[2]&&!stages.slice(0,2).some(r=>intent(r)!==null&&intent(r)===finalIntent)) {
    needsConfirmation=true;
   }
  }
 }
 return {id,source:ctx.source,lesson:ctx.lesson,purpose:ctx.purpose,questionId:ctx.questionId,
  final,stages,intent:finalIntent,escalated,reasons,needsConfirmation,metrics,
  totalLatencyMs:Math.round(performance.now()-started),createdAt:Date.now()};
}

export function price(model:string,seconds:number,overrides:Record<string,number>={}) {
 const credits=(CREDIT_RATES[model]??0)*seconds;
 const usd=overrides[model]!==undefined?overrides[model]*seconds:credits*USD_PER_CREDIT;
 return {credits,costUsd:usd,costUnits:CREDIT_RATES["iris.5.gaze"]?usd/(CREDIT_RATES["iris.5.gaze"]*USD_PER_CREDIT):0};
}
