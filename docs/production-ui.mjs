// Read-only projection of the existing catalog and an explicitly requested archive scan.
const folder="application/vnd.google-apps.folder";
const direct=(f,p)=>f?.parents?.length===1&&f.parents[0]===p&&!f.trashed;
const video=f=>String(f?.mimeType||"").startsWith("video/");
const time=f=>Date.parse(f?.modifiedTime)||0;
const roles=["Research","Voice","Footage","Graphics","Music","Project"];
export const productionLimits=Object.freeze({candidates:96,materialLists:120});
const check=signal=>{if(signal.aborted)throw Error("Cancelled");};
export function productionHint(file){
  const name=String(file.name||"").replace(/\.[^.]+$/,"");
  const tokens=name.toLowerCase().split(/[\s._-]+/);
  const langs=[...new Set(tokens.filter(t=>["ru","en","pt","es","fr","de","it","zh","ja","ko","uk"].includes(t)))];
  const m=name.match(/(?:^|[\s._-])([vr]\d+)(?=$|[\s._-])/i);
  return [langs.map(t=>t.toUpperCase()).join("/"),m?.[1].toUpperCase()].filter(Boolean).join(" ")||"Версия не определена";
}
function projectRow(raw,index){
  const p=raw.project, exportParent=p.folders.find(f=>f.role==="Exports")?.file.id||raw.file.id;
  const exports=p.exports.filter(f=>video(f)&&(raw.standalone?f.id===raw.file.id:direct(f,exportParent))).sort((a,b)=>time(b)-time(a)||a.id.localeCompare(b.id));
  const current=(index?.current||[]).map(v=>({language:v.language,version:v.version,found:exports.some(f=>f.id===v.ref.drive_id&&f.name===v.ref.filename&&Number(f.size)===v.ref.bytes&&(!f.sha256Checksum||f.sha256Checksum===v.ref.sha256))}));
  const known=new Set((index?.current||[]).map(v=>v.ref.drive_id));
  const newer=exports.filter(f=>!known.has(f.id)&&(!index||time(f)>index.latest));
  const issues=p.issues||[];
  return {id:raw.file.id,file:raw.file,title:index?.title||p.manifest?.title||raw.file.name,standalone:raw.standalone,structured:p.folders.length>0,registered:!!index,current,exports,newer,issues,materials:{},exportIncomplete:issues.some(s=>/^Exports (listing incomplete|unavailable)$/.test(s)),declaredStatus:p.manifest?.status||"",latest:exports.length?time(exports[0]):0};
}
export function productionStage(row){
  if(row.notObserved)return "В каталоге; в архиве не проверен";
  if(row.exportIncomplete)return "Проверка экспортов неполная";
  if(row.standalone)return "Отдельный видеофайл";
  if(row.exports.length)return "Есть видеоэкспорт";
  return Object.values(row.materials).some(n=>typeof n==="number"&&n>0)?"Материалы есть; MP4 не найден":"Первый экспорт не найден";
}
export async function scanProduction(drive,root,index,signal,{catalogCandidates,readCatalogPage}){
  check(signal);
  const listed=await drive.list(root.id,signal);check(signal);
  const issues=listed.incomplete?["Неполный список корневой папки"]:[];
  const queue=[],queued=new Set();
  let truncated=false;
  const enqueue=items=>{for(const f of items){if(queued.has(f.id))continue;if(queue.length>=productionLimits.candidates){truncated=true;break;}queued.add(f.id);queue.push(f);}};
  enqueue(catalogCandidates(root,listed.files));
  const indexByFolder=new Map(index.map(row=>[row.folderId,row])),rows=[];
  let offset=0,materialLists=0;
  while(offset<queue.length){
    check(signal);
    const page=await readCatalogPage(drive,root,queue,offset,signal);check(signal);
    if(page.next<=offset)throw Error("Archive scan made no progress");
    offset=page.next;issues.push(...page.issues);enqueue(page.discovered);
    for(const raw of page.rows){
      const row=projectRow(raw,indexByFolder.get(raw.file.id));rows.push(row);indexByFolder.delete(raw.file.id);
      for(const role of roles){
        const f=raw.project.folders.find(x=>x.role===role)?.file;
        if(!f||f.mimeType!==folder||!direct(f,raw.file.id)){row.materials[role]=null;continue;}
        if(materialLists>=productionLimits.materialLists){truncated=true;row.materials[role]=null;continue;}
        check(signal);materialLists++;
        try{const result=await drive.list(f.id,signal,raw.file.id);check(signal);row.materials[role]=result.incomplete?null:result.files.filter(x=>direct(x,f.id)).length;if(result.incomplete)issues.push(row.title+": "+role+" listing incomplete");}
        catch(e){check(signal);if(e.status===401)throw e;row.materials[role]=null;issues.push(row.title+": "+role+" unavailable");}
      }
    }
  }
  for(const entry of indexByFolder.values())rows.push({id:entry.folderId,title:entry.title,registered:true,notObserved:true,current:entry.current.map(v=>({language:v.language,version:v.version,found:false})),exports:[],newer:[],materials:{},latest:0});
  check(signal);
  return {rows:rows.sort((a,b)=>b.latest-a.latest||a.title.localeCompare(b.title)),issues,truncated,scanned:offset,materialLists};
}
