import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const out="/workspace/tareas-pago/iris5-sign-speak/research";
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:"/usr/bin/google-chrome",headless:true,args:["--no-sandbox","--use-gl=angle","--use-angle=swiftshader","--enable-webgl","--ignore-gpu-blocklist"]});
const page=await browser.newPage({viewport:{width:1600,height:1000},deviceScaleFactor:1});
const errors=[];
page.on("console",m=>{if(m.type()==="error")errors.push(m.text());});
page.on("pageerror",e=>errors.push(String(e)));
page.on("response",r=>{if(r.status()>=400)errors.push("HTTP "+r.status()+" "+r.url());});
try {
 await page.goto("http://127.0.0.1:8897",{waitUntil:"networkidle"});
 await page.screenshot({path:out+"/intro.png"});
 await page.getByRole("button",{name:"Enter classroom"}).click();
 await page.getByRole("button",{name:"Manually: Close switch",exact:true}).click();
 await page.waitForTimeout(1500);
 console.log("circuit",await page.evaluate(()=>window.__chiralScene?.stats()));
 await page.screenshot({path:"/workspace/tareas-pago/iris5-sign-speak/chiral-preview.png"});
 await page.locator(".lesson-card").nth(1).click();
 await page.waitForTimeout(1500);
 console.log("solar",await page.evaluate(()=>window.__chiralScene?.stats()));
 await page.screenshot({path:out+"/solar.png"});
 await page.locator(".lesson-card").nth(2).click();
 await page.getByRole("button",{name:"Manually: Trigger rain",exact:true}).click();
 await page.waitForTimeout(1500);
 console.log("water",await page.evaluate(()=>window.__chiralScene?.stats()));
 await page.screenshot({path:out+"/water.png"});
 console.log("errors",JSON.stringify(errors));
} finally {await browser.close();}
