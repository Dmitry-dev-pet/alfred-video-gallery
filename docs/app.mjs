import {driveId,kind,previewable,textPreviewable,driveLink,client} from "./drive.mjs";
import {OAUTH_CLIENT_ID} from "./config.mjs";
import {category,selectItems,thumbnailBatch,thumbnailLimit} from "./gallery-ui.mjs";
import {readIndex,readIndexedCover,readIndexedProject,resolveIndexedVariant,checkedReference,indexedMaterial,defaultLanguage,durationLabel} from "./index-ui.mjs";
let projectAbort=null,materialAbort=null,selectionAbort=null,catalogAbort=null,catalogBusy=false,catalogReady=false,catalogRows=[],catalogRoot=null,activeProject=null,selectedVideo=null,selectedVariant=null,archiveLoaded=false,archiveBusy=false,catalogScroll=0,catalogFocus=null;
const catalogCovers=new Map(),failedPosters=new Set();
const $=id=>document.getElementById(id);
const folder="application/vnd.google-apps.folder",scope="https://www.googleapis.com/auth/drive.readonly";
let session=null,authEpoch=0,navEpoch=0,previewEpoch=0,lookupEpoch=0,timer=null,previewAbort=null,blobURL=null,trail=[],items=[];
let coverEpoch=0,coverAbort=null;const covers=new Map(),failedCovers=new Set();
$("devConfig").hidden=!!OAUTH_CLIENT_ID;
$("catalogView").hidden=true;$("projectView").hidden=true;$("filesView").open=false;$("filesView").hidden=false;
$("filter").value="all";$("sort").value="name";
const preferenceKey="alfred-video-gallery.folder.v1";
const bareId=value=>typeof value==="string"&&/^[A-Za-z0-9_-]{10,150}$/.test(value);
function loadPreference(){
  try{
    const raw=window.localStorage.getItem(preferenceKey);
    if(!raw||raw.length>400)return null;
    const value=JSON.parse(raw);
    if(!value||Object.keys(value).sort().join(",")!=="last,root"||!bareId(value.root)||!bareId(value.last))return null;
    return {root:value.root,last:value.last};
  }catch{return null;}
}
let remembered=loadPreference(),rootDraft="";
$("root").value=remembered?.root||"";
$("rememberFolder").checked=!!remembered;$("folderSettings").open=!remembered;
function forgetPreference(){
  remembered=null;
  try{window.localStorage.removeItem(preferenceKey);}catch{}
}
function savePreference(root,last){
  if(!$("rememberFolder").checked)return true;
  if(!bareId(root)||!bareId(last))return false;
  remembered={root,last};
  try{window.localStorage.setItem(preferenceKey,JSON.stringify(remembered));return true;}catch{return false;}
}
function canResume(){
  return !!OAUTH_CLIENT_ID&&!!remembered&&$("root").value.trim()===remembered.root;
}
function updateSetup(){
  $("login").textContent=canResume()?"Войти через Google":"Подключить Google Drive";
  $("switchAccount").hidden=!canResume();
}
$("root").addEventListener("input",updateSetup);
$("rememberFolder").addEventListener("change",()=>{if(!$("rememberFolder").checked)forgetPreference();updateSetup();});
updateSetup();
function status(s){$("status").textContent=s;}
function el(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
function error(e){if(e.status===401)reset("Session expired. Sign in again.");else status(e.name==="AbortError"?"":e.message||"Request failed.");}
function closePreview(){
  previewEpoch++;previewAbort?.abort();previewAbort=null;
  for(const m of $("player").querySelectorAll("video,audio")){m.pause();m.removeAttribute("src");m.load();}
  $("player").replaceChildren();if(blobURL)URL.revokeObjectURL(blobURL);blobURL=null;
  $("previewName").textContent="";$("previewInfo").textContent="";$("openDrive").removeAttribute("href");$("preview").hidden=true;
  $("projectPlaceholder").hidden=false;
}
function reset(message="",discardDraft=false){
  if(discardDraft)rootDraft="";
  authEpoch++;navEpoch++;clearTimeout(timer);timer=null;session?.controller.abort();session=null;closePreview();clearCovers();clearProject();clearCatalog();
  archiveLoaded=false;archiveBusy=false;trail=[];items=[];$("itemCount").textContent="";$("folderTitle").textContent="";$("filter").value="all";$("sort").value="name";$("items").replaceChildren();$("crumbs").replaceChildren();$("search").value="";$("known").value="";$("client").value="";$("root").value=rootDraft||remembered?.root||"";
  $("library").hidden=true;$("logout").hidden=true;$("settings").hidden=true;$("setup").hidden=false;$("login").disabled=false;$("switchAccount").disabled=false;$("folderSettings").open=!remembered;updateSetup();status(message);
}
function startLogin(forceAccount=false){
  let root,rootInput,id;
  try{rootInput=$("root").value.trim();root=driveId(rootInput);id=(OAUTH_CLIENT_ID||$("client").value).trim();
    if(!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id))throw Error("A configured Google OAuth web Client ID is required.");
    if(!window.google?.accounts?.oauth2)throw Error("Google sign-in is still loading.");}
  catch(e){status(e.message);return;}
  const resume=!forceAccount&&canResume();
  rootDraft=rootInput;
  const epoch=++authEpoch;$("login").disabled=true;$("switchAccount").disabled=true;$("logout").hidden=false;status("Waiting for Google consent…");
  const failed=()=>{if(epoch===authEpoch)reset("Sign-in was not completed. Try again.");};
  try{const oauth=google.accounts.oauth2.initTokenClient({client_id:id,scope,include_granted_scopes:false,error_callback:failed,
    callback:async response=>{
      if(epoch!==authEpoch)return;
      if(!response?.access_token||response.error||!google.accounts.oauth2.hasGrantedAllScopes(response,scope)||String(response.scope||"").split(/\s+/).some(s=>s&&s!==scope)){failed();return;}
      const seconds=Number(response.expires_in);if(!Number.isFinite(seconds)||seconds<=0){failed();return;}
      const controller=new AbortController(),drive=client(response.access_token,fetch.bind(window),controller.signal);session={controller,drive,root};
      timer=setTimeout(()=>reset("Session expired. Sign in again."),Math.min(seconds*1000,2147483647));
      try{const f=await drive.metadata(rootInput);if(epoch!==authEpoch)return;if(f.mimeType!==folder)throw Error("Choose a folder, not a file.");
        $("setup").hidden=true;$("library").hidden=false;$("settings").hidden=false;$("client").value="";$("root").value="";
        await openLibrary(f);}
      catch(e){if(epoch===authEpoch)reset("Cannot open selected folder: "+e.message);}
    }});
    oauth.requestAccessToken({prompt:resume?"":"select_account"});}
  catch{failed();}
}
$("login").addEventListener("click",()=>startLogin());
$("switchAccount").addEventListener("click",()=>startLogin(true));
$("logout").addEventListener("click",()=>{
  forgetPreference();$("rememberFolder").checked=false;
  reset("Вы вышли. Сохранённая папка удалена с устройства. Доступ приложения можно отозвать в настройках Google.",true);
});
$("settings").addEventListener("click",()=>{reset();$("folderSettings").open=true;});
window.addEventListener("pagehide",()=>reset("",true));
function describe(f){return (f.mimeType===folder?"Folder":({video:"Video",audio:"Audio",img:"Image"}[category(f)]||"File"))+(f.size?" · "+(Number(f.size)/1048576).toFixed(1)+" MB":"")+(f.modifiedTime?" · "+new Date(f.modifiedTime).toLocaleDateString():"");}
function visibleItems(){return selectItems(items,$("search").value,$("filter").value||"all",$("sort").value||"name");}
function render(){
  const focused=Array.from($("items").children).find(b=>b===document.activeElement);
  const focusId=focused?.dataset?.fileId;
  const visible=visibleItems();$("items").replaceChildren();$("itemCount").textContent=visible.length+" of "+items.length+" items";
  $("thumbnails").disabled=!!coverAbort||thumbnailBatch(visible,covers,failedCovers).length===0;
  for(const f of visible){
    const type=category(f),b=el("button");b.type="button";b.className="tile "+type;b.dataset.fileId=f.id;
    const symbol=el("span",({folder:"▰",video:"▶",audio:"♫",img:"▧",document:"□"})[type]);symbol.className="symbol";symbol.setAttribute("aria-hidden","true");
    if(covers.has(f.id)){const img=el("img");img.src=covers.get(f.id);img.alt="";symbol.textContent="";symbol.append(img);}
    b.append(symbol,el("strong",f.name||"Untitled"),el("span",describe(f)));
    b.addEventListener("click",()=>{if(f.mimeType===folder)navigate([...trail,f]);else show(f);});$("items").append(b);
    if(focusId&&f.id===focusId)b.focus({preventScroll:true});
  }if(!visible.length){const empty=el("p",items.length?"No matching items. Try another filter.":"This folder is empty or contains no visible files.");empty.className="empty";$("items").append(empty);}
}
function breadcrumbs(){
  $("crumbs").replaceChildren();$("up").hidden=trail.length<2;$("folderTitle").textContent=trail.at(-1)?.name||"Projects & media";
  trail.forEach((f,i)=>{const b=el("button",f.name||"Folder");b.type="button";if(i===trail.length-1)b.setAttribute("aria-current","page");b.addEventListener("click",()=>navigate(trail.slice(0,i+1)));$("crumbs").append(b);});
}
function clearCovers(){
  coverEpoch++;coverAbort?.abort();coverAbort=null;
  for(const url of covers.values())URL.revokeObjectURL(url);covers.clear();failedCovers.clear();
  $("thumbnails").disabled=true;
}
// Decode only a bounded local blob; revoke the source and dispose the decoder on every path.
function coverBlob(chunks,f,signal){
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(Error("Cancelled"));return;}
    const source=URL.createObjectURL(new Blob(chunks,{type:f.mimeType}));
    const video=category(f)==="video",m=el(video?"video":"img");let settled=false,timeout;
    const finish=(blob,err)=>{
      if(settled)return;settled=true;clearTimeout(timeout);signal.removeEventListener("abort",cancel);
      m.onloadeddata=m.onload=m.onerror=null;
      if(video){m.pause();m.removeAttribute("src");m.load();}else m.removeAttribute("src");
      URL.revokeObjectURL(source);if(err||!blob)reject(err||Error("No cover"));else resolve(blob);
    };
    const cancel=()=>finish(null,Error("Cancelled"));
    const draw=()=>{
      if(settled)return;
      try{const w=video?m.videoWidth:m.naturalWidth,h=video?m.videoHeight:m.naturalHeight;if(!w||!h)throw Error("No frame");
        const ratio=Math.min(1,360/Math.max(w,h)),canvas=el("canvas");canvas.width=Math.max(1,Math.round(w*ratio));canvas.height=Math.max(1,Math.round(h*ratio));
        const context=canvas.getContext("2d");if(!context)throw Error("No canvas");context.drawImage(m,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>finish(blob),"image/jpeg",.78);
      }catch(e){finish(null,e);}
    };
    m.onerror=()=>finish(null,Error("Cannot decode cover"));if(video){m.muted=true;m.playsInline=true;m.preload="auto";m.onloadeddata=draw;}else m.onload=draw;
    signal.addEventListener("abort",cancel,{once:true});timeout=setTimeout(()=>finish(null,Error("Cover timed out")),5000);m.src=source;
  });
}
async function loadCovers(){
  if(!session||coverAbort)return;
  const batch=thumbnailBatch(visibleItems(),covers,failedCovers);if(!batch.length)return;
  const s=session,epoch=++coverEpoch,controller=new AbortController();coverAbort=controller;
  const current=()=>session===s&&epoch===coverEpoch&&!controller.signal.aborted;
  $("thumbnails").disabled=true;status("Loading small media covers…");let loaded=0;
  try{
    for(const f of batch){
      if(!current())return;
      try{const chunks=await s.drive.media(f,controller.signal,thumbnailLimit);if(!current())return;
        const blob=await coverBlob(chunks,f,controller.signal);if(!current())return;covers.set(f.id,URL.createObjectURL(blob));loaded++;
      }catch(e){if(!current())return;if(e.status===401){error(e);return;}failedCovers.add(f.id);}
    }
    if(current())status(loaded+" of "+batch.length+" covers loaded · "+items.length+" items · read-only");
  }finally{if(current()){coverAbort=null;render();}}
}
function clearCatalog(){
  catalogAbort?.abort();catalogAbort=null;catalogBusy=false;catalogReady=false;catalogRows=[];catalogRoot=null;catalogFocus=null;catalogScroll=0;failedPosters.clear();
  for(const url of catalogCovers.values())URL.revokeObjectURL(url);catalogCovers.clear();
  $("catalogView").hidden=true;$("catalogCards").replaceChildren();$("catalogNotice").textContent="";$("catalogCount").textContent="";
}
function renderCatalog(){
  const q=$("catalogSearch").value.trim().toLocaleLowerCase();
  const rows=catalogRows.filter(r=>[r.title,...r.current.map(v=>v.language+" "+v.version)].join(" ").toLocaleLowerCase().includes(q));
  const old=Array.from($("catalogCards").children).find(b=>b===document.activeElement)?.dataset?.fileId;
  $("catalogCards").replaceChildren();$("catalogCount").textContent=rows.length===catalogRows.length?catalogRows.length+" видео":rows.length+" из "+catalogRows.length;
  for(const row of rows){
    const b=el("button");b.type="button";b.className="poster-card";b.dataset.fileId=row.folderId;
    const art=el("span");art.className="poster-art";
    if(catalogCovers.has(row.id)){const image=el("img");image.src=catalogCovers.get(row.id);image.alt="";art.append(image);}
    else{const fallback=el("span","Без обложки");fallback.className="poster-fallback";art.append(fallback);}
    const current=row.current.find(v=>v.language===defaultLanguage(row.current));
    const duration=durationLabel(current?.ref.duration_s);
    if(duration){const time=el("span",duration);time.className="poster-duration";art.append(time);}
    const variants=[...row.current].sort((a,b)=>Number(b.language==="ru")-Number(a.language==="ru")).map(v=>v.language.toUpperCase()+" "+v.version).join(" · ");
    const meta=el("span",variants);meta.className="poster-meta";
    b.append(art,el("strong",row.title),meta);
    b.addEventListener("click",()=>openIndexedCard(row));$("catalogCards").append(b);
    if(old===row.folderId)b.focus({preventScroll:true});
  }
  if(!rows.length&&!catalogBusy&&catalogReady){const p=el("p",q?"Ничего не найдено.":"В индексе пока нет видеопроектов.");p.className="empty";$("catalogCards").append(p);}
}
async function loadCatalog(){
  if(!session||!catalogRoot||catalogBusy)return;
  const s=session,root=catalogRoot,controller=new AbortController();catalogAbort=controller;catalogBusy=true;
  const current=()=>session===s&&catalogRoot===root&&catalogAbort===controller&&!controller.signal.aborted;
  $("catalogNotice").textContent="Загрузка каталога…";
  try{
    const rows=await readIndex(s.drive,root.id,controller.signal);
    if(!current())return;catalogRows=rows;catalogReady=true;renderCatalog();
    for(const row of catalogRows.filter(r=>r.cover).slice(0,24)){
      if(!current())return;
      try{
        const result=await readIndexedCover(s.drive,root.id,row,controller.signal);if(!current())return;
        if(!result)continue;
        catalogCovers.set(row.id,URL.createObjectURL(new Blob(result.chunks,{type:result.file.mimeType})));
        if(activeProject?.row.id===row.id)setWatchCover(row);
        renderCatalog();
      }catch(e){if(!current())return;if(e.status===401){error(e);return;}failedPosters.add(row.id);}
    }
    if(current())$("catalogNotice").textContent=failedPosters.size?"Некоторые обложки недоступны.":catalogRows.filter(r=>r.cover).length>24?"Показаны первые 24 обложки.":"";
  }catch(e){if(current()){if(e.status===401){error(e);return;}$("catalogNotice").textContent=e.message||"Не удалось прочитать каталог.";}}
  finally{if(current()){catalogBusy=false;renderCatalog();}}
}
async function openLibrary(root){
  if(!session)return;navEpoch++;closePreview();clearProject();clearCovers();clearCatalog();
  archiveLoaded=false;archiveBusy=false;trail=[root];items=[];$("items").replaceChildren();$("itemCount").textContent="";breadcrumbs();
  $("filesView").hidden=false;$("filesView").open=false;
  $("catalogSearch").value="";catalogRoot=root;$("catalogView").hidden=false;
  const saved=savePreference(root.id,root.id);status(saved?"":"Не удалось запомнить папку на этом устройстве.");
  await loadCatalog();
}
function clearProject(){
  projectAbort?.abort();selectionAbort?.abort();materialAbort?.abort();projectAbort=null;selectionAbort=null;materialAbort=null;activeProject=null;selectedVideo=null;selectedVariant=null;
  $("projectView").hidden=true;$("materialsSection").hidden=true;$("playPreferred").hidden=true;$("historyView").open=false;
  $("previewHome").append($("preview"));$("watchCover").removeAttribute("src");$("watchCover").hidden=true;
  for(const id of ["projectTitle","projectMeta","projectDescription","projectMessage","selectedExport","currentVersion"])$(id).textContent="";
  $("projectDrive").removeAttribute("href");$("projectExports").replaceChildren();$("projectFolders").replaceChildren();$("materialFiles").replaceChildren();$("languageSelect").replaceChildren();$("returnCurrent").hidden=true;
}
function setWatchCover(row){
  const url=catalogCovers.get(row.id);$("watchCover").hidden=!url;
  if(url)$("watchCover").src=url;else $("watchCover").removeAttribute("src");
}
function languageLabel(code){return ({ru:"Русский",en:"English",pt:"Português",es:"Español",fr:"Français",de:"Deutsch",it:"Italiano"})[code]||code.toUpperCase();}
function paintSelection(v,file){
  selectedVariant=v;selectedVideo=file||null;
  const info=[v?.language?.toUpperCase(),v?.version,durationLabel(v?.ref?.duration_s)].filter(Boolean).join(" · ");
  $("projectMeta").textContent=info;
  $("selectedExport").textContent=info||"Видео недоступно";
  $("currentVersion").textContent=v?.current?"Актуальная версия":"Предыдущая версия";
  $("returnCurrent").hidden=!!v?.current;
  $("playPreferred").hidden=!file;
}
function renderHistory(){
  const p=activeProject?.p,lang=$("languageSelect").value;
  $("projectExports").replaceChildren();
  const available=new Set(p?.current.map(v=>v.language)||[]);
  const history=(p?.history.filter(v=>v.language===lang||!available.has(v.language))||[]).sort((a,b)=>Number(b.language===lang)-Number(a.language===lang)||a.language.localeCompare(b.language)||b.version.localeCompare(a.version,undefined,{numeric:true}));
  $("historyLabel").textContent="История версий"+(history.length?" · "+history.length:"");
  $("historyView").hidden=!history.length;
  for(const v of history){
    const button=el("button");button.type="button";button.append(el("strong",v.language.toUpperCase()+" · "+v.version),el("small",durationLabel(v.ref.duration_s)||v.ref.filename));
    button.setAttribute("aria-pressed",String(v===selectedVariant));button.addEventListener("click",()=>selectVariant(v));$("projectExports").append(button);
  }
}
async function selectVariant(v){
  if(!session||!activeProject||!v)return;
  materialAbort?.abort();materialAbort=null;$("materialFiles").replaceChildren();selectionAbort?.abort();
  const controller=new AbortController(),s=session,project=activeProject;
  selectionAbort=controller;closePreview();paintSelection(v,null);renderHistory();$("projectMessage").textContent=project.p.stale?"Индекс устарел. Показаны данные актуального project.json.":"";
  for(const btn of Array.from($("projectFolders").children))btn.setAttribute("aria-pressed",String(btn.dataset.role==="video"));
  try{
    const file=await resolveIndexedVariant(s.drive,project.p,v,controller.signal);
    if(session!==s||activeProject!==project||selectionAbort!==controller||controller.signal.aborted)return;
    paintSelection(v,file);
  }catch(e){if(session===s&&activeProject===project&&selectionAbort===controller&&!controller.signal.aborted){if(e.status===401)error(e);else $("projectMessage").textContent="Эта версия недоступна: "+e.message;}}
}
function presentProject(row,p){
  activeProject={row,p};$("projectTitle").textContent=p.title;$("projectDescription").textContent=p.description;
  $("projectDrive").href=driveLink(p.project);$("projectPlayer").append($("preview"));$("projectPlaceholder").hidden=false;setWatchCover(row);
  $("languageSelect").replaceChildren();
  const langs=[...p.current].sort((a,b)=>Number(b.language==="ru")-Number(a.language==="ru"));
  for(const v of langs){const option=el("option",languageLabel(v.language));option.value=v.language;$("languageSelect").append(option);}
  $("languageSelect").value=defaultLanguage(p.current);$("languageSelect").disabled=langs.length<2;
  $("projectFolders").replaceChildren();$("materialsSection").hidden=false;
  const button=el("button","Видео");button.type="button";button.dataset.role="video";button.setAttribute("aria-pressed","true");button.addEventListener("click",()=>{if(selectedVariant)return selectVariant(selectedVariant);});$("projectFolders").append(button);
  const labels={"02_Voice":"Озвучка","05_Music":"Музыка","06_Project":"Сценарий и субтитры","04_Graphics":"Графика","03_Footage":"Видеоряд","01_Research":"Источники"};
  for(const [role,label] of Object.entries(labels)){
    const entry=p.folders.find(f=>f.name===role);if(!entry)continue;
    const b=el("button",label);b.type="button";b.dataset.role=role;b.setAttribute("aria-pressed","false");b.addEventListener("click",()=>openMaterials(entry,b));$("projectFolders").append(b);
  }
  const v=p.current.find(x=>x.language===$("languageSelect").value);
  paintSelection(v,v?.file);renderHistory();$("historyView").open=false;
  $("projectMessage").textContent=p.stale?"Индекс устарел. Показаны данные актуального project.json.":"";
}
async function openIndexedCard(row){
  if(!session||!catalogRoot)return;
  const s=session,root=catalogRoot,epoch=++navEpoch;
  catalogScroll=window.scrollY||0;catalogFocus=row.folderId;
  closePreview();clearProject();clearCovers();archiveBusy=false;$("filesView").open=false;$("filesView").hidden=true;
  $("catalogView").hidden=true;$("projectView").hidden=false;$("projectTitle").textContent=row.title;$("projectMessage").textContent="Загрузка проекта…";$("selectedExport").textContent="Загрузка…";setWatchCover(row);
  window.scrollTo?.(0,0);
  const controller=new AbortController();projectAbort=controller;
  const current=()=>session===s&&catalogRoot===root&&navEpoch===epoch&&projectAbort===controller&&!controller.signal.aborted;
  try{const p=await readIndexedProject(s.drive,root.id,row,controller.signal);if(current())presentProject(row,p);}
  catch(e){if(current()){if(e.status===401)error(e);else $("projectMessage").textContent="Не удалось открыть проект: "+e.message;}}
}
function backToCatalog(){
  if(!session||!catalogRoot)return;
  navEpoch++;closePreview();clearProject();$("filesView").hidden=false;$("filesView").open=false;$("catalogView").hidden=false;
  const restore=()=>{if(!session||$("catalogView").hidden)return;const card=Array.from($("catalogCards").children).find(x=>x.dataset?.fileId===catalogFocus);card?.focus({preventScroll:true});window.scrollTo?.(0,catalogScroll);};
  if(window.requestAnimationFrame)window.requestAnimationFrame(restore);else restore();
}
async function openMaterials(entry,button){
  if(!session||!activeProject)return;
  selectionAbort?.abort();selectionAbort=null;closePreview();$("playPreferred").hidden=true;$("selectedExport").textContent="Выберите материал";materialAbort?.abort();
  const controller=new AbortController(),s=session,p=activeProject;materialAbort=controller;
  const current=()=>session===s&&activeProject===p&&materialAbort===controller&&!controller.signal.aborted;
  for(const b of Array.from($("projectFolders").children))b.setAttribute("aria-pressed",String(b===button));
  $("materialFiles").replaceChildren(el("p","Загрузка материалов…"));
  const declared=indexedMaterial(p.p,selectedVariant,entry.name);
  const mimes=entry.name==="02_Voice"||entry.name==="05_Music"?["audio/mpeg","audio/mp4","audio/wav","audio/x-wav","audio/ogg","audio/webm","audio/flac","audio/x-flac","audio/aac"]:["text/plain","text/markdown","text/vtt","application/x-subrip","application/json","application/octet-stream"];
  function item(f,label){const b=el("button");b.type="button";b.append(el("strong",label||f.name),el("small",f.name));b.addEventListener("click",()=>{if(current())void show(f);});$("materialFiles").append(b);}
  function folderLink(){const a=el("a","Открыть папку в Drive ↗");a.href=driveLink(entry.file);a.target="_blank";a.rel="noopener noreferrer";$("materialFiles").append(a);}
  try{
    $("materialFiles").replaceChildren();
    for(const {ref,key} of declared){
      try{const f=await checkedReference(s.drive,ref,entry.file.id,mimes,controller.signal);if(!current())return;item(f,({narration:"Озвучка этой версии",music:"Музыка этой версии",script:"Сценарий",subtitles:"Субтитры"})[key]);}
      catch(e){if(!current())return;if(e.status===401){error(e);return;}$("materialFiles").append(el("p","Указанный в манифесте материал недоступен."));}
    }
    if(!current())return;
    if(!declared.length)$("materialFiles").append(el("p","Материалы этой версии не указаны отдельно в JSON."));
    const more=el("button","Файлы раздела");more.type="button";more.addEventListener("click",async()=>{
      if(!current()||more.disabled)return;more.disabled=true;
      try{const path=await s.drive.pathWithin(entry.file.id,s.root,controller.signal);if(!current())return;
        if(path.at(-1)?.id!==entry.file.id||path.at(-2)?.id!==p.p.project.id||path.at(-1)?.name!==entry.name)throw Error("Раздел перемещён.");
        const result=await s.drive.list(entry.file.id,controller.signal,p.p.project.id);if(!current())return;$("materialFiles").replaceChildren();
        for(const f of selectItems(result.files,"","all","name")){if(category(f)==="folder"){const link=el("a",f.name);link.href=driveLink(f);link.target="_blank";link.rel="noopener noreferrer";$("materialFiles").append(link);}else item(f);}
        if(!result.files.length)$("materialFiles").append(el("p","Нет файлов."));if(result.incomplete)$("materialFiles").append(el("p","Drive вернул неполный список."));folderLink();}
      catch(e){if(current()){if(e.status===401)error(e);else{more.disabled=false;$("materialFiles").append(el("p","Не удалось загрузить раздел."));}}}
    });$("materialFiles").append(more);folderLink();
  }catch(e){if(current())error(e);}
}
async function navigate(path){
  if(!session||!catalogRoot)return;const s=session,epoch=++navEpoch;
  closePreview();clearCovers();clearProject();archiveLoaded=false;archiveBusy=true;$("catalogView").hidden=false;$("filesView").hidden=false;$("filesView").open=true;
  items=[];trail=path;breadcrumbs();$("search").value="";$("filter").value="all";$("itemCount").textContent="";$("items").replaceChildren();status("Чтение архива…");
  try{
    const data=await s.drive.list(path.at(-1).id,s.controller.signal,path.length>1?path.at(-2).id:null);
    if(session!==s||epoch!==navEpoch)return;items=data.files;archiveLoaded=true;render();status(data.incomplete?"Drive вернул неполный список архива.":"");
  }catch(e){if(session===s&&epoch===navEpoch){archiveLoaded=false;error(e);}}
  finally{if(session===s&&epoch===navEpoch)archiveBusy=false;}
}
async function show(f,play=false){
  if(!session)return;const s=session;closePreview();const epoch=previewEpoch;
  const controller=new AbortController();previewAbort=controller;
  const current=()=>session===s&&epoch===previewEpoch&&!controller.signal.aborted;
  if(activeProject){$("projectPlayer").append($("preview"));$("projectPlaceholder").hidden=true;}else $("previewHome").append($("preview"));
  $("preview").hidden=false;$("previewName").textContent=activeProject&&play?[$("projectTitle").textContent,selectedVariant?.version].filter(Boolean).join(" · "):f.name||"Файл";$("previewInfo").textContent=describe(f);$("preview").scrollIntoView({block:"nearest"});
  try{
    if(f.expectedSha256){
      // A folder may have moved after the manifest was inspected. Verify the complete
      // current path before exposing a link or retrieving any selected indexed media.
      $("player").append(el("p","Проверка ссылки…"));
      const path=await s.drive.pathWithin(f.id,s.root,controller.signal);if(!current())return;
      const actual=path.at(-1);
      if(path[0]?.id!==s.root||actual?.id!==f.id||actual.name!==f.name||actual.mimeType!==f.mimeType||Number(actual.size)!==Number(f.size)||actual.parents?.length!==1||actual.parents[0]!==f.parents?.[0]||(actual.sha256Checksum&&actual.sha256Checksum!==f.expectedSha256))throw Error("Файл перемещён или изменился.");
      if(activeProject){
        const categoryPath=path.at(-2),projectPath=path.at(-3),expectedProject=activeProject.p.project;
        if(categoryPath?.id!==f.parents?.[0]||categoryPath.parents?.length!==1||categoryPath.parents[0]!==expectedProject.id||projectPath?.id!==expectedProject.id||!activeProject.p.folders.some(x=>x.file.id===categoryPath.id&&x.name===categoryPath.name))throw Error("Файл больше не находится в выбранном проекте.");
      }
      f={...actual,expectedSha256:f.expectedSha256};
    }
    $("openDrive").href=driveLink(f);
    const readableText=textPreviewable(f);
    if(!previewable(f)&&!readableText){$("player").replaceChildren(el("p","Формат или размер не поддерживается. Откройте файл в Google Drive."));return;}
    $("player").replaceChildren(el("p","Загрузка…"));
    if(readableText){const value=await s.drive.text(f,controller.signal);if(!current())return;$("player").replaceChildren(el("pre",value));return;}
    const chunks=await s.drive.media(f,controller.signal);if(!current())return;
    blobURL=URL.createObjectURL(new Blob(chunks,{type:f.mimeType}));const type=kind(f),m=el(type);m.src=blobURL;
    if(type==="img")m.alt=f.name||"Изображение";else{m.controls=true;m.preload="metadata";if(type==="video")m.playsInline=true;}
    m.addEventListener("error",()=>{if(current())$("previewInfo").textContent="Браузер не может воспроизвести файл. Откройте его в Drive.";});
    $("player").replaceChildren(m);$("preview").scrollIntoView({block:"nearest"});
    if(play&&type==="video"){try{await m.play();}catch{}}
  }catch(e){if(!current())return;if(e.status===401){error(e);return;}$("player").replaceChildren(el("p","Не удалось открыть файл: "+(e.message||"ошибка чтения")));}
}
$("catalogSearch").addEventListener("input",renderCatalog);
$("catalogRefresh").addEventListener("click",()=>{if(catalogRoot)return openLibrary(catalogRoot);});
$("backCatalog").addEventListener("click",backToCatalog);
$("playPreferred").addEventListener("click",()=>{if(activeProject&&selectedVideo)return show(selectedVideo,true);});
$("languageSelect").addEventListener("change",()=>{const v=activeProject?.p.current.find(v=>v.language===$("languageSelect").value);$("historyView").open=false;if(v)return selectVariant(v);});
$("returnCurrent").addEventListener("click",()=>{const v=activeProject?.p.current.find(v=>v.language===$("languageSelect").value);if(v)return selectVariant(v);});
$("filesView").addEventListener("toggle",()=>{if($("filesView").open&&!archiveLoaded&&!archiveBusy&&catalogRoot)return navigate(trail.length&&trail[0].id===catalogRoot.id?[...trail]:[catalogRoot]);if(!$("filesView").open&&!$("catalogView").hidden&&!activeProject){closePreview();clearCovers();}});
$("search").addEventListener("input",render);
$("filter").addEventListener("change",render);
$("sort").addEventListener("change",render);
$("up").addEventListener("click",()=>{if(trail.length>1)navigate(trail.slice(0,-1));});
$("thumbnails").addEventListener("click",loadCovers);
$("refresh").addEventListener("click",()=>{if(trail.length)navigate([...trail]);});
$("closePreview").addEventListener("click",closePreview);
$("openKnown").addEventListener("click",async()=>{
  if(!session)return;const s=session,lookup=++lookupEpoch,nav=navEpoch,preview=previewEpoch;
  const current=()=>session===s&&lookup===lookupEpoch&&nav===navEpoch&&preview===previewEpoch;
  try{const input=$("known").value.trim();driveId(input);const path=await s.drive.pathWithin(input,s.root);if(!current())return;
    const f=path.at(-1);if(f.mimeType===folder)await navigate(path);else await show(f);}
  catch(e){if(current())error(e);}
});
