import { randomUUID } from "node:crypto";
import type { Recognition, Segment } from "../shared/lessons";

export class ApiError extends Error {
 status:number;code:string;fatal:boolean;
 constructor(status:number,code:string,message:string,fatal=false) {
  super(message);this.name="ApiError";this.status=status;this.code=code;this.fatal=fatal;
 }
}
export const sleep=(ms:number,signal?:AbortSignal)=>new Promise<void>((resolve,reject)=>{
 if(signal?.aborted)return reject(abortError());
 const onAbort=()=>{clearTimeout(timer);reject(abortError());};
 const timer=setTimeout(()=>{signal?.removeEventListener("abort",onAbort);resolve();},ms);
 signal?.addEventListener("abort",onAbort,{once:true});
});
export function abortError(){const e=new Error("Operation canceled");e.name="AbortError";return e;}

export interface ClientOptions {
 apiKey:()=>string|undefined;
 fetch?:typeof fetch;
 pollMs?:number;
 timeoutMs?:number;
 retryMs?:number;
}
export interface Tracked {
 files:Set<string>;
 jobs:Map<string,{kind:"translations"|"generations";terminal:boolean}>;
}
export interface JobResult {
 id:string;status:string;model?:string;text?:string|null;confidence?:number|null;
 segments?:Segment[];usage?:{input_seconds:number}|null;
 output?:{file_id:string;url:string;expires_at:number;mime_type?:string;duration_sec?:number}|null;
 caption_file?:{file_id:string;url:string}|null;
 error?:{code:string;message:string}|null;
}

export class SignSpeak {
 readonly base="https://api.sign-speak.com/v1";
 private f:typeof fetch;
 constructor(private opts:ClientOptions){this.f=opts.fetch??fetch;}
 get configured(){return !!this.opts.apiKey();}

 async request<T=any>(method:string,path:string,options:{body?:unknown;form?:FormData;idem?:string;signal?:AbortSignal;beta?:string}={}):Promise<T> {
  const key=this.opts.apiKey();
  if(!key)throw new ApiError(503,"api_not_configured","Sign-Speak API key is not configured.",true);
  const headers:Record<string,string>={Authorization:"Bearer "+key};
  let body:BodyInit|undefined;
  if(options.form)body=options.form;
  else if(options.body!==undefined){headers["Content-Type"]="application/json";body=JSON.stringify(options.body);}
  if(options.idem)headers["Idempotency-Key"]=options.idem;
  if(options.beta)headers["Sign-Speak-Beta"]=options.beta;
  const retrySafe=method==="GET"||method==="DELETE"||!!options.idem;
  for(let attempt=0;;attempt++) {
   if(options.signal?.aborted)throw abortError();
   let res:Response;
   try {
    const timeout=AbortSignal.timeout(30000);
    res=await this.f(this.base+path,{method,headers,body,signal:options.signal?AbortSignal.any([options.signal,timeout]):timeout,redirect:"error"});
   } catch(e) {
    if(options.signal?.aborted)throw abortError();
    if(retrySafe&&attempt<2){await sleep((this.opts.retryMs??500)*2**attempt,options.signal);continue;}
    throw new ApiError(502,"upstream_unreachable","Could not reach the Sign-Speak API.");
   }
   const raw=await res.text();
   let data:any=null;
   try{data=raw?JSON.parse(raw):null;}catch{data=null;}
   if(res.ok)return data as T;
   const code=String(data?.error?.code??"upstream_error");
   const retry=res.status===500||res.status===503||(res.status===429&&code==="rate_limited");
   if(retry&&retrySafe&&attempt<2) {
    const after=Number(res.headers.get("Retry-After"));
    const wait=Number.isFinite(after)&&after>0?Math.min(after*1000,10000):(this.opts.retryMs??500)*2**attempt;
    await sleep(wait,options.signal);continue;
   }
   // Do not forward arbitrary upstream content that could contain sensitive information.
   const message=String(data?.error?.message??("Sign-Speak returned HTTP "+res.status)).split(key).join("[redacted]").slice(0,400);
   const fatal=[401,402,403,429].includes(res.status);
   throw new ApiError(res.status>=400&&res.status<600?res.status:502,code,message,fatal);
  }
 }

 async upload(data:Buffer,mime:string,tracked:Tracked,signal:AbortSignal):Promise<{id:string;duration:number|null}> {
  const form=new FormData();
  form.append("purpose","input");
  const ext=mime.includes("webm")?"webm":mime.includes("quicktime")?"mov":"mp4";
  form.append("file",new Blob([new Uint8Array(data)],{type:mime}),"clip."+ext);
  // Finish tracking the upload even if deletion begins concurrently, so the remote file can be removed.
  const file=await this.request<{id:string;status:string;duration_sec?:number}>("POST","/files",{form});
  tracked.files.add(file.id);
  const deadline=Date.now()+(this.opts.timeoutMs??120000);
  let current:any=file;
  while(current.status==="processing") {
   if(Date.now()>deadline)throw new ApiError(504,"file_timeout","Sign-Speak took too long to process the uploaded video.");
   await sleep(this.opts.pollMs??700,signal);
   current=await this.request("GET","/files/"+encodeURIComponent(file.id),{signal});
  }
  if(signal.aborted)throw abortError();
  if(current.status!=="ready")throw new ApiError(422,"file_rejected",current.error?.message??"Sign-Speak rejected this video.",true);
  return {id:file.id,duration:typeof current.duration_sec==="number"?current.duration_sec:null};
 }

 async job(kind:"translations"|"generations",body:unknown,tracked:Tracked,signal:AbortSignal,idem:string=randomUUID()):Promise<JobResult> {
  if(signal.aborted)throw abortError();
  // Track creation before honoring cancellation to avoid orphaned remote jobs.
  const created=await this.request<JobResult>("POST","/sign/"+kind,{body,idem});
  const track={kind,terminal:false};
  tracked.jobs.set(created.id,track);
  let current=created;
  const deadline=Date.now()+(this.opts.timeoutMs??120000);
  try {
   while(!["completed","failed","canceled"].includes(current.status)) {
    if(Date.now()>deadline)throw new ApiError(504,"job_timeout","Sign-Speak did not finish within the time limit.");
    await sleep(this.opts.pollMs??700,signal);
    current=await this.request<JobResult>("GET","/sign/"+kind+"/"+encodeURIComponent(created.id),{signal});
   }
  } catch(e) {
   await this.cancel(kind,created.id).then(()=>{track.terminal=true;}).catch(()=>{});
   throw e;
  }
  track.terminal=true;
  if(current.output?.file_id)tracked.files.add(current.output.file_id);
  if(current.caption_file?.file_id)tracked.files.add(current.caption_file.file_id);
  if(current.status!=="completed")throw new ApiError(502,current.error?.code??("job_"+current.status),current.error?.message??("Sign-Speak job "+current.status+"."),current.status==="canceled");
  if(signal.aborted)throw abortError();
  return current;
 }

 async cancel(kind:"translations"|"generations",id:string) {
  try{await this.request("POST","/sign/"+kind+"/"+encodeURIComponent(id)+"/cancel");}
  catch(e){if(e instanceof ApiError&&(e.status===404||e.code==="not_cancelable"))return;throw e;}
 }
 async deleteFile(id:string) {
  try{await this.request("DELETE","/files/"+encodeURIComponent(id));}
  catch(e){if(e instanceof ApiError&&e.status===404)return;throw e;}
 }
 async download(url:string,signal?:AbortSignal):Promise<{data:Buffer;mime:string}> {
  const u=new URL(url);
  if(u.protocol!=="https:")throw new ApiError(502,"invalid_media_url","Sign-Speak returned an invalid media URL.");
  const res=await this.f(u,{signal:signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000),redirect:"error"});
  if(!res.ok)throw new ApiError(502,"media_download_failed","Could not download the generated avatar video.");
  const data=Buffer.from(await res.arrayBuffer());
  if(data.length>40*1024*1024)throw new ApiError(502,"media_too_large","Generated video is too large.");
  return {data,mime:res.headers.get("content-type")?.split(";")[0]||"video/mp4"};
 }
}

export function toRecognition(job:JobResult,model:string):Recognition {
 return {
  text:typeof job.text==="string"?job.text:"",
  confidence:typeof job.confidence==="number"&&Number.isFinite(job.confidence)?Math.max(0,Math.min(1,job.confidence)):null,
  segments:Array.isArray(job.segments)?job.segments.map(s=>({id:String(s.id),start:Number(s.start),end:Number(s.end),text:String(s.text)})):[],
  model,jobId:job.id,
 };
}
