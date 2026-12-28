import { blockedUtterance, contextualIntent, type IntentMatch } from "./context-parser";
export type LessonId = "circuit" | "solar" | "water";
export const LESSON_IDS: LessonId[] = ["circuit", "solar", "water"];

export interface CircuitState { lesson:"circuit"; closed:boolean; voltage:number; resistance:number; shorted:boolean; tripped:boolean; focus:string }
export type PlanetId = "sun" | "mercury" | "venus" | "earth" | "mars" | "jupiter" | "saturn";
export interface SolarState { lesson:"solar"; paused:boolean; speed:number; focus:PlanetId|"overview"; tilt:boolean; gravity:boolean }
export interface WaterState { lesson:"water"; heat:number; raining:boolean; frozen:boolean; condensation:boolean; focus:string }
export type SceneState = CircuitState | SolarState | WaterState;

export type ActionId =
 | "circuit.open" | "circuit.close" | "circuit.resistanceUp" | "circuit.resistanceDown"
 | "circuit.doubleVoltage" | "circuit.short" | "circuit.reset"
 | "solar.mars" | "solar.earth" | "solar.saturn" | "solar.jupiter"
 | "solar.pause" | "solar.resume" | "solar.tilt" | "solar.gravity"
 | "solar.faster" | "solar.slower" | "solar.reset"
 | "water.heat" | "water.cool" | "water.rain" | "water.freeze"
 | "water.condensation" | "water.reset";

export interface ActionDef {
 id:ActionId; lesson:LessonId; label:string; command:string; gloss:string;
 target:string; explanation:string; patterns:string[];
}

const A=(id:ActionId,label:string,command:string,gloss:string,target:string,explanation:string,patterns:string):ActionDef =>
 ({id,lesson:id.split(".")[0] as LessonId,label,command,gloss,target,explanation,patterns:patterns.split("|")});

export const ACTIONS:ActionDef[]=[
 A("circuit.open","Open switch","open switch","SWITCH OPEN","switch","The open switch breaks the loop. Current stops and the lamp goes dark.","open the switch|switch open|turn off switch|turn off the switch|break circuit|break the circuit|open the switch now"),
 A("circuit.close","Close switch","close switch","SWITCH CLOSE","switch","The closed switch completes the loop. Electrons flow and the lamp lights up.","close the switch|switch close|switch closed|turn on switch|turn on the switch|close circuit|close the circuit|close the switch now"),
 A("circuit.resistanceUp","Increase resistance","increase resistance","RESISTANCE INCREASE","resistor","More resistance reduces current at the same voltage. The lamp dims.","increase the resistance|resistance increase|raise resistance|raise the resistance|more resistance|resistance more"),
 A("circuit.resistanceDown","Decrease resistance","decrease resistance","RESISTANCE DECREASE","resistor","Less resistance allows more current at the same voltage.","decrease the resistance|resistance decrease|lower resistance|lower the resistance|reduce resistance|reduce the resistance|less resistance"),
 A("circuit.doubleVoltage","Double voltage","double voltage","VOLTAGE DOUBLE","battery","Doubling voltage doubles current through the same resistance, up to the battery limit.","double the voltage|voltage double|voltage twice"),
 A("circuit.short","Short circuit","short circuit","CIRCUIT SHORT","ammeter","A near-zero-resistance path creates a dangerous surge. The simulated fuse trips to protect the circuit.","short the circuit|circuit short|create short circuit|create a short circuit|simulate short circuit|simulate a short circuit"),
 A("circuit.reset","Reset circuit","reset circuit","CIRCUIT RESET","battery","The circuit returns to its safe starting state: open switch, 6 volts, 12 ohms.","reset the circuit|circuit reset|reset fuse|reset the fuse"),

 A("solar.mars","Zoom to Mars","zoom Mars","MARS ZOOM","mars","Mars is the fourth planet. Iron minerals give its surface a reddish color.","zoom to mars|zoom in on mars|zoom into mars|zoom on mars|mars zoom|focus mars|focus on mars|show mars|mars show|go to mars"),
 A("solar.earth","Zoom to Earth","zoom Earth","EARTH ZOOM","earth","Earth is the third planet. The Moon orbits Earth about every 27.3 days.","zoom to earth|zoom in on earth|zoom into earth|earth zoom|focus earth|focus on earth|show earth|earth show"),
 A("solar.saturn","Zoom to Saturn","zoom Saturn","SATURN ZOOM","saturn","Saturn's rings are made mostly of ice and rock particles.","zoom to saturn|zoom in on saturn|zoom into saturn|saturn zoom|focus on saturn|show saturn|saturn show"),
 A("solar.jupiter","Zoom to Jupiter","zoom Jupiter","JUPITER ZOOM","jupiter","Jupiter is the largest planet, a gas giant with banded clouds.","zoom to jupiter|zoom in on jupiter|zoom into jupiter|jupiter zoom|focus on jupiter|show jupiter|jupiter show"),
 A("solar.pause","Pause orbit","pause orbit","ORBIT PAUSE","overview","Orbital motion is paused so you can inspect each planet.","pause orbits|pause the orbit|pause the orbits|orbit pause|orbits pause|stop orbit|stop orbits|stop the orbits|stop the orbit|pause planets|pause the planets|pause the orbit|pause orbit now"),
 A("solar.resume","Resume orbit","resume orbit","ORBIT RESUME","overview","The planets continue their orbits. Inner planets complete an orbit sooner.","resume orbits|resume the orbit|resume the orbits|orbit resume|start orbits|start the orbits|continue orbit|continue orbits"),
 A("solar.tilt","Show Earth tilt","show earth tilt","EARTH TILT SHOW","earth","Earth's axis is tilted about 23.4 degrees. This tilt causes the seasons.","show earth's tilt|show the earth's tilt|show earth axis|show earth's axis|earth tilt|earth tilt show|earth axis show|show the earth tilt|show earth's axial tilt"),
 A("solar.gravity","Compare gravity","compare gravity","GRAVITY COMPARE","overview","Surface gravity differs across the planets. Mars has about 38 percent of Earth's gravity.","gravity compare|show gravity|gravity show|compare gravities|compare the gravity"),
 A("solar.faster","Speed up orbits","speed up orbits","ORBIT FAST","sun","Orbital time is accelerated. The relative periods of the planets stay the same.","speed up the orbits|faster orbits|orbits faster|orbit faster|increase orbital speed|increase orbit speed"),
 A("solar.slower","Slow down orbits","slow down orbits","ORBIT SLOW","sun","Orbital time is slowed down for closer observation.","slow down the orbits|slower orbits|orbits slower|orbit slower|decrease orbital speed|decrease orbit speed"),
 A("solar.reset","Reset view","reset view","VIEW RESET","overview","The camera returns to the full solar system and normal orbital motion resumes.","reset the view|view reset|reset solar system|reset the solar system|show all planets"),

 A("water.heat","Increase heat","increase heat","HEAT INCREASE","ocean","More heat increases evaporation. Water changes from liquid to water vapor.","increase the heat|heat increase|more heat|heat more|increase temperature|increase the temperature|heat up"),
 A("water.cool","Decrease heat","decrease heat","HEAT DECREASE","ocean","Cooler conditions slow evaporation from the ocean.","decrease the heat|heat decrease|reduce heat|reduce the heat|less heat|cool down"),
 A("water.rain","Trigger rain","trigger rain","RAIN START","clouds","Cloud droplets combine and fall as precipitation. Rainwater flows down the mountains into the river.","trigger the rain|start rain|start the rain|rain start|make it rain|rain trigger|start precipitation|let it rain|start raining|start to rain"),
 A("water.freeze","Freeze runoff","freeze runoff","RUNOFF FREEZE","river","Freezing stores water as ice and stops liquid runoff. Reset the cycle to thaw it.","freeze the runoff|runoff freeze|freeze river|freeze the river|river freeze|freeze the run off|freeze run off"),
 A("water.condensation","Highlight condensation","highlight condensation","CONDENSATION HIGHLIGHT","clouds","Rising water vapor cools and condenses into tiny droplets, forming clouds.","highlight the condensation|condensation highlight|show condensation|show the condensation|condensation show|show me how water vapor forms|show how water vapor forms"),
 A("water.reset","Reset cycle","reset cycle","CYCLE RESET","overview","The water cycle returns to moderate heat, with liquid water flowing back to the ocean.","reset the cycle|cycle reset|reset water cycle|reset the water cycle"),
];

export const ACTION_MAP:Readonly<Record<string,ActionDef>>=Object.freeze(Object.fromEntries(ACTIONS.map(a=>[a.id,a])));
export function isActionId(value:unknown):value is ActionId {
 return typeof value==="string" && Object.prototype.hasOwnProperty.call(ACTION_MAP,value);
}
export function initialState(lesson:LessonId):SceneState {
 switch(lesson) {
  case "circuit":return {lesson,closed:false,voltage:6,resistance:12,shorted:false,tripped:false,focus:"switch"};
  case "solar":return {lesson,paused:false,speed:1,focus:"overview",tilt:false,gravity:false};
  case "water":return {lesson,heat:1,raining:false,frozen:false,condensation:false,focus:"overview"};
 }
}
export function circuitPhysics(s:CircuitState) {
 if(s.shorted&&s.tripped)return {current:0,power:0,peak:s.voltage/0.5,brightness:0};
 if(!s.closed)return {current:0,power:0,peak:0,brightness:0};
 const current=s.voltage/s.resistance;
 const power=current*current*s.resistance;
 return {current,power,peak:current,brightness:Math.min(1,power/12)};
}
export interface Transition {ok:boolean;state:SceneState;message:string;action?:ActionId}

export function transition(state:SceneState,action:unknown):Transition {
 if(!isActionId(action))return {ok:false,state,message:"Unknown action rejected."};
 const def=ACTION_MAP[action];
 if(def.lesson!==state.lesson)return {ok:false,state,message:"This command belongs to a different lesson."};
 const done=(next:SceneState):Transition=>({ok:true,state:next,message:def.explanation,action});
 const deny=(message:string):Transition=>({ok:false,state,message,action});
 if(state.lesson==="circuit") {
  const s=state;
  if(s.tripped&&action!=="circuit.reset"&&action!=="circuit.open")return deny("The fuse has tripped. Reset the circuit before continuing.");
  switch(action) {
   case "circuit.open":return done({...s,closed:false,focus:"switch"});
   case "circuit.close":return done({...s,closed:true,focus:"switch"});
   case "circuit.resistanceUp":
    if(s.resistance>=96)return deny("Resistance is already at the safe maximum of 96 ohms.");
    return done({...s,resistance:Math.min(96,s.resistance*2),focus:"resistor"});
   case "circuit.resistanceDown":
    if(s.resistance<=3)return deny("Resistance is already at the minimum of 3 ohms.");
    return done({...s,resistance:Math.max(3,s.resistance/2),focus:"resistor"});
   case "circuit.doubleVoltage":
    if(s.voltage>=24)return deny("Voltage is already at the safe maximum of 24 volts.");
    return done({...s,voltage:Math.min(24,s.voltage*2),focus:"battery"});
   case "circuit.short":return done({...s,closed:true,shorted:true,tripped:true,focus:"ammeter"});
   case "circuit.reset":return done(initialState("circuit"));
  }
 }
 if(state.lesson==="solar") {
  const s=state;
  switch(action) {
   case "solar.mars":return done({...s,focus:"mars",tilt:false,gravity:false});
   case "solar.earth":return done({...s,focus:"earth",gravity:false});
   case "solar.saturn":return done({...s,focus:"saturn",tilt:false,gravity:false});
   case "solar.jupiter":return done({...s,focus:"jupiter",tilt:false,gravity:false});
   case "solar.pause":return done({...s,paused:true});
   case "solar.resume":return done({...s,paused:false});
   case "solar.tilt":return done({...s,focus:"earth",tilt:true,gravity:false});
   case "solar.gravity":return done({...s,focus:"overview",gravity:true,tilt:false});
   case "solar.faster":
    if(s.speed>=4)return deny("Orbital speed is already at its maximum of 4×.");
    return done({...s,speed:Math.min(4,s.speed*2),paused:false});
   case "solar.slower":
    if(s.speed<=.25)return deny("Orbital speed is already at its minimum of 0.25×.");
    return done({...s,speed:Math.max(.25,s.speed/2),paused:false});
   case "solar.reset":return done(initialState("solar"));
  }
 }
 if(state.lesson==="water") {
  const s=state;
  switch(action) {
   case "water.heat":
    if(s.heat>=4)return deny("Heat is already at its maximum of 4×.");
    return done({...s,heat:s.heat+1,focus:"ocean"});
   case "water.cool":
    if(s.heat<=.5)return deny("Heat is already at its minimum.");
    return done({...s,heat:Math.max(.5,s.heat===1?.5:s.heat-1),focus:"ocean"});
   case "water.rain":return done({...s,raining:true,focus:"clouds"});
   case "water.freeze":return done({...s,frozen:true,focus:"river"});
   case "water.condensation":return done({...s,condensation:true,focus:"clouds"});
   case "water.reset":return done(initialState("water"));
  }
 }
 return deny("Unsupported transition.");
}

export function normalize(text:string):string {
 return text.toLowerCase().replace(/[’‘]/g,"'").replace(/[_/\\-]+/g," ")
 .replace(/[^a-z0-9' ]+/g," ").replace(/\s+/g," ").trim();
}
export function stripPolite(text:string):string {
 let t=normalize(text),prev="";
 while(prev!==t) {
  prev=t;
  t=t.replace(/^(please|now|okay|ok|let's|lets|can you|could you|would you|i want to|i would like to|next)\s+/,"").replace(/\s+(please|now)$/,"").trim();
 }
 return t;
}
const LOOKUP=new Map<string,ActionId>();
for(const a of ACTIONS)for(const p of [a.command,...a.patterns])LOOKUP.set(a.lesson+":"+normalize(p),a.id);

/** Fixed contextual follow-ups used by the recorded classroom clips. */
export const CONTEXT_FOLLOWUPS:Partial<Record<ActionId,string[]>>={
 "circuit.close":["so the electricity can flow through the circuit","close the switch now so the electricity can flow through the circuit","close it now so the electricity can flow through the circuit","close the switch now, so the electricity can flow through the circuit","close the switch now so the power can flow through the circuit"],
 "circuit.open":["open the switch now so the electricity stops flowing through the circuit","so the electricity stops flowing through the circuit"],
 "circuit.resistanceUp":["watch the light and see what happens to the current"],
 "circuit.doubleVoltage":["watch the battery and see how the current changes"],
 "circuit.short":["watch what happens when too much electricity flows"],
 "solar.mars":["i want to see the red planet","i want to see the red planet up close","i want to see the red surface"],
 "solar.pause":["i want the planets to stop moving for a moment","i'm waiting for the duty to stop moving for a while","i'm waiting for the duty to stop moving for a minute","i'm waiting for the duty to stop moving for a moment"],
 "solar.tilt":["i want to understand why we have different seasons"],
 "solar.gravity":["i want to see how much i would weigh on each planet","and i want to see how much i will weigh on each planet","i want to see how much i will weigh on each planet"],
 "solar.reset":["i want to see all of the planets together again","i want to see all of the world together again"],
 "water.heat":["i want to see more water rise from the ocean","and i might see more water from the ocean","i might see more water from the ocean","i might see more water rising from the ocean"],
 "water.rain":["i want to see water fall from the clouds","i'm waiting to see the water falling from the clouds"],
 "water.freeze":["i want to see the river turn into ice","i want to see it turn into ice","i want to see the pieces in ice"],
 "water.condensation":["i want to see how water vapor forms clouds"],
 "water.reset":["i want to start the water cycle again from the beginning"],
};

const INLINE_SUFFIXES:Partial<Record<ActionId,string[]>>={
 "circuit.close":["so the electricity can flow through the circuit"],
 "circuit.open":["so the electricity stops flowing through the circuit"],
};

/** Passive explanatory clauses: the teacher explains why the preceding command is being given. */
function explanatory(lesson:LessonId,first:ActionId,clause:string):boolean {
 const n=normalize(clause);
 const m=n.match(/^(?:so|so that|because) (?:i|we|you) (?:can |could |would like to |want to )?(?:see|understand|observe|learn|compare) (.+)$/);
 const standalone=n.match(/^(?:i|we) (?:want to|would like to|wanna) (?:see|understand|observe|learn) (.+)$/)
   ?? n.match(/^(?:i'd|we'd) like to (?:see|understand|observe|learn) (.+)$/);
 const body=m?.[1]??standalone?.[1];
 if(!body)return false;
 // Reject cancellations, alternatives and additional instructions.
 if(/\b(not|no|never|don't|dont|stop|cancel|undo|instead|but|unless|except|without|then|actually|wait|ignore|delete|rather)\b/.test(body))return false;
 for(const a of ACTIONS) {
  if(a.lesson!==lesson||a.id===first)continue;
  for(const p of [a.command,...a.patterns]) {
   const phrase=normalize(p);
   if((" "+body+" ").includes(" "+phrase+" "))return false;
  }
 }
 return true;
}

function singleCommand(lesson:LessonId,sentence:string):ActionId|null {
 const direct=LOOKUP.get(lesson+":"+stripPolite(sentence));
 if(direct)return direct;
 const n=normalize(sentence);
 for(const [id,suffixes] of Object.entries(INLINE_SUFFIXES)) {
  if(!id.startsWith(lesson+"."))continue;
  for(const suffix of suffixes??[]) {
   if(n.endsWith(" "+suffix)) {
    const prefix=n.slice(0,-suffix.length).trim();
    if(LOOKUP.get(lesson+":"+stripPolite(prefix))===id)return id as ActionId;
   }
  }
 }
 const m=n.match(/^(.+?) ((?:so|so that|because) (?:i|we|you) .+)$/);
 if(m) {
  const id=LOOKUP.get(lesson+":"+stripPolite(m[1]));
  if(id&&explanatory(lesson,id,m[2]))return id;
 }
 return null;
}

/** Whole-utterance matching against a fixed vocabulary. Negations, questions and conflicting commands never execute. */
function strictCommand(lesson:LessonId,text:string):ActionId|null {
 if(typeof text!=="string"||text.length>300||text.includes("?"))return null;
 const sentences=text.split(/[.!,;]+/).map(s=>s.trim()).filter(Boolean);
 if(!sentences.length||sentences.length>4)return null;
 const first=singleCommand(lesson,sentences[0]);
 if(!first)return null;
 for(const s of sentences.slice(1)) {
  if(singleCommand(lesson,s)===first)continue;
  const allowed=(CONTEXT_FOLLOWUPS[first]??[]).map(normalize);
  if(!allowed.includes(normalize(s))&&!explanatory(lesson,first,s))return null;
 }
 return first;
}

/** Exact vocabulary first, then lesson-context frames for natural translated ASL. */
export function analyzeCommand(lesson:LessonId,text:string):IntentMatch|null {
 if(typeof text!=="string"||text.length>300)return null;
 const strict=strictCommand(lesson,text);
 if(strict)return {action:strict,inferred:false};
 if(blockedUtterance(text))return null;
 return contextualIntent(lesson,text,singleCommand);
}
export function parseCommand(lesson:LessonId,text:string):ActionId|null {
 return analyzeCommand(lesson,text)?.action??null;
}

export interface QuizOption {id:string;text:string;aliases:string[]}
export interface QuizQuestion {
 id:string;lesson:LessonId;prompt:string;task:string;setup:ActionId;taskLabel:string;
 options:QuizOption[];correct:string;explanation:string;target:string;
}
function Q(id:string,lesson:LessonId,prompt:string,task:string,setup:ActionId,taskLabel:string,opts:[string,string][],correct:number,explanation:string,target:string):QuizQuestion {
 return {id,lesson,prompt,task,setup,taskLabel,options:opts.map(([text,aliases],i)=>({id:String.fromCharCode(97+i),text,aliases:aliases.split("|")})),correct:String.fromCharCode(97+correct),explanation,target};
}
export const QUIZZES:QuizQuestion[]=[
 Q("c1","circuit","What happens to the current when the switch is open?","Open the switch and observe the electrons.","circuit.open","Open switch",
 [["The current stops","current stops|current stop|stops|stop|it stops|current stops flowing|the current stops flowing|zero current|no current"],["The current increases","current increases|increases|current increase"],["The current stays the same","current stays the same|stays the same|same"]],0,
 "An open switch breaks the conductive loop, so current drops to zero.","switch"),
 Q("c2","circuit","At a fixed voltage, what happens to current when resistance increases?","Close the switch, then increase resistance and watch the ammeter.","circuit.resistanceUp","Increase resistance",
 [["The current increases","current increases|increases|current increase"],["The current decreases","current decreases|decreases|current decrease|it decreases|current goes down|the current goes down|less current"],["The current stays the same","current stays the same|stays the same|same"]],1,
 "Ohm's law says current equals voltage divided by resistance.","resistor"),
 Q("c3","circuit","What protects the circuit after a simulated short circuit?","Trigger the short circuit and watch the safety indicator.","circuit.short","Simulate short circuit",
 [["The fuse trips","fuse trips|fuse|the fuse|fuse trip|it trips|the fuse blows|fuse blows"],["The battery disappears","battery disappears|the battery"],["Nothing happens","nothing|nothing happens"]],0,
 "The fuse interrupts the excessive current before components overheat.","ammeter"),
 Q("s1","solar","Why does Mars look red?","Move the camera to Mars and inspect its surface.","solar.mars","Focus on Mars",
 [["Iron oxide in its soil","iron oxide|iron|iron oxide in soil|iron oxide in its soil|because of iron oxide|rust|iron minerals"],["It is on fire","fire|it is on fire"],["It reflects red oceans","red oceans|oceans"]],0,
 "Iron oxide, essentially rust, colors the Martian surface.","mars"),
 Q("s2","solar","What causes the seasons on Earth?","Show Earth's axis and inspect the tilt.","solar.tilt","Show Earth tilt",
 [["The phases of the Moon","moon phases|the moon|phases of the moon"],["The tilt of Earth's axis","earth tilt|earth's tilt|the tilt of earth|the tilt of earth's axis|axial tilt|earth axis|earth's axial tilt|tilt|the tilt|earth is tilted|because earth is tilted"],["The size of the Sun","size of the sun|the sun's size"]],1,
 "Earth's axial tilt changes how directly sunlight reaches each hemisphere during the year.","earth"),
 Q("s3","solar","Which planet has stronger surface gravity, Earth or Mars?","Compare the gravity values displayed beside the planets.","solar.gravity","Compare gravity",
 [["Mars","mars|mars has stronger gravity"],["They are equal","equal|same|they are equal"],["Earth","earth|earth has stronger gravity|earth has more gravity"]],2,
 "Earth's surface gravity is about 9.81 m/s²; Mars is about 3.71 m/s².","overview"),
 Q("w1","water","What happens to evaporation when the ocean gets warmer?","Increase the heat and watch the vapor above the ocean.","water.heat","Increase heat",
 [["Evaporation decreases","evaporation decreases|decreases"],["Evaporation increases","evaporation increases|increases|evaporation increase|more evaporation|it increases"],["Evaporation stops","evaporation stops|stops"]],1,
 "Warmer water gives more molecules enough energy to escape as vapor.","ocean"),
 Q("w2","water","What process turns water vapor into cloud droplets?","Highlight condensation above the mountains.","water.condensation","Highlight condensation",
 [["Condensation","condensation|it is condensation|condensing"],["Evaporation","evaporation|evaporating"],["Melting","melting"]],0,
 "Condensation occurs when water vapor cools and changes into liquid droplets.","clouds"),
 Q("w3","water","What happens to liquid runoff when the river freezes?","Freeze the runoff and observe the river.","water.freeze","Freeze runoff",
 [["It flows faster","flows faster|faster|it flows faster"],["It turns into vapor immediately","turns into vapor|vapor"],["It stops flowing","stops flowing|it stops|stops|stop|runoff stops|the runoff stops|it freezes"]],2,
 "Water stored as ice does not flow downstream until it melts.","river"),
];

export function parseQuizAnswer(q:QuizQuestion,text:string):string|null {
 if(typeof text!=="string"||text.length>300)return null;
 const t=normalize(text).replace(/^(the answer is|my answer is|i think|answer)\s+/,"");
 for(const o of q.options)if([o.text,...o.aliases].some(a=>normalize(a)===t))return o.id;
 const letter=t.match(/^(?:option |choice )?([abc])$/);
 if(letter&&q.options.some(o=>o.id===letter[1]))return letter[1];
 return null;
}

export const LESSONS:Record<LessonId,{title:string;short:string;subtitle:string;description:string;index:string}>={
 circuit:{title:"Electric Circuit Lab",short:"Electric Circuit",index:"01",subtitle:"Follow the flow of energy",description:"Explore voltage, resistance and current in a safe, simulated circuit."},
 solar:{title:"Solar System Orrery",short:"Solar System",index:"02",subtitle:"Our cosmic neighborhood",description:"Travel between planets and discover how orbits, axial tilt and gravity shape our solar system."},
 water:{title:"Water Cycle Basin",short:"Water Cycle",index:"03",subtitle:"Every drop makes a journey",description:"Trace water from the ocean into the atmosphere and back through mountain rivers."},
};

export interface Segment {id:string;start:number;end:number;text:string}
export type Source="live"|"replay";
export interface CallMetric {
 id:string;model:string;source:Source;latencyMs:number;inputSeconds:number;
 costUsd:number|null;costUnits:number;at:number;status:"completed"|"failed";
 requestId?:string;usageEstimated?:boolean;credits?:number|null;
}
export interface Recognition {text:string;confidence:number|null;segments:Segment[];model:string;jobId?:string}
export type Purpose="lesson"|"question"|"quiz";
export interface CascadeResult {
 id:string;source:Source;lesson:LessonId;purpose:Purpose;questionId?:string;
 final:Recognition;stages:Recognition[];intent:string|null;escalated:boolean;
 reasons:string[];needsConfirmation:boolean;metrics:CallMetric[];
 totalLatencyMs:number;createdAt:number;
}
export interface DemoClip {
 id:string;lesson:LessonId;command:string;text:string;video:string;poster:string;duration:number;
 generationId:string;generationModel:string;generationLatencyMs:number;
 results:Record<string,Recognition & {latencyMs:number;inputSeconds:number;credits:number|null}>;
}
export const DEFAULT_THRESHOLD=.78;
export const USD_PER_CREDIT=.25;
