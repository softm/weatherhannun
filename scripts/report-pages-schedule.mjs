import {fileURLToPath} from "node:url";

// One read-only Actions metadata request. A schedule event contains the cron
// expression, not a trustworthy intended occurrence timestamp. Report gaps,
// never invent queue delay or trigger a missed collection.
export async function scheduleReport({repository,runId,token,fetchImpl=fetch,now=Date.now()}) {
  if(!/^[\w.-]+\/[\w.-]+$/.test(repository||"")||!/^\d+$/.test(String(runId))||!token) return {status:"unavailable"};
  try {
    const url=new URL(`https://api.github.com/repos/${repository}/actions/workflows/pages.yml/runs`);
    url.searchParams.set("event","schedule");
    url.searchParams.set("branch","main");
    url.searchParams.set("per_page","30");
    const r=await fetchImpl(url,{headers:{Authorization:`Bearer ${token}`,Accept:"application/vnd.github+json"},signal:AbortSignal.timeout(5000),redirect:"error"});
    if(!r.ok) return {status:"unavailable",httpStatus:r.status};
    const data=await r.json();
    const runs=data.workflow_runs;
    if(!Array.isArray(runs))return {status:"unavailable"};
    const current=runs.find(x=>String(x.id)===String(runId));
    const at=Date.parse(current?.created_at);
    if(!Number.isFinite(at))return {status:"unavailable"};
    const previous=runs.filter(x=>x.event==="schedule"&&Date.parse(x.created_at)<at).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];
    const gapMinutes=previous?Math.round((at-Date.parse(previous.created_at))/60000):null;
    return {status:"ready",runId,previousRunId:previous?.id??null,gapMinutes,runnerAgeMinutes:Math.max(0,Math.round((now-at)/60000)),gapExceeded:gapMinutes!==null&&gapMinutes>30};
  } catch {return {status:"unavailable"};}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const e=process.env;
  const result=await scheduleReport({repository:e.GITHUB_REPOSITORY,runId:e.GITHUB_RUN_ID,token:e.GITHUB_TOKEN});
  console.log("Pages schedule diagnostics:",JSON.stringify(result));
  if(result.gapExceeded)console.log("::warning::Scheduled run creation gap exceeded 30 minutes; GitHub scheduler delivery is not guaranteed.");
}
