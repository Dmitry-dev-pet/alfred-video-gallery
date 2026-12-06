import {driveId,kind,previewable,driveLink,client} from "./drive.mjs";
import {OAUTH_CLIENT_ID} from "./config.mjs";
import {category,selectItems,thumbnailBatch,thumbnailLimit} from "./gallery-ui.mjs";
import {projectFolders,inspectProject} from "./project-ui.mjs";
let projectAbort=null;
const $=id=>document.getElementById(id);
const folder="application/vnd.google-apps.folder",scope="https://www.googleapis.com/auth/drive.readonly";
let session=null,authEpoch=0,navEpoch=0,previewEpoch=0,lookupEpoch=0,timer=null,previewAbort=null,blobURL=null,trail=[],items=[];
let coverEpoch=0,coverAbort=null;const covers=new Map(),failedCovers=new Set();
$("devConfig").hidden=!!OAUTH_CLIENT_ID;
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
}
function reset(message="",discardDraft=false){
  if(discardDraft)rootDraft="";
  authEpoch++;navEpoch++;clearTimeout(timer);timer=null;session?.controller.abort();session=null;closePreview();clearCovers();clearProject();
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
function clearProject(){
  projectAbort?.abort();projectAbort=null;$("projectView").hidden=true;
  for(const id of ["projectTitle","projectMeta","projectNotes","projectMessage"])$(id).textContent="";
  $("projectExports").replaceChildren();$("projectFolders").replaceChildren();
}
async function renderProject(s,path,files,epoch){
  if(!projectFolders(files))return;
  const controller=new AbortController();projectAbort=controller;
  const current=()=>session===s&&navEpoch===epoch&&projectAbort===controller;
  $("projectView").hidden=false;$("projectTitle").textContent=path.at(-1)?.name||"Video project";
  $("projectMessage").textContent="Reading project materials…";
  try{
    const p=await inspectProject(s.drive,path.at(-1),files,controller.signal);if(!current()||!p)return;
    const m=p.manifest;
    if(m?.title)$("projectTitle").textContent=m.title;
    $("projectMeta").textContent=[m?.version?"Declared version: "+m.version:"",m?.status?"Declared stage: "+m.status:"",m?.language,m?.duration?m.duration+" s":""].filter(Boolean).join(" · ")||"No verified editorial state";
    $("projectNotes").textContent=m?.notes||"";
    if(p.preferred){
      const b=el("button");b.type="button";b.append(el("small",p.selection),el("strong",p.preferred.name||"Video"),el("small",describe(p.preferred)));b.addEventListener("click",()=>show(p.preferred));$("projectExports").append(b);
      for(const f of p.exports.filter(f=>f.id!==p.preferred.id).slice(0,20)){const v=el("button",f.name||"Video");v.type="button";v.addEventListener("click",()=>show(f));$("projectExports").append(v);}
    }else $("projectExports").append(el("p","No video exports returned. Open the Exports folder or a known file link."));
    for(const {role,file} of p.folders){const b=el("button",role+" →");b.type="button";b.addEventListener("click",()=>navigate([...path,file]));$("projectFolders").append(b);}
    if(p.manifestFile){const b=el("button","View project.json");b.type="button";b.addEventListener("click",()=>show(p.manifestFile));$("projectFolders").append(b);}
    $("projectMessage").textContent=p.issues.join(" · ");
  }catch(e){if(!current())return;if(e.status===401){error(e);return;}$("projectMessage").textContent="Project information unavailable. Browse folders below.";}
}
async function navigate(path){
  if(!session)return;const s=session,epoch=++navEpoch;
  closePreview();clearCovers();clearProject();items=[];trail=path;breadcrumbs();$("search").value="";$("filter").value="all";$("itemCount").textContent="";$("items").replaceChildren();status("Reading folder…");
  try{if(path.at(-1).capabilities?.canListChildren===false)throw Error("Google did not grant access to the folder contents.");
    const data=await s.drive.list(path.at(-1).id);if(session!==s||epoch!==navEpoch)return;items=data.files;render();const saved=savePreference(s.root,path.at(-1).id);status((data.incomplete?"Drive reports an incomplete listing. Open missing items by ID.":items.length+" items · read-only")+(saved?"":" · Could not remember this folder on this device."));void renderProject(s,path,items,epoch);}
  catch(e){if(session===s&&epoch===navEpoch)error(e);}
}
async function show(f){
  if(!session)return;const s=session;closePreview();const epoch=previewEpoch;
  $("preview").hidden=false;$("previewName").textContent=f.name||"File";$("previewInfo").textContent=describe(f);$("openDrive").href=driveLink(f);$("preview").scrollIntoView({block:"nearest"});
  if(!previewable(f)){$("player").append(el("p","Preview unavailable for this size or format. Open in Google Drive."));return;}
  const controller=new AbortController();previewAbort=controller;$("player").append(el("p","Loading preview…"));
  try{const chunks=await s.drive.media(f,controller.signal);if(session!==s||epoch!==previewEpoch)return;
    blobURL=URL.createObjectURL(new Blob(chunks,{type:f.mimeType}));const type=kind(f),m=el(type);m.src=blobURL;
    if(type==="img")m.alt=f.name||"Image";else{m.controls=true;m.preload="metadata";if(type==="video")m.playsInline=true;}
    m.addEventListener("error",()=>{if(session===s&&epoch===previewEpoch)$("previewInfo").textContent="Browser cannot play this file. Open it in Drive.";});
    $("player").replaceChildren(m);$("preview").scrollIntoView({block:"nearest"});}
  catch(e){if(session!==s||epoch!==previewEpoch)return;if(e.status===401){error(e);return;}$("player").replaceChildren(el("p","Preview failed. Open the file in Google Drive."));}
}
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
