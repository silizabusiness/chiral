import { useEffect, useRef, useState } from "react";
import { Maximize2, Minus, Plus, RotateCcw, Crosshair } from "lucide-react";
import { ClassroomScene } from "./scene";
import { ACTION_MAP, circuitPhysics, LESSONS, type SceneState } from "../shared/lessons";
import type { PendingResult } from "../server/types";

export interface SpatialCaption {text:string;target:string;status:string}

export function Viewport({state,caption,onPick,reduced,showLabels}:{state:SceneState;caption:SpatialCaption;onPick:(id:string)=>void;reduced:boolean;showLabels:boolean}) {
 const host=useRef<HTMLDivElement>(null);
 const engine=useRef<ClassroomScene|null>(null);
 const layer=useRef<HTMLDivElement>(null);
 const captionRef=useRef<HTMLDivElement>(null);
 const lineRef=useRef<SVGLineElement>(null);
 const dotRef=useRef<SVGCircleElement>(null);
 const cap=useRef(caption);cap.current=caption;
 const sceneRef=useRef(state);sceneRef.current=state;
 const pick=useRef(onPick);pick.current=onPick;
 const [error,setError]=useState("");
 const labels=useRef(new Map<string,HTMLDivElement>());

 useEffect(()=>{
  if(!host.current)return;
  let e:ClassroomScene;
  try{e=new ClassroomScene(host.current);}
  catch{setError("3D rendering requires WebGL. Enable hardware acceleration or open the classroom in a WebGL-enabled browser.");return;}
  engine.current=e;
  (window as any).__chiralScene=e;
  e.onPick=id=>pick.current(id);
  e.onFrame=(project,items)=>{
   const w=host.current?.clientWidth??1,h=host.current?.clientHeight??1;
   const seen=new Set<string>();
   for(const item of items) {
    seen.add(item.id);
    let el=labels.current.get(item.id);
    if(!el){el=document.createElement("div");el.className="object-label";layer.current?.appendChild(el);labels.current.set(item.id,el);}
    const p=project(item.id);
    if(el.textContent!==item.text)el.textContent=item.text;
    const sc=sceneRef.current;
    const focused=sc.lesson==="solar"&&sc.focus!=="overview"&&item.id===sc.focus;
    el.style.transform="translate("+p.x+"px,"+(p.y+(focused?115:16))+"px) translateX(-50%)";
    el.style.display=p.visible&&p.x>0&&p.x<w&&p.y>0&&p.y<h?"":"none";
    el.classList.toggle("active",item.id===cap.current.target);
   }
   for(const [id,el] of labels.current)if(!seen.has(id)){el.remove();labels.current.delete(id);}
   const p=project(cap.current.target);
   const el=captionRef.current;
   if(el) {
    const cw=el.offsetWidth,ch=el.offsetHeight;
    const solarFocus=sceneRef.current.lesson==="solar"&&sceneRef.current.focus!=="overview";
    let x=p.x+(solarFocus?145:38),y=p.y-ch-35;
    if(x+cw>w-12)x=p.x-cw-38;
    x=Math.max(12,Math.min(w-cw-12,x));
    y=Math.max(65,Math.min(h-ch-65,y));
    el.style.transform="translate("+x+"px,"+y+"px)";
    el.style.visibility=p.visible?"visible":"hidden";
    const ex=x+cw/2<p.x?x+cw:x;
    const ey=y+ch*.65;
    lineRef.current?.setAttribute("x1",String(p.x));lineRef.current?.setAttribute("y1",String(p.y));
    lineRef.current?.setAttribute("x2",String(ex));lineRef.current?.setAttribute("y2",String(ey));
    dotRef.current?.setAttribute("cx",String(p.x));dotRef.current?.setAttribute("cy",String(p.y));
    if(lineRef.current)lineRef.current.style.display=p.visible?"":"none";
    if(dotRef.current)dotRef.current.style.display=p.visible?"":"none";
   }
  };
  return ()=>{e.dispose();engine.current=null;labels.current.clear();if(layer.current)layer.current.innerHTML="";delete (window as any).__chiralScene;};
 },[]);
 useEffect(()=>{engine.current?.setState(state);},[state]);
 useEffect(()=>{engine.current?.setReducedMotion(reduced);},[reduced]);

 return <div className="viewport" data-testid="viewport">
  <div className="webgl" ref={host}/>
  {error&&<div className="webgl-error" role="alert">{error}</div>}
  <div className={"labels "+(showLabels?"":"hidden")} ref={layer}/>
  <svg className="caption-leader" aria-hidden="true"><line ref={lineRef}/><circle ref={dotRef} r="5"/></svg>
  <div className="spatial-caption" ref={captionRef} data-testid="spatial-caption">
   <div className="spatial-kicker"><Crosshair size={12}/>{caption.status}</div>
   <div>{caption.text}</div>
  </div>
  <div className="viewport-top">
   <div><span className="eyebrow">LESSON {LESSONS[state.lesson].index} / 03</span><h1>{LESSONS[state.lesson].title}</h1><p>{LESSONS[state.lesson].subtitle}</p></div>
   <span className="scene-status"><i className="dot cyan"/>Interactive 3D</span>
  </div>
  <div className="viewport-bottom">
   <div className="readouts">{readouts(state).map(([k,v])=><div key={k}><span>{k}</span><strong>{v}</strong></div>)}</div>
   <div className="camera-controls">
    <button title="Zoom in" aria-label="Zoom in" onClick={()=>engine.current?.zoom(.8)}><Plus size={16}/></button>
    <button title="Zoom out" aria-label="Zoom out" onClick={()=>engine.current?.zoom(1.25)}><Minus size={16}/></button>
    <button title="Reset camera" aria-label="Reset camera" onClick={()=>engine.current?.resetCamera()}><RotateCcw size={16}/></button>
    <button title="Fullscreen" aria-label="Toggle fullscreen" onClick={()=>{const el=host.current?.parentElement;if(document.fullscreenElement)void document.exitFullscreen();else void el?.requestFullscreen().catch(()=>{});}}><Maximize2 size={16}/></button>
   </div>
  </div>
 </div>;
}
function readouts(s:SceneState):[string,string][] {
 if(s.lesson==="circuit"){const p=circuitPhysics(s);return [
  ["Voltage",s.voltage+" V"],["Resistance",s.resistance+" Ω"],["Current",p.current.toFixed(2)+" A"],
  ["Circuit",s.tripped?"FUSE TRIPPED":s.closed?"CLOSED":"OPEN"]
 ];}
 if(s.lesson==="solar")return [["Focus",s.focus==="overview"?"Overview":s.focus[0].toUpperCase()+s.focus.slice(1)],["Orbits",s.paused?"PAUSED":"MOVING"],["Speed",s.speed+"×"],["Earth axis",s.tilt?"23.4°":"Hidden"]];
 return [["Heat",s.heat+"×"],["Precipitation",s.raining?"RAINING":"NONE"],["River",s.frozen?"FROZEN":"FLOWING"],["Condensation",s.condensation?"HIGHLIGHTED":"NORMAL"]];
}
export function captionFor(s:SceneState,r?:PendingResult):SpatialCaption {
 const target=s.focus;
 if(r) {
  const def=r.intent?ACTION_MAP[r.intent]:undefined;
  return {text:r.disposition==="executed"&&def?def.explanation:r.final.text||"No signing recognized.",target:def&&r.purpose==="lesson"?def.target:target,
   status:r.disposition==="pending"?"CONFIRMATION REQUIRED":r.disposition==="blocked"?"ACTION BLOCKED":r.disposition==="rejected"?"DISCARDED":(r.source==="live"?"LIVE IRIS 5":"RECORDED REPLAY")};
 }
 if(s.lesson==="circuit")return {text:s.tripped?ACTION_MAP["circuit.short"].explanation:s.closed?"Current flows through the closed circuit. I = V / R.":"Close the switch to complete the circuit and light the lamp.",target:s.focus,status:"CIRCUIT LAB"};
 if(s.lesson==="solar") {
  if(s.gravity)return {text:"Compare surface gravity: Earth 9.81 m/s², Mars 3.71 m/s².",target:"overview",status:"GRAVITY"};
  if(s.tilt)return {text:ACTION_MAP["solar.tilt"].explanation,target:"earth",status:"AXIAL TILT"};
  if(s.focus!=="overview"){const a=Object.values(ACTION_MAP).find(a=>a.lesson==="solar"&&a.target===s.focus);if(a)return {text:a.explanation,target:s.focus,status:s.focus.toUpperCase()};}
  return {text:"Select a planet or sign a command to explore the solar system.",target:"sun",status:"ORRERY"};
 }
 const a=s.focus==="ocean"?ACTION_MAP["water.heat"]:s.focus==="river"?ACTION_MAP["water.freeze"]:s.focus==="clouds"?(s.condensation?ACTION_MAP["water.condensation"]:ACTION_MAP["water.rain"]):null;
 return {text:a?a.explanation:"Water moves continuously between the ocean, atmosphere and land.",target:s.focus,status:"WATER CYCLE"};
}
