import {category,selectItems} from "./gallery-ui.mjs";
const roles=["Research","Voice","Footage","Graphics","Music","Project","Exports"];
export function categoryFolderName(name){
  const s=String(name||"").toLowerCase();
  return roles.some((r,i)=>s===r.toLowerCase()||s===("0"+(i+1)+"_"+r).toLowerCase());
}
export const posterLimit=1024*1024;
export function namedPoster(files){
  const candidates=files.filter(f=>/^(cover|poster|thumbnail)\.(jpg|jpeg|png|webp)$/i.test(String(f.name||""))&&["image/jpeg","image/png","image/webp"].includes(f.mimeType)&&f.capabilities?.canDownload===true&&Number.isSafeInteger(Number(f.size))&&Number(f.size)>0&&Number(f.size)<=posterLimit);
  return candidates.length===1?candidates[0]:null;
}
export function projectFolders(files){
  const found=new Map(),duplicates=new Set();
  for(const f of files){
    if(category(f)!=="folder")continue;
    const name=String(f.name||"").toLowerCase();
    const role=roles.find((r,i)=>name===r.toLowerCase()||name===("0"+(i+1)+"_"+r).toLowerCase());
    if(!role)continue;
    if(found.has(role))duplicates.add(role);else found.set(role,f);
  }
  for(const r of duplicates)found.delete(r);
  if(!found.has("Exports")||!found.has("Project")||found.size<4)return null;
  return ["Exports",...roles.slice(0,-1)].filter(r=>found.has(r)).map(role=>({role,file:found.get(role)}));
}
const plain=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const scalar=(...values)=>{for(const v of values)if((typeof v==="string"&&v.trim()&&v.length<=240)||(typeof v==="number"&&Number.isFinite(v)))return String(v);return "";};
export function manifestSummary(raw){
  if(!plain(raw))throw Error("Expected a JSON object.");
  const c=plain(raw.current)?raw.current:{},l=plain(raw.latest)?raw.latest:{};
  const e=plain(raw.latest_export)?raw.latest_export:plain(c.export)?c.export:plain(l.export)?l.export:{};
  return {title:scalar(raw.title,raw.name,raw.project_title),description:scalar(raw.description,raw.summary),version:scalar(raw.current_version,raw.latest_version,raw.version,c.version,l.version),status:scalar(raw.status,raw.stage,c.status),language:scalar(raw.language,raw.lang,c.language),duration:scalar(raw.duration_seconds,c.duration_seconds,l.duration_seconds),notes:[raw.notes,raw.review_notes,raw.remarks].find(v=>typeof v==="string"&&v.trim()&&v.length<=2000)||"",ref:scalar(e.drive_file_id,e.drive_id,e.file_id,e.id,raw.latest_export_id,typeof raw.latest_export==="string"?raw.latest_export:undefined)};
}
export async function inspectProject(drive,root,files,signal){
  const folders=projectFolders(files);if(!folders)return null;
  const by=role=>folders.find(x=>x.role===role).file,issues=[];
  const current=()=>{if(signal.aborted)throw Error("Cancelled");};
  const load=async role=>{current();try{const data=await drive.list(by(role).id,signal,root.id);current();if(data.incomplete)issues.push(role+" listing incomplete");return data.files;}catch(e){current();if(e.status===401)throw e;issues.push(role+" unavailable");return [];}};
  const [exportFiles,projectFiles]=await Promise.all([load("Exports"),load("Project")]);current();
  const exports=selectItems(exportFiles,"","video","date"),candidates=[];
  for(const [list,parent] of [[files,root.id],[projectFiles,by("Project").id]])for(const file of list)if(file.name==="project.json"&&category(file)!=="folder")candidates.push({file,parent});
  let manifest=null,manifestFile=null;
  if(candidates.length===1){
    const c=candidates[0];manifestFile=c.file;
    try{manifest=manifestSummary(await drive.manifest(c.file,c.parent,signal));current();}
    catch(e){current();if(e.status===401)throw e;issues.push("project.json could not be read");}
  }else if(candidates.length>1)issues.push("Multiple project.json files; none selected");
  else issues.push("project.json not listed");
  // Only match already listed exports. Never follow arbitrary IDs or URLs from untrusted JSON.
  const matches=manifest?.ref?exports.filter(f=>f.id===manifest.ref||f.name===manifest.ref):[];
  if(manifest?.ref&&matches.length!==1)issues.push("Declared export not uniquely found; use Open by link");
  return {folders,exports,manifest,manifestFile,poster:namedPoster(files)||namedPoster(projectFiles)||namedPoster(exportFiles),preferred:matches.length===1?matches[0]:exports[0]||null,selection:matches.length===1?"Declared export":"Most recently modified listed export",issues};
}
