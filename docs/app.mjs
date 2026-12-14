import {decodeAtlas,mountAtlas,ATLAS_LIMIT,takeAtlasLink,linkedAtlas} from "./atlas.mjs";
import {readStandalone,releaseVersion,mountStandalone} from "./standalone.mjs";
import {driveId,kind,previewable,textPreviewable,driveLink,client} from "./drive.mjs";
import {OAUTH_CLIENT_ID} from "./config.mjs";
import {category,selectItems,thumbnailBatch,thumbnailLimit} from "./gallery-ui.mjs";
import {catalogCandidates,readCatalogPage} from "./catalog-ui.mjs";
import {scanProduction,productionHint,productionStage} from "./production-ui.mjs";
let productionAbort=null,productionResult=null;
import {readIndex,readIndexedCover,readIndexedProject,resolveIndexedVariant,checkedReference,indexedMaterial,defaultLanguage,durationLabel,readSourceRecovery,resolveRecoveryAsset,parseResearch,researchKey} from "./index-ui.mjs";
let projectAbort=null,materialAbort=null,selectionAbort=null,catalogAbort=null,catalogBusy=false,catalogReady=false,catalogRows=[],catalogRoot=null,activeProject=null,selectedVideo=null,selectedVariant=null,archiveLoaded=false,archiveBusy=false,catalogScroll=0,catalogFocus=null;
const catalogCovers=new Map(),failedPosters=new Set();
const $=id=>document.getElementById(id);
// Reaching this point means the entire static import graph linked. Do not
// install a second set of handlers if a later initialization step fails.
const startup=$("startup");
if(startup)startup.dataset.initializing="true";
const folder="application/vnd.google-apps.folder",scope="https://www.googleapis.com/auth/drive.readonly";
let atlasCleanup=null,researchOrigin=null;
let session=null,authEpoch=0,navEpoch=0,previewEpoch=0,lookupEpoch=0,timer=null,previewAbort=null,blobURL=null,trail=[],items=[];
let coverEpoch=0,coverAbort=null;const covers=new Map(),failedCovers=new Set();
const materialThumbs=new Set();let materialRole=null,previewMode=null;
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
  try{window.localStorage.removeItem(preferenceKey);return window.localStorage.getItem(preferenceKey)===null;}catch{return false;}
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

// Remove the bookmark from this history entry before the external sign-in
// library loads. A link selects a single file, never a new library preference.
let atlasTarget=null;
// Older cached pages lack the explicit combined action. Keep the two-step
// preview there. An ordinary login or a restored card never grants a launch.
const openAtlas=$("openAtlas");
function returnKey(){
  try{
    const key=window.history?.state?.research;
    return typeof key==="string"&&/^[a-f0-9]{64}$/.test(key)?key:null;
  }catch{return null;}
}
function setReturnKey(key){
  try{
    if(key||returnKey())window.history.replaceState(key?{research:key}:null,"");
  }catch{/* A blocked History API must not prevent ordinary browsing. */}
  $("returnNotice").hidden=!returnKey();
}
function updateAtlasPrompt(){
  $("atlasPrompt").hidden=!atlasTarget;
  $("login").hidden=!!atlasTarget&&!!openAtlas;
  if(openAtlas){
    openAtlas.hidden=!atlasTarget;
    openAtlas.disabled=!window.google?.accounts?.oauth2;
    $("setupTitle").textContent=atlasTarget?"Вход в атлас":"Вход в галерею";
    $("setupIntro").textContent=atlasTarget?"После входа атлас откроется на всю вкладку.":"Видео и исследования остаются на вашем Google Drive.";
  }
  $("returnNotice").hidden=!!atlasTarget||!returnKey();
  $("folderSettings").hidden=!!atlasTarget&&!!OAUTH_CLIENT_ID;
  if(atlasTarget){$("login").textContent="Открыть атлас через Google";$("switchAccount").hidden=true;}
  else updateSetup();
}
function readBookmark(){
  if(window.location?.hash){
    try{atlasTarget=takeAtlasLink(window);}
    catch{status("Некорректная ссылка на атлас.");}
  }
  updateAtlasPrompt();
}
readBookmark();
window.addEventListener("hashchange",()=>{
  if(!window.location.hash)return;
  reset();
  readBookmark();
});
$("cancelAtlas").addEventListener("click",()=>reset());
if(!window.google?.accounts?.oauth2){
  const script=el("script");
  script.src="https://accounts.google.com/gsi/client";
  script.addEventListener("load",()=>{
    if(openAtlas&&window.google?.accounts?.oauth2)openAtlas.disabled=$("login").disabled;
  });
  script.addEventListener("error",()=>status("Не удалось загрузить вход Google."));
  document.head.append(script);
}
function error(e){if(e.status===401)reset("Session expired. Sign in again.");else status(e.name==="AbortError"?"":e.message||"Request failed.");}
function closePreview(preserveReturn=false){
  atlasCleanup?.();atlasCleanup=null;
  if(previewMode==="research"){
    if(!preserveReturn)setReturnKey(null);
    if(session&&!session.direct){
      $("library").hidden=false;
      researchOrigin?.focus();
    }
    researchOrigin=null;
    $("closePreview").textContent="Закрыть";
  }
  previewMode=null;
  previewEpoch++;previewAbort?.abort();previewAbort=null;
  for(const m of $("player").querySelectorAll("video,audio")){m.pause();m.removeAttribute("src");m.load();}
  $("player").replaceChildren();if(blobURL)URL.revokeObjectURL(blobURL);blobURL=null;
  $("previewName").textContent="";$("previewInfo").textContent="";$("openDrive").removeAttribute("href");$("preview").hidden=true;
  $("projectPlaceholder").hidden=false;
}
function reset(message="",discardDraft=false,retryAtlas=false,pageHide=false){
  if(discardDraft)rootDraft="";
  $("catalogSearch").value="";$("historyLabel").textContent="История версий";
  if(!retryAtlas)atlasTarget=null;
  if(!pageHide&&!retryAtlas)setReturnKey(null);
  authEpoch++;navEpoch++;clearTimeout(timer);timer=null;session?.controller.abort();session=null;closePreview(pageHide);clearCovers();clearProject();clearCatalog();
  archiveLoaded=false;archiveBusy=false;trail=[];items=[];$("itemCount").textContent="";$("folderTitle").textContent="";$("filter").value="all";$("sort").value="name";$("items").replaceChildren();$("crumbs").replaceChildren();$("search").value="";$("known").value="";$("client").value="";$("root").value=rootDraft||remembered?.root||"";
  $("library").hidden=true;$("logout").hidden=true;$("settings").hidden=true;$("setup").hidden=false;$("login").disabled=false;$("switchAccount").disabled=false;$("folderSettings").open=!remembered;updateAtlasPrompt();status(message);
}
function startLogin(forceAccount=false,launchTarget=null){
  const target=atlasTarget;
  if(session||$("login").disabled||(target&&openAtlas&&target!==launchTarget))return;
  let root,rootInput,id;
  try{rootInput=atlasTarget?.root||$("root").value.trim();root=driveId(rootInput);id=(OAUTH_CLIENT_ID||$("client").value).trim();
    if(!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id))throw Error("A configured Google OAuth web Client ID is required.");
    if(!window.google?.accounts?.oauth2)throw Error("Google sign-in is still loading.");}
  catch(e){status(e.message);return;}
  const resume=!atlasTarget&&!forceAccount&&canResume();
  if(!atlasTarget)rootDraft=rootInput;
  const epoch=++authEpoch;$("login").disabled=true;$("switchAccount").disabled=true;$("logout").hidden=false;
  if(openAtlas)openAtlas.disabled=true;
  status(target?"Выберите аккаунт Google с доступом к атласу.":"Waiting for Google consent…");
  const failed=()=>{
    if(epoch===authEpoch&&!session)reset(target?"Вход не завершён. Попробуйте ещё раз.":"Sign-in was not completed. Try again.",false,true);
  };
  try{const oauth=google.accounts.oauth2.initTokenClient({client_id:id,scope,include_granted_scopes:false,error_callback:failed,
    callback:async response=>{
      if(epoch!==authEpoch||session||target!==atlasTarget)return;
      if(!response?.access_token||response.error||typeof response.scope!=="string"||response.scope.trim()!==scope||!google.accounts.oauth2.hasGrantedAllScopes(response,scope)){failed();return;}
      const seconds=Number(response.expires_in);if(!Number.isFinite(seconds)||seconds<=0){failed();return;}
      const controller=new AbortController(),drive=client(response.access_token,fetch.bind(window),controller.signal);session={controller,drive,root};
      timer=setTimeout(()=>reset("Session expired. Sign in again."),Math.min(seconds*1000,2147483647));
      if(target){
        try{
          status("Проверяем доступ к атласу…");
          const f=await linkedAtlas(drive,target,controller.signal);
          if(epoch!==authEpoch||target!==atlasTarget)return;
          atlasTarget=null;session.direct=true;
          $("setup").hidden=true;$("client").value="";$("root").value="";
          status("");await show(f,false,null,launchTarget);
        }catch{
          if(epoch===authEpoch)reset("Атлас недоступен. Проверьте ссылку и аккаунт Google.",false,true);
        }
        return;
      }
      try{const f=await drive.metadata(rootInput);if(epoch!==authEpoch)return;if(f.mimeType!==folder)throw Error("Choose a folder, not a file.");
        $("setup").hidden=true;$("library").hidden=false;$("settings").hidden=false;$("client").value="";$("root").value="";
        await openLibrary(f);}
      catch(e){if(epoch===authEpoch)reset("Cannot open selected folder: "+e.message);}
    }});
    oauth.requestAccessToken({prompt:resume?"":"select_account"});}
  catch{failed();}
}
openAtlas?.addEventListener("click",event=>{
  if(!event.isTrusted||window!==window.top||!atlasTarget||openAtlas.disabled||
     openAtlas.hidden||$("atlasPrompt").hidden||$("setup").hidden||window.location.hash)return;
  startLogin(false,atlasTarget);
});
$("login").addEventListener("click",()=>startLogin());
$("switchAccount").addEventListener("click",()=>startLogin(true));
$("logout").addEventListener("click",()=>{
  const removed=forgetPreference();$("rememberFolder").checked=false;
  reset(removed?"Вы вышли. Доступ приложения можно отозвать в настройках Google.":"Вы вышли. Не удалось подтвердить удаление сохранённой папки. Проверьте данные сайта в браузере.",true);
});
$("settings").addEventListener("click",()=>{reset();$("folderSettings").open=true;});
window.addEventListener("pagehide",()=>reset("",true,false,true));
function describe(f){return (kind(f)==="atlas"?"HTML · исследовательский атлас":f.mimeType===folder?"Folder":({video:"Video",audio:"Audio",img:"Image"}[category(f)]||"File"))+(f.size?" · "+(Number(f.size)/1048576).toFixed(1)+" MB":"")+(f.modifiedTime?" · "+new Date(f.modifiedTime).toLocaleDateString():"");}
function visibleItems(){return selectItems(items,$("search").value,$("filter").value||"all",$("sort").value||"name");}
function render(){
  const focused=Array.from($("items").children).find(b=>b===document.activeElement);
  const focusId=focused?.dataset?.fileId;
  const visible=visibleItems();$("items").replaceChildren();$("itemCount").textContent=visible.length+" of "+items.length+" items";
  $("thumbnails").disabled=!!coverAbort||thumbnailBatch(visible,covers,failedCovers).length===0;
  for(const f of visible){
    const type=category(f),b=el("button");b.type="button";b.className="tile "+type;b.dataset.fileId=f.id;
    const symbol=el("span",kind(f)==="atlas"?"▤":({folder:"▰",video:"▶",audio:"♫",img:"▧",document:"□"})[type]);symbol.className="symbol";symbol.setAttribute("aria-hidden","true");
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
  productionAbort?.abort();productionAbort=null;productionResult=null;
  $("productionRefresh").disabled=true;$("productionSearch").value="";$("productionFilter").value="all";$("productionNotice").textContent="";$("productionRows").replaceChildren();
  catalogAbort?.abort();catalogAbort=null;catalogBusy=false;catalogReady=false;catalogRows=[];catalogRoot=null;catalogFocus=null;catalogScroll=0;failedPosters.clear();
  for(const url of catalogCovers.values())URL.revokeObjectURL(url);catalogCovers.clear();
  $("catalogView").hidden=true;$("catalogCards").replaceChildren();$("catalogNotice").textContent="";$("catalogCount").textContent="";
  $("researchSection").hidden=true;$("researchCards").replaceChildren();$("researchNotice").textContent="";
}
async function loadResearch(s,root,controller,current,canRestore){
  const key=returnKey();
  try{
    const raw=await s.drive.research(root.id,controller.signal);
    if(!current())return;
    const rows=parseResearch(raw);
    for(const row of rows){
      const card=$("researchCard").content.firstElementChild.cloneNode(true);
      card.querySelector("strong").textContent=row.title;
      card.querySelector(".research-description").textContent=row.description;
      card.addEventListener("click",()=>{if(current())openResearch(row,card);});
      $("researchCards").append(card);
    }
    $("researchSection").hidden=!rows.length;
    if(!key||!canRestore())return;
    const matches=await Promise.all(rows.map(row=>researchKey(row.file)));
    if(!canRestore()||returnKey()!==key)return;
    const index=matches.indexOf(key);
    if(index>=0)return openResearch(rows[index],$("researchCards").children[index]);
    setReturnKey(null);
    status("Предыдущий атлас недоступен в этом каталоге.");
  }catch(e){
    if(!current())return;
    if(e.status===401){error(e);return;}
    $("researchSection").hidden=false;
    $("researchNotice").textContent="Не удалось загрузить исследования. Обновите каталог или проверьте research.json.";
  }
}
function openResearch(row,card){
  navEpoch++;lookupEpoch++;
  archiveBusy=false;$("filesView").open=false;
  researchOrigin=card;
  return show({id:row.file,name:row.name,mimeType:"text/html"},false,row);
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
  const nav=navEpoch,preview=previewEpoch;
  const canRestore=()=>current()&&nav===navEpoch&&preview===previewEpoch&&!$("filesView").open;
  $("catalogNotice").textContent="Загрузка каталога…";
  try{
    const rows=await readIndex(s.drive,root.id,controller.signal);
    if(!current())return;catalogRows=rows;catalogReady=true;$("productionRefresh").disabled=false;renderCatalog();
    void loadResearch(s,root,controller,current,canRestore);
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
function clearMaterialView(){
  materialAbort?.abort();materialAbort=null;materialRole=null;
  for(const url of materialThumbs)URL.revokeObjectURL(url);materialThumbs.clear();
  const panel=$("materialFiles");panel.replaceChildren();panel.hidden=true;
  $("materialsSection").append(panel);
  for(const section of Array.from($("projectFolders").children)){const b=section.children[0];b?.setAttribute("aria-expanded","false");}
  if(previewMode==="material")closePreview();
}
function clearProject(){
  clearMaterialView();
  projectAbort?.abort();selectionAbort?.abort();projectAbort=null;selectionAbort=null;activeProject=null;selectedVideo=null;selectedVariant=null;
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
  clearMaterialView();selectionAbort?.abort();
  const controller=new AbortController(),s=session,project=activeProject;
  selectionAbort=controller;closePreview();paintSelection(v,null);renderHistory();$("projectMessage").textContent=project.p.stale?"Индекс устарел. Показаны данные актуального project.json.":"";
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
  const sections=[["01_Research","Источники","Публикации и референсы"],["script","Сценарий","Текст и субтитры"],["03_Footage","Видеоматериалы","Исходные видео"],["04_Graphics","Изображения","Графика и иллюстрации"],["audio","Аудио","Озвучка и музыка"],["montage","Монтаж","Планы, таймкоды и анимация"]];
  for(const [role,title,description] of sections){
    const section=el("div");section.className="material-section";section.dataset.role=role;
    const b=el("button");b.type="button";b.className="material-heading";b.dataset.role=role;b.setAttribute("aria-expanded","false");b.setAttribute("aria-controls","materialFiles");
    b.append(el("strong",title),el("small",description));b.addEventListener("click",()=>openMaterials(role,section,b));
    section.append(b);$("projectFolders").append(section);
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
const recoveryStatus={
  visual_match_confirmed:"Визуальное совпадение подтверждено",archived_alternative_or_reserve:"Резерв / ранняя версия",not_verified:"Не подтверждено",original_film_available:"Полный фильм восстановлен",clip_available_exact_v19_in_out_not_verified:"Фрагмент найден; точные границы монтажа не подтверждены",direct_v19_input:"Входной материал ролика",independent_image_recovered:"Исходное изображение восстановлено",original_video_inputs_recovered:"Исходные видео восстановлены",archival_film_available_exact_match_pending:"Хроника найдена; точное совпадение не подтверждено",original_image_missing:"Чистый оригинал не найден"
};
const recoveryKind={AI_illustration:"Иллюстрация ИИ (не документальный кадр)",AI_poster_with_text:"Постер ИИ",original_vector:"Векторная графика",historical_context_not_accident_footage:"Историческая хроника, не съёмка самого происшествия",original_video:"Исходное видео"};
function recoveryTime(v){const whole=Math.floor(v),fraction=Math.floor((v-whole)*10+0.00001);return Math.floor(whole/60)+":"+String(whole%60).padStart(2,"0")+"."+fraction;}
function recoverySpan(a){return recoveryTime(a[0])+"–"+recoveryTime(a[1]);}
function recoveryLink(label,url){const a=el("a",label);a.href=url;a.target="_blank";a.rel="noopener noreferrer";return a;}
function recoveryNote(data){
  return data.state==="other-version"?"Реестр относится к "+data.revision+". Для выбранной версии отдельный реестр не подтверждён.":data.state==="error"?"Не удалось проверить реестр исходников: "+data.message:"Реестр исходников для выбранной версии не найден.";
}
function recoveryCard(parent,a,onAsset,thumbs,mediaType){
  const r=el("div");r.className="recovery-row"+(mediaType?" media-card":"");parent.append(r);
  if(mediaType){
    const art=el("div");art.className="material-art";art.append(el("span",mediaType==="image"?"Изображение":"▶"));r.append(art);
    if(mediaType==="image"&&a.file&&/\.(png|jpe?g|webp)$/i.test(a.filename))thumbs.push({asset:a,art});
  }
  r.append(el("strong",a.title));
  if(a.kind)r.append(el("p",recoveryKind[a.kind]||"Тип: "+a.kind));
  if(a.status)r.append(el("p",recoveryStatus[a.status]||"Статус не распознан: "+a.status));
  if(a.range)r.append(el("p","Диапазон сохранённого фрагмента: "+recoverySpan(a.range)));
  if(a.renderRange)r.append(el("p","Входной диапазон монтажа: "+recoverySpan(a.renderRange)));
  if(a.duration!==null)r.append(el("p","Длительность: "+durationLabel(a.duration)));
  if(a.intervals.length)r.append(el("p","В монтаже: "+a.intervals.map(recoverySpan).join(", ")));
  if(a.credit)r.append(el("p","Авторство по реестру: "+a.credit));
  if(mediaType)r.append(el("p",a.publicationCleared?"Права отмечены как подтверждённые в реестре":"Права на публикацию не подтверждены"));
  if(a.rights&&a.rights!=="publication_not_cleared")r.append(el("p",a.rights));
  if(a.url)r.append(recoveryLink("Первоисточник ↗",a.url));
  if(a.file){const b=el("button",mediaType==="video"?"Смотреть":"Открыть файл");b.type="button";b.addEventListener("click",()=>onAsset(a));r.append(b);}
  else r.append(el("p","Файл не подтверждён внутри структуры проекта."));
}
function renderRecoverySection(data,role,onAsset,onThumbs){
  const wrap=el("div");wrap.className="recovery-register";
  if(data.state!=="ready"){wrap.append(el("p",recoveryNote(data)));return {wrap,ids:new Set()};}
  const ids=new Set(),thumbs=[];
  function heading(label,count){wrap.append(el("h3",label+(count===undefined?"":" · "+count)));}
  function assets(list,type){
    const unique=list.filter(a=>{const id=a.file?.ref.drive_id;if(id&&ids.has(id))return false;if(id)ids.add(id);return true;});
    if(!unique.length){wrap.append(el("p","В реестре этой версии материалы не указаны."));return;}
    const grid=el("div");grid.className=type?"material-grid":"recovery-rows";wrap.append(grid);
    for(const a of unique)recoveryCard(grid,a,onAsset,thumbs,type);
  }
  if(role==="01_Research"){
    heading("Научные источники",data.scientific.length);
    if(!data.scientific.length)wrap.append(el("p","В этом реестре отдельный список научных публикаций не указан. Это не означает, что исследований не было."));
    for(const a of data.scientific){const r=el("div");r.className="recovery-row";r.append(el("strong",a.title));if(a.note)r.append(el("p",a.note));if(a.url)r.append(recoveryLink("Открыть источник ↗",a.url));wrap.append(r);}
    if(data.reference){heading("Референс ролика");wrap.append(el("p",data.reference.title+" — редакционный референс, не научный источник."));if(data.reference.url)wrap.append(recoveryLink("Открыть референс ↗",data.reference.url));}
  }else if(role==="03_Footage"){heading("Исходные видео",data.footage.length);assets(data.footage,"video");}
  else if(role==="04_Graphics"){
    heading("Изображения и графика",data.graphics.length);assets(data.graphics,"image");
    if(thumbs.length){const b=el("button","Загрузить миниатюры");b.type="button";const note=el("p","До 8 изображений за один запрос; крупные файлы доступны отдельно.");b.addEventListener("click",()=>onThumbs(thumbs,b,note));wrap.append(b,note);}
  }else if(role==="script"){heading("Сценарий и субтитры");assets(data.supplementary.filter(a=>a.materialRole==="script"));}
  else if(role==="audio"){heading("Озвучка и музыка");assets(data.supplementary.filter(a=>a.materialRole==="audio"));}
  else if(role==="montage"){
    heading("Монтажная карта",data.shots.length);
    wrap.append(el("p",data.revision+" · "+data.date),el("strong",data.counts.confirmed+" из "+data.shots.length+" планов: исходники восстановлены"),el("p",data.counts.pending+" — ожидают точного сопоставления; "+data.counts.missing+" — оригиналы отсутствуют"+(data.counts.other?"; "+data.counts.other+" — иной статус":"")+"."));
    const names=new Map([...data.graphics,...data.footage].filter(a=>a.assetId).map(a=>[a.assetId,a.title]));
    for(const a of data.shots){const r=el("div");r.className="recovery-row shot-row";r.append(el("strong","План "+(a.index+1)+" · "+recoverySpan([a.start,a.end])));if(a.title)r.append(el("p",a.title));r.append(el("p",recoveryStatus[a.status]||"Статус не распознан: "+a.status));if(a.sources.length)r.append(el("p","Исходники: "+a.sources.map(x=>names.get(x)||x).join(", ")));for(const x of a.exactRanges)r.append(el("p","Точный диапазон в исходнике "+(names.get(x.assetId)||x.assetId)+": "+recoverySpan(x.range)));for(const x of a.historical)r.append(el("p","Исторические сведения (не точные границы выбранной версии): "+x));if(a.remaining)r.append(el("p",a.remaining));wrap.append(r);}
    if(data.animation.length){heading("Исходники анимации",data.animation.length);for(const a of data.animation){const r=el("div");r.className="recovery-row";r.append(el("strong",a.title));if(a.status)r.append(el("p",a.status));if(a.members.length)r.append(el("p",a.members.join("\n")));wrap.append(r);}}
    const details=el("details");details.className="recovery-group";details.append(el("summary","Права и ограничения проекта"),el("p",data.publicationApproved?"В реестре отмечено согласование публикации; отдельно проверяйте права каждого материала.":"Публикация не согласована. Наличие файла не означает разрешение на использование."));for(const note of data.limitations)details.append(el("p",note));wrap.append(details);
  }
  return {wrap,ids};
}
async function openMaterials(role,section,button){
  if(!session||!activeProject||!selectedVariant)return;
  const wasOpen=materialRole===role;clearMaterialView();if(wasOpen)return;
  const controller=new AbortController(),s=session,p=activeProject,v=selectedVariant;materialAbort=controller;materialRole=role;
  const current=()=>session===s&&activeProject===p&&selectedVariant===v&&materialAbort===controller&&!controller.signal.aborted;
  const panel=$("materialFiles");section.append(panel);panel.hidden=false;button.setAttribute("aria-expanded","true");
  panel.replaceChildren(el("p","Загрузка материалов…"));
  let assetEpoch=0,thumbBusy=false;
  async function verified(a){
    const f=await resolveRecoveryAsset(s.drive,p.p,a,controller.signal);
    await verifyPath(f,a.file.role);return f;
  }
  async function verifyPath(f,folderRole){
    const path=await s.drive.pathWithin(f.id,s.root,controller.signal),actual=path.at(-1),dir=path.at(-2),project=path.at(-3),expected=p.p.folders.find(x=>x.name===folderRole)?.file.id;
    if(path[0]?.id!==s.root||actual?.id!==f.id||actual.name!==f.name||actual.mimeType!==f.mimeType||Number(actual.size)!==Number(f.size)||actual.parents?.length!==1||actual.parents[0]!==expected||dir?.id!==expected||dir.name!==folderRole||dir.parents?.length!==1||dir.parents[0]!==p.p.project.id||project?.id!==p.p.project.id||(f.expectedSha256&&actual.sha256Checksum&&actual.sha256Checksum!==f.expectedSha256))throw Error("Файл перемещён или изменился.");
  }
  function failed(e){if(!current())return;if(e.status===401)error(e);else $("projectMessage").textContent="Не удалось проверить материал: "+e.message;}
  async function selectAsset(a){
    const epoch=++assetEpoch,preview=previewEpoch;
    try{const file=await verified(a);if(current()&&epoch===assetEpoch&&preview===previewEpoch)await show(file,false);}
    catch(e){if(epoch===assetEpoch)failed(e);}
  }
  async function loadThumbs(list,b,note){
    if(!current()||thumbBusy)return;thumbBusy=true;b.disabled=true;
    let count=0,bytes=0,loaded=0;
    try{
      for(const entry of list){
        if(!current()||count>=8||materialThumbs.size>=24)break;
        if(entry.done)continue;const size=entry.asset.file.ref.bytes;
        if(!Number.isSafeInteger(size)||size>thumbnailLimit){entry.done=true;continue;}
        if(bytes+size>32*1024*1024)break;
        entry.done=true;count++;bytes+=size;
        try{
          const file=await verified(entry.asset);
          if(!current())return;
          if(!["image/jpeg","image/png","image/webp"].includes(file.mimeType)||!previewable(file,thumbnailLimit))continue;
          const chunks=await s.drive.media(file,controller.signal,thumbnailLimit);if(!current())return;
          const cover=await coverBlob(chunks,file,controller.signal);if(!current())return;
          const url=URL.createObjectURL(cover);materialThumbs.add(url);
          const img=el("img");img.alt=entry.asset.title;img.src=url;entry.art.replaceChildren(img);loaded++;
        }catch(e){if(!current())return;if(e.status===401){error(e);return;}entry.art.replaceChildren(el("span","Нет миниатюры"));}
      }
      if(current())note.textContent="Загружено миниатюр: "+materialThumbs.size+" из "+list.length+". Остальные файлы можно открыть отдельно.";
    }finally{if(current()){thumbBusy=false;b.disabled=materialThumbs.size>=24||list.every(x=>x.done);b.textContent="Загрузить ещё миниатюры";}}
  }
  try{
    let data;
    try{data=await readSourceRecovery(s.drive,s.root,p.p,v,controller.signal);}
    catch(e){if(!current())return;if(e.status===401){error(e);return;}data={state:"error",message:e.message||"Ошибка чтения"};}
    if(!current())return;
    const {wrap,ids}=renderRecoverySection(data,role,selectAsset,loadThumbs);panel.replaceChildren(wrap);
    const folderRoles=role==="script"?["01_Research","06_Project"]:role==="audio"?["02_Voice","05_Music"]:role==="montage"?["06_Project"]:[role];
    // Merge declared version refs only if not already represented in the source register.
    const materialRoles=role==="script"?["06_Project"]:role==="audio"?folderRoles:role==="montage"?["06_Project"]:[];
    for(const folderRole of materialRoles){
      const declarations=role==="montage"?Object.entries(v.materials||{}).filter(([k])=>k==="observed_map").map(([key,ref])=>({key,ref})):indexedMaterial(p.p,v,folderRole).filter(x=>x.key!=="observed_map");
      for(const {ref,key} of declarations){if(ids.has(ref.drive_id))continue;ids.add(ref.drive_id);const label=({narration:"Озвучка этой версии",music:"Музыка этой версии",script:"Сценарий",subtitles:"Субтитры",observed_map:"Монтажная карта JSON"})[key];const b=el("button",label||ref.filename);b.type="button";b.addEventListener("click",()=>selectAsset({file:{ref,role:folderRole}}));panel.append(b);}
    }
    const archive=el("details");archive.className="recovery-group";archive.append(el("summary","Архив файлов (не привязаны к выбранной версии)"));
    for(const folderRole of folderRoles){
      const entry=p.p.folders.find(f=>f.name===folderRole);if(!entry)continue;
      const link=recoveryLink("Папка "+({"01_Research":"исследований","06_Project":"проекта","02_Voice":"озвучки","05_Music":"музыки","03_Footage":"видео","04_Graphics":"графики"}[folderRole]||folderRole)+" в Drive ↗",driveLink(entry.file));archive.append(link);
      if(role==="01_Research"||role==="montage")continue;
      const list=el("div");const more=el("button","Показать файлы · "+folderRole);more.type="button";
      more.addEventListener("click",async()=>{
        if(!current()||more.disabled)return;more.disabled=true;
        try{
          const path=await s.drive.pathWithin(entry.file.id,s.root,controller.signal);
          if(!current())return;if(path[0]?.id!==s.root||path.at(-1)?.id!==entry.file.id||path.at(-1)?.name!==folderRole||path.at(-2)?.id!==p.p.project.id)throw Error("Раздел перемещён.");
          const result=await s.drive.list(entry.file.id,controller.signal,p.p.project.id);if(!current())return;
          list.replaceChildren();let n=0;
          for(const f of selectItems(result.files,"","all","name")){
            if(ids.has(f.id)||category(f)==="folder")continue;
            if(role==="script"&&!/\.(txt|md|srt|vtt)$/i.test(f.name))continue;
            if(role==="audio"&&category(f)!=="audio"||role==="04_Graphics"&&category(f)!=="img"||role==="03_Footage"&&category(f)!=="video")continue;
            n++;const b=el("button",f.name);b.type="button";
            b.addEventListener("click",async()=>{if(!current())return;const epoch=++assetEpoch,preview=previewEpoch;try{await verifyPath(f,folderRole);if(current()&&epoch===assetEpoch&&preview===previewEpoch)await show(f);}catch(e){if(epoch===assetEpoch)failed(e);}});list.append(b);
          }
          if(!n)list.append(el("p","Других файлов этого типа не найдено."));if(result.incomplete)list.append(el("p","Drive вернул неполный список."));
        }catch(e){if(current()){more.disabled=false;failed(e);}}
      });archive.append(more,list);
    }
    panel.append(archive);
  }catch(e){failed(e);}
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
async function show(f,play=false,research=null,launchTarget=null){
  if(!session)return;const s=session;closePreview();previewMode=activeProject?(play?"master":"material"):null;const epoch=previewEpoch;
  const controller=new AbortController();previewAbort=controller;
  const current=()=>session===s&&epoch===previewEpoch&&!controller.signal.aborted;
  if(activeProject){$("projectPlayer").append($("preview"));$("projectPlaceholder").hidden=true;}else $("previewHome").append($("preview"));
  $("preview").hidden=false;$("previewName").textContent=activeProject&&play?[$("projectTitle").textContent,selectedVariant?.version].filter(Boolean).join(" · "):f.name||"Файл";$("previewInfo").textContent=describe(f);$("preview").scrollIntoView({block:"nearest"});
  try{
    if(research){
      previewMode="research";$("library").hidden=true;
      $("closePreview").textContent="← В галерею";
      $("closePreview").focus({preventScroll:true});
      $("previewName").textContent=research.title;
      $("player").append(el("p","Открываем атлас…"));
      f=await linkedAtlas(s.drive,{file:research.file,root:s.root},controller.signal);
      if(!current())return;
      if(f.name!==research.name)throw Error("Файл атласа изменился.");
      $("previewInfo").textContent=describe(f);
    }else if(f.expectedSha256||(kind(f)==="atlas"&&!s.direct)){
      // A folder may have moved after the manifest was inspected. Verify the complete
      // current path before exposing a link or retrieving any selected indexed media.
      $("player").append(el("p","Проверка ссылки…"));
      const path=await s.drive.pathWithin(f.id,s.root,controller.signal);if(!current())return;
      const actual=path.at(-1);
      if(path[0]?.id!==s.root||actual?.id!==f.id||actual.name!==f.name||actual.mimeType!==f.mimeType||Number(actual.size)!==Number(f.size)||actual.parents?.length!==1||actual.parents[0]!==f.parents?.[0]||(f.expectedSha256&&actual.sha256Checksum&&actual.sha256Checksum!==f.expectedSha256))throw Error("Файл перемещён или изменился.");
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
    const chunks=await s.drive.media(f,controller.signal,kind(f)==="atlas"?ATLAS_LIMIT:undefined);if(!current())return;
    if(kind(f)==="atlas"){
      const key=(research||s.direct)?await researchKey(f.id):null;
      if(!current())return;
      const html=readStandalone(chunks);
      const bookmark={file:f.id,root:s.root};
      if(html===null){
        atlasCleanup=mountAtlas($("player"),decodeAtlas(chunks),bookmark);
      }else{
        const version=releaseVersion(html);
        const verify=version&&await s.drive.standaloneRelease(f,s.root,version,chunks,controller.signal);
        if(!current())return;
        if(!verify||window!==window.top){
          $("player").replaceChildren(el("p","Запуск заблокирован. Нужна личная сборка с совпадающей архивной версией в закрытой папке владельца."));
          return;
        }
        const approved=s.direct&&launchTarget?.file===f.id&&launchTarget.root===s.root;
        atlasCleanup=mountStandalone($("player"),html,bookmark,verify,error,approved);
      }
      if(key)setReturnKey(key);
      $("preview").scrollIntoView({block:"start"});return;
    }
    blobURL=URL.createObjectURL(new Blob(chunks,{type:f.mimeType}));const type=kind(f),m=el(type);m.src=blobURL;
    if(type==="img")m.alt=f.name||"Изображение";else{m.controls=true;m.preload="metadata";if(type==="video")m.playsInline=true;}
    m.addEventListener("error",()=>{if(current())$("previewInfo").textContent="Браузер не может воспроизвести файл. Откройте его в Drive.";});
    $("player").replaceChildren(m);$("preview").scrollIntoView({block:"nearest"});
    if(play&&type==="video"){try{await m.play();}catch{}}
  }catch(e){if(!current())return;if(e.status===401){error(e);return;}$("player").replaceChildren(el("p",kind(f)==="atlas"?"Атлас повреждён или недоступен.":"Не удалось открыть файл: "+(e.message||"ошибка чтения")));}
}
function renderProduction(){
  const target=$("productionRows");target.replaceChildren();if(!productionResult)return;
  const query=$("productionSearch").value.trim().toLocaleLowerCase(),filter=$("productionFilter").value;
  const rows=productionResult.rows.filter(r=>r.title.toLocaleLowerCase().includes(query)&&
    (filter==="new"?r.newer.length>0:filter==="unregistered"?!r.registered:filter==="no-export"?!r.exports.length&&!r.exportIncomplete&&!r.notObserved:true));
  const link=(label,f)=>{const a=el("a",label);a.href=driveLink(f);a.target="_blank";a.rel="noopener noreferrer";return a;};
  for(const r of rows){
    const tr=el("tr"),name=el("td");
    name.append(r.file?link(r.title,r.file):el("strong",r.title),el("small",r.registered?"В каталоге":"Не внесён в каталог"));
    const stage=el("td",productionStage(r));if(r.declaredStatus)stage.append(el("small","project.json: "+r.declaredStatus+" (заявлено)"));
    const current=el("td",r.current.length?r.current.map(v=>v.language.toUpperCase()+" "+v.version+(v.found?"":" (файл не подтверждён)")).join(" · "):"Нет записи");
    const exports=el("td");
    for(const f of r.exports.slice(0,3)){
      const block=el("div");block.append(link(productionHint(f),f),el("small",f.name));
      if(r.newer.some(n=>n.id===f.id))block.append(el("small",r.registered?"Новее записи каталога":"Не внесён в каталог"));
      exports.append(block);
    }
    if(!r.exports.length)exports.textContent="—";
    else if(r.exports.length>3)exports.append(el("small","Ещё файлов: "+(r.exports.length-3)));
    const counts=el("td");for(const [role,label] of [["Research","Исследования"],["Voice","Голос"],["Footage","Видео"],["Graphics","Графика"],["Music","Музыка"],["Project","Монтаж / сценарий"]])counts.append(el("small",label+": "+(r.materials[role]??"—")));
    tr.append(name,stage,current,exports,counts,el("td","Не проверены"));target.append(tr);
  }
  if(!rows.length){const tr=el("tr"),td=el("td","Нет записей по этому фильтру.");td.setAttribute("colspan","6");tr.append(td);target.append(tr);}
  $("productionNotice").textContent=rows.length+" из "+productionResult.rows.length+" записей. "+(productionResult.truncated||productionResult.issues.length?"Сверка неполная: "+productionResult.issues.length+" предупреждений"+(productionResult.truncated?", достигнут лимит":"")+". ":"")+"Язык и версия файлов — подсказки из имён; количество материалов не означает завершённую стадию.";
}
async function loadProduction(){
  if(!session||!catalogRoot||!catalogReady||productionAbort)return;
  const s=session,root=catalogRoot,controller=new AbortController();productionAbort=controller;
  const current=()=>session===s&&catalogRoot===root&&productionAbort===controller&&!controller.signal.aborted;
  $("productionRefresh").disabled=true;$("productionNotice").textContent="Сверяем папки и метаданные…";$("productionRows").replaceChildren();productionResult=null;
  try{
    const result=await scanProduction(s.drive,root,catalogRows,controller.signal,{catalogCandidates,readCatalogPage});
    if(!current())return;productionResult=result;renderProduction();
  }catch(e){if(!current())return;if(e.status===401){error(e);return;}$("productionNotice").textContent="Не удалось сверить архив.";}
  finally{if(current()){productionAbort=null;$("productionRefresh").disabled=false;}}
}
$("productionRefresh").addEventListener("click",loadProduction);
$("productionSearch").addEventListener("input",renderProduction);
$("productionFilter").addEventListener("change",renderProduction);
$("catalogSearch").addEventListener("input",renderCatalog);
$("catalogRefresh").addEventListener("click",()=>{if(catalogRoot)return openLibrary(catalogRoot);});
$("backCatalog").addEventListener("click",backToCatalog);
$("playPreferred").addEventListener("click",()=>{if(activeProject&&selectedVideo)return show(selectedVideo,true);});
$("languageSelect").addEventListener("change",()=>{const v=activeProject?.p.current.find(v=>v.language===$("languageSelect").value);$("historyView").open=false;if(v)return selectVariant(v);});
$("returnCurrent").addEventListener("click",()=>{const v=activeProject?.p.current.find(v=>v.language===$("languageSelect").value);if(v)return selectVariant(v);});
$("filesView").addEventListener("toggle",()=>{if($("filesView").open&&!archiveLoaded&&!archiveBusy&&catalogRoot)return navigate(trail.length&&trail[0].id===catalogRoot.id?[...trail]:[catalogRoot]);if(!$("filesView").open&&!$("catalogView").hidden&&!activeProject&&previewMode!=="research"){closePreview();clearCovers();}});
$("search").addEventListener("input",render);
$("filter").addEventListener("change",render);
$("sort").addEventListener("change",render);
$("up").addEventListener("click",()=>{if(trail.length>1)navigate(trail.slice(0,-1));});
$("thumbnails").addEventListener("click",loadCovers);
$("refresh").addEventListener("click",()=>{if(trail.length)navigate([...trail]);});
$("closePreview").addEventListener("click",()=>session?.direct?reset():closePreview());
$("openKnown").addEventListener("click",async()=>{
  if(!session)return;const s=session,lookup=++lookupEpoch,nav=navEpoch,preview=previewEpoch;
  const current=()=>session===s&&lookup===lookupEpoch&&nav===navEpoch&&preview===previewEpoch;
  try{const input=$("known").value.trim();driveId(input);const path=await s.drive.pathWithin(input,s.root);if(!current())return;
    const f=path.at(-1);if(f.mimeType===folder)await navigate(path);else await show(f);}
  catch(e){if(current())error(e);}
});
if(startup)startup.hidden=true;
$("setup").hidden=false;
