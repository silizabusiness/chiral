import type { SessionData } from "../server/types";

import { StaticClassroom, asset, loadManifest } from "./staticClassroom";

let token=sessionStorage.getItem("chiral-session")??"";
const staticClassroom=new StaticClassroom(async()=> (await loadManifest()).clips);
let runtime:Promise<boolean>|null=null;

/** Runtime configuration is a static JSON file; the Node server overrides it. Avoids probing missing API routes. */
export function isStatic():Promise<boolean> {
 if(!runtime)runtime=(async()=>{
  if(location.hostname.endsWith(".github.io")||import.meta.env.VITE_CHIRAL_STATIC==="true")return true;
  const r=await fetch(asset("runtime.json"),{cache:"no-store"});
  if(!r.ok)return true;
  try{return (await r.json()).backend!==true;}catch{return true;}
 })();
 return runtime;
}

let creating:Promise<void>|null=null;

export class ClientError extends Error {
 constructor(public code:string,message:string,public status:number){super(message);}
}
async function createSession() {
 if(await isStatic())return;
 if(!creating)creating=(async()=>{
  const r=await fetch("/api/session",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  if(!r.ok)throw new Error("Could not start a classroom session.");
  token=(await r.json()).token;sessionStorage.setItem("chiral-session",token);
 })().finally(()=>{creating=null;});
 return creating;
}
export async function ensureSession(){if(await isStatic())return;if(!token)await createSession();}
export async function raw(path:string,options:{method?:string;body?:unknown;key?:string}={}):Promise<Response> {
 if(await isStatic()){
  const response=await staticClassroom.request(path,options);
  if(!response.ok){const e=await response.json();throw new ClientError(e.error?.code??"request_failed",e.error?.message??"Request failed.",response.status);}
  return response;
 }
 await ensureSession();
 const headers:Record<string,string>={Authorization:"Bearer "+token};
 if(options.body!==undefined)headers["Content-Type"]="application/json";
 if(options.key)headers["Idempotency-Key"]=options.key;
 let r=await fetch("/api"+path.replace(/^\/api(?=\/)/,""),{method:options.method??(options.body!==undefined?"POST":"GET"),headers,body:options.body!==undefined?JSON.stringify(options.body):undefined});
 if(r.status===401) {
  token="";sessionStorage.removeItem("chiral-session");await createSession();
  headers.Authorization="Bearer "+token;
  r=await fetch("/api"+path.replace(/^\/api(?=\/)/,""),{method:options.method??(options.body!==undefined?"POST":"GET"),headers,body:options.body!==undefined?JSON.stringify(options.body):undefined});
 }
 if(!r.ok) {
  let e:any;try{e=await r.json();}catch{}
  throw new ClientError(e?.error?.code??"request_failed",e?.error?.message??("Request failed ("+r.status+")"),r.status);
 }
 return r;
}
export async function api<T=any>(path:string,options?:{method?:string;body?:unknown;key?:string}):Promise<T> {
 return (await raw(path,options)).json();
}
export const post=<T=any>(path:string,body:unknown={},idem=false)=>api<T>(path,{method:"POST",body,key:idem?crypto.randomUUID():undefined});

export interface Health {static?:boolean;ok:boolean;apiConfigured:boolean;local:boolean;liveAllowed:boolean;captureAllowed:boolean;demoClips:number}
export type State=SessionData & {jobs:import("../server/types").Job[];pendingRemoteFiles:number};

export function download(name:string,content:string|Blob,type="text/plain") {
 const blob=typeof content==="string"?new Blob([content],{type}):content;
 const url=URL.createObjectURL(blob);const a=document.createElement("a");
 a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export async function blobBase64(blob:Blob):Promise<string> {
 return new Promise((resolve,reject)=>{
  const r=new FileReader();r.onload=()=>{const s=String(r.result);resolve(s.slice(s.indexOf(",")+1));};r.onerror=()=>reject(new Error("Could not read the video."));r.readAsDataURL(blob);
 });
}
