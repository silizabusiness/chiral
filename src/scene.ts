import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { circuitPhysics, type SceneState, type LessonId, type PlanetId } from "../shared/lessons";

export interface Projection {x:number;y:number;visible:boolean}
type V3=[number,number,number];

function seeded(seed=1){return()=>{seed=(seed*16807)%2147483647;return (seed-1)/2147483646;};}
const rand=seeded(42);

function canvasTexture(w:number,h:number,draw:(c:CanvasRenderingContext2D,w:number,h:number)=>void) {
 const cv=document.createElement("canvas");cv.width=w;cv.height=h;
 const c=cv.getContext("2d")!;draw(c,w,h);
 const t=new THREE.CanvasTexture(cv);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;
 return t;
}
function noise(x:number,y:number) {
 return Math.sin(x*1.7+Math.sin(y*2.3))*Math.cos(y*1.3-Math.sin(x*.7))*.5
 +Math.sin(x*3.9+y*2.1)*.25+Math.sin(x*8.3-y*7.1)*.125+Math.cos(x*17.1+y*13.7)*.0625;
}
function planetTexture(kind:string) {
 return canvasTexture(512,256,(c,w,h)=>{
  const img=c.createImageData(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
   const u=x/w,v=y/h;
   // Periodic longitude avoids a visible seam.
   const a=u*Math.PI*2;
   const n=noise(Math.cos(a)*1.8+3,Math.sin(a)*1.8+v*5)+.35*noise(u*12,v*12);
   let col:[number,number,number];
   const mix=(p:number[],q:number[],t:number)=>p.map((z,i)=>z+(q[i]-z)*Math.max(0,Math.min(1,t))) as [number,number,number];
   if(kind==="earth") {
    const land=n>.12;
    col=land?mix([48,91,65],[151,139,91],(n-.12)*2):mix([8,39,76],[20,104,145],(n+1)*.5);
    if(Math.abs(v-.5)>.43+.025*Math.sin(a*5))col=[220,230,232];
    const cloud=noise(Math.cos(a)*3+8,Math.sin(a)*3+v*11);
    if(cloud>.38)col=mix(col,[235,240,240],(cloud-.38)*1.8);
   } else if(kind==="mars")col=mix([112,43,25],[211,112,62],(n+1)/2);
   else if(kind==="jupiter") {
    const band=Math.sin(v*43+n*2.2)*.5+.5;
    col=mix([133,91,65],[226,202,166],band);
    const dx=(u-.65)/.09,dy=(v-.64)/.055;
    if(dx*dx+dy*dy<1)col=mix(col,[166,76,48],1-(dx*dx+dy*dy));
   } else if(kind==="saturn")col=mix([153,126,88],[226,207,160],Math.sin(v*35+n*.7)*.5+.5);
   else if(kind==="venus")col=mix([155,112,65],[232,199,139],(n+1)/2);
   else if(kind==="sun")col=mix([255,112,12],[255,224,125],(n+1)/2);
   else col=mix([83,83,85],[174,169,160],(n+1)/2);
   if(kind==="mars"&&(v<.06||v>.95))col=[225,211,192];
   const i=(y*w+x)*4;img.data[i]=col[0];img.data[i+1]=col[1];img.data[i+2]=col[2];img.data[i+3]=255;
  }
  c.putImageData(img,0,0);
 });
}

function glowTexture() {
 return canvasTexture(128,128,(c,w,h)=>{
  const g=c.createRadialGradient(w/2,h/2,0,w/2,h/2,w/2);
  g.addColorStop(0,"rgba(255,255,255,1)");g.addColorStop(.18,"rgba(255,255,255,.55)");
  g.addColorStop(.45,"rgba(255,255,255,.14)");g.addColorStop(1,"rgba(255,255,255,0)");
  c.fillStyle=g;c.fillRect(0,0,w,h);
 });
}

export const PLANETS:{id:PlanetId;name:string;orbit:number;size:number;period:number;gravity:number;angle:number}[]=[
 {id:"mercury",name:"Mercury",orbit:2.0,size:.22,period:.24,gravity:3.7,angle:2.4},
 {id:"venus",name:"Venus",orbit:2.85,size:.36,period:.62,gravity:8.87,angle:4.1},
 {id:"earth",name:"Earth",orbit:3.85,size:.43,period:1,gravity:9.81,angle:.65},
 {id:"mars",name:"Mars",orbit:4.9,size:.32,period:1.88,gravity:3.71,angle:2.0},
 {id:"jupiter",name:"Jupiter",orbit:6.25,size:.91,period:11.86,gravity:24.79,angle:3.55},
 {id:"saturn",name:"Saturn",orbit:7.9,size:.72,period:29.46,gravity:10.44,angle:5.35},
];

interface Built {
 group:THREE.Group;
 anchors:Record<string,THREE.Object3D>;
 labels:{id:string;text:string;object:THREE.Object3D}[];
 update:(s:SceneState,dt:number,time:number)=>void;
 camera:V3;target:V3;
}

export class ClassroomScene {
 renderer:THREE.WebGLRenderer;
 scene=new THREE.Scene();
 camera=new THREE.PerspectiveCamera(38,1,.1,150);
 controls:OrbitControls;
 private built:Built|null=null;
 private lesson:LessonId|null=null;
 private state:SceneState|null=null;
 private frame=0;
 private last=performance.now();
 private time=0;
 private desiredPos=new THREE.Vector3();
 private desiredTarget=new THREE.Vector3();
 private transitioning=false;
 private cameraLast:number|undefined;
 private focusKey="";
 private observer:ResizeObserver;
 private glow=glowTexture();
 private reduced=false;
 private disposed=false;
 onFrame?:(project:(id:string)=>Projection,labels:{id:string;text:string}[])=>void;
 onPick?:(id:string)=>void;

 constructor(private host:HTMLElement) {
  this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,preserveDrawingBuffer:true,powerPreference:"high-performance"});
  this.renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
  this.renderer.setClearColor(0x050608,1);
  this.renderer.toneMapping=THREE.ACESFilmicToneMapping;
  this.renderer.toneMappingExposure=1.25;
  this.renderer.shadowMap.enabled=true;
  this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  this.renderer.domElement.setAttribute("aria-label","Interactive 3D lesson. Drag to rotate and scroll to zoom.");
  this.renderer.domElement.setAttribute("role","img");
  host.appendChild(this.renderer.domElement);
  const pm=new THREE.PMREMGenerator(this.renderer);
  this.scene.environment=pm.fromScene(new RoomEnvironment(),.04).texture;
  this.scene.environmentIntensity=.65;
  pm.dispose();
  this.scene.add(new THREE.HemisphereLight(0xb9d9ff,0x17120c,1.3));
  const key=new THREE.DirectionalLight(0xfff1dc,2.5);key.position.set(5,12,8);key.castShadow=true;
  key.shadow.mapSize.set(2048,2048);key.shadow.camera.left=-12;key.shadow.camera.right=12;key.shadow.camera.top=12;key.shadow.camera.bottom=-12;key.shadow.bias=-.001;
  this.scene.add(key);
  const rim=new THREE.DirectionalLight(0x38bdf8,1.8);rim.position.set(-8,5,-8);this.scene.add(rim);
  this.controls=new OrbitControls(this.camera,this.renderer.domElement);
  this.controls.enableDamping=true;this.controls.dampingFactor=.08;
  this.controls.minDistance=1.5;this.controls.maxDistance=40;
  this.controls.maxPolarAngle=Math.PI*.49;
  this.controls.addEventListener("start",()=>{this.transitioning=false;});
  this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(host);
  this.renderer.domElement.addEventListener("click",this.pick);
  this.resize();
  this.loop=this.loop.bind(this);this.frame=requestAnimationFrame(this.loop);
 }

 private metal(color=0x55585e,roughness=.32,metalness=.85) {
  return new THREE.MeshStandardMaterial({color,roughness,metalness});
 }
 private mesh(parent:THREE.Object3D,geo:THREE.BufferGeometry,mat:THREE.Material,pos:V3=[0,0,0]) {
  const m=new THREE.Mesh(geo,mat);m.position.set(...pos);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
 }
 private box(p:THREE.Object3D,size:V3,mat:THREE.Material,pos:V3=[0,0,0]){return this.mesh(p,new THREE.BoxGeometry(...size),mat,pos);}
 private cyl(p:THREE.Object3D,rt:number,rb:number,h:number,mat:THREE.Material,pos:V3=[0,0,0],seg=48){return this.mesh(p,new THREE.CylinderGeometry(rt,rb,h,seg),mat,pos);}
 private anchor(p:THREE.Object3D,pos:V3){const o=new THREE.Object3D();o.position.set(...pos);p.add(o);return o;}
 private sprite(p:THREE.Object3D,color:number,size:number,pos:V3=[0,0,0],opacity=1) {
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map:this.glow,color,transparent:true,opacity,blending:THREE.AdditiveBlending,depthWrite:false}));
  s.scale.setScalar(size);s.position.set(...pos);p.add(s);return s;
 }
 private tube(p:THREE.Object3D,points:THREE.Vector3[],radius:number,mat:THREE.Material,closed=false) {
  const curve=new THREE.CatmullRomCurve3(points,closed,"centripetal");
  return {mesh:this.mesh(p,new THREE.TubeGeometry(curve,160,radius,10,closed),mat),curve};
 }
 private base(p:THREE.Group,w=12,d=7.4) {
  const shape=new THREE.Shape();const x=-w/2,y=-d/2,r=.55;
  shape.moveTo(x+r,y);shape.lineTo(x+w-r,y);shape.quadraticCurveTo(x+w,y,x+w,y+r);
  shape.lineTo(x+w,y+d-r);shape.quadraticCurveTo(x+w,y+d,x+w-r,y+d);
  shape.lineTo(x+r,y+d);shape.quadraticCurveTo(x,y+d,x,y+d-r);
  shape.lineTo(x,y+r);shape.quadraticCurveTo(x,y,x+r,y);
  const geo=new THREE.ExtrudeGeometry(shape,{depth:.35,bevelEnabled:true,bevelSize:.12,bevelThickness:.12,bevelSegments:3,curveSegments:12});
  geo.rotateX(-Math.PI/2);
  this.mesh(p,geo,this.metal(0x202329,.38,.8),[0,-.48,0]);
  const top=this.mesh(p,new THREE.ExtrudeGeometry(shape,{depth:.06,bevelEnabled:false,curveSegments:12}).rotateX(-Math.PI/2),this.metal(0x111419,.48,.55),[0,-.02,0]);
  top.scale.set(.975,1,.96);
  const edge=new THREE.MeshStandardMaterial({color:0x8a6230,emissive:0x6b3d08,emissiveIntensity:.65,metalness:.7,roughness:.3});
  this.box(p,[w-1.2,.035,.035],edge,[0,-.3,d/2+.13]);
  for(const sx of [-1,1])for(const sz of [-1,1]) {
   this.cyl(p,.12,.12,.06,this.metal(0x777b82),[sx*(w/2-.35),.08,sz*(d/2-.35)],20);
   this.box(p,[.12,.015,.025],this.metal(0x111111),[sx*(w/2-.35),.115,sz*(d/2-.35)]);
  }
  const grid=new THREE.GridHelper(40,80,0x171b20,0x101318);grid.position.y=-.65;p.add(grid);
 }

 private circuit():Built {
  const g=new THREE.Group();this.base(g);
  const dark=this.metal(0x292d33),ti=this.metal(0x777c84,.27,.9),copper=this.metal(0xb8733d,.28,.9);
  const wireMat=new THREE.MeshStandardMaterial({color:0x8c7657,metalness:.8,roughness:.3,emissive:0x000000});
  // Rounded rectangular circuit loop.
  const pts:THREE.Vector3[]=[];
  const corners=[[-4.5,-2.2],[4.5,-2.2],[4.5,2.2],[-4.5,2.2]];
  for(let i=0;i<4;i++) {
   const [x,z]=corners[i];const prev=corners[(i+3)%4],next=corners[(i+1)%4];
   const a=new THREE.Vector3(prev[0],.25,prev[1]),b=new THREE.Vector3(x,.25,z),c=new THREE.Vector3(next[0],.25,next[1]);
   const p1=b.clone().add(a.clone().sub(b).normalize().multiplyScalar(.5));
   const p2=b.clone().add(c.clone().sub(b).normalize().multiplyScalar(.5));
   pts.push(p1,b.clone().lerp(p1,.15).lerp(p2,.15),p2);
  }
  // Use a sampled rounded path with straight segments.
  const path=new THREE.CurvePath<THREE.Vector3>();
  const r=.55,L=-4.5,R=4.5,T=-2.2,B=2.2,Y=.28;
  const v=(x:number,z:number)=>new THREE.Vector3(x,Y,z);
  path.add(new THREE.LineCurve3(v(L+r,T),v(R-r,T)));
  path.add(new THREE.QuadraticBezierCurve3(v(R-r,T),v(R,T),v(R,T+r)));
  path.add(new THREE.LineCurve3(v(R,T+r),v(R,B-r)));
  path.add(new THREE.QuadraticBezierCurve3(v(R,B-r),v(R,B),v(R-r,B)));
  path.add(new THREE.LineCurve3(v(R-r,B),v(L+r,B)));
  path.add(new THREE.QuadraticBezierCurve3(v(L+r,B),v(L,B),v(L,B-r)));
  path.add(new THREE.LineCurve3(v(L,B-r),v(L,T+r)));
  path.add(new THREE.QuadraticBezierCurve3(v(L,T+r),v(L,T),v(L+r,T)));
  void pts;
  this.mesh(g,new THREE.TubeGeometry(path,300,.075,10,true),wireMat);
  this.mesh(g,new THREE.TubeGeometry(path,300,.16,10,true),dark).position.y=-.1;

  // Battery monolith on the left.
  const battery=new THREE.Group();battery.position.set(-4.5,0,0);g.add(battery);
  this.box(battery,[1.65,.25,2.25],dark,[0,.18,0]);
  this.box(battery,[1.35,2.65,1.75],this.metal(0x30343b,.25,.9),[0,1.62,0]);
  for(const z of [-.9,.9])this.box(battery,[1.45,2.75,.08],ti,[0,1.62,z]);
  this.box(battery,[1.5,.18,1.95],ti,[0,3,0]);
  this.cyl(battery,.28,.28,.3,copper,[0,3.23,0]);
  const cells:THREE.MeshStandardMaterial[]=[];
  for(let i=0;i<4;i++) {
   const m=new THREE.MeshStandardMaterial({color:0xf59e0b,emissive:0xf59e0b,emissiveIntensity:1.4});
   cells.push(m);this.box(battery,[.85,.32,.05],m,[0,.75+i*.55,.89]);
  }
  const plus=this.metal(0xe5e7eb);
  this.box(battery,[.4,.07,.04],plus,[0,2.65,.9]);this.box(battery,[.07,.4,.04],plus,[0,2.65,.9]);

  // Knife switch, back side.
  const sw=new THREE.Group();sw.position.set(-.4,0,-2.2);g.add(sw);
  this.box(sw,[2.5,.3,1.15],dark,[0,.25,0]);
  for(const x of [-.85,.85]) {
   this.cyl(sw,.17,.22,.65,copper,[x,.65,0]);
   this.box(sw,[.12,.45,.5],ti,[x,1.02,0]);
  }
  const lever=new THREE.Group();lever.position.set(-.85,1.05,0);sw.add(lever);
  lever.rotation.z=1.15;
  const leverMat=new THREE.MeshStandardMaterial({color:0xf0b45c,metalness:.45,roughness:.3,emissive:0x6b3b08,emissiveIntensity:.45});
  this.box(lever,[1.8,.22,.28],leverMat,[.85,0,0]);
  const switchStatus=new THREE.MeshBasicMaterial({color:0xef4444});
  this.box(sw,[1.9,.08,.16],switchStatus,[0,.44,.46]);
  sw.scale.setScalar(1.45);
  const handle=this.cyl(lever,.16,.16,.65,new THREE.MeshStandardMaterial({color:0xe8a23a,roughness:.35,metalness:.2}),[1.85,.12,0]);
  handle.rotation.z=Math.PI/2;

  // Resistor coil, right side.
  const resistor=new THREE.Group();resistor.position.set(4.5,0,0);g.add(resistor);
  this.box(resistor,[1.5,.25,2.6],dark,[0,.18,0]);
  const core=this.cyl(resistor,.32,.32,2,this.metal(0xc7bba5,.6,.1),[0,.85,0]);core.rotation.x=Math.PI/2;
  const coilPts:THREE.Vector3[]=[];
  for(let i=0;i<=240;i++){const t=i/240;coilPts.push(new THREE.Vector3(Math.cos(t*Math.PI*20)*.43,.85+Math.sin(t*Math.PI*20)*.43,-1+t*2));}
  const coilMat=new THREE.MeshStandardMaterial({color:0xc47a42,metalness:.85,roughness:.28,emissive:0x000000});
  this.mesh(resistor,new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coilPts),240,.055,8,false),coilMat);
  for(const z of [-1.1,1.1])this.box(resistor,[.9,.8,.15],ti,[0,.6,z]);

  // Ammeter, front left.
  const ammeter=new THREE.Group();ammeter.position.set(-1.65,0,2.2);g.add(ammeter);
  this.box(ammeter,[1.9,.25,1.3],dark,[0,.18,0]);
  this.box(ammeter,[.35,.65,.35],ti,[0,.55,0]);
  const housing=this.cyl(ammeter,.98,.98,.38,ti,[0,1.55,0],64);housing.rotation.x=Math.PI/2;
  const faceTex=canvasTexture(512,512,(c,w,h)=>{
   c.fillStyle="#e9e5d9";c.beginPath();c.arc(w/2,h/2,250,0,Math.PI*2);c.fill();
   c.strokeStyle="#17191c";c.fillStyle="#17191c";c.lineWidth=5;
   for(let i=0;i<=40;i++) {
    const a=Math.PI*.8+i/40*Math.PI*1.4;
    const r1=i%5===0?185:207;
    c.beginPath();c.moveTo(256+Math.cos(a)*r1,256+Math.sin(a)*r1);c.lineTo(256+Math.cos(a)*225,256+Math.sin(a)*225);c.stroke();
    if(i%10===0){c.font="bold 30px sans-serif";c.textAlign="center";c.textBaseline="middle";c.fillText(String(i/10*2),256+Math.cos(a)*150,256+Math.sin(a)*150);}
   }
   c.font="bold 76px sans-serif";c.textAlign="center";c.fillText("A",256,340);
   c.strokeStyle="#dc2626";c.lineWidth=15;c.beginPath();c.arc(256,256,232,Math.PI*1.95,Math.PI*2.2);c.stroke();
  });
  this.mesh(ammeter,new THREE.CircleGeometry(.86,64),new THREE.MeshStandardMaterial({map:faceTex,roughness:.65}),[0,1.55,.195]);
  const needle=new THREE.Group();needle.position.set(0,1.55,.21);ammeter.add(needle);
  this.box(needle,[.025,.7,.025],new THREE.MeshBasicMaterial({color:0xc2410c}),[0,.28,0]);
  this.mesh(ammeter,new THREE.SphereGeometry(.09,16,16),dark,[0,1.55,.23]);
  ammeter.rotation.y=-.12;

  // Lamp, front right.
  const lamp=new THREE.Group();lamp.position.set(1.8,0,2.2);g.add(lamp);
  this.cyl(lamp,.85,.95,.25,dark,[0,.18,0]);
  this.cyl(lamp,.48,.6,.55,ti,[0,.55,0]);
  for(let i=0;i<4;i++){const ring=this.mesh(lamp,new THREE.TorusGeometry(.49,.055,8,48),copper,[0,.4+i*.12,0]);ring.rotation.x=Math.PI/2;}
  const glassMat=new THREE.MeshPhysicalMaterial({color:0xfff4dc,transparent:true,opacity:.2,roughness:.08,metalness:0,transmission:.15,depthWrite:false,side:THREE.DoubleSide});
  const bulb=this.mesh(lamp,new THREE.SphereGeometry(.88,48,32),glassMat,[0,1.85,0]);bulb.scale.y=1.12;bulb.castShadow=false;
  this.cyl(lamp,.48,.43,.55,glassMat,[0,1.05,0]).castShadow=false;
  const filamentMat=new THREE.MeshStandardMaterial({color:0x665544,emissive:0xffb52e,emissiveIntensity:0});
  const fp:THREE.Vector3[]=[];
  for(let i=0;i<=100;i++){const t=i/100;fp.push(new THREE.Vector3(-.35+t*.7,1.85+Math.sin(t*Math.PI*12)*.12,Math.cos(t*Math.PI*12)*.12));}
  this.mesh(lamp,new THREE.TubeGeometry(new THREE.CatmullRomCurve3(fp),100,.035,8,false),filamentMat);
  for(const x of [-.35,.35])this.tube(lamp,[new THREE.Vector3(x*.5,.8,0),new THREE.Vector3(x,1.85,0)],.025,ti);
  const glow=this.sprite(lamp,0xffb938,5.2,[0,1.85,0],0);
  const coreMat=new THREE.MeshBasicMaterial({color:0xffd477,transparent:true,opacity:0,depthWrite:false});
  const lampCore=this.mesh(lamp,new THREE.SphereGeometry(.57,32,24),coreMat,[0,1.85,0]);lampCore.castShadow=false;
  const light=new THREE.PointLight(0xffb547,0,9,1.5);light.position.set(0,1.9,0);lamp.add(light);

  // Fuse and central glass diagnostic plate.
  const plate=this.box(g,[4.7,.12,2.1],new THREE.MeshPhysicalMaterial({color:0x182027,metalness:.5,roughness:.2,clearcoat:1}),[0,.1,0]);
  void plate;
  const fuseMat=new THREE.MeshStandardMaterial({color:0x38bdf8,emissive:0x38bdf8,emissiveIntensity:1});
  this.box(g,[1.5,.3,.65],dark,[0,.3,0]);
  const fuse=this.cyl(g,.15,.15,1.05,fuseMat,[0,.57,0]);fuse.rotation.z=Math.PI/2;
  const bypassMat=new THREE.MeshStandardMaterial({color:0xef4444,emissive:0xef4444,emissiveIntensity:1.5,transparent:true,opacity:.9});
  const bypass=this.tube(g,[v(3.5,2.2),new THREE.Vector3(3.5,.3,1.1),new THREE.Vector3(3.5,.3,-1.1),v(3.5,-2.2)],.065,bypassMat).mesh;

  const count=100;
  const electrons=new THREE.InstancedMesh(new THREE.SphereGeometry(.105,10,10),new THREE.MeshBasicMaterial({color:0x7ddcff}),count);
  g.add(electrons);
  const dummy=new THREE.Object3D();let phase=0;
  const anchors={
   battery:this.anchor(g,[-4.5,3.3,0]),switch:this.anchor(g,[-.4,2.4,-2.2]),
   resistor:this.anchor(g,[4.5,1.5,0]),ammeter:this.anchor(g,[-1.65,2.6,2.2]),
   lamp:this.anchor(g,[1.8,2.9,2.2]),overview:this.anchor(g,[0,1,0])
  };
  battery.userData.pick="battery";sw.userData.pick="switch";resistor.userData.pick="resistor";ammeter.userData.pick="ammeter";lamp.userData.pick="lamp";
  let shortFlash=0,wasShort=false;
  const circuitLabels=[
   {id:"battery",text:"Battery",object:anchors.battery},{id:"switch",text:"Knife switch",object:anchors.switch},
   {id:"resistor",text:"Resistor",object:anchors.resistor},{id:"ammeter",text:"Ammeter",object:anchors.ammeter},{id:"lamp",text:"Lamp",object:anchors.lamp}
  ];
  return {group:g,anchors,labels:circuitLabels,camera:[0,11.5,14.8],target:[0,.5,0],update:(state,dt)=>{
   if(state.lesson!=="circuit")return;
   const p=circuitPhysics(state);
   const targetAngle=state.closed?0:1.15;
   lever.rotation.z=dt===0?targetAngle:THREE.MathUtils.lerp(lever.rotation.z,targetAngle,1-Math.exp(-dt*16));
   if(Math.abs(lever.rotation.z-targetAngle)<.01)lever.rotation.z=targetAngle;
   switchStatus.color.setHex(state.closed&&!state.tripped?0x34d399:0xef4444);
   circuitLabels[1].text=state.tripped?"Knife switch · FUSE TRIPPED":state.closed?"Knife switch · CLOSED":"Knife switch · OPEN";
   circuitLabels[4].text=p.current>0?"Lamp · ON":"Lamp · OFF";
   phase=(phase+dt*p.current*.12)%1;
   for(let i=0;i<count;i++) {
    const point=path.getPointAt((i/count+phase)%1);
    dummy.position.copy(point);dummy.scale.setScalar(p.current>0?1:0);dummy.updateMatrix();electrons.setMatrixAt(i,dummy.matrix);
   }
   electrons.instanceMatrix.needsUpdate=true;
   const brightness=p.current>0?.25+.75*p.brightness:0;
   filamentMat.emissiveIntensity=brightness*5;
   glow.material.opacity=Math.min(1,brightness*1.15);light.intensity=brightness*24;
   coreMat.opacity=p.current>0?.65+.35*p.brightness:0;lampCore.visible=p.current>0;
   wireMat.emissive.setHex(p.current>0?0x164e63:0x000000);wireMat.emissiveIntensity=p.current>0?.8:0;
   const angle=(Math.min(p.current,8)/8);
   // Dial starts at 144 degrees and sweeps clockwise through 252 degrees.
   const a=Math.PI*.8+angle*Math.PI*1.4;
   needle.rotation.z=Math.atan2(-Math.cos(a),-Math.sin(a));
   cells.forEach((m,i)=>{m.emissiveIntensity=i<Math.log2(state.voltage/6)+2?1.5:.08;});
   coilMat.emissive.setHex(state.resistance>12?0x9a4b0b:0x000000);coilMat.emissiveIntensity=.6;
   fuseMat.color.setHex(state.tripped?0xef4444:0x38bdf8);fuseMat.emissive.setHex(state.tripped?0xef4444:0x38bdf8);
   if(state.shorted&&!wasShort)shortFlash=1;
   wasShort=state.shorted;shortFlash=Math.max(0,shortFlash-dt*.5);
   bypass.visible=state.shorted;bypassMat.opacity=.35+shortFlash*.65;
  }};
 }

 private solar():Built {
  const g=new THREE.Group();
  const starPos=new Float32Array(1800*3);const rr=seeded(7);
  for(let i=0;i<1800;i++){const u=rr()*2-1,a=rr()*Math.PI*2,r=45+rr()*20;starPos[i*3]=Math.sqrt(1-u*u)*Math.cos(a)*r;starPos[i*3+1]=u*r;starPos[i*3+2]=Math.sqrt(1-u*u)*Math.sin(a)*r;}
  const sg=new THREE.BufferGeometry();sg.setAttribute("position",new THREE.BufferAttribute(starPos,3));
  g.add(new THREE.Points(sg,new THREE.PointsMaterial({color:0xb8c8dc,size:.13,transparent:true,opacity:.75,sizeAttenuation:true})));
  const ti=this.metal(0x454950,.3,.9),dark=this.metal(0x171a1f,.4,.8),bronze=this.metal(0x8b6b40,.32,.85);
  this.cyl(g,9.3,9.5,.3,dark,[0,-1.65,0],128);
  this.cyl(g,8.9,9.3,.12,ti,[0,-1.45,0],128);
  this.cyl(g,8.75,8.75,.05,dark,[0,-1.37,0],128);
  for(const r of [1.5,3.4,5.6,8.8,9.35]) {
   const ring=this.mesh(g,new THREE.TorusGeometry(r,.025,8,160),r===8.8?bronze:ti,[0,-1.32,0]);ring.rotation.x=Math.PI/2;
  }
  for(let i=0;i<72;i++) {
   const a=i/72*Math.PI*2;
   const tick=this.box(g,[i%6===0?.35:.15,.025,.035],bronze,[Math.cos(a)*8.5,-1.32,Math.sin(a)*8.5]);tick.rotation.y=-a;
  }
  this.cyl(g,.18,.4,1.5,ti,[0,-.65,0]);
  const sun=this.mesh(g,new THREE.SphereGeometry(1.25,64,48),new THREE.MeshBasicMaterial({map:planetTexture("sun"),color:0xffd28a}));
  sun.name='solar-sun';this.sprite(g,0xffa333,5.8,[0,0,0],.8).name='solar-sun';this.sprite(g,0xff6b00,9,[0,0,0],.25).name='solar-sun';
  const sunLight=new THREE.PointLight(0xffe4b5,65,0,1.1);g.add(sunLight);
  const anchors:Record<string,THREE.Object3D>={sun:this.anchor(g,[0,0,0]),overview:this.anchor(g,[0,0,0])};
  const labels:{id:string;text:string;object:THREE.Object3D}[]=[{id:"sun",text:"Sun",object:anchors.sun}];
  const bodies=new Map<string,{pivot:THREE.Group;mesh:THREE.Mesh;angle:number}>();
  let axis:THREE.Group|null=null,moon:THREE.Mesh|null=null,earth:THREE.Group|null=null;
  for(const p of PLANETS) {
   const orbit=this.mesh(g,new THREE.TorusGeometry(p.orbit,.012,6,200),new THREE.MeshBasicMaterial({color:p.id==="earth"?0x39758e:0x55504a,transparent:true,opacity:.8}));
   orbit.rotation.x=Math.PI/2;
   const pivot=new THREE.Group();g.add(pivot);
   const mesh=this.mesh(pivot,new THREE.SphereGeometry(p.size,48,32),new THREE.MeshStandardMaterial({map:planetTexture(p.id),roughness:.85,metalness:0}));
   mesh.userData.pick=p.id;
   // Subtle supporting stems make the scene read as a mechanical orrery.
   const stem=this.cyl(pivot,.018,.018,1.3,this.metal(0x34383e),[0,-.72-p.size*.2,0],8);
   void stem;
   bodies.set(p.id,{pivot,mesh,angle:p.angle});
   anchors[p.id]=pivot;labels.push({id:p.id,text:p.name,object:pivot});
   if(p.id==="earth") {
    earth=pivot;mesh.rotation.z=THREE.MathUtils.degToRad(23.4);
    axis=new THREE.Group();axis.rotation.z=-THREE.MathUtils.degToRad(23.4);pivot.add(axis);
    this.cyl(axis,.018,.018,1.8,new THREE.MeshBasicMaterial({color:0xfbbf24}));
    const eq=this.mesh(axis,new THREE.TorusGeometry(.65,.012,8,80),new THREE.MeshBasicMaterial({color:0x38bdf8}));eq.rotation.x=Math.PI/2;
    moon=this.mesh(pivot,new THREE.SphereGeometry(.12,24,16),this.metal(0xb0b0ad,.9,0),[.8,0,0]);
    const atmosphere=this.sprite(pivot,0x38bdf8,1.5,[0,0,0],.22);void atmosphere;
   }
   if(p.id==="saturn") {
    const ringTex=canvasTexture(256,16,(c,w,h)=>{for(let x=0;x<w;x++){const a=.35+.5*Math.abs(Math.sin(x*.19));c.fillStyle="rgba(215,190,145,"+(x>145&&x<160?.08:a)+")";c.fillRect(x,0,1,h);}});
    const geo=new THREE.RingGeometry(.95,1.65,128,1);
    const pos=geo.attributes.position,uv=geo.attributes.uv;
    for(let i=0;i<pos.count;i++){const r=Math.hypot(pos.getX(i),pos.getY(i));uv.setXY(i,(r-.95)/.7,.5);}
    const ring=this.mesh(pivot,geo,new THREE.MeshStandardMaterial({map:ringTex,transparent:true,side:THREE.DoubleSide,roughness:.8,depthWrite:false}));
    ring.rotation.x=Math.PI/2-.38;ring.rotation.y=.15;
   }
  }
  // Asteroid belt between Mars and Jupiter.
  const ast=new THREE.InstancedMesh(new THREE.DodecahedronGeometry(.035,0),this.metal(0x77716a,.9,.2),350);
  const d=new THREE.Object3D();
  for(let i=0;i<350;i++){const a=rr()*Math.PI*2,r=5.35+rr()*.35;d.position.set(Math.cos(a)*r,(rr()-.5)*.18,Math.sin(a)*r);d.scale.setScalar(.5+rr()*1.5);d.updateMatrix();ast.setMatrixAt(i,d.matrix);}
  g.add(ast);
  return {group:g,anchors,labels,camera:[0,16.5,23],target:[0,-.3,.4],update:(s,dt,time)=>{
   if(s.lesson!=="solar")return;
   for(const p of PLANETS) {
    const b=bodies.get(p.id)!;
    if(!s.paused)b.angle+=dt*s.speed*.22/Math.sqrt(p.period);
    b.pivot.position.set(Math.cos(b.angle)*p.orbit,0,Math.sin(b.angle)*p.orbit);
    if(!s.paused)b.mesh.rotation.y+=dt*.35;
   }
   if(!s.paused)sun.rotation.y+=dt*.04;
   if(moon&&earth){const a=s.paused?0:time*1.1; if(!s.paused)moon.position.set(Math.cos(a)*.8,.12,Math.sin(a)*.8);}
   if(axis)axis.visible=s.tilt;
   for(const l of labels) {
    const p=PLANETS.find(p=>p.id===l.id);
    l.text=p?p.name+(s.gravity?" · "+p.gravity.toFixed(2)+" m/s²":""):"Sun";
   }
  }};
 }

 private water():Built {
  const g=new THREE.Group();this.base(g,12,7.4);
  const riverX=(z:number)=>1.4+Math.sin((z+3.5)*.85)*.85-(z+3.5)*.28;
  const height=(x:number,z:number)=>{
   const mountain=3.5*Math.exp(-((x-2.8)**2/5.5+(z+1.4)**2/4.2))
    +2.5*Math.exp(-((x-4.6)**2/2.2+(z-.1)**2/3))
    +1.8*Math.exp(-((x-.6)**2/2+(z+2.6)**2/1.8));
   const detail=.08*Math.sin(x*3.1+z*1.7)+.025*Math.sin(x*7.3-z*4.2);
   const land=THREE.MathUtils.smoothstep(x,-2.3,-.5);
   let h=.12+land*(.35+mountain+detail*(.4+mountain*.3));
   const dist=Math.abs(x-riverX(z));
   if(x>-1.8)h-=Math.exp(-dist*dist/.22)*Math.min(1.25,Math.max(0,h-.15))*.8;
   return h;
  };
  const geo=new THREE.PlaneGeometry(11.5,6.9,150,90);geo.rotateX(-Math.PI/2);
  const pos=geo.attributes.position;const colors=new Float32Array(pos.count*3);
  const c=new THREE.Color();
  for(let i=0;i<pos.count;i++) {
   const x=pos.getX(i),z=pos.getZ(i),h=height(x,z);pos.setY(i,h);
   if(h<.3)c.setHex(0x8c8060);
   else if(h<.65)c.setHex(0x536b48);
   else if(h<1.5)c.setHex(0x3e5944);
   else if(h<2.5)c.setHex(0x62645a);
   else if(h<3.25)c.setHex(0x777b7d);
   else c.setHex(0xdce3e5);
   c.offsetHSL(0,0,(Math.sin(x*3+z*2))*.012);
   colors[i*3]=c.r;colors[i*3+1]=c.g;colors[i*3+2]=c.b;
  }
  geo.setAttribute("color",new THREE.BufferAttribute(colors,3));geo.computeVertexNormals();
  const terrain=this.mesh(g,geo,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.92,flatShading:false}));
  terrain.receiveShadow=false;
  // Cutaway sides.
  const sideMat=this.metal(0x302d29,.9,.1);
  for(const z of [-3.45,3.45]) {
   const vertices:number[]=[];
   for(let i=0;i<150;i++) {
    const x1=-5.75+i/150*11.5,x2=-5.75+(i+1)/150*11.5;
    const h1=height(x1,z),h2=height(x2,z);
    vertices.push(x1,.03,z,x2,.03,z,x2,h2,z,x1,.03,z,x2,h2,z,x1,h1,z);
   }
   const side=new THREE.BufferGeometry();side.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));side.computeVertexNormals();
   const m=this.mesh(g,side,sideMat);(m.material as THREE.Material).side=THREE.DoubleSide;
  }
  for(const x of [-5.75,5.75]) {
   const vertices:number[]=[];
   for(let i=0;i<90;i++) {
    const z1=-3.45+i/90*6.9,z2=-3.45+(i+1)/90*6.9;
    const h1=height(x,z1),h2=height(x,z2);
    vertices.push(x,.03,z1,x,.03,z2,x,h2,z2,x,.03,z1,x,h2,z2,x,h1,z1);
   }
   const side=new THREE.BufferGeometry();side.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));side.computeVertexNormals();
   this.mesh(g,side,sideMat);
  }
  const oceanGeo=new THREE.PlaneGeometry(4.5,6.85,50,50);oceanGeo.rotateX(-Math.PI/2);
  const oceanMat=new THREE.MeshPhysicalMaterial({color:0x12617d,metalness:.35,roughness:.22,transparent:true,opacity:.91,clearcoat:1});
  this.mesh(g,oceanGeo,oceanMat,[-3.5,.32,0]);
  const op=oceanGeo.attributes.position;

  const riverPts:THREE.Vector3[]=[];
  for(let i=0;i<=60;i++){const z=-2.1+i/60*4.8;const x=riverX(z);riverPts.push(new THREE.Vector3(x,height(x,z)+.09,z));}
  // Extend the river mouth into the ocean.
  const end=riverPts[riverPts.length-1];
  riverPts.push(new THREE.Vector3(-1.7,.38,end.z+.15),new THREE.Vector3(-2.6,.36,end.z+.2));
  const riverMat=new THREE.MeshStandardMaterial({color:0x38bdf8,emissive:0x075985,emissiveIntensity:.65,roughness:.2,metalness:.3});
  const river=this.tube(g,riverPts,.16,riverMat);

  // Trees.
  const treeGeo=new THREE.ConeGeometry(.16,.55,7),trunkGeo=new THREE.CylinderGeometry(.035,.05,.2,5);
  const foliage=[0x294b3b,0x345d43,0x42694a].map(color=>new THREE.MeshStandardMaterial({color,roughness:.9,flatShading:true}));
  const bark=this.metal(0x4b3929,1,0);const rr=seeded(19);
  for(let i=0;i<100;i++) {
   const x=-.8+rr()*6.3,z=-3.1+rr()*6.2,h=height(x,z);
   if(h<.4||h>2.1||Math.abs(x-riverX(z))<.4)continue;
   const scale=.65+rr()*.8;
   this.cyl(g,.035*scale,.05*scale,.2*scale,bark,[x,h+.08,z],5);
   const tree=this.mesh(g,treeGeo,foliage[i%3],[x,h+.4*scale,z]);tree.scale.setScalar(scale);
  }
  void trunkGeo;

  const sun=this.mesh(g,new THREE.SphereGeometry(.55,40,28),new THREE.MeshBasicMaterial({color:0xffc65c}),[-4.6,4.8,-2.5]);
  const sunGlow=this.sprite(g,0xffad36,3.2,[-4.6,4.8,-2.5],.7);
  const sunlight=new THREE.PointLight(0xffb85c,12,15,1.2);sunlight.position.copy(sun.position);g.add(sunlight);

  const clouds=new THREE.Group();clouds.position.set(1.4,4.35,-.3);g.add(clouds);
  const cloudMat=new THREE.MeshStandardMaterial({color:0xaeb8c2,roughness:1,transparent:true,opacity:.9,emissive:0x111820,flatShading:true});
  const cloudCenters:[number,number,number,number][]=[[-1.7,.1,.1,.8],[0,.45,-.2,1.1],[1.8,.05,.25,.85],[.4,-.1,1,.65]];
  for(const [cx,cy,cz,cs] of cloudCenters)for(let i=0;i<9;i++) {
   const puff=this.mesh(clouds,new THREE.IcosahedronGeometry((.35+rr()*.35)*cs,2),cloudMat,[cx+(rr()-.5)*1.6*cs,cy+(rr()-.5)*.35,cz+(rr()-.5)*.8]);
   puff.scale.y=.7;
  }
  const cloudRing=this.mesh(clouds,new THREE.TorusGeometry(3.1,.018,8,100),new THREE.MeshBasicMaterial({color:0x38bdf8,transparent:true,opacity:.8}));
  cloudRing.rotation.x=Math.PI/2;cloudRing.scale.y=.5;

  const vaporCount=180;
  const vaporGeo=new THREE.BufferGeometry(),vaporPos=new Float32Array(vaporCount*3);
  vaporGeo.setAttribute("position",new THREE.BufferAttribute(vaporPos,3));
  const vaporMat=new THREE.PointsMaterial({map:this.glow,color:0xbfeaff,size:.32,transparent:true,opacity:.7,depthWrite:false,blending:THREE.AdditiveBlending});
  const vapor=new THREE.Points(vaporGeo,vaporMat);vapor.frustumCulled=false;g.add(vapor);
  const seeds=Array.from({length:vaporCount},()=>({x:-5.2+rand()*3.4,z:-3+rand()*6,p:rand()}));

  const rainCount=450,rainPos=new Float32Array(rainCount*6);
  const rainGeo=new THREE.BufferGeometry();rainGeo.setAttribute("position",new THREE.BufferAttribute(rainPos,3));
  const rainMat=new THREE.LineBasicMaterial({color:0x8bdcff,transparent:true,opacity:.75});
  const rain=new THREE.LineSegments(rainGeo,rainMat);rain.frustumCulled=false;g.add(rain);
  const rainSeeds=Array.from({length:rainCount},()=>{const x=-.5+rand()*4,z=-1.5+rand()*3;return {x,z,p:rand(),h:height(x,z)};});

  const flowCount=65;
  const flow=new THREE.InstancedMesh(new THREE.SphereGeometry(.075,8,8),new THREE.MeshBasicMaterial({color:0xc4f1ff}),flowCount);g.add(flow);
  const dummy=new THREE.Object3D();
  let vaporTime=0,flowTime=0;
  const anchors={ocean:this.anchor(g,[-3.5,.7,.5]),clouds:this.anchor(g,[1.4,4.8,-.3]),river:this.anchor(g,[riverX(.6),height(riverX(.6),.6)+.3,.6]),overview:this.anchor(g,[0,2,0])};
  return {group:g,anchors,labels:[
   {id:"ocean",text:"Ocean · evaporation",object:anchors.ocean},
   {id:"clouds",text:"Clouds · condensation",object:anchors.clouds},
   {id:"river",text:"River · runoff",object:anchors.river}
  ],camera:[0,10.5,16.5],target:[0,1.5,0],update:(s,dt,time)=>{
   if(s.lesson!=="water")return;
   vaporTime+=dt*(.08+s.heat*.055);
   for(let i=0;i<vaporCount;i++) {
    const a=seeds[i],t=(a.p+vaporTime)%1;
    vaporPos[i*3]=a.x+(1.4-a.x)*t*t+Math.sin(t*8+i)*.12;
    vaporPos[i*3+1]=.4+t*3.9;
    vaporPos[i*3+2]=a.z+(-.3-a.z)*t;
   }
   vaporGeo.attributes.position.needsUpdate=true;
   vaporGeo.setDrawRange(0,Math.floor(vaporCount*Math.min(1,.3+s.heat*.175)));
   vaporMat.color.setHex(s.condensation?0x38bdf8:0xc5e8f5);
   vaporMat.opacity=s.condensation?.95:.65;
   cloudMat.color.setHex(s.condensation?0x8ed8f5:s.raining?0x737e8b:0xb5bec7);
   cloudMat.emissive.setHex(s.condensation?0x07516c:0x111820);
   cloudRing.visible=s.condensation;
   clouds.position.x=1.4+Math.sin(time*.2)*.12;
   rain.visible=s.raining;
   if(s.raining)for(let i=0;i<rainCount;i++) {
    const a=rainSeeds[i],t=(a.p+time*1.15)%1,y=4.1-t*(4.1-a.h);
    rainPos.set([a.x,y,a.z,a.x-.025,y+.22,a.z],i*6);
   }
   rainGeo.attributes.position.needsUpdate=true;
   if(!s.frozen)flowTime+=dt*(s.raining?.16:.07);
   for(let i=0;i<flowCount;i++) {
    dummy.position.copy(river.curve.getPointAt((i/flowCount+flowTime)%1));
    dummy.position.y+=.1;dummy.scale.setScalar(s.frozen?0:1);dummy.updateMatrix();flow.setMatrixAt(i,dummy.matrix);
   }
   flow.instanceMatrix.needsUpdate=true;
   riverMat.color.setHex(s.frozen?0xd5efff:0x38bdf8);
   riverMat.emissive.setHex(s.frozen?0x31566a:0x075985);
   riverMat.roughness=s.frozen?.65:.2;
   sunGlow.scale.setScalar(2.5+s.heat*.55);sunlight.intensity=6+s.heat*5;
   for(let i=0;i<op.count;i++){const x=op.getX(i),z=op.getZ(i);op.setY(i,Math.sin(x*3+time*1.4)*.025+Math.cos(z*4+time)*.02);}
   op.needsUpdate=true;
  }};
 }

 setState(s:SceneState) {
  if(this.lesson!==s.lesson) {
   this.clear();
   this.lesson=s.lesson;
   this.built=s.lesson==="circuit"?this.circuit():s.lesson==="solar"?this.solar():this.water();
   this.scene.add(this.built.group);
   this.transitioning=false;
   this.camera.position.set(...this.built.camera);this.controls.target.set(...this.built.target);
   this.controls.update();
   this.focusKey="";
   this.built.update(s,0,this.time);
   this.adaptCamera();
  }
  this.state=s;
  const key=s.lesson+":"+s.focus+":"+(s.lesson==="solar"?String(s.tilt)+String(s.gravity):"");
  if(key!==this.focusKey) {
   this.focusKey=key;
   if(s.lesson==="solar")this.resetCamera(s.focus);
  }
 }
 private adaptCamera() {
  if(!this.built)return;
  // Keep the full apparatus visible on narrow viewports.
  const aspect=this.camera.aspect;
  this.camera.fov=aspect<1.25?48:38;
  this.camera.updateProjectionMatrix();
 }
 resetCamera(focus?:string) {
  if(!this.built||!this.state)return;
  const b=this.built;
  const f=focus??(this.state.lesson==="solar"?this.state.focus:"overview");
  if(this.state.lesson==="solar"&&f!=="overview"&&b.anchors[f]) {
   this.scene.updateMatrixWorld(true);
   const p=b.anchors[f].getWorldPosition(new THREE.Vector3());
   const planet=PLANETS.find(p=>p.id===f);
   const distance=f==="sun"?7:f==="saturn"?6.8:f==="jupiter"?6:Math.max(2.8,(planet?.size??.4)*7.5);
   const toSun=new THREE.Vector3(-p.x,0,-p.z).normalize();
   let best=p.clone().add(new THREE.Vector3(0,distance*.6,distance*.8)),bestScore=-Infinity;
   for(let i=0;i<24;i++) {
    const angle=i*Math.PI*2/24;
    const horizontal=new THREE.Vector3(Math.cos(angle),0,Math.sin(angle));
    const direction=new THREE.Vector3(horizontal.x*.78,.62,horizontal.z*.78).normalize();
    const camera=p.clone().addScaledVector(direction,distance);
    let score=f==="sun"?horizontal.z:(1-Math.abs(horizontal.dot(toSun)-.45))*1.8;
    score+=horizontal.dot(new THREE.Vector3(.38,0,.925))*.35;
    for(const [id,obj] of Object.entries(b.anchors)) {
     if(id===f||id==="overview")continue;
     const o=obj.getWorldPosition(new THREE.Vector3());
     const radius=id==="sun"?1.5:id==="saturn"?1.65:(PLANETS.find(q=>q.id===id)?.size??.4);
     const closest=new THREE.Line3(camera,p).closestPointToPoint(o,true,new THREE.Vector3());
     const separation=closest.distanceTo(o);
     if(separation<radius+1.4)score-=8*(radius+1.4-separation);
     if(camera.distanceTo(o)<radius+2)score-=10;
    }
    if(score>bestScore){bestScore=score;best=camera;}
   }
   this.desiredTarget.copy(p);
   this.desiredPos.copy(best);
  } else {
   this.desiredPos.set(...b.camera);this.desiredTarget.set(...b.target);
  }
  if(this.reduced){this.camera.position.copy(this.desiredPos);this.controls.target.copy(this.desiredTarget);this.transitioning=false;}
  else {this.transitioning=true;this.cameraLast=performance.now();}
 }
 zoom(factor:number) {
  const offset=this.camera.position.clone().sub(this.controls.target);
  const len=THREE.MathUtils.clamp(offset.length()*factor,this.controls.minDistance,this.controls.maxDistance);
  this.camera.position.copy(this.controls.target).add(offset.setLength(len));
  this.transitioning=false;
 }
 setReducedMotion(v:boolean){this.reduced=v;}
 private pick=(event:MouseEvent)=>{
  if(!this.built)return;
  const rect=this.renderer.domElement.getBoundingClientRect();
  const mouse=new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);
  const ray=new THREE.Raycaster();ray.setFromCamera(mouse,this.camera);
  const hits=ray.intersectObjects(this.built.group.children,true);
  for(const h of hits){let o:THREE.Object3D|null=h.object;while(o){if(o.userData.pick){this.onPick?.(o.userData.pick);return;}o=o.parent;}}
 };
 private resize() {
  const w=Math.max(1,this.host.clientWidth),h=Math.max(1,this.host.clientHeight);
  this.renderer.setSize(w,h,false);this.camera.aspect=w/h;this.adaptCamera();
 }
 private loop(now:number) {
  if(this.disposed)return;
  // Use elapsed time so visual state stays correct even when frame rates are low.
  const dt=Math.min(1,Math.max(0,(now-this.last)/1000));this.last=now;this.time+=dt;
  if(this.built&&this.state) {
   this.built.update(this.state,dt,this.time);
   const s=this.state;
   if(s.lesson==="solar"&&s.focus!=="overview") {
    const p=this.built.anchors[s.focus].getWorldPosition(new THREE.Vector3());
    if(this.transitioning) {
     const offset=this.desiredPos.clone().sub(this.desiredTarget);
     this.desiredTarget.copy(p);this.desiredPos.copy(p).add(offset);
    } else {
     const delta=p.clone().sub(this.controls.target);
     this.controls.target.add(delta);this.camera.position.add(delta);
    }
   }
   if(this.transitioning) {
    const k=1-Math.exp(-Math.min(1,(now-(this.cameraLast??now))/1000)*4);
    this.cameraLast=now;
    this.camera.position.lerp(this.desiredPos,k);this.controls.target.lerp(this.desiredTarget,k);
    if(this.camera.position.distanceTo(this.desiredPos)<.015)this.transitioning=false;
   }
   this.controls.update();
   const b=this.built;
   if(s.lesson==="solar") {
    for(const [id,obj] of Object.entries(b.anchors)) {
     if(id==="overview")continue;
     let visible=true;
     if(s.focus!=="overview"&&id!==s.focus) {
      const focus=b.anchors[s.focus].getWorldPosition(new THREE.Vector3());
      const o=obj.getWorldPosition(new THREE.Vector3());
      const cam=this.camera.position;
      const toFocus=focus.sub(cam);
      const len=toFocus.length();
      const dir=toFocus.divideScalar(Math.max(len,.0001));
      const rel=o.clone().sub(cam);
      const along=rel.dot(dir);
      const perpendicular=rel.addScaledVector(dir,-along).length();
      const radius=id==="sun"?1.5:id==="saturn"?1.65:(PLANETS.find(q=>q.id===id)?.size??.4);
      if((along>-radius&&along<len&&perpendicular<radius+.65)||cam.distanceTo(o)<radius+1)visible=false;
     }
     obj.visible=visible;
     if(id==="sun")b.group.children.forEach(child=>{if(child.name==="solar-sun")child.visible=visible;});
    }
   }
   this.renderer.render(this.scene,this.camera);
   this.onFrame?.((id)=>{
    const o=b.anchors[id]??b.anchors.overview;
    const p=o.getWorldPosition(new THREE.Vector3()).project(this.camera);
    return {x:(p.x*.5+.5)*this.host.clientWidth,y:(-p.y*.5+.5)*this.host.clientHeight,visible:o.visible&&p.z<1&&p.z>-1};
   },b.labels);
  }
  this.frame=requestAnimationFrame(this.loop);
 }
 private clear() {
  if(!this.built)return;
  this.scene.remove(this.built.group);
  const geos=new Set<THREE.BufferGeometry>(),mats=new Set<THREE.Material>();
  this.built.group.traverse(o=>{
   const m=o as THREE.Mesh;
   if(m.geometry)geos.add(m.geometry);
   if(m.material)for(const mat of Array.isArray(m.material)?m.material:[m.material])mats.add(mat);
  });
  geos.forEach(g=>g.dispose());
  mats.forEach(m=>{for(const value of Object.values(m))if(value instanceof THREE.Texture&&value!==this.glow)value.dispose();m.dispose();});
  this.built=null;
 }
 stats(){return {calls:this.renderer.info.render.calls,triangles:this.renderer.info.render.triangles,lesson:this.lesson};}
 dispose(){this.disposed=true;cancelAnimationFrame(this.frame);this.observer.disconnect();this.clear();this.controls.dispose();this.glow.dispose();this.scene.environment?.dispose();this.renderer.dispose();this.renderer.domElement.remove();}
}
