import { describe, expect, it } from "vitest";
import { ACTIONS, QUIZZES, circuitPhysics, initialState, parseCommand, parseQuizAnswer, transition, type CircuitState, type SolarState, type WaterState, type Recognition } from "../shared/lessons";
import { runCascade, type IrisModel } from "../shared/cascade";
import { exportCaptions, timestamp } from "../shared/captions";

describe("deterministic lesson action graph",()=>{
 it.each(ACTIONS.map(a=>[a.command,a.lesson,a.id] as const))("maps %s to its lesson action",(command,lesson,id)=>{
  expect(parseCommand(lesson,command)).toBe(id);
 });
 it.each(["don't open the switch","do not close the switch","open switch and double voltage","delete everything","__proto__","close switch?","open the door","please close the switch. do not close it."])("rejects unsafe or unsupported utterance: %s",text=>{
  expect(parseCommand("circuit",text)).toBeNull();
 });
 it("accepts contextual classroom commands only when every clause is recognized",()=>{
  expect(parseCommand("circuit","Please close the switch. Close the switch now so the electricity can flow through the circuit.")).toBe("circuit.close");
  expect(parseCommand("solar","Please zoom in on Mars. I want to see the red planet up close.")).toBe("solar.mars");
  expect(parseCommand("solar","Please zoom in on Mars. Open the switch.")).toBeNull();
 });
 it("computes circuit current and handles a short circuit",()=>{
  let s=initialState("circuit");
  expect(circuitPhysics(s as CircuitState).current).toBe(0);
  s=transition(s,"circuit.close").state;
  expect(circuitPhysics(s as CircuitState).current).toBe(.5);
  s=transition(s,"circuit.resistanceUp").state;
  expect(circuitPhysics(s as CircuitState).current).toBe(.25);
  s=transition(s,"circuit.doubleVoltage").state;
  expect(circuitPhysics(s as CircuitState).current).toBe(.5);
  s=transition(s,"circuit.short").state;
  expect((s as CircuitState).tripped).toBe(true);
  expect(circuitPhysics(s as CircuitState).current).toBe(0);
  expect(transition(s,"circuit.close").ok).toBe(false);
  expect(transition(s,"circuit.reset").state).toEqual(initialState("circuit"));
 });
 it("enforces circuit limits without mutating previous state",()=>{
  let s=initialState("circuit");const original=s;
  s=transition(s,"circuit.doubleVoltage").state;
  s=transition(s,"circuit.doubleVoltage").state;
  expect((s as CircuitState).voltage).toBe(24);
  expect(transition(s,"circuit.doubleVoltage").ok).toBe(false);
  expect(original).toEqual(initialState("circuit"));
 });
 it("controls solar focus, tilt, gravity and orbit speed",()=>{
  let s=initialState("solar");
  s=transition(s,"solar.mars").state;expect((s as SolarState).focus).toBe("mars");
  s=transition(s,"solar.pause").state;expect((s as SolarState).paused).toBe(true);
  s=transition(s,"solar.tilt").state;expect((s as SolarState).tilt).toBe(true);
  s=transition(s,"solar.gravity").state;expect((s as SolarState).gravity).toBe(true);
  expect(transition(s,"solar.reset").state).toEqual(initialState("solar"));
 });
 it("controls water evaporation, rain and freezing",()=>{
  let s=initialState("water");
  s=transition(s,"water.heat").state;expect((s as WaterState).heat).toBe(2);
  s=transition(s,"water.rain").state;expect((s as WaterState).raining).toBe(true);
  s=transition(s,"water.freeze").state;expect((s as WaterState).frozen).toBe(true);
  s=transition(s,"water.condensation").state;expect((s as WaterState).condensation).toBe(true);
  expect(transition(s,"water.reset").state).toEqual(initialState("water"));
 });
 it("rejects unknown actions and actions from another lesson",()=>{
  const s=initialState("water");
  for(const a of ["circuit.close","constructor",null,42,{}])expect(transition(s,a).ok).toBe(false);
 });
 it("provides three valid quiz questions per lesson",()=>{
  expect(QUIZZES).toHaveLength(9);
  for(const q of QUIZZES){const o=q.options.find(o=>o.id===q.correct)!;expect(parseQuizAnswer(q,o.text)).toBe(q.correct);}
 });
});

function runner(values:Partial<Record<IrisModel,{text:string;confidence:number|null}>>) {
 const calls:IrisModel[]=[];
 const fn=async(model:IrisModel)=>{
  calls.push(model);
  const v=values[model];if(!v)throw new Error("Unexpected model "+model);
  const recognition:Recognition={...v,model,segments:[]};
  return {recognition,metric:{id:model,model,source:"live" as const,latencyMs:10,inputSeconds:2,costUsd:0,costUnits:0,at:0,status:"completed" as const}};
 };
 return {calls,fn};
}
describe("adaptive IRIS 5 cascade",()=>{
 const ctx={lesson:"circuit" as const,purpose:"lesson" as const,source:"live" as const};
 it("resolves a clear high-confidence lesson intent with one Glimpse call",async()=>{
  const r=runner({"iris.5.glimpse":{text:"Close switch",confidence:.95}});
  const out=await runCascade(ctx,r.fn);
  expect(r.calls).toEqual(["iris.5.glimpse"]);
  expect(out.escalated).toBe(false);expect(out.needsConfirmation).toBe(false);expect(out.intent).toBe("circuit.close");
 });
 it("stops after Glance confirms a moderately confident Glimpse",async()=>{
  const r=runner({"iris.5.glimpse":{text:"Close switch",confidence:.85},"iris.5.glance":{text:"Close the switch.",confidence:.95}});
  const out=await runCascade(ctx,r.fn);
  expect(r.calls).toEqual(["iris.5.glimpse","iris.5.glance"]);
  expect(out.escalated).toBe(false);expect(out.needsConfirmation).toBe(false);
 });
 it("escalates disagreement even when confidence is high",async()=>{
  const r=runner({"iris.5.glimpse":{text:"open switch",confidence:.85},"iris.5.glance":{text:"close switch",confidence:.99},"iris.5.gaze":{text:"close switch",confidence:.98}});
  const out=await runCascade(ctx,r.fn);
  expect(out.escalated).toBe(true);expect(r.calls.at(-1)).toBe("iris.5.gaze");expect(out.needsConfirmation).toBe(true);
 });
 it.each([.2,null])("escalates low or missing confidence: %s",async confidence=>{
  const r=runner({"iris.5.glimpse":{text:"close switch",confidence:.2},"iris.5.glance":{text:"close switch",confidence},"iris.5.gaze":{text:"close switch",confidence:.9}});
  expect((await runCascade(ctx,r.fn)).escalated).toBe(true);
 });
 it("requires confirmation when every model has low confidence",async()=>{
  const r=runner({"iris.5.glimpse":{text:"close switch",confidence:.2},"iris.5.glance":{text:"close switch",confidence:.3},"iris.5.gaze":{text:"close switch",confidence:.4}});
  const out=await runCascade(ctx,r.fn);
  expect(out.needsConfirmation).toBe(true);
 });
 it("requires confirmation for a contextually inferred command",async()=>{
  const text="Please open the door now so the electricity stops flowing through the circuit.";
  const r=runner({"iris.5.glimpse":{text,confidence:.99},"iris.5.glance":{text,confidence:.99},"iris.5.gaze":{text,confidence:.99}});
  const out=await runCascade(ctx,r.fn);
  expect(out.intent).toBe("circuit.open");expect(out.needsConfirmation).toBe(true);
 });
 it("respects a user threshold above the fast-exit threshold",async()=>{
  const r=runner({"iris.5.glimpse":{text:"close switch",confidence:.95},"iris.5.glance":{text:"close switch",confidence:.95},"iris.5.gaze":{text:"close switch",confidence:.95}});
  const out=await runCascade({...ctx,threshold:.98},r.fn);
  expect(r.calls).toHaveLength(3);expect(out.needsConfirmation).toBe(true);
 });
 it("requires confirmation for low-confidence quiz answers",async()=>{
  const r=runner({"iris.5.glimpse":{text:"The current decreases",confidence:.4},"iris.5.glance":{text:"The current decreases",confidence:.4},"iris.5.gaze":{text:"The current decreases",confidence:.6}});
  const out=await runCascade({...ctx,purpose:"quiz",questionId:"c2"},r.fn);
  expect(out.needsConfirmation).toBe(true);expect(out.intent).toBe("b");
 });
 it("supports the always-Gaze baseline",async()=>{
  const r=runner({"iris.5.gaze":{text:"close switch",confidence:.9}});
  await runCascade({...ctx,strategy:"gaze"},r.fn);expect(r.calls).toEqual(["iris.5.gaze"]);
 });
 it("does not continue after a fatal authentication or quota error",async()=>{
  const calls:string[]=[];
  await expect(runCascade(ctx,async m=>{calls.push(m);throw Object.assign(new Error("quota"),{fatal:true});})).rejects.toThrow("quota");
  expect(calls).toEqual(["iris.5.glimpse"]);
 });
});

describe("caption export",()=>{
 const NL=String.fromCharCode(10);
 it("writes SRT with sorted cues and millisecond timestamps",()=>{
  expect(exportCaptions([{start:3,end:4.5,text:"Second"},{start:0,end:1.25,text:"First",speaker:"Teacher"}],"srt"))
   .toBe(["1","00:00:00,000 --> 00:00:01,250","Teacher: First","","2","00:00:03,000 --> 00:00:04,500","Second",""].join(NL));
 });
 it("writes WebVTT and escapes markup",()=>{
  expect(exportCaptions([{start:1,end:2,text:"A < B & C --> D"+NL+NL+"next"}],"vtt"))
   .toBe(["WEBVTT","","00:00:01.000 --> 00:00:02.000","A &lt; B &amp; C → D","next",""].join(NL));
 });
 it("handles empty exports, rounding and invalid intervals",()=>{
  expect(exportCaptions([],"vtt")).toBe("WEBVTT"+NL+NL);
  expect(exportCaptions([],"srt")).toBe("");
  expect(timestamp(59.9996,"srt")).toBe("00:01:00,000");
  expect(exportCaptions([{start:-2,end:-3,text:"x"},{start:0,end:1,text:" "}],"srt")).toContain("00:00:00,000 --> 00:00:00,001");
 });
});

import { parseCommand as parseRecordedCommand } from "../shared/lessons";
describe("natural follow-ups from live recognition", () => {
 it("accepts the recognized Mars command", () => {
  expect(parseRecordedCommand("solar", "Please zoom in on Mars. I want to see the red planet.")).toBe("solar.mars");
  expect(parseRecordedCommand("solar", "Do not zoom in on Mars. I want to see the red planet.")).toBeNull();
  expect(parseRecordedCommand("solar", "Please zoom in on Mars?")).toBeNull();
 });
 it("maps a request to show water vapor to condensation", () => {
  expect(parseRecordedCommand("water", "Please show me how water vapor forms.")).toBe("water.condensation");
  expect(parseRecordedCommand("water", "Do not show me how water vapor forms.")).toBeNull();
 });
});

describe("explanatory clauses", () => {
 it.each([
  "Please compare the gravity so I can see how much I will weigh on each planet.",
  "Please compare gravity so I can see how much I would weigh on each planet.",
  "Please compare gravities. I'd like to see how much I would weigh on each planet."
 ])("accepts %s", text => expect(parseCommand("solar", text)).toBe("solar.gravity"));
 it.each([
  "Do not compare gravity so I can see the difference.",
  "Compare gravity so I can see it and then reset the view.",
  "Compare gravity. I want to see zoom to Mars.",
  "Compare gravity. I want to see it, actually cancel.",
  "Compare gravity because I want to see nothing? "
 ])("rejects %s", text => expect(parseCommand("solar", text)).toBeNull());
});

describe("lesson-context ASL intent parsing",()=>{
 it.each([
  ["circuit","Now please raise the resistor","circuit.resistanceUp"],
  ["circuit","Make the battery twice as strong","circuit.doubleVoltage"],
  ["circuit","Connect the two wires directly together and see the electricity take a shortcut","circuit.short"],
  ["solar","Show us the Earth so I can understand why we have different seasons","solar.tilt"],
  ["solar","Could you pause all the planets now","solar.pause"],
  ["solar","Go back to the beginning. Show me all the planets again.","solar.reset"],
  ["water","To start raining, I want to see the river","water.rain"],
  ["water","Please reset","water.reset"],
  ["circuit","Please increase my resistance to watching the light and see what happens.","circuit.resistanceUp"],
 ] as const)("maps %s / %s",(lesson,text,expected)=>{
  expect(parseCommand(lesson,text)).toBe(expected);
 });
 it.each([
  ["circuit","Open the door"],
  ["circuit","Show me Mars"],
  ["circuit","Increase resistance and double voltage"],
  ["circuit","Please do not increase the resistance to watching the light"],
  ["solar","Zoom in on Mars and Saturn"],
  ["solar","Don't show the Earth to understand seasons"],
  ["water","If it starts to rain"],
  ["circuit","Please double-check the roll call, watch the map, and see how things have changed."],
 ] as const)("rejects unsafe or unknown %s / %s",(lesson,text)=>{
  expect(parseCommand(lesson,text)).toBeNull();
 });
});
