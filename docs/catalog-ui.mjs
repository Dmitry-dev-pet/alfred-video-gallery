import {category,selectItems} from "./gallery-ui.mjs";
import {categoryFolderName,inspectProject,namedPoster} from "./project-ui.mjs";
export const catalogBatchSize=12;
export function displayTitle(file){
  return String(file.name||"Untitled").replace(/\.(mp4|mov|webm|mkv|avi|m4v|ogg)$/i,"").replace(/[_-]+/g," ").trim()||"Untitled";
}
export function catalogCandidates(root,files){
  return selectItems(files.filter(f=>f.parents?.includes(root.id)&&((category(f)==="folder"&&!categoryFolderName(f.name))||category(f)==="video")),"","all","date");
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
  const batch=candidates.slice(offset,offset+catalogBatchSize),rows=[],issues=[];
  const current=()=>{if(signal.aborted)throw Error("Cancelled");};
  const scan=async file=>{
    current();
    if(!file.parents?.includes(root.id))return null;
    if(category(file)==="video")return {file,standalone:true,project:standaloneProject(file)};
    if(category(file)!=="folder"||categoryFolderName(file.name))return null;
    try{
      const data=await drive.list(file.id,signal,root.id);current();
      if(data.incomplete)issues.push(displayTitle(file)+": listing incomplete");
      const p=await readProject(drive,file,data.files,signal);current();
      return p?{file,standalone:false,project:p}:null;
    }catch(e){current();if(e.status===401)throw e;issues.push(displayTitle(file)+": unavailable");return null;}
  };
  // At most three folder inspections concurrently and twelve candidates per user-visible batch.
  for(let i=0;i<batch.length;i+=3){current();rows.push(...(await Promise.all(batch.slice(i,i+3).map(scan))).filter(Boolean));}
  current();return {rows,issues,next:offset+batch.length,remaining:Math.max(0,candidates.length-offset-batch.length)};
}
export function catalogTitle(row){return row.project.manifest?.title||displayTitle(row.file);}
export function filterCatalog(rows,query,filter){
  const q=String(query||"").trim().toLocaleLowerCase();
  return rows.filter(r=>{
    const p=r.project,m=p.manifest;
    return (filter==="with-video"?!!p.preferred:filter==="without-video"?!p.preferred:true)&&[catalogTitle(r),m?.description,m?.status,m?.language,m?.version].filter(Boolean).join(" ").toLocaleLowerCase().includes(q);
  });
}
