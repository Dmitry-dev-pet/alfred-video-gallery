import {previewable} from "./drive.mjs";
const folder="application/vnd.google-apps.folder";
const MiB=1024*1024;
export const thumbnailLimit=8*MiB;
export function category(f){
  const mime=String(f.mimeType||"");
  return mime===folder?"folder":mime.startsWith("video/")?"video":mime.startsWith("audio/")?"audio":mime.startsWith("image/")?"img":"document";
}
export function selectItems(items,query="",filter="all",sort="name"){
  const q=String(query).trim().toLocaleLowerCase();
  const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"});
  const name=(a,b)=>collator.compare(a.name||"",b.name||"")||collator.compare(a.id||"",b.id||"");
  const number=v=>Number.isFinite(Number(v))?Number(v):0;
  const date=v=>Date.parse(v)||0;
  return items.filter(f=>(filter==="all"||category(f)===filter)&&String(f.name||"").toLocaleLowerCase().includes(q)).sort((a,b)=>{
    const groups=Number(category(b)==="folder")-Number(category(a)==="folder");
    if(groups)return groups;
    return (sort==="date"?date(b.modifiedTime)-date(a.modifiedTime):sort==="size"?number(b.size)-number(a.size):0)||name(a,b);
  });
}
// Explicit user action only; no external thumbnail URLs or automatic downloads.
// Bound each request to at most eight files, 32 MiB total and 24 cached covers per folder.
export function thumbnailBatch(visible,cached,failed=new Set()){
  const files=[];let total=0;
  for(const f of visible){
    if(cached.has(f.id)||failed.has(f.id)||!["video","img"].includes(category(f))||!previewable(f,thumbnailLimit))continue;
    if(files.length>=8||cached.size+files.length>=24)break;
    const size=Number(f.size);if(total+size>32*MiB)continue;
    files.push(f);total+=size;
  }
  return files;
}
