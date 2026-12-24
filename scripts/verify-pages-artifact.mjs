import {fileURLToPath} from "node:url";

// Only poll metadata for this exact run/attempt; never retry a deployment or collection.
export async function verifyArtifact({repository, runId, runAttempt, artifactId, token, fetchImpl=fetch, pause=ms=>new Promise(r=>setTimeout(r,ms))}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository||"") || ![runId,runAttempt,artifactId].every(v=>/^\d+$/.test(String(v||""))) || !token) throw Error("invalid_artifact_identity");
  const name = `github-pages-${runId}-${runAttempt}`;
  const url = new URL(`https://api.github.com/repos/${repository}/actions/runs/${runId}/artifacts`);
  url.searchParams.set("name",name);
  for(let attempt=0;attempt<5;attempt++) {
    let response, data;
    try {
      response = await fetchImpl(url,{headers:{Authorization:`Bearer ${token}`,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"},signal:AbortSignal.timeout(5000),redirect:"error"});
      if(response.ok) data=await response.json();
    } catch { /* bounded visibility retry, never log upstream messages */ }
    if(response && !response.ok && response.status<500) throw Error("artifact_metadata_http_"+response.status);
    if(data) {
      if(!Array.isArray(data.artifacts)) throw Error("artifact_metadata_invalid");
      const matches=data.artifacts.filter(a=>a.name===name);
      if(matches.length>1) throw Error("artifact_name_ambiguous");
      if(matches.length===1) {
        const found=matches[0];
        if(String(found.id)!==String(artifactId)||found.expired!==false||!(found.size_in_bytes>0)) throw Error("artifact_identity_mismatch");
        return name;
      }
    }
    if(attempt<4) await pause(2000);
  }
  throw Error("artifact_not_visible");
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const e=process.env;
  verifyArtifact({repository:e.GITHUB_REPOSITORY,runId:e.GITHUB_RUN_ID,runAttempt:e.GITHUB_RUN_ATTEMPT,artifactId:e.PAGES_ARTIFACT_ID,token:e.GITHUB_TOKEN})
    .then(name=>console.log("Verified Pages artifact:",name)).catch(error=>{console.error(error.message);process.exitCode=1;});
}
