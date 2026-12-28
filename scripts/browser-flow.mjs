import { chromium } from "playwright-core";
const browser=await chromium.launch({executablePath:"/usr/bin/google-chrome",headless:true,args:["--no-sandbox","--use-gl=angle","--use-angle=swiftshader","--enable-webgl","--ignore-gpu-blocklist"]});
const page=await browser.newPage({viewport:{width:1600,height:1000},acceptDownloads:true});
const errors=[];
page.on("console",m=>{if(m.type()==="error")errors.push(m.text());});
page.on("pageerror",e=>errors.push(String(e)));
page.on("response",r=>{if(r.status()>=400)errors.push("HTTP "+r.status()+" "+r.url());});
const out="/workspace/tareas-pago/iris5-sign-speak/research/";
async function settle() {
 await page.waitForTimeout(400);
 for(let i=0;i<100;i++) {
  if(await page.locator(".confirm-modal").count())return "confirm";
  const busy=await page.locator(".command-main").first().isDisabled().catch(()=>false);
  if(!busy)return "done";
  await page.waitForTimeout(200);
 }
 throw new Error("timeout");
}
try {
 await page.goto("http://127.0.0.1:8897",{waitUntil:"networkidle"});
 await page.getByRole("button",{name:"Enter classroom"}).click();
 await page.locator(".command-main").filter({hasText:"Close switch"}).click();
 console.log("replay",await settle());
 if(await page.locator(".confirm-modal").count()) {
   await page.locator("#correct-command").selectOption("circuit.close");
   await page.getByRole("button",{name:"Confirm",exact:true}).click();
 }
 await page.waitForTimeout(800);
 console.log("video",await page.locator(".signer video").evaluate(v=>({ready:v.readyState,time:v.currentTime,error:v.error?.code??null})));
 await page.screenshot({path:"/workspace/tareas-pago/iris5-sign-speak/chiral-preview.png"});

 await page.getByRole("tab",{name:/Q&A/}).click();
 await page.getByRole("button",{name:"Play signed student question"}).click();
 console.log("question",await settle());
 if(await page.locator(".confirm-modal").count())await page.getByRole("button",{name:"Confirm",exact:true}).click();
 await page.getByRole("button",{name:"Review and reply"}).click();
 await page.getByRole("button",{name:"Use recorded circuit answer"}).click();
 await page.getByRole("button",{name:"Send reply"}).click();
 await page.locator(".reply-video").waitFor();
 console.log("reply ok");
 await page.screenshot({path:out+"qa.png".replace(/^/,"")});

 await page.getByRole("tab",{name:/Quiz/}).click();
 await page.getByRole("button",{name:/Question 2/}).click();
 await page.locator(".quiz-task button").click();
 await page.getByRole("button",{name:"Play signed answer"}).waitFor();
 await page.waitForTimeout(300);
 await page.getByRole("button",{name:"Play signed answer"}).click();
 console.log("quiz",await settle());
 if(await page.locator(".confirm-modal").count()) {
   await page.locator(".confirm-modal .choice-list button").filter({hasText:"The current decreases"}).click();
   await page.getByRole("button",{name:"Confirm",exact:true}).click();
 }
 await page.locator(".feedback").waitFor();
 console.log("quiz feedback",await page.locator(".feedback").innerText());

 await page.getByRole("button",{name:"Teacher Studio"}).click();
 await page.getByRole("button",{name:"Edit caption"}).first().click();
 await page.getByLabel("Edit transcript").fill("Close the switch to complete the circuit.");
 await page.getByRole("button",{name:"Save correction"}).click();
 await page.getByLabel("Snapshot name").fill("Closed circuit");
 await page.getByRole("button",{name:"Save snapshot"}).click();
 await page.locator(".snapshot").waitFor();
 for(const f of ["SRT","VTT"]) {
  const [d]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Export "+f}).click()]);
  console.log("download",d.suggestedFilename());
 }
 await page.screenshot({path:out+"studio.png"});
 await page.getByRole("button",{name:"IRIS Telemetry"}).click();
 await page.getByText("Recorded live benchmark").waitFor();
 await page.screenshot({path:out+"telemetry.png"});

 await page.getByRole("button",{name:"Classroom",exact:true}).click();
 await page.getByRole("button",{name:"Accessibility settings"}).click();
 await page.locator(".popover").getByRole("button",{name:"XL",exact:true}).click();
 console.log("caption class",await page.locator(".app").getAttribute("class"));
 await page.getByRole("button",{name:"Accessibility settings"}).click();

 await page.locator(".lesson-card").nth(1).click();
 await page.getByRole("button",{name:"Manually: Show Earth tilt",exact:true}).click();
 await page.waitForTimeout(1500);
 await page.screenshot({path:out+"solar-tilt.png"});
 await page.locator(".lesson-card").nth(2).click();
 await page.getByRole("button",{name:"Manually: Trigger rain",exact:true}).click();
 await page.waitForTimeout(1200);
 await page.screenshot({path:out+"water.png"});

 await page.getByRole("button",{name:"Delete video and session data"}).click();
 await page.getByRole("button",{name:"Delete all data"}).click();
 await page.waitForTimeout(500);
 console.log("after delete",await page.locator(".transcript-latest").innerText());
 console.log("errors",JSON.stringify(errors));
} finally {await browser.close();}
