import { afterEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createHmac, randomUUID } from "node:crypto";
import { createApp, type AppOptions } from "../server/app";
import type { DemoClip } from "../shared/lessons";

const instances:ReturnType<typeof createApp>[]=[];
afterEach(()=>{for(const i of instances.splice(0))i.close();});

const secret="test-server-secret";
function mockApi(options:{low?:boolean;delay?:boolean}={}) {
 const calls:{method:string;path:string;body:any;headers:Headers}[]=[];
 const jobs=new Map<string,any>();
 let n=0;
 const f:typeof fetch=async(input,init)=>{
  const url=String(input);
  const method=init?.method??"GET";
  if(url.startsWith("https://media.example/"))return new Response(new Uint8Array([0,0,0,20,102,116,121,112,105,115,111,109]),{headers:{"content-type":"video/mp4"}});
  const path=new URL(url).pathname.replace("/v1","");
  const body=typeof init?.body==="string"?JSON.parse(init.body):init?.body;
  calls.push({method,path,body,headers:new Headers(init?.headers)});
  const json=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json"}});
  if(method==="POST"&&path==="/files")return json({id:"file_"+(++n),status:"processing"},201);
  if(method==="GET"&&path.startsWith("/files/"))return json({id:path.split("/").pop(),status:"ready",duration_sec:3});
  if(method==="DELETE"&&path.startsWith("/files/"))return json({id:path.split("/").pop(),deleted:true});
  if(method==="POST"&&path==="/sign/translations") {
   const id="tr_"+(++n);
   jobs.set(id,{id,status:"completed",model:body.model,text:"Close the switch.",confidence:options.low?.4:.95,segments:[{id:"seg_"+n,start:0,end:2,text:"Close the switch."}],usage:{input_seconds:3}});
   return json({id,status:"queued"},202);
  }
  if(method==="GET"&&path==="/models")return json({data:[{id:"slg.3.md",status:"active"}]});
  if(method==="POST"&&path==="/sign/generations") {
   const id="gen_"+(++n);
   jobs.set(id,{id,status:"completed",output:{file_id:"file_out_"+n,url:"https://media.example/out.mp4",duration_sec:3},usage:{input_seconds:3}});
   return json({id,status:"queued"},202);
  }
  if(method==="GET"&&(path.startsWith("/sign/translations/")||path.startsWith("/sign/generations/"))) {
   const j=jobs.get(path.split("/").pop()!);
   return json(options.delay?{...j,status:"in_progress"}:j);
  }
  if(method==="POST"&&path.endsWith("/cancel"))return json({status:"canceled"});
  if(method==="DELETE"&&path.startsWith("/realtime/calls/"))return json({deleted:true});
  return json({error:{code:"not_found",message:"Not found"}},404);
 };
 return {f,calls};
}
async function setup(opts:AppOptions={}) {
 const instance=createApp({apiKey:()=>secret,pollMs:1,retryMs:1,root:process.cwd(),...opts});
 instances.push(instance);
 const app=instance.app;
 const token=(await request(app).post("/api/session").send({})).body.token as string;
 const get=(p:string)=>request(app).get("/api"+p).set("Authorization","Bearer "+token);
 const post=(p:string,b:unknown={},key:string=randomUUID())=>request(app).post("/api"+p).set("Authorization","Bearer "+token).set("Idempotency-Key",key).send(b as object);
 const del=(p:string)=>request(app).delete("/api"+p).set("Authorization","Bearer "+token);
 const consent=()=>post("/consent",{accepted:true,signerConsent:true,terms:true});
 const wait=async(id:string)=>{
  for(let i=0;i<200;i++){const r=await get("/jobs/"+id);if(r.body.job&&r.body.job.status!=="running")return r.body;await new Promise(r=>setTimeout(r,5));}
  throw new Error("Job timeout");
 };
 return {instance,app,get,post,del,consent,wait};
}
const video=()=>({data:Buffer.from([0,0,0,20,102,116,121,112,105,115,111,109]).toString("base64"),mime:"video/mp4",duration:3});

describe("backend proxy health and security",()=>{
 it("reports health without exposing the API key",async()=>{
  const t=await setup();const r=await request(t.app).get("/api/health");
  expect(r.status).toBe(200);expect(r.body.ok).toBe(true);expect(r.body.apiConfigured).toBe(true);
  expect(JSON.stringify(r.body)).not.toContain(secret);
  expect(r.headers["x-content-type-options"]).toBe("nosniff");
 });
 it("rejects unauthenticated and cross-origin requests",async()=>{
  const t=await setup();
  expect((await request(t.app).get("/api/state")).status).toBe(401);
  expect((await request(t.app).post("/api/session").set("Origin","https://evil.example").send({})).status).toBe(403);
 });
 it("isolates sessions",async()=>{
  const t=await setup();await t.post("/action",{lesson:"circuit",action:"circuit.close"});
  const other=(await request(t.app).post("/api/session").send({})).body.token;
  const r=await request(t.app).get("/api/state").set("Authorization","Bearer "+other);
  expect(r.body.scenes.circuit.closed).toBe(false);
 });
 it("disables live processing for forwarded public requests",async()=>{
  const m=mockApi();const t=await setup({fetch:m.f});await t.consent();
  const h=await request(t.app).get("/api/health").set("X-Forwarded-For","203.0.113.1");
  expect(h.body.liveAllowed).toBe(false);expect(h.body.captureAllowed).toBe(false);
  const r=await t.post("/recognize",{mode:"live",lesson:"circuit",video:video()}).set("X-Forwarded-For","203.0.113.1");
  expect(r.status).toBe(403);expect(m.calls).toHaveLength(0);
 });
 it("keeps public webcam capture disabled even if public live demos are approved",async()=>{
  const t=await setup({publicLiveApproved:true});
  const h=await request(t.app).get("/api/health").set("X-Forwarded-For","203.0.113.1");
  expect(h.body.liveAllowed).toBe(true);expect(h.body.captureAllowed).toBe(false);
 });
 it("rejects invalid video content",async()=>{
  const t=await setup();await t.consent();
  const r=await t.post("/recognize",{mode:"live",lesson:"circuit",video:{data:Buffer.from("not a video at all").toString("base64"),mime:"video/mp4"}});
  expect(r.status).toBe(415);
 });
 it("enforces per-session inference rate limits",async()=>{
  const m=mockApi();const t=await setup({fetch:m.f,inferenceLimit:1});await t.consent();
  const first=await t.post("/recognize",{mode:"live",lesson:"circuit",video:video()});
  await t.wait(first.body.jobId);
  const second=await t.post("/recognize",{mode:"live",lesson:"circuit",video:video()});
  expect(second.status).toBe(429);
 });
 it("verifies webhook signatures and deduplicates deliveries",async()=>{
  const wh="whsec_"+Buffer.from("webhook-test-secret").toString("base64");
  const t=await setup({webhookSecret:wh});
  const body=JSON.stringify({id:"evt_1",data:{id:"unknown",status:"completed"}});
  const ts=String(Math.floor(Date.now()/1000));
  const sig=createHmac("sha256",Buffer.from("webhook-test-secret")).update("evt_1."+ts+"."+body).digest("base64");
  const send=(signature:string)=>request(t.app).post("/api/webhooks/sign-speak").set("Content-Type","application/json").set("webhook-id","evt_1").set("webhook-timestamp",ts).set("webhook-signature","v1,"+signature).send(body);
  expect((await send("invalid")).status).toBe(401);
  expect((await send(sig)).body).toEqual({received:true});
  expect((await send(sig)).body.duplicate).toBe(true);
 });
});

describe("consent, recognition and deletion",()=>{
 it("requires explicit consent before any upstream call",async()=>{
  const m=mockApi();const t=await setup({fetch:m.f});
  expect((await t.post("/recognize",{mode:"live",lesson:"circuit",video:video()})).status).toBe(403);
  expect((await t.post("/consent",{accepted:true})).status).toBe(400);
  expect(m.calls).toHaveLength(0);
 });
 it("uploads, recognizes, deletes remote input and deduplicates requests",async()=>{
  const m=mockApi();const t=await setup({fetch:m.f});await t.consent();
  const body={mode:"live",lesson:"circuit",video:video()};
  const first=await t.post("/recognize",body,"same-key");
  expect(first.status).toBe(202);
  const done=await t.wait(first.body.jobId);
  expect(done.job.status).toBe("completed");
  const state=(await t.get("/state")).body;
  expect(state.scenes.circuit.closed).toBe(true);
  expect(state.metrics).toHaveLength(1);
  const upload=m.calls.find(c=>c.path==="/files")!;
  expect([...(upload.body as FormData).keys()]).toEqual(["purpose","file"]);
  expect(upload.headers.get("authorization")).toBe("Bearer "+secret);
  expect(m.calls.some(c=>c.method==="DELETE"&&c.path.startsWith("/files/"))).toBe(true);
  const again=await t.post("/recognize",body,"same-key");
  expect(again.headers["idempotent-replayed"]).toBe("true");
  expect(m.calls.filter(c=>c.method==="POST"&&c.path==="/sign/translations")).toHaveLength(1);
  expect((await t.post("/recognize",{...body,lesson:"solar"},"same-key")).status).toBe(422);
 });
 it("holds low-confidence results until confirmation",async()=>{
  const m=mockApi({low:true});const t=await setup({fetch:m.f});await t.consent();
  const first=await t.post("/recognize",{mode:"live",lesson:"circuit",video:video()});
  const done=await t.wait(first.body.jobId);
  expect(done.result.disposition).toBe("pending");
  expect((await t.get("/state")).body.scenes.circuit.closed).toBe(false);
  expect((await t.post("/action",{lesson:"circuit",action:"circuit.close"})).status).toBe(409);
  const confirmed=await t.post("/results/"+done.result.id+"/confirm",{text:"close switch"});
  expect(confirmed.status).toBe(200);
  expect(confirmed.body.state.scenes.circuit.closed).toBe(true);
  expect((await t.post("/results/"+done.result.id+"/confirm",{text:"close switch"})).status).toBe(409);
 });
 it("deletes all session data and revokes consent",async()=>{
  const m=mockApi({low:true});const t=await setup({fetch:m.f});await t.consent();
  const first=await t.post("/recognize",{mode:"live",lesson:"circuit",video:video()});
  await t.wait(first.body.jobId);
  await t.post("/questions",{lesson:"circuit",text:"Why?"});
  await t.post("/snapshots",{name:"Before",lesson:"circuit"});
  const d=await t.del("/session/data");
  expect(d.status).toBe(200);expect(d.body.localDeleted).toBe(true);
  const s=(await t.get("/state")).body;
  expect(s.consent).toBeNull();expect(s.results).toEqual([]);expect(s.questions).toEqual([]);expect(s.snapshots).toEqual([]);expect(s.transcripts).toEqual([]);expect(s.metrics).toEqual([]);
  expect((await t.post("/recognize",{mode:"live",lesson:"circuit",video:video()})).status).toBe(403);
 });
 it("cancels in-flight recognition when deleting data",async()=>{
  const m=mockApi({delay:true});const t=await setup({fetch:m.f,pollMs:10});await t.consent();
  await t.post("/recognize",{mode:"live",lesson:"circuit",video:video()});
  await new Promise(r=>setTimeout(r,40));
  const d=await t.del("/session/data");
  expect(d.status).toBe(200);
  expect(m.calls.some(c=>c.path.endsWith("/cancel"))).toBe(true);
  expect(m.calls.some(c=>c.method==="DELETE"&&c.path.startsWith("/files/"))).toBe(true);
  expect((await t.get("/state")).body.results).toEqual([]);
 });
});

describe("classroom workflow",()=>{
 it("generates avatar replies through the real API contract",async()=>{
  const m=mockApi();const t=await setup({fetch:m.f});
  const q=(await t.post("/questions",{lesson:"circuit",text:"What is current?"})).body.question;
  expect((await t.post("/questions/"+q.id+"/reply",{text:"Current is the flow of charge.",mode:"live"})).status).toBe(403);
  await t.consent();
  const r=await t.post("/questions/"+q.id+"/reply",{text:"Current is the flow of charge.",mode:"live"});
  expect((await t.wait(r.body.jobId)).job.status).toBe("completed");
  const state=(await t.get("/state")).body;
  expect(state.questions[0].status).toBe("answered");
  const media=state.questions[0].reply.mediaId;
  expect((await t.get("/media/"+media)).status).toBe(200);
  await t.del("/session/data");
  expect((await t.get("/media/"+media)).status).toBe(404);
 });
 it("scores quizzes only after the required experiment and prevents duplicate scoring",async()=>{
  const t=await setup();
  expect((await t.post("/quiz/answer",{questionId:"c1",answer:"a"})).status).toBe(409);
  await t.post("/action",{lesson:"circuit",action:"circuit.open"});
  const r=await t.post("/quiz/answer",{questionId:"c1",answer:"a"});
  expect(r.body.record.correct).toBe(true);
  expect((await t.post("/quiz/answer",{questionId:"c1",answer:"a"})).status).toBe(409);
 });
 it("edits transcripts, exports captions and restores snapshots",async()=>{
  const t=await setup();
  const snap=(await t.post("/snapshots",{name:"Initial",lesson:"circuit"})).body.snapshot;
  await t.post("/action",{lesson:"circuit",action:"circuit.close"});
  const tr=(await t.get("/state")).body.transcripts[0];
  const edit=await request(t.app).patch("/api/transcripts/"+tr.id).set("Authorization","Bearer "+[...t.instance.sessions.keys()][0]).send({text:"Corrected caption"});
  expect(edit.status).toBe(200);
  expect((await t.get("/export/srt")).text).toContain("Corrected caption");
  expect((await t.get("/export/vtt")).text).toMatch(/^WEBVTT/);
  const restored=await t.post("/snapshots/"+snap.id+"/restore");
  expect(restored.body.state.scenes.circuit.closed).toBe(false);
 });
 it("labels replayed recognition as replay",async()=>{
  const rec=(model:string)=>({text:"close switch",confidence:.95,segments:[],model,latencyMs:100,inputSeconds:2,credits:0});
  const clip:DemoClip={id:"test",lesson:"circuit",command:"close switch",text:"Close the switch.",video:"/demo/test.mp4",poster:"/demo/test.jpg",duration:2,generationId:"g",generationModel:"slg.3.md",generationLatencyMs:1,results:{"iris.5.glimpse":rec("iris.5.glimpse"),"iris.5.glance":rec("iris.5.glance"),"iris.5.gaze":rec("iris.5.gaze")}};
  const m=mockApi();const t=await setup({clips:[clip],fetch:m.f,apiKey:()=>undefined});
  const r=await t.post("/recognize",{mode:"replay",lesson:"circuit",clipId:"test"});
  const done=await t.wait(r.body.jobId);
  expect(done.result.source).toBe("replay");expect(m.calls).toHaveLength(0);
 });
});
