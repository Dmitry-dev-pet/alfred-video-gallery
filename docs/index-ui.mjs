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
  if(!index)for(const k of ["narration","music","script","subtitles","observed_map"]){if(obj(raw[k])&&raw[k].drive_id)try{materials[k]=ref(raw[k]);}catch{}}
  // Invalid explicit pins fail closed on material selection, without hiding video.
  if(!index){
    for(const k of ["source_catalog","edit_plan","technical_source_catalog"]){
      if(Object.hasOwn(raw,k)){try{materials[k]=ref(raw[k],true,256*1024);}catch{materials[k]=null;}}
    }
    if(raw.export.modified_at!==undefined)try{date(raw.export.modified_at);exp.modified_at=raw.export.modified_at;}catch{}
  }
  return {language,version:raw.version,ref:exp,materials,...(!index?{status:str(raw.status,100)?raw.status:"",changeSummary:str(raw.change_summary,500)?raw.change_summary:""}:{})};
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
  return {project,projectId:row.id,manifest:{id:file.id,sha256:doc.sha256},title:raw.title,description:str(raw.description,2000)?raw.description:"",folders,current,history,exportParent:raw.folders["07_Exports"],stale};
}
export async function resolveIndexedVariant(drive,p,v,signal){return checkedReference(drive,v.ref,p.exportParent,videos,signal);}
export function indexedMaterial(p,v,role){
  const keys=role==="02_Voice"?["narration"]:role==="05_Music"?["music"]:role==="06_Project"?["script","subtitles"]:[];
  return keys.map(k=>({key:k,ref:v?.materials?.[k]})).filter(x=>x.ref);
}


// Optional, explicitly requested recovery register. No discovery scan or media fetch.
const recoveryName=projectId=>projectId+"_source_catalog_v1.json";
const optional=(v,n)=>str(v,n)?v:"";
const seconds=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=86400;
const span=v=>Array.isArray(v)&&v.length===2&&seconds(v[0])&&seconds(v[1])&&v[1]>v[0];
function sourceUrl(v){
  if(!str(v,2048)||!/^https:\/\//i.test(v)||/[\x00-\x20\\]/.test(v))return null;
  try{const u=new URL(v);return u.protocol==="https:"&&u.hostname&&!u.username&&!u.password?u.href:null;}catch{return null;}
}
function recoveryRows(raw,group,p,v){
  need(Array.isArray(raw)&&raw.length<=240,"Некорректный список исходников.");
  return raw.map(a=>{
    need(obj(a)&&str(a.filename,255),"Некорректная запись исходника.");
    let role=p.folders.find(f=>f.file.id===a.folder_id)?.name;
    const allowed=group==="graphics"?["04_Graphics"]:group==="footage"?["03_Footage"]:["01_Research","02_Voice","05_Music","06_Project"];
    let file=null;
    if(allowed.includes(role))try{file={ref:ref(a,true),role};}catch{}
    // Some supplementary audio references inherit their location from the selected
    // version's manifest rather than repeating folder_id and byte count.
    if(group==="supplementary"&&a.folder_id===undefined&&["narration","music"].includes(a.role)){
      const declared=v?.materials?.[a.role];
      role=a.role==="narration"?"02_Voice":"05_Music";
      if(declared&&a.drive_id===declared.drive_id&&a.filename===declared.filename&&a.sha256===declared.sha256&&p.folders.some(f=>f.name===role)){
        try{file={ref:ref(declared),role};}catch{}
      }
    }
    const renderRange=obj(a.v19_render)&&span([a.v19_render.start_s,a.v19_render.end_s])?[a.v19_render.start_s,a.v19_render.end_s]:null;
    const materialRole=group!=="supplementary"?"":(["02_Voice","05_Music"].includes(role)||["narration","music"].includes(a.role))?"audio":(["01_Research","06_Project"].includes(role)&&/\.(txt|md|srt|vtt)$/i.test(a.filename))?"script":"";
    return {title:optional(a.label_ru,240)||a.filename,filename:a.filename,materialRole,assetId:optional(a.asset_id,100),kind:optional(a.kind,100),status:optional(a.match_status,100)||optional(a.status,100),publicationCleared:a.publication_cleared===true,rights:optional(a.rights,500),credit:optional(a.credit,1000),url:sourceUrl(a.public_url),duration:seconds(a.video_duration_s)?a.video_duration_s:seconds(a.duration_s)?a.duration_s:null,range:span(a.source_range_s)?a.source_range_s:null,renderRange,intervals:(Array.isArray(a.timeline_intervals)?a.timeline_intervals:Array.isArray(a.v19_intervals)?a.v19_intervals:[]).slice(0,240).filter(span),file};
  });
}
const sameRef=(a,b)=>a&&b&&a.drive_id===b.drive_id&&a.filename===b.filename&&a.sha256===b.sha256&&a.bytes===b.bytes;
export function parseSourceRecovery(raw,p,v,pinned=false){
  const versioned=raw?.schema==="alfred.reel-source-recovery/2";
  need(obj(raw)&&(raw.schema==="alfred.reel-source-recovery/1"||versioned&&pinned)&&raw.project_id===p.projectId&&raw.project_json_drive_id===p.manifest.id&&str(raw.revision,80)&&str(raw.date,40)&&id(raw.master_drive_id)&&sha(raw.master_sha256),"Реестр не соответствует проекту.");
  if(raw.master_drive_id!==v?.ref?.drive_id||raw.master_sha256!==v?.ref?.sha256)return {state:"other-version",revision:raw.revision};
  if(versioned){
    need(raw.revision===v.version&&sameRef(ref(raw.edit_plan,true,256*1024),v.materials?.edit_plan)&&sameRef(ref(raw.technical_registry,true,256*1024),v.materials?.technical_source_catalog),"Реестр не связан с монтажом выбранной версии.");
  }else{
    // Pinned v1 snapshot remains tied to exact historical export; legacy lookup is strict.
    need(sha(raw.project_manifest_sha256)&&(pinned||raw.project_manifest_sha256===p.manifest.sha256),"Реестр относится к другой редакции project.json.");
  }
  const graphics=recoveryRows(raw.graphics,"graphics",p),footage=recoveryRows(raw.footage,"footage",p),supplementary=recoveryRows(raw.supplementary||[],"supplementary",p,v);
  need(Array.isArray(raw.shot_recovery)&&raw.shot_recovery.length<=240,"Некорректная карта планов.");
  const seen=new Set(),shots=raw.shot_recovery.map(a=>{
    need(obj(a)&&Number.isSafeInteger(a.index)&&a.index>=0&&a.index<240&&!seen.has(a.index)&&span([a.start_s,a.end_s])&&Array.isArray(a.source_ids)&&a.source_ids.length<=32&&a.source_ids.every(x=>str(x,100))&&str(a.status,100),"Некорректный план.");
    seen.add(a.index);
    const exactRanges=(a.status==="original_video_inputs_recovered"||versioned&&["independent_source_verified","independent_replacement_owner_supplied","independent_replacement_generated"].includes(a.status))&&obj(a.source_ranges)?Object.entries(a.source_ranges).filter(([k,r])=>a.source_ids.includes(k)&&obj(r)&&span([r.start_s,r.end_s])).map(([assetId,r])=>({assetId,range:[r.start_s,r.end_s]})):[];
    const historical=Array.isArray(a.historical_provenance)?a.historical_provenance.slice(0,32).filter(x=>str(x,500)):[];
    return {index:a.index,start:a.start_s,end:a.end_s,sources:a.source_ids,status:a.status,title:optional(a.editorial_function,500),remaining:optional(a.remaining,1500),exactRanges,historical};
  }).sort((a,b)=>a.index-b.index);
  if(versioned){
    const assets=new Map();
    for(const a of [...graphics,...footage]){
      need(a.assetId&&!assets.has(a.assetId)&&a.file,"Некорректная ссылка на исходник версии.");
      assets.set(a.assetId,a);
    }
    let end=0;
    for(let i=0;i<shots.length;i++){
      const s=shots[i];
      need(s.index===i&&Math.abs(s.start-end)<0.000001&&s.sources.every(x=>assets.has(x))&&(s.sources.length>0||s.status==="procedural_graphic"),"Неполная карта монтажа версии.");
      end=s.end;
    }
    need(shots.length>0&&typeof v.ref.duration_s==="number"&&Math.abs(end-v.ref.duration_s)<0.001,"Карта монтажа не соответствует длительности.");
  }
  const scientific=raw.scientific_sources===undefined?[]:raw.scientific_sources;
  need(Array.isArray(scientific)&&scientific.length<=120&&scientific.every(a=>obj(a)&&str(a.title,400)),"Некорректный список научных источников.");
  const counts={confirmed:0,pending:0,missing:0,other:0};
  for(const a of shots){if(["independent_image_recovered","original_video_inputs_recovered",...(versioned?["independent_source_verified","independent_replacement_owner_supplied","independent_replacement_generated","procedural_graphic"]:[])].includes(a.status))counts.confirmed++;else if(a.status==="archival_film_available_exact_match_pending")counts.pending++;else if(a.status==="original_image_missing")counts.missing++;else counts.other++;}
  const reference=obj(raw.reference)&&str(raw.reference.title,400)?{title:raw.reference.title,url:sourceUrl(raw.reference.url)}:null;
  const animation=Array.isArray(raw.animation_sources)?raw.animation_sources.slice(0,30).filter(x=>obj(x)&&str(x.title,400)).map(x=>({title:x.title,status:optional(x.status,1500),members:Array.isArray(x.members)?x.members.slice(0,100).filter(y=>str(y,255)):[]})):[];
  return {state:"ready",revision:raw.revision,date:raw.date,graphics,footage,supplementary,shots,counts,reference,animation,scientific:scientific.map(a=>({title:a.title,url:sourceUrl(a.url),note:optional(a.note,1500)})),publicationApproved:raw.publication_approved===true,limitations:Array.isArray(raw.limitations)?raw.limitations.slice(0,30).filter(x=>str(x,1500)):[]};
}
export async function readSourceRecovery(drive,root,p,v,signal){
  need(typeof p.projectId==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(p.projectId),"Некорректный ID проекта.");
  const explicit=Object.hasOwn(v?.materials||{},"source_catalog"),pin=v?.materials?.source_catalog;
  const name=explicit?pin?.filename:recoveryName(p.projectId),category=p.folders.find(x=>x.name==="06_Project")?.file;
  if(explicit)need(pin&&name&&(/^[A-Za-z0-9_-]{1,160}_gallery_sources\.json$/.test(name)||/^[A-Za-z0-9_-]{1,100}_source_catalog_v1\.json$/.test(name)),"Некорректная ссылка на реестр версии.");
  need(category,"Нет раздела проекта.");
  const path=await drive.pathWithin(category.id,root,signal);
  need(path[0]?.id===root&&path.at(-1)?.id===category.id&&path.at(-1)?.name==="06_Project"&&path.at(-1)?.mimeType===folder&&path.at(-2)?.id===p.project.id&&parent(path.at(-1),p.project.id),"Раздел проекта перемещён.");
  if(explicit){
    const r=ref(pin,true,256*1024);
    await checkedReference(drive,r,category.id,["application/json","text/plain","application/octet-stream"],signal);
    const doc=await drive.jsonDocument(r.drive_id,category.id,name,signal);
    need(doc.sha256===r.sha256&&doc.bytes===r.bytes,"Контрольная сумма реестра версии не совпадает.");
    return parseSourceRecovery(doc.value,p,v,true);
  }
  const result=await drive.list(category.id,signal,p.project.id,name);
  need(!result.incomplete,"Drive вернул неполный список реестров.");
  if(!result.files.length)return {state:"missing"};
  const file=result.files[0];
  need(result.files.length===1&&file.name===name&&id(file.id)&&parent(file,category.id),"Неоднозначный реестр исходников.");
  const doc=await drive.jsonDocument(file.id,category.id,name,signal);
  return parseSourceRecovery(doc.value,p,v);
}
export async function resolveRecoveryAsset(drive,p,a,signal){
  need(a?.file?.ref,"Файл не подтверждён в структуре проекта.");
  const category=p.folders.find(x=>x.name===a.file.role);
  need(category,"Нет раздела исходника.");
  const mimes=category.name==="04_Graphics"?[...images,"image/svg+xml"]:category.name==="03_Footage"?videos:category.name==="02_Voice"||category.name==="05_Music"?["audio/mpeg","audio/mp4","audio/wav","audio/x-wav","audio/ogg","audio/webm","audio/flac","audio/x-flac","audio/aac"]:["text/plain","text/markdown","text/vtt","application/x-subrip","application/json","application/octet-stream"];
  return checkedReference(drive,a.file.ref,category.file.id,mimes,signal);
}
