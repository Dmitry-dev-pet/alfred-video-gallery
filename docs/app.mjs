import {driveId,kind,previewable,textPreviewable,driveLink,client} from "./drive.mjs";
import {OAUTH_CLIENT_ID} from "./config.mjs";
import {category,selectItems,thumbnailBatch,thumbnailLimit} from "./gallery-ui.mjs";
import {projectFolders,posterLimit} from "./project-ui.mjs";
import {catalogCandidates,readCatalogPage,readProject,catalogTitle,displayTitle,filterCatalog,standaloneProject,catalogMaxCandidates,exportLanguage,exportVersion,exportOptions,projectLanguages,declaredVariant,versionOf} from "./catalog-ui.mjs";
let projectAbort=null,materialAbort=null,catalogAbort=null,catalogBusy=false,catalogRows=[],catalogQueue=[],catalogOffset=0,catalogRoot=null,activeProject=null,selectedVideo=null,catalogTruncated=false;
const catalogWarnings=new Set();
const catalogCovers=new Map();
const $=id=>document.getElementById(id);
const folder="application/vnd.google-apps.folder",scope="https://www.googleapis.com/auth/drive.readonly";
let session=null,authEpoch=0,navEpoch=0,previewEpoch=0,lookupEpoch=0,timer=null,previewAbort=null,blobURL=null,trail=[],items=[];
let coverEpoch=0,coverAbort=null;const covers=new Map(),failedCovers=new Set();
$("devConfig").hidden=!!OAUTH_CLIENT_ID;
$("catalogView").hidden=true;$("projectView").hidden=true;$("filesView").open=false;$("catalogFilter").value="all";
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
$("rememberFolder").checked=!!remembered;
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
  $("login").textContent=canResume()?"Continue with Google":"Connect Google Drive";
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
  trail=[];items=[];$("itemCount").textContent="";$("folderTitle").textContent="";$("filter").value="all";$("sort").value="name";$("items").replaceChildren();$("crumbs").replaceChildren();$("search").value="";$("known").value="";$("client").value="";$("root").value=rootDraft||remembered?.root||"";
  $("library").hidden=true;$("logout").hidden=true;$("setup").hidden=false;$("login").disabled=false;$("switchAccount").disabled=false;updateSetup();status(message);
}
function startLogin(forceAccount=false){
  let root,rootInput,id;
  try{rootInput=$("root").value.trim();root=driveId(rootInput);id=(OAUTH_CLIENT_ID||$("client").value).trim();
    if(!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id))throw Error("A configured Google OAuth web Client ID is required.");
    if(!window.google?.accounts?.oauth2)throw Error("Google sign-in is still loading.");}
  catch(e){status(e.message);return;}
  const resume=!forceAccount&&canResume();
  const restore=remembered?.root===root?remembered.last:null;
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
        let path=[f];
        if(restore&&restore!==root){
          try{
            const candidate=await drive.pathWithin(restore,root);
            if(candidate[0]?.id===root&&candidate.at(-1)?.mimeType===folder)path=candidate;
          }catch(e){if(e.status===401)throw e;}
        }
        if(epoch!==authEpoch)return;
        $("setup").hidden=true;$("library").hidden=false;$("client").value="";$("root").value="";
        await navigate(path);}
      catch(e){if(epoch===authEpoch)reset("Cannot open selected folder: "+e.message);}
    }});
    oauth.requestAccessToken({prompt:resume?"":"select_account"});}
  catch{failed();}
}
$("login").addEventListener("click",()=>startLogin());
$("switchAccount").addEventListener("click",()=>startLogin(true));
$("logout").addEventListener("click",()=>{
  forgetPreference();$("rememberFolder").checked=false;
  reset("Signed out. Saved folder cleared. Revoke app access in your Google account settings if desired.",true);
});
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
  catalogAbort?.abort();catalogAbort=null;catalogBusy=false;catalogRows=[];catalogQueue=[];catalogOffset=0;catalogRoot=null;catalogTruncated=false;catalogWarnings.clear();
  for(const url of catalogCovers.values())URL.revokeObjectURL(url);catalogCovers.clear();
  $("catalogView").hidden=true;$("catalogCards").replaceChildren();$("catalogNotice").textContent="";$("catalogCount").textContent="";$("catalogMore").hidden=true;
}
function renderCatalog(){
  const rows=filterCatalog(catalogRows,$("catalogSearch").value,$("catalogFilter").value);
  const old=Array.from($("catalogCards").children).find(b=>b===document.activeElement)?.dataset?.fileId;
  $("catalogCards").replaceChildren();$("catalogCount").textContent=rows.length+" shown · "+catalogRows.length+" found";
  for(const row of rows){
    const p=row.project,m=p.manifest,title=catalogTitle(row),b=el("button");b.type="button";b.className="poster-card";b.dataset.fileId=row.file.id;
    const art=el("span");art.className="poster-art";
    if(catalogCovers.has(row.file.id)){const image=el("img");image.src=catalogCovers.get(row.file.id);image.alt="";art.append(image);}
    else{const fallback=el("span","No cover");fallback.className="poster-fallback";art.append(fallback);}
    if(p.preferred){const play=el("span","▶");play.className="poster-play";play.setAttribute("aria-hidden","true");art.append(play);}
    const langs=projectLanguages(p).filter(x=>x!=="und").map(x=>x.toUpperCase()).join(" / ");
    const variants=(p.declaredExports||[]).map(v=>[v.language.toUpperCase(),v.version].filter(Boolean).join(" ")).join(" / ");
    const meta=el("span",[variants||langs||m?.language,variants?"":m?.version||exportVersion(p.preferred||{}),m?.duration?m.duration+" s":"",m?.status,p.preferred?null:"No export listed"].filter(Boolean).join(" · ")||(p.exports.length+" video"+(p.exports.length===1?"":"s")));meta.className="poster-meta";
    b.append(art,el("strong",title),meta);if(m?.description){const d=el("span",m.description);d.className="poster-desc";b.append(d);}
    b.addEventListener("click",()=>openCatalogRow(row));$("catalogCards").append(b);
    if(old&&old===row.file.id)b.focus({preventScroll:true});
  }
  if(!rows.length&&!catalogBusy){const p=el("p",catalogRows.length?"No matching videos.":(catalogOffset<catalogQueue.length?"More folders are available to scan.":"No video projects found. Original files are available below."));p.className="empty";$("catalogCards").append(p);}
  $("catalogMore").hidden=catalogOffset>=catalogQueue.length;$("catalogMore").disabled=catalogBusy;
}
async function loadCatalog(){
  if(!session||!catalogRoot||catalogBusy)return;
  const s=session,root=catalogRoot,controller=new AbortController();catalogAbort=controller;catalogBusy=true;
  const current=()=>session===s&&catalogRoot===root&&catalogAbort===controller&&!controller.signal.aborted;
  $("catalogNotice").textContent=["Reading video projects…",...catalogWarnings].join(" · ");renderCatalog();
  try{
    const found=[];let passes=0;
    do{
      const page=await readCatalogPage(s.drive,root,catalogQueue,catalogOffset,controller.signal);if(!current())return;
      const seen=new Set(catalogQueue.map(f=>f.id));
      for(const f of page.discovered){if(seen.has(f.id))continue;if(catalogQueue.length>=catalogMaxCandidates){catalogTruncated=true;break;}seen.add(f.id);catalogQueue.push(f);}
      found.push(...page.rows);for(const issue of page.issues)catalogWarnings.add(issue);catalogOffset=page.next;
    }while(!found.length&&catalogOffset<catalogQueue.length&&++passes<3);
    const known=new Set(catalogRows.map(r=>r.file.id));for(const row of found)if(!known.has(row.file.id)){known.add(row.file.id);catalogRows.push(row);}
    renderCatalog();
    // Only small, explicitly named poster images; never retrieve video bytes to populate the catalog.
    for(const row of found){
      if(!current())return;if(catalogCovers.size>=24)break;
      const f=row.project.poster;if(!f)continue;
      try{const chunks=await s.drive.media(f,controller.signal,posterLimit);if(!current())return;
        const blob=await coverBlob(chunks,f,controller.signal);if(!current())return;catalogCovers.set(row.file.id,URL.createObjectURL(blob));}
      catch(e){if(!current())return;if(e.status===401){error(e);return;}}
    }
    if(current())$("catalogNotice").textContent=[catalogOffset<catalogQueue.length?(catalogQueue.length-catalogOffset)+" more folders/files to check":"",catalogTruncated?"Catalog scan limit reached; choose a smaller archive.":"",...catalogWarnings].filter(Boolean).join(" · ");
  }catch(e){if(current())error(e);}
  finally{if(current()){catalogBusy=false;renderCatalog();}}
}
function startCatalog(root,files){
  catalogRoot=root;const candidates=catalogCandidates(root,files);catalogTruncated=candidates.length>catalogMaxCandidates;catalogQueue=candidates.slice(0,catalogMaxCandidates);$("catalogSearch").value="";$("catalogFilter").value="all";$("catalogView").hidden=false;
  void loadCatalog();
}
async function openCatalogRow(row){
  if(!session||!catalogRoot)return;
  const s=session,root=catalogRoot,epoch=navEpoch,lookup=++lookupEpoch;
  const current=()=>session===s&&catalogRoot===root&&navEpoch===epoch&&lookupEpoch===lookup;
  try{
    const path=await s.drive.pathWithin(row.file.id,s.root);if(!current())return;
    if(path[0]?.id!==s.root||path.at(-1)?.id!==row.file.id)throw Error("Project is no longer in the archive.");
    if(row.standalone)openStandalone(path.at(-1));else await navigate(path);
  }catch(e){if(current())error(e);}
}
function clearProject(){
  projectAbort?.abort();materialAbort?.abort();projectAbort=null;materialAbort=null;activeProject=null;selectedVideo=null;
  $("projectView").hidden=true;$("materialsSection").hidden=true;$("notesSection").hidden=true;$("playPreferred").hidden=true;
  $("previewHome").append($("preview"));
  for(const id of ["projectTitle","projectMeta","projectDescription","projectNotes","projectMessage","selectedExport"])$(id).textContent="";
  $("projectDrive").removeAttribute("href");$("projectExports").replaceChildren();$("projectFolders").replaceChildren();$("materialFiles").replaceChildren();$("languageSelect").replaceChildren();$("versionSelect").replaceChildren();$("versionSection").hidden=false;
}
function languageLabel(code){return code==="und"?"Unspecified":code.toUpperCase();}
function setVideoSelection(file,preservePreview=false){
  if(!preservePreview)closePreview();selectedVideo=file||null;$("versionSelect").value=file?.id||"";
  $("selectedExport").textContent=file?displayTitle(file):"No video export is listed.";
  const p=activeProject?.p,m=p?.manifest,v=p?declaredVariant(p,file):null;
  if(p){
    const sameLegacy=file&&p.selection==="Declared export"&&p.preferred?.id===file.id;
    $("projectMeta").textContent=[v?.version?"Version "+v.version:sameLegacy&&m?.version?"Version "+m.version:"",v?.language?.toUpperCase()|| (sameLegacy?m?.language:""),v?.duration?v.duration+" s":sameLegacy&&m?.duration?m.duration+" s":"",v?.status?"Declared: "+v.status:m?.status?"Project: "+m.status:"",p.exports.length?p.exports.length+" video"+(p.exports.length===1?"":"s"):"No export listed",!m?"Editorial status not recorded":null].filter(Boolean).join(" · ");
  }
  $("playPreferred").hidden=!file;
}
function updateVersionOptions(preferred=null,preservePreview=false){
  const p=activeProject?.p;if(!p)return;
  const files=exportOptions(p,$("languageSelect").value||"all");$("versionSelect").replaceChildren();
  for(const f of files){const v=versionOf(p,f),d=declaredVariant(p,f),o=el("option",(d?"Current · ":"")+(v?v+" · ":"")+displayTitle(f));o.value=f.id;$("versionSelect").append(o);}
  $("versionSelect").disabled=!files.length;
  setVideoSelection(files.find(f=>f.id===preferred?.id)||files[0]||null,preservePreview);
}
function openVideoTab(button){
  materialAbort?.abort();materialAbort=null;$("materialFiles").replaceChildren();$("versionSection").hidden=false;
  for(const b of Array.from($("projectFolders").children))b.setAttribute("aria-pressed",String(b===button));
  setVideoSelection(selectedVideo||activeProject?.p.preferred||null);
}
function presentProject(root,p){
  activeProject={root,p};$("catalogView").hidden=true;$("projectView").hidden=false;$("backCatalog").hidden=trail.length===1&&root.id===trail[0]?.id;
  $("projectPlayer").append($("preview"));$("projectPlaceholder").hidden=!$("preview").hidden;$("projectTitle").textContent=p.manifest?.title||displayTitle(root);
  const m=p.manifest;
  $("projectMeta").textContent=[m?.version?"Version "+m.version:"",m?.language,m?.duration?m.duration+" s":"",m?.status?"Declared: "+m.status:"",p.exports.length?p.exports.length+" video"+(p.exports.length===1?"":"s"):"No export listed"].filter(Boolean).join(" · ");
  $("projectDescription").textContent=m?.description||"";$("projectNotes").textContent=m?.notes||"";$("notesSection").hidden=!m?.notes;
  $("projectDrive").href=driveLink(root);
  $("languageSelect").replaceChildren();const all=el("option","All languages");all.value="all";$("languageSelect").append(all);
  for(const lang of projectLanguages(p)){const o=el("option",languageLabel(lang));o.value=lang;$("languageSelect").append(o);}
  $("languageSelect").value="all";$("languageSelect").disabled=!p.exports.length;
  updateVersionOptions(p.preferred,true);
  const materials=p.folders.filter(x=>x.role!=="Exports");$("materialsSection").hidden=false;
  const videoTab=el("button","Video");videoTab.type="button";videoTab.setAttribute("aria-pressed","true");videoTab.addEventListener("click",()=>openVideoTab(videoTab));$("projectFolders").append(videoTab);
  const labels={Research:"Research",Voice:"Voice",Footage:"Footage",Graphics:"Graphics",Music:"Music",Project:"Scripts & subtitles"};
  for(const {role,file} of materials){const b=el("button",labels[role]||role);b.type="button";b.setAttribute("aria-pressed","false");b.addEventListener("click",()=>openMaterials(root,file,b));$("projectFolders").append(b);}
  $("projectMessage").textContent=p.issues.filter(x=>x!=="project.json not listed").join(" · ");

}
async function renderProject(s,path,files,epoch){
  const controller=new AbortController();projectAbort=controller;
  const current=()=>session===s&&navEpoch===epoch&&projectAbort===controller&&!controller.signal.aborted;
  $("projectView").hidden=false;$("projectTitle").textContent=displayTitle(path.at(-1));$("projectMessage").textContent="Reading video details…";
  try{const p=await readProject(s.drive,path.at(-1),files,controller.signal);if(!current()||!p)return;presentProject(path.at(-1),p);}
  catch(e){if(current()){if(e.status===401)error(e);else $("projectMessage").textContent="Project information unavailable. Original files are below.";}}
}
function openStandalone(file){
  if(!session)return;navEpoch++;closePreview();clearCovers();clearProject();clearCatalog();$("filesView").open=false;presentProject(file,standaloneProject(file));
}
async function openMaterials(root,folderFile,button){
  if(!session||!activeProject)return;closePreview();$("versionSection").hidden=true;$("selectedExport").textContent="Select a material to view";$("playPreferred").hidden=true;materialAbort?.abort();const controller=new AbortController();materialAbort=controller;const s=session,p=activeProject;
  const current=()=>session===s&&activeProject===p&&materialAbort===controller&&!controller.signal.aborted;
  for(const b of Array.from($("projectFolders").children))b.setAttribute("aria-pressed",String(b===button));
  $("materialFiles").replaceChildren(el("p","Loading materials…"));
  try{
    const data=await s.drive.list(folderFile.id,controller.signal,root.id);if(!current())return;$("materialFiles").replaceChildren();
    for(const f of selectItems(data.files,"","all","name")){
      if(category(f)==="folder"){const a=el("a",f.name||"Folder");a.href=driveLink(f);a.target="_blank";a.rel="noopener noreferrer";$("materialFiles").append(a);}
      else{const b=el("button");b.type="button";b.append(el("strong",f.name||"File"),el("small",describe(f)));b.addEventListener("click",()=>{if(current())void show(f);});$("materialFiles").append(b);}
    }
    if(!data.files.length)$("materialFiles").append(el("p","No files listed."));
    if(data.incomplete)$("materialFiles").append(el("p","Drive reports an incomplete listing."));
  }catch(e){if(current()){if(e.status===401)error(e);else $("materialFiles").replaceChildren(el("p","Cannot read this category. Open original files in Drive."));}}
}
async function navigate(path){
  if(!session)return;const s=session,epoch=++navEpoch;
  closePreview();clearCovers();clearProject();clearCatalog();$("filesView").open=false;items=[];trail=path;breadcrumbs();$("search").value="";$("filter").value="all";$("itemCount").textContent="";$("items").replaceChildren();status("Reading folder…");
  try{if(path.at(-1).capabilities?.canListChildren===false)throw Error("Google did not grant access to the folder contents.");
    const data=await s.drive.list(path.at(-1).id,s.controller.signal,path.length>1?path.at(-2).id:null);if(session!==s||epoch!==navEpoch)return;items=data.files;render();const saved=savePreference(s.root,path.at(-1).id);status((data.incomplete?"Drive reports an incomplete listing. Open missing items by ID.":items.length+" items · read-only")+(saved?"":" · Could not remember this folder on this device."));if(projectFolders(items)||(path.length>1&&items.some(f=>category(f)==="video")))void renderProject(s,path,items,epoch);else if(path.length===1)startCatalog(path[0],items);else $("filesView").open=true;}
  catch(e){if(session===s&&epoch===navEpoch)error(e);}
}
async function show(f){
  if(!session)return;const s=session;closePreview();const epoch=previewEpoch;
  if(activeProject){$("projectPlayer").append($("preview"));$("projectPlaceholder").hidden=true;}else $("previewHome").append($("preview"));
  $("preview").hidden=false;$("previewName").textContent=f.name||"File";$("previewInfo").textContent=describe(f);$("openDrive").href=driveLink(f);$("preview").scrollIntoView({block:"nearest"});
  const readableText=textPreviewable(f);
  if(!previewable(f)&&!readableText){$("player").append(el("p","Preview unavailable for this size or format. Open in Google Drive."));return;}
  const controller=new AbortController();previewAbort=controller;$("player").append(el("p","Loading preview…"));
  try{if(readableText){const value=await s.drive.text(f,controller.signal);if(session!==s||epoch!==previewEpoch)return;$("player").replaceChildren(el("pre",value));return;}
    const chunks=await s.drive.media(f,controller.signal);if(session!==s||epoch!==previewEpoch)return;
    blobURL=URL.createObjectURL(new Blob(chunks,{type:f.mimeType}));const type=kind(f),m=el(type);m.src=blobURL;
    if(type==="img")m.alt=f.name||"Image";else{m.controls=true;m.preload="metadata";if(type==="video")m.playsInline=true;}
    m.addEventListener("error",()=>{if(session===s&&epoch===previewEpoch)$("previewInfo").textContent="Browser cannot play this file. Open it in Drive.";});
    $("player").replaceChildren(m);$("preview").scrollIntoView({block:"nearest"});}
  catch(e){if(session!==s||epoch!==previewEpoch)return;if(e.status===401){error(e);return;}$("player").replaceChildren(el("p","Preview failed. Open the file in Google Drive."));}
}
$("catalogSearch").addEventListener("input",renderCatalog);
$("catalogFilter").addEventListener("change",renderCatalog);
$("catalogRefresh").addEventListener("click",()=>{if(trail.length)navigate([trail[0]]);});
$("catalogMore").addEventListener("click",loadCatalog);
$("backCatalog").addEventListener("click",()=>{if(trail.length)navigate([trail[0]]);});
$("playPreferred").addEventListener("click",()=>{if(activeProject&&selectedVideo)void show(selectedVideo);});
$("languageSelect").addEventListener("change",()=>updateVersionOptions());
$("versionSelect").addEventListener("change",()=>{const p=activeProject?.p;if(p)setVideoSelection(exportOptions(p,$("languageSelect").value).find(f=>f.id===$("versionSelect").value));});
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
