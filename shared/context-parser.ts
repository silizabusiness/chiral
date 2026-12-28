import { ACTIONS } from "./lessons";
import type { ActionId, LessonId } from "./lessons";

export interface IntentMatch {
 action:ActionId;
 /** Indirect interpretations are inferred from surrounding lesson context and require confirmation. */
 inferred:boolean;
}

interface Frame {
 action:ActionId;
 /** Every group must match at least one token or phrase. */
 all:string[][];
 /** Optional tokens that rule out this frame. */
 none?:string[];
}

const SHOW=["show","display","highlight","zoom","focus","look","see","go","view","reveal","explain"];
const UP=["increase","raise","add","more","boost","higher"];
const DOWN=["decrease","lower","reduce","less","drop"];

const FRAMES:Record<LessonId,Frame[]>={
 circuit:[
  {action:"circuit.open",all:[["open","opened","opening","disconnect","break"],["switch","circuit","switches"]]},
  {action:"circuit.open",all:[["switch"],["off"]]},
  {action:"circuit.open",all:[["turn"],["off"],["switch","circuit"]]},
  {action:"circuit.close",all:[["close","closed","closing","complete","connect"],["switch","circuit","switches","loop"]]},
  {action:"circuit.close",all:[["turn"],["on"],["switch","circuit"]]},
  {action:"circuit.resistanceUp",all:[UP,["resistance","resistor","resistors"]]},
  {action:"circuit.resistanceDown",all:[DOWN,["resistance","resistor","resistors"]]},
  {action:"circuit.doubleVoltage",all:[["double","twice","two times"],["voltage","battery","power"]]},
  {action:"circuit.short",all:[["short","shorted","shortcut"],["circuit","wire","wires","electricity","electric","battery","shortcut"]]},
  {action:"circuit.short",all:[["connect","join"],["wire","wires"],["directly","together"]]},
  {action:"circuit.reset",all:[["reset","restart"],["circuit","fuse","lab","experiment"]]},
 ],
 solar:[
  {action:"solar.mars",all:[SHOW,["mars","red planet"]]},
  {action:"solar.earth",all:[SHOW,["earth"]],none:["tilt","tilted","axis","axial","seasons"]},
  {action:"solar.saturn",all:[SHOW,["saturn"]]},
  {action:"solar.jupiter",all:[SHOW,["jupiter"]]},
  {action:"solar.pause",all:[["pause","stop","halt","hold"],["orbit","orbits","orbital","planet","planets","motion","movement"]]},
  {action:"solar.resume",all:[["resume","continue","unpause","restart"],["orbit","orbits","planet","planets","motion","movement"]]},
  {action:"solar.tilt",all:[SHOW.concat(["tilt","axis","axial"]),["tilt","tilted","axis","axial"]]},
  {action:"solar.gravity",all:[["compare","show","display","highlight","gravity"],["gravity","gravitational","gravities"]]},
  {action:"solar.faster",all:[["faster","speed up","accelerate"],["orbit","orbits","orbital","planet","planets"]]},
  {action:"solar.slower",all:[["slower","slow down","slow"],["orbit","orbits","orbital","planet","planets"]]},
  {action:"solar.reset",all:[["reset","restart"],["view","solar system","camera","overview","scene"]]},
  {action:"solar.reset",all:[["go back","going back","return","back"],["beginning","start","overview"]]},
  {action:"solar.reset",all:[["show","view","display"],["all planets","every planet","whole solar system","entire solar system","overview"]]},
 ],
 water:[
  {action:"water.heat",all:[UP.concat(["warmer","hotter"]),["heat","temperature","sun","ocean","warmth"]]},
  {action:"water.cool",all:[DOWN.concat(["cool","cooler","colder"]),["heat","temperature","sun","ocean"]]},
  {action:"water.rain",all:[["start","starts","starting","trigger","begin","make","show","let","create"],["rain","raining","rainfall","precipitation"]]},
  {action:"water.freeze",all:[["freeze","frozen","freezing"],["runoff","run off","river","water","stream"]]},
  {action:"water.condensation",all:[SHOW.concat(["condensation"]),["condensation","condense","condensing","water vapor","water vapour"]]},
  {action:"water.reset",all:[["reset","restart"],["cycle","water","water cycle","basin","scene"]]},
 ],
};

const RESET:Record<LessonId,ActionId>={circuit:"circuit.reset",solar:"solar.reset",water:"water.reset"};

export function clean(text:string):string {
 return text.toLowerCase().replace(/[’‘]/g,"'").replace(/[_/\\-]+/g," ")
  .replace(/[^a-z0-9' ]+/g," ").replace(/\s+/g," ").trim();
}
function has(text:string,phrase:string):boolean {
 return (" "+text+" ").includes(" "+phrase+" ");
}
function any(text:string,phrases:string[]):boolean{return phrases.some(p=>has(text,p));}

/** Negation, cancellation, hypothetical and interrogative utterances never trigger an action. */
export function blockedUtterance(text:string):boolean {
 if(text.includes("?"))return true;
 const n=clean(text);
 return /\b(not|no|never|don't|dont|cannot|can't|won't|shouldn't|mustn't|isn't|aren't|didn't|doesn't|cancel|undo|ignore|instead|unless|except|without|actually|delete|rather|maybe never|avoid|nothing)\b/.test(n)
  || /^(what|why|when|where|who|how|which|is|are|did|does)\b/.test(n)
  || /\b(if|suppose|pretend)\b/.test(n);
}

const COMMAND_START=new Set([
 "going","return","open","close","disconnect","break","turn","complete","connect","join","increase","raise","add","boost",
 "decrease","lower","reduce","drop","double","make","short","simulate","create","reset","restart","show",
 "display","highlight","zoom","focus","look","see","go","view","reveal","explain","pause","stop","halt","hold",
 "resume","continue","unpause","tilt","compare","speed","accelerate","slow","start","trigger","begin","let",
 "freeze","cool","switch","circuit","resistance","voltage","mars","earth","saturn","jupiter","orbit","orbits",
 "planets","rain","runoff","river","heat","temperature","water","gravity","condensation","battery","more","less"
]);

/** Vocabulary allowed inside a semantic command, excluding content from unrelated topics. */
const VOCAB=new Set(("a an the this that these it its it's me us my our your you i we to into onto on in at of for from with by as is are be "+
 "please now right currently just all every whole entire up down off again back together here there "+
 "open opened opening disconnect break close closed closing complete connect join turn switch switches circuit circuits loop "+
 "increase raise add more boost higher decrease lower reduce less drop resistance resistor resistors resistance's "+
 "double twice two times three voltage battery power strong stronger short shorted shortcut simulate create trigger "+
 "wire wires directly electricity electric reset restart lab experiment view camera overview scene "+
 "show display highlight zoom focus look see go reveal explain mars red planet planets earth saturn jupiter "+
 "pause stop halt hold orbit orbits orbital motion movement moving resume continue unpause tilt tilted axis axial earth's "+
 "compare gravity gravitational gravities faster speed accelerate slower slow "+
 "warmer hotter cooler colder cool heat temperature sun ocean warmth start starts starting begin make let rain raining rainfall precipitation "+
 "freeze frozen freezing runoff run river water stream condensation condense condensing vapor vapour "+
 "over around slightly little bit level value amount current as need lines straight beginning start move moving electric go").split(" "));

function stripDiscourse(text:string):string {
 let t=clean(text);
 for(let i=0;i<5;i++) {
  const next=t.replace(/^(please|now|okay|ok|next|first|today|just|let's|lets|can you|could you|would you|will you|to)\s+/,"").trim();
  if(next===t)break;t=next;
 }
 return t.replace(/\s+(please|now)$/,"").trim();
}

export function frameMatches(lesson:LessonId,clause:string):ActionId[] {
 let n=stripDiscourse(clause);
 // Mathematical gloss sometimes separates the two words of "run off".
 n=n.replace(/\brun off\b/g,"runoff");
 if(!n)return [];
 const first=n.split(" ")[0];
 if(!COMMAND_START.has(first))return [];
 const words=n.split(" ");
 // Unknown content words prevent an arbitrary sentence from becoming a command.
 if(words.some(w=>!VOCAB.has(w)))return [];
 const vocabNormalized=n;
 const out=new Set<ActionId>();
 for(const f of FRAMES[lesson]) {
  if(f.none&&any(vocabNormalized,f.none))continue;
  if(f.all.every(group=>any(vocabNormalized,group.map(p=>p==="run off"?"runoff":p))))out.add(f.action);
 }
 // A command mentioning several planets is ambiguous unless it compares gravity or resets.
 return [...out];
}

const OBSERVATION=/^(?:(?:and|so|because|then|now)\s+)*(?:i|we|you|everyone|students|class)\s+(?:want|wants|would like|'d like|like|need|can|could|might|may|will|am|are|'m|'ll|wish|wait|waiting|see|watch)\b|^(?:i'm|we're|i'd|we'd|i'll|we'll)\b|^(?:watch|see|observe|notice|look at|see what happens|see how|let's watch|let's see)\b|^(?:so|because|in order to|for)\b/;

function observation(n:string):boolean {
 return OBSERVATION.test(n);
}

/** Find another explicit command embedded in an explanatory clause. */
function embeddedConflict(lesson:LessonId,n:string,current:ActionId,exact:(l:LessonId,s:string)=>ActionId|null):boolean {
 const parts=n.split(/\b(?:and then|then|and also|but|or)\b/);
 for(const p of parts.slice(1)) {
  const x=exact(lesson,p.trim())??sole(frameMatches(lesson,p.trim()));
  if(x&&x!==current)return true;
  // An imperative after a coordinating word is a second instruction even if unrecognized.
  if(/^\s*(open|close|reset|double|freeze|pause|increase|decrease|start|stop)\b/.test(p))return true;
 }
 return false;
}
function sole(a:ActionId[]):ActionId|null{return a.length===1?a[0]:null;}

export function contextualIntent(lesson:LessonId,text:string,exact:(lesson:LessonId,clause:string)=>ActionId|null):IntentMatch|null {
 if(typeof text!=="string"||!text.trim()||text.length>300||blockedUtterance(text))return null;
 const whole=clean(text);

 // Separate purpose clauses while retaining their meaning.
 const separated=text.replace(/\bto (?:see|watch|show|observe|understand|watching|seeing)\b/gi,m=>" | for "+m);
 const marked=separated.replace(/\b(so that|so|because|in order to)\b/gi," | $1 ");
 let clauses=marked.split(/[.!,;|]+/).map(clean).filter(Boolean);

 // Split coordinated instructions. Preserve single imperative phrases such as "open the switch".
 clauses=clauses.flatMap(c=>{
  const parts=c.split(/\s+(?:and then|then|and|but|or)\s+/);
  if(parts.length<2)return [c];
  if(observation(c))return [c];
  const out:string[]=[];
  for(const part of parts.map(p=>p.trim()).filter(Boolean)) {
   if(out.length&&observation(part)) {
    // Preserve the observation as its own explanatory clause.
    out.push(part);
   } else out.push(part);
  }
  return out;
 }).filter(c=>!/^(please|now|okay|ok)$/.test(c));
 if(!clauses.length||clauses.length>6)return null;

 const matches:{action:ActionId;inferred:boolean}[]=[];

 for(let i=0;i<clauses.length;i++) {
  const c=clauses[i];
  const direct=exact(lesson,c)??exact(lesson,stripDiscourse(c));
  if(direct){matches.push({action:direct,inferred:false});continue;}

  if(matches.length&&observation(c)) {
   for(const m of matches) {
    if(embeddedConflict(lesson,c,m.action,exact))return null;
    for(const a of ACTIONS) {
     if(a.lesson!==lesson||a.id===m.action)continue;
     // Earth is also the subject of the axial-tilt explanation.
     if(a.id==="solar.earth"||m.action==="solar.earth"&&a.id==="solar.tilt")continue;
     if([a.command,...a.patterns].some(pattern=>has(c,clean(pattern))))return null;
    }
   }
   continue;
  }

  const frames=frameMatches(lesson,c);
  if(frames.length>1)return null;
  if(frames.length===1) {
   const possessive=/\b(my|your)\b/.test(c);
   matches.push({action:frames[0],inferred:possessive});continue;
  }

  // Reset is scoped to the currently open lesson.
  if(i===0&&/^(?:please )?(reset|restart)(?: please| now| it| this| the lesson)?$/.test(c)) {
   matches.push({action:RESET[lesson],inferred:false});continue;
  }

  // Context recovery for a mistranslated object: require an explicit lesson-specific consequence.
  if(lesson==="circuit"&&i===0) {
   const verb=stripDiscourse(c).split(" ")[0];
   const stops=/\b(electricity|current|power) (stops|stop|stopped|will stop|ceases)\b/.test(whole);
   const flows=/\b(electricity|current|power) (can |will |starts to )?(flow|flows|flowing)\b/.test(whole)&&!stops;
   if(verb==="open"&&stops&&/\b(circuit|electricity|current)\b/.test(whole)) {
    matches.push({action:"circuit.open",inferred:true});continue;
   }
   if(verb==="close"&&flows&&/\b(circuit|electricity|current)\b/.test(whole)) {
    matches.push({action:"circuit.close",inferred:true});continue;
   }
  }
  if(lesson==="water"&&i===0&&/^freeze\b/.test(stripDiscourse(c))&&/\b(ice|frozen|solid)\b/.test(whole)) {
   matches.push({action:"water.freeze",inferred:true});continue;
  }
  if(lesson==="solar"&&i===0&&/^(go back|return|back)(?: to)?(?: the)?(?: beginning| start| overview| start view)?$/.test(stripDiscourse(c))) {
   matches.push({action:"solar.reset",inferred:false});continue;
  }
  if(lesson==="water"&&/\b(start|begin|go back|start over|begin again)\b/.test(stripDiscourse(c))&&i===0&&
     /\b(from the beginning|at the beginning|over)\b/.test(c)) {
   matches.push({action:"water.reset",inferred:false});continue;
  }

  // Domain-specific recovery: a recognized operation plus corroborating context.
  // These interpretations always require user confirmation.
  const c1=stripDiscourse(c);
  if(i===0&&lesson==="circuit") {
   // "Make it twice as strong" with a corroborating reference to electrical power.
   if(/^make (?:it|this|them|the \w+) (?:twice|double)(?: as)? (?:strong|stronger|powerful|high|higher|much)$/.test(c1)
      && /\b(power|electricity|voltage|battery)\b/.test(whole)) {
    matches.push({action:"circuit.doubleVoltage",inferred:true});continue;
   }
   if(/^(?:make|making) .+ (?:twice|double)(?: as)? (?:strong|stronger)$/.test(c1)
      && /\b(power|electricity|voltage|battery)\b/.test(whole)) {
    matches.push({action:"circuit.doubleVoltage",inferred:true});continue;
   }
   if(/^(?:connect|join) (?:the )?(?:two |both )?(?:lines|wires|cables) (?:directly |straight )?together$/.test(c1)
      && /\b(electric|electricity|electrical|circuit)\b/.test(whole)&&/\bshortcut\b/.test(whole)) {
    matches.push({action:"circuit.short",inferred:true});continue;
   }
  }
  if(i===0&&lesson==="solar"&&/^(?:go|going) back to (?:the )?(?:beginning|start)$/.test(c1)) {
   matches.push({action:"solar.reset",inferred:true});continue;
  }
  // Returning to the start: a vague follow-up such as "show me all ..." repeats the overview request.
  if(i>0&&matches.length&&matches.every(m=>m.action===RESET[lesson])&&/^(?:show (?:me|us) all|i'll show you all|we can see all)\b/.test(c)
     && !/\b(open|close|freeze|pause|stop|increase|decrease|double)\b/.test(c)) {
   matches[0].inferred=true;continue;
  }
  // A generic reset followed by a request to start again is scoped by the active lesson.
  if(i===0&&/^reset (?:the )?(?:\w+)$/.test(c1)&&/\b(?:again|from the beginning)\b/.test(whole)
     && !/\b(password|account|phone|computer|settings)\b/.test(c1)) {
   matches.push({action:RESET[lesson],inferred:true});continue;
  }

  // An unknown clause must not trigger an action.
  return null;
 }

 if(!matches.length)return null;
 let actions=[...new Set(matches.map(m=>m.action))];
 let inferred=matches.some(m=>m.inferred);

 // In the solar lesson, showing Earth to understand seasons refers to axial tilt.
 if(lesson==="solar"&&actions.length===1&&actions[0]==="solar.earth"&&/\bseasons?\b/.test(whole)) {
  actions=["solar.tilt"];inferred=true;
 }
 // Short-circuit consequence plus another command is conflicting.
 if(actions.length!==1)return null;
 const action=actions[0];

 // Reject contradictory consequences.
 if(action==="circuit.close"&&/\b(electricity|current|power) (stops|stop|stopped)\b/.test(whole))return null;
 if(action==="circuit.open"&&/\b(electricity|current|power) (can|will) (flow|start)\b/.test(whole))return null;

 // Additional opposing values inside follow-up clauses.
 return {action,inferred};
}


