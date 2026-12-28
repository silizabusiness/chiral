import { chromium } from "playwright-core";
const browser=await chromium.launch({executablePath:"/usr/bin/google-chrome",headless:true,args:["--no-sandbox","--use-gl=angle","--use-angle=swiftshader","--enable-webgl","--ignore-gpu-blocklist"]});
const page=await browser.newPage({viewport:{width:1600,height:1000}});
const errors=[];
page.on("console",m=>{if(m.type()==="error")errors.push(m.text());});
page.on("pageerror",e=>errors.push(String(e)));
const out="/workspace/tareas-pago/iris5-sign-speak/research/";
async function cameraSettled(){
 await page.waitForTimeout(500);
 await page.waitForFunction(()=>{const e=window.__chiralScene;return e&&!e.transitioning;},null,{timeout:30000});
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
}
try{
 await page.goto("http://127.0.0.1:8897",{waitUntil:"networkidle"});
 await page.getByRole("button",{name:"Enter classroom"}).click();
 await page.locator(".command-main").filter({hasText:"Close switch"}).click();
 await page.locator(".signer video").waitFor();
 await page.waitForTimeout(2000);
 console.log("video",await page.locator(".signer video").evaluate(v=>({time:v.currentTime,paused:v.paused,ready:v.readyState,error:v.error?.code??null,frames:v.getVideoPlaybackQuality().totalVideoFrames})));
 if(await page.locator(".confirm-modal").count()){
   await page.locator("#correct-command").selectOption("circuit.close");
   await page.getByRole("button",{name:"Confirm",exact:true}).click();
 }
 await page.locator(".lesson-card").nth(1).click();
 await cameraSettled();
 await page.screenshot({path:out+"solar.png"});
 await page.getByRole("button",{name:"Manually: Show Earth tilt",exact:true}).click();
 await cameraSettled();
 await page.screenshot({path:out+"solar-tilt.png"});
 await page.getByRole("button",{name:"Manually: Zoom to Mars",exact:true}).click();
 await page.locator(".lesson-card").nth(2).click();
 await cameraSettled();
 console.log("camera",await page.evaluate(()=>{const e=window.__chiralScene;return {lesson:e.lesson,pos:e.camera.position.toArray(),target:e.controls.target.toArray()};}));
 await page.screenshot({path:out+"water.png"});
 console.log("errors",JSON.stringify(errors));
}finally{await browser.close();}
