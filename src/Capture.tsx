import { useEffect, useRef, useState } from "react";
import { Camera, Square, Upload, ShieldCheck, Radio } from "lucide-react";
import { api, blobBase64, post, type Health } from "./api";

export interface CapturedVideo {data:string;mime:string;duration?:number}
interface Props {
 health:Health|null;consent:boolean;disabled:boolean;
 requestConsent:(next:()=>void)=>void;
 onVideo:(v:CapturedVideo)=>void;
 onError:(message:string)=>void;
 registerStop:(fn:()=>void)=>void;
}

const activeCaptures=new Set<()=>void>();
export function stopAllCaptures(){for(const stop of activeCaptures)stop();}

export function Capture({health,consent,disabled,requestConsent,onVideo,onError,registerStop}:Props) {
 const video=useRef<HTMLVideoElement>(null);
 const file=useRef<HTMLInputElement>(null);
 const stream=useRef<MediaStream|null>(null);
 const recorder=useRef<MediaRecorder|null>(null);
 const pc=useRef<RTCPeerConnection|null>(null);
 const callId=useRef<string|null>(null);
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const generation=useRef(0);
 const [recording,setRecording]=useState(false);
 const [preparing,setPreparing]=useState(false);
 const [realtime,setRealtime]=useState(false);
 const [interim,setInterim]=useState("");
 const [seconds,setSeconds]=useState(0);

 function closeMedia() {
  if(timer.current)clearTimeout(timer.current);
  stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;
  pc.current?.close();pc.current=null;
  if(callId.current){const id=callId.current;callId.current=null;void api("/realtime/"+encodeURIComponent(id),{method:"DELETE"}).catch(()=>{});}
  if(video.current)video.current.srcObject=null;
 }
 function cancel() {
  generation.current++;
  if(recorder.current&&recorder.current.state!=="inactive"){recorder.current.onstop=null;recorder.current.stop();}
  recorder.current=null;closeMedia();setRecording(false);setPreparing(false);setInterim("");
 }
 useEffect(()=>{activeCaptures.add(cancel);registerStop(cancel);return()=>{activeCaptures.delete(cancel);cancel();};},[]);
 useEffect(()=>{
  if(!recording)return;
  const start=Date.now();const id=setInterval(()=>setSeconds(Math.floor((Date.now()-start)/1000)),250);
  return ()=>clearInterval(id);
 },[recording]);

 async function start() {
  const gen=++generation.current;
  setPreparing(true);setInterim("");setSeconds(0);
  try {
   if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==="undefined")throw new Error("Camera recording is not supported in this browser. Upload a video instead.");
   const media=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480}},audio:false});
   if(gen!==generation.current){media.getTracks().forEach(t=>t.stop());return;}
   stream.current=media;
   if(video.current){video.current.srcObject=media;await video.current.play();}
   let channel:RTCDataChannel|null=null;
   if(realtime) {
    try {
     const {iceServers}=await post("/api/realtime/ice");
     const peer=new RTCPeerConnection({iceServers});pc.current=peer;
     channel=peer.createDataChannel("sign-speak-events");
     const dc=channel;
     let started=false;
     dc.onmessage=e=>{
      try {
       const ev=JSON.parse(e.data);
       if(ev.type==="session.waiting")setInterim("Waiting for live recognition"+(ev.queue_position?" · queue "+ev.queue_position:""));
       if(ev.type==="session.admitted"&&!started){started=true;dc.send(JSON.stringify({type:"slr.start",event_id:crypto.randomUUID()}));setInterim("Live stream connected. Start signing.");}
       if(ev.type==="slr.transcript.delta"||ev.type==="slr.transcript.done")setInterim(ev.text??"");
       if(ev.type==="error")setInterim("Live stream: "+(ev.error?.message??ev.message??ev.code??"unavailable"));
      }catch{}
     };
     peer.addTransceiver("audio",{direction:"sendrecv"});
     media.getVideoTracks().forEach(t=>peer.addTrack(t,media));
     await peer.setLocalDescription(await peer.createOffer());
     if(peer.iceGatheringState!=="complete")await new Promise<void>(resolve=>{
      const done=()=>{if(peer.iceGatheringState==="complete"){peer.removeEventListener("icegatheringstatechange",done);resolve();}};
      peer.addEventListener("icegatheringstatechange",done);setTimeout(resolve,3000);
     });
     const answer=await post("/api/realtime",{sdp:peer.localDescription!.sdp},true);
     callId.current=answer.callId;
     if(gen!==generation.current){closeMedia();return;}
     await peer.setRemoteDescription({type:"answer",sdp:answer.sdp});
    }catch(e) {
     pc.current?.close();pc.current=null;
     if(callId.current){void api("/realtime/"+encodeURIComponent(callId.current),{method:"DELETE"}).catch(()=>{});callId.current=null;}
     if(gen!==generation.current)return;
     setInterim("WebRTC unavailable; recording continues for clip recognition.");
    }
   }
   if(gen!==generation.current)return;
   const mime=["video/webm;codecs=vp8","video/webm","video/mp4"].find(m=>MediaRecorder.isTypeSupported(m));
   const rec=new MediaRecorder(media,mime?{mimeType:mime}:undefined);
   recorder.current=rec;
   const chunks:Blob[]=[];const began=Date.now();
   rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
   rec.onstop=()=>{
    const duration=Math.max(.1,(Date.now()-began)/1000);
    const blob=new Blob(chunks,{type:rec.mimeType||mime||"video/webm"});
    closeMedia();setRecording(false);
    if(gen===generation.current)void blobBase64(blob).then(data=>onVideo({data,mime:blob.type,duration:Math.min(120,duration)})).catch(e=>onError(e.message));
   };
   rec.start(250);setRecording(true);
   timer.current=setTimeout(()=>stop(),30000);
  }catch(e) {
   closeMedia();onError(e instanceof Error?(e.name==="NotAllowedError"?"Camera permission was denied. You can upload a video or use the recorded demo.":e.message):"Could not open the camera.");
  }finally{if(gen===generation.current)setPreparing(false);}
 }
 function stop() {
  if(recorder.current&&recorder.current.state!=="inactive")recorder.current.stop();
 }
 async function upload(f:File) {
  try {
   if(f.size>15*1024*1024)throw new Error("Videos must be 15 MB or smaller.");
   const url=URL.createObjectURL(f);
   let duration:number|undefined;
   try {
    duration=await new Promise<number>((resolve,reject)=>{
     const v=document.createElement("video");v.preload="metadata";
     v.onloadedmetadata=()=>resolve(v.duration);v.onerror=()=>reject(new Error("Could not read this video."));
     v.src=url;
    });
   }finally{URL.revokeObjectURL(url);}
   if(duration!==undefined&&Number.isFinite(duration)&&duration>120)throw new Error("Classroom videos must be two minutes or shorter.");
   const data=await blobBase64(f);
   onVideo({data,mime:f.type,duration:duration&&Number.isFinite(duration)?Math.max(.1,duration):undefined});
  }catch(e){onError(e instanceof Error?e.message:"Could not upload the video.");}
 }
 const available=!!health?.apiConfigured&&!!health.captureAllowed;
 return <div className="capture">
  <div className={"camera-preview "+(recording||preparing?"visible":"")}>
   <video ref={video} muted playsInline aria-label="Local camera preview"/>
   {recording&&<span className="recording"><i/>REC {seconds}s / 30s</span>}
  </div>
  <div className="button-row">
   {recording?<button className="btn danger grow" onClick={stop}><Square size={15}/>Stop and recognize</button>:
   <button className="btn grow" disabled={!available||disabled||preparing} onClick={()=>requestConsent(()=>void start())}><Camera size={16}/>{preparing?"Opening camera…":"Record signing"}</button>}
   <button className="btn grow" disabled={!available||disabled||recording||preparing} onClick={()=>requestConsent(()=>file.current?.click())}><Upload size={16}/>Upload video</button>
   <input ref={file} type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void upload(f);}}/>
  </div>
  {available&&<label className="check"><input type="checkbox" checked={realtime} disabled={recording||preparing} onChange={e=>setRealtime(e.target.checked)}/><Radio size={14}/>Stream provisional captions over WebRTC</label>}
  {interim&&<div className="interim" aria-live="polite">{interim}</div>}
  <p className="fine"><ShieldCheck size={13}/>{!health?.captureAllowed?"Camera and uploads are available in local mode only. Public visitors can use prepared Sign-Speak avatar clips.":!health.apiConfigured?"Configure the server API key to enable camera and video uploads.":consent?"Consent recorded. Video only; microphone is never requested.":"Explicit consent is required before the camera opens."}</p>
 </div>;
 }
