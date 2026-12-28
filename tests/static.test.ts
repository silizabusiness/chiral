import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { StaticClassroom } from "../src/staticClassroom";
import { ACTIONS, parseCommand, type DemoClip } from "../shared/lessons";

const clips:DemoClip[]=JSON.parse(readFileSync(new URL("../public/demo/manifest.json",import.meta.url),"utf8")).clips;
async function setup() {
 const s=new StaticClassroom(async()=>clips,0);
 const call=async(path:string,body?:unknown,method?:string)=>s.request(path,{body,method});
 const json=async(path:string,body?:unknown,method?:string)=>{
  const r=await call(path,body,method);expect(r.ok,path).toBe(true);return r.json();
 };
 return {s,call,json};
}

describe("static recorded classroom",()=>{
 it("replays all 15 lesson commands without a backend",async()=>{
  for(const c of clips.filter(c=>!["reply","question","quiz"].includes(c.command))) {
   const {json}=await setup();
   const {jobId}=await json("/recognize",{mode:"replay",lesson:c.lesson,clipId:c.id});
   let out=await json("/jobs/"+jobId);
   for(let i=0;i<100&&out.job.status==="running";i++){await new Promise(r=>setTimeout(r,1));out=await json("/jobs/"+jobId);}
   expect(out.job.status,c.id).toBe("completed");
   expect(out.result.source).toBe("replay");
   expect(out.result.intent,c.id).toBe(parseCommand(c.lesson,c.command));
   if(out.result.disposition==="pending") {
    const a=ACTIONS.find(a=>a.id===out.result.intent)!;
    await json("/results/"+out.result.id+"/confirm",{text:a.command});
   }
  }
 });
 it("rejects live processing, camera input and public consent for live use",async()=>{
  const {call}=await setup();
  expect((await call("/recognize",{mode:"live",lesson:"circuit",clipId:"circuit-close"})).status).toBe(403);
  expect((await call("/realtime",{sdp:"x"})).status).toBe(403);
  expect((await call("/consent",{accepted:true})).status).toBe(403);
 });
 it("supports Q&A, quizzes, caption correction, snapshots, export and deletion",async()=>{
  const {call,json}=await setup();
  const {question}=await json("/questions",{lesson:"circuit",text:"Why does the light dim?"});
  const reply=clips.find(c=>c.id==="reply-circuit")!;
  await json("/questions/"+question.id+"/reply",{text:reply.text,mode:"replay"});
  expect((await call("/quiz/answer",{questionId:"c2",answer:"The current decreases"})).status).toBe(409);
  await json("/action",{lesson:"circuit",action:"circuit.close"});
  await json("/action",{lesson:"circuit",action:"circuit.resistanceUp"});
  const quiz=await json("/quiz/answer",{questionId:"c2",answer:"The current decreases"});
  expect(quiz.record.correct).toBe(true);
  const state=await json("/state");
  expect(state.questions[0].reply.video).toBe(reply.video);
  await json("/transcripts/"+state.transcripts[0].id,{text:"Corrected caption"},"PATCH");
  const {snapshot}=await json("/snapshots",{name:"Circuit",lesson:"circuit"});
  await json("/action",{lesson:"circuit",action:"circuit.reset"});
  const restored=await json("/snapshots/"+snapshot.id+"/restore",{});
  expect(restored.state.scenes.circuit.closed).toBe(true);
  expect(await (await call("/export/srt")).text()).toContain("Corrected caption");
  expect(await (await call("/export/vtt")).text()).toContain("WEBVTT");
  await json("/session/data",undefined,"DELETE");
  const empty=await json("/state");
  expect(empty.transcripts).toHaveLength(0);expect(empty.snapshots).toHaveLength(0);
 });
});
