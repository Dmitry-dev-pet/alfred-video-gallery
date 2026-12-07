import {category,selectItems} from "./gallery-ui.mjs";
import {categoryFolderName,inspectProject,namedPoster} from "./project-ui.mjs";
export const catalogBatchSize=12;
export const catalogMaxDepth=3,catalogMaxCandidates=240;
export function displayTitle(file){
  return String(file.name||"Untitled").replace(/\.(mp4|mov|webm|mkv|avi|m4v|ogg)$/i,"").replace(/[_-]+/g," ").trim()||"Untitled";
}
export function catalogCandidates(root,files,path=[root]){
  if(path.length>catalogMaxDepth)return [];
  const ancestors=new Set(path.map(f=>f.id));
  return selectItems(files.filter(f=>f.parents?.length===1&&f.parents[0]===root.id&&!ancestors.has(f.id)&&((category(f)==="folder"&&!categoryFolderName(f.name))||category(f)==="video")),"","all","date").map(f=>({...f,catalogPath:[...path,f]}));
}
export function standaloneProject(file){
  return {folders:[],exports:[file],manifest:null,manifestFile:null,poster:null,preferred:file,selection:"Video file",issues:[]};
}
export async function readProject(drive,root,files,signal){
  const p=await inspectProject(drive,root,files,signal);
  if(p)return p;
  const exports=selectItems(files,"","video","date");
  if(!exports.length)return null;
  return {folders:[],exports,manifest:null,manifestFile:null,poster:namedPoster(files),preferred:exports[0],selection:"Most recently modified listed video",issues:["No structured project metadata"]};
}
export async function readCatalogPage(drive,root,candidates,offset,signal){
  if(!Number.isSafeInteger(offset)||offset<0)throw Error("Invalid catalog offset.");
  const batch=candidates.slice(offset,offset+catalogBatchSize),rows=[],issues=[],discovered=[];
  const current=()=>{if(signal.aborted)throw Error("Cancelled");};
  const scan=async file=>{
    current();
    const path=file.catalogPath||[root,file],parent=path.at(-2);
    if(path.length<2||path.length>catalogMaxDepth+1||path[0].id!==root.id||path.at(-1).id!==file.id||new Set(path.map(f=>f.id)).size!==path.length||path.slice(1).some((f,i)=>f.parents?.length!==1||f.parents[0]!==path[i].id)||file.parents?.length!==1||file.parents[0]!==parent.id)return null;
    if(category(file)==="video")return {file,path,standalone:true,project:standaloneProject(file)};
    if(category(file)!=="folder"||categoryFolderName(file.name))return null;
    try{
      const data=await drive.list(file.id,signal,parent.id);current();
      if(data.incomplete)issues.push(displayTitle(file)+": listing incomplete");
      const p=await readProject(drive,file,data.files,signal);current();
      if(p)return {file,path,standalone:false,project:p};
      if(path.length<=catalogMaxDepth)discovered.push(...catalogCandidates(file,data.files,path));
      else if(data.files.some(f=>category(f)==="folder"&&!categoryFolderName(f.name)))issues.push(displayTitle(file)+": deeper folders not scanned");
      return null;
    }catch(e){current();if(e.status===401)throw e;issues.push(displayTitle(file)+": unavailable");return null;}
  };
  // At most three folder inspections concurrently and twelve candidates per user-visible batch.
  for(let i=0;i<batch.length;i+=3){current();rows.push(...(await Promise.all(batch.slice(i,i+3).map(scan))).filter(Boolean));}
  current();return {rows,issues,discovered,next:offset+batch.length,remaining:Math.max(0,candidates.length-offset-batch.length)+discovered.length};
}
export function catalogTitle(row){return row.project.manifest?.title||displayTitle(row.file);}
export function filterCatalog(rows,query,filter){
  const q=String(query||"").trim().toLocaleLowerCase();
  return rows.filter(r=>{
    const p=r.project,m=p.manifest;
    return (filter==="with-video"?!!p.preferred:filter==="without-video"?!p.preferred:true)&&[catalogTitle(r),m?.description,m?.status,m?.language,m?.version].filter(Boolean).join(" ").toLocaleLowerCase().includes(q);
  });
}

const languages=["ru","en","pt","es","fr","de","it","zh","ja","ko","uk"];
export function exportLanguage(file){
  const tokens=String(file.name||"").replace(/\.[^.]+$/,"").toLowerCase().split(/[\s._-]+/);
  const hits=[...new Set(tokens.filter(t=>languages.includes(t)))];
  return hits.length===1?hits[0]:"und";
}
export function exportVersion(file){
  const m=String(file.name||"").match(/(?:^|[\s._-])v(\d+)(?=$|[\s._-])/i);
  return m?"V"+m[1]:"";
}
export function declaredVariant(project,file){
  return file?(project.declaredExports||[]).find(v=>v.file.id===file.id)||null:null;
}
export function languageOf(project,file){
  return declaredVariant(project,file)?.language||exportLanguage(file);
}
export function versionOf(project,file){
  return declaredVariant(project,file)?.version||exportVersion(file);
}
export function exportOptions(project,language="all"){
  const order=[project.preferred,...(project.declaredExports||[]).map(v=>v.file),...project.exports].filter(Boolean);
  const seen=new Set(),files=order.filter(f=>{if(seen.has(f.id))return false;seen.add(f.id);return true;});
  return files.filter(f=>language==="all"||languageOf(project,f)===language);
}
export function projectLanguages(project){
  return [...new Set(project.exports.map(f=>languageOf(project,f)))].sort((a,b)=>a==="und"?1:b==="und"?-1:a.localeCompare(b));
}
