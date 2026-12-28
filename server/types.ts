import type { CascadeResult, CallMetric, LessonId, SceneState, Source } from "../shared/lessons";

export interface Transcript {
 id:string;lesson:LessonId;start:number;end:number;text:string;original:string;
 speaker:"Teacher"|"Student"|"CHIRAL Avatar";source:Source|"manual";
 confidence:number|null;model?:string;segmentId?:string;edited:boolean;createdAt:number;
}
export interface Question {
 id:string;lesson:LessonId;text:string;source:Source|"manual";createdAt:number;
 status:"open"|"answered"|"dismissed";
 reply?:{text:string;source:Source|"text";video?:string;mediaId?:string;createdAt:number;model?:string};
}
export interface Snapshot {
 id:string;name:string;lesson:LessonId;createdAt:number;scenes:Record<LessonId,SceneState>;
}
export interface QuizRecord {
 questionId:string;answer:string;correct:boolean;source:Source|"manual";
}
export interface PendingResult extends CascadeResult {
 disposition:"pending"|"executed"|"rejected"|"recorded"|"blocked";
 message?:string;
}
export interface Media {data:Buffer;mime:string}
export interface Job {
 id:string;kind:"recognition"|"generation";status:"running"|"completed"|"failed"|"canceled";
 source:Source;stage:string;provisional?:string;
 stages:{model:string;text:string;confidence:number|null;latencyMs:number}[];
 resultId?:string;questionId?:string;error?:{code:string;message:string};createdAt:number;
}
export interface SessionData {
 consent:{acceptedAt:number;version:string}|null;
 scenes:Record<LessonId,SceneState>;
 transcripts:Transcript[];questions:Question[];snapshots:Snapshot[];
 results:PendingResult[];metrics:CallMetric[];
 quiz:{performed:string[];answers:QuizRecord[]};
}
