import dotenv from "dotenv";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app";

const here=dirname(fileURLToPath(import.meta.url));
const root=existsSync(resolve(here,"../package.json"))?resolve(here,".."):process.cwd();
dotenv.config({path:resolve(root,".env.local"),quiet:true});
dotenv.config({path:resolve(root,".env"),quiet:true});

const overrides:Record<string,number>={};
for(const [model,name] of [["iris.5.glimpse","GLIMPSE"],["iris.5.glance","GLANCE"],["iris.5.gaze","GAZE"],["slg.3.md","SLG"]]) {
 const raw=process.env["CHIRAL_USD_PER_SECOND_"+name];
 if(raw!==undefined&&raw!==""&&Number.isFinite(Number(raw))&&Number(raw)>=0)overrides[model]=Number(raw);
}
const port=Number(process.env.PORT??8787);
const host=process.env.HOST??"127.0.0.1";
const {app}=createApp({
 root,
 publicLiveApproved:process.env.CHIRAL_PUBLIC_LIVE_APPROVED==="true",
 publicCaptureApproved:process.env.CHIRAL_PUBLIC_CAPTURE_APPROVED==="true",
 budgetCredits:Number(process.env.CHIRAL_BUDGET_CREDITS??20),
 costOverrides:overrides,
 log:entry=>console.log(JSON.stringify({time:new Date().toISOString(),...entry})),
});
app.listen(port,host,()=>console.log("CHIRAL listening on http://"+host+":"+port));
