// Read-only JSON index. The index never grants permission to fetch arbitrary media.
const roles=["01_Research","02_Voice","03_Footage","04_Graphics","05_Music","06_Project","07_Exports"];
const folder="application/vnd.google-apps.folder";
const videos=["video/mp4","video/webm","video/ogg","video/quicktime"];
const images=["image/jpeg","image/png","image/webp"];
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const id=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{10,150}$/.test(v);
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const lang=v=>typeof v==="string"&&/^[a-z]{2}(?:-[a-z]{2})?$/.test(v);
const str=(v,n)=>typeof v==="string"&&v.trim().length>0&&v.length<=n;
const need=(v,msg)=>{if(!v)throw Error(msg);};
const parent=(f,p)=>f.parents?.length===1&&f.parents[0]===p;
const date=v=>{need(typeof v==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(v)&&Number.isFinite(Date.parse(v)),"Некорректная дата экспорта.");return Date.parse(v);};
function ref(raw,requiredBytes=false,limit=Number.MAX_SAFE_INTEGER){
  need(obj(raw)&&id(raw.drive_id)&&sha(raw.sha256)&&str(raw.filename,255)&&!/[\/\\\x00-\x1f]/.test(raw.filename),"Некорректная ссылка на файл.");
  const r={drive_id:raw.drive_id,filename:raw.filename,sha256:raw.sha256};
  if(requiredBytes||raw.bytes!==undefined){need(Number.isSafeInteger(raw.bytes)&&raw.bytes>0&&raw.bytes<=limit,"Некорректный размер.");r.bytes=raw.bytes;}
  if(raw.duration_s!==undefined){need(typeof raw.duration_s==="number"&&Number.isFinite(raw.duration_s)&&raw.duration_s>0,"Некорректная длительность.");r.duration_s=raw.duration_s;}
  return r;
}
function variant(raw,language,index=false){
  need(obj(raw)&&lang(language)&&str(raw.version,80),"Некорректная версия.");
  const exp=ref(raw.export,index);
  if(index){date(raw.export.modified_at);exp.modified_at=raw.export.modified_at;}
  const materials={};
  if(!index)for(const k of ["narration","music","script","subtitles"]){if(obj(raw[k])&&raw[k].drive_id)try{materials[k]=ref(raw[k]);}catch{}}
  return {language,version:raw.version,ref:exp,materials};
}
function variants(raw,index=false){
  need(obj(raw)&&Object.keys(raw).length>=1&&Object.keys(raw).length<=24,"Нет актуальных видео или слишком много языков.");
  const all=Object.entries(raw).map(([k,v])=>variant(v,k,index));
  need(new Set(all.map(v=>v.ref.drive_id)).size===all.length,"Повторяющиеся актуальные видео.");
  return all;
}
export function defaultLanguage(all){return all.find(v=>v.language==="ru")?.language||all.find(v=>v.language.startsWith("ru-"))?.language||all[0]?.language||"";}
export function durationLabel(seconds){if(typeof seconds!=="number"||!Number.isFinite(seconds)||seconds<=0)return "";const n=Math.round(seconds);return Math.floor(n/60)+":"+String(n%60).padStart(2,"0");}
export function parseIndex(raw){
  need(obj(raw)&&raw.schema==="alfred.reel-catalog/1"&&Array.isArray(raw.projects)&&raw.projects.length<=240,"Неподдерживаемый формат catalog.json.");
  const projects=new Set(),ids=new Set();
  function unique(v){need(id(v)&&!ids.has(v),"Повторяющийся или неверный ID в каталоге.");ids.add(v);}
  return raw.projects.map(r=>{
    need(obj(r)&&typeof r.project_id==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(r.project_id)&&!projects.has(r.project_id)&&str(r.title,240),"Некорректная запись каталога.");
    projects.add(r.project_id);unique(r.project_folder_id);
    const manifest=ref(r.manifest,true,256*1024);unique(manifest.drive_id);need(manifest.filename==="project.json","Неверное имя манифеста.");
    const cover=r.cover===undefined?null:ref(r.cover,true,1024*1024);
    if(cover){unique(cover.drive_id);need(/^(cover|poster|thumbnail)\.(jpg|jpeg|png|webp)$/i.test(cover.filename),"Неверное имя обложки.");}
    const current=variants(r.current,true);for(const v of current)unique(v.ref.drive_id);
    const latest=date(r.latest_export_at);need(latest===Math.max(...current.map(v=>date(v.ref.modified_at))),"Дата каталога не совпадает с актуальными экспортами.");
    return {id:r.project_id,title:r.title,folderId:r.project_folder_id,manifest,cover,current,latest};
  }).sort((a,b)=>b.latest-a.latest||a.id.localeCompare(b.id));
}
export async function readIndex(drive,root,signal){return parseIndex((await drive.catalog(root,signal)).value);}
export async function checkedReference(drive,r,p,mimes,signal){
  const f=await drive.metadata(r.drive_id,signal),n=Number(f.size);
  need(f.id===r.drive_id&&f.name===r.filename&&parent(f,p)&&mimes.includes(f.mimeType)&&Number.isSafeInteger(n)&&n>0&&(r.bytes===undefined||n===r.bytes)&&(!f.sha256Checksum||f.sha256Checksum===r.sha256),"Файл не соответствует манифесту или перенесён.");
  return {...f,expectedSha256:r.sha256};
}
export async function readIndexedCover(drive,root,row,signal){
  if(!row.cover)return null;
  const path=await drive.pathWithin(row.folderId,root,signal);
  need(path.length>=2&&path[0].id===root&&path.at(-1).id===row.folderId&&path.at(-1).mimeType===folder,"Обложка вне каталога.");
  const f=await checkedReference(drive,row.cover,row.folderId,images,signal);
  return {file:f,chunks:await drive.media(f,signal,1024*1024)};
}
export async function readIndexedProject(drive,root,row,signal){
  const path=await drive.pathWithin(row.manifest.drive_id,root,signal);
  const project=path.at(-3),category=path.at(-2),file=path.at(-1);
  need(path.length>=4&&path[0].id===root&&project?.id===row.folderId&&project.mimeType===folder&&category?.name==="06_Project"&&category.mimeType===folder&&parent(category,project.id)&&file?.id===row.manifest.drive_id&&file.name==="project.json"&&parent(file,category.id),"Манифест вне нужного проекта.");
  const doc=await drive.jsonDocument(file.id,category.id,"project.json",signal),raw=doc.value;
  need(obj(raw)&&raw.schema==="alfred.reel-project/1"&&raw.project_id===row.id&&raw.project_folder_id===row.folderId&&str(raw.title,240),"Манифест не соответствует проекту.");
  need(obj(raw.folders)&&Object.keys(raw.folders).length===7&&roles.every(k=>id(raw.folders[k]))&&new Set(Object.values(raw.folders)).size===7&&raw.folders["06_Project"]===category.id&&!Object.values(raw.folders).some(v=>path.slice(0,-2).some(f=>f.id===v)),"Неполная структура проекта.");
  const folders=[];
  for(const name of roles){
    const f=name==="06_Project"?category:await drive.metadata(raw.folders[name],signal);
    need(f.id===raw.folders[name]&&f.name===name&&f.mimeType===folder&&parent(f,project.id),"Раздел проекта перемещён или неверно назван.");
    folders.push({name,file:f});
  }
  const current=variants(raw.current);
  for(const v of current){v.current=true;v.file=await checkedReference(drive,v.ref,raw.folders["07_Exports"],videos,signal);}
  const seen=new Set(current.map(v=>v.ref.drive_id)),history=[];
  for(const [language,entries] of Object.entries(obj(raw.history)?raw.history:{})){
    if(!lang(language)||!Array.isArray(entries))continue;
    for(const value of entries){if(history.length>=240)break;try{const v=variant(value,language);if(!seen.has(v.ref.drive_id)){seen.add(v.ref.drive_id);history.push(v);}}catch{}}
  }
  for(const v of current){
    const prior=raw.current[v.language]?.previous||raw.current[v.language]?.parent;
    try{const r=ref(prior);if(history.length<240&&!seen.has(r.drive_id)){seen.add(r.drive_id);history.push({language:v.language,version:str(prior.version,80)?prior.version:"Предыдущая",ref:r,materials:{}});}}catch{}
  }
  const stale=doc.sha256!==row.manifest.sha256||doc.bytes!==row.manifest.bytes||row.title!==raw.title||current.length!==row.current.length||current.some(v=>!row.current.some(x=>x.language===v.language&&x.version===v.version&&x.ref.drive_id===v.ref.drive_id&&x.ref.filename===v.ref.filename&&x.ref.sha256===v.ref.sha256&&x.ref.bytes===Number(v.file.size)&&x.ref.duration_s===v.ref.duration_s&&date(x.ref.modified_at)===Date.parse(v.file.modifiedTime)));
  return {project,title:raw.title,description:str(raw.description,2000)?raw.description:"",folders,current,history,exportParent:raw.folders["07_Exports"],stale};
}
export async function resolveIndexedVariant(drive,p,v,signal){return checkedReference(drive,v.ref,p.exportParent,videos,signal);}
export function indexedMaterial(p,v,role){
  const keys=role==="02_Voice"?["narration"]:role==="05_Music"?["music"]:role==="06_Project"?["script","subtitles"]:[];
  return keys.map(k=>({key:k,ref:v?.materials?.[k]})).filter(x=>x.ref);
}
