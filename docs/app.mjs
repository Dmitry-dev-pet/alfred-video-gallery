import {driveId,kind,previewable,driveLink,client} from "./drive.mjs";
import {OAUTH_CLIENT_ID} from "./config.mjs";
const $=id=>document.getElementById(id);
const folder="application/vnd.google-apps.folder",scope="https://www.googleapis.com/auth/drive.readonly";
let session=null,authEpoch=0,navEpoch=0,previewEpoch=0,lookupEpoch=0,timer=null,previewAbort=null,blobURL=null,trail=[],items=[];
$("devConfig").hidden=!!OAUTH_CLIENT_ID;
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
  authEpoch++;navEpoch++;clearTimeout(timer);timer=null;session?.controller.abort();session=null;closePreview();
  trail=[];items=[];$("items").replaceChildren();$("crumbs").replaceChildren();$("search").value="";$("known").value="";$("client").value="";$("root").value=rootDraft||remembered?.root||"";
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
function describe(f){return (f.mimeType===folder?"Folder":({video:"Video",audio:"Audio",img:"Image"}[kind(f)]||"File"))+(f.size?" · "+(Number(f.size)/1048576).toFixed(1)+" MB":"")+(f.modifiedTime?" · "+new Date(f.modifiedTime).toLocaleDateString():"");}
function render(){
  const q=$("search").value.toLocaleLowerCase().trim();$("items").replaceChildren();
  for(const f of items.filter(x=>String(x.name).toLocaleLowerCase().includes(q))){
    const b=el("button");b.type="button";b.className="tile"+(f.mimeType===folder?" folder":"");
    const symbol=el("span",f.mimeType===folder?"▰":({video:"▶",audio:"♫",img:"▧"}[kind(f)]||"□"));symbol.className="symbol";symbol.setAttribute("aria-hidden","true");b.append(symbol,el("strong",f.name||"Untitled"),el("span",describe(f)));
    b.addEventListener("click",()=>{if(f.mimeType===folder)navigate([...trail,f]);else show(f);});$("items").append(b);
  }if(!$("items").children.length)$("items").append(el("p",q?"No matches.":"No visible files in this folder."));
}
function breadcrumbs(){
  $("crumbs").replaceChildren();trail.forEach((f,i)=>{const b=el("button",f.name||"Folder");b.type="button";b.addEventListener("click",()=>navigate(trail.slice(0,i+1)));$("crumbs").append(b);});
}
async function navigate(path){
  if(!session)return;const s=session,epoch=++navEpoch;
  closePreview();items=[];trail=path;breadcrumbs();$("search").value="";$("items").replaceChildren();status("Reading folder…");
  try{if(path.at(-1).capabilities?.canListChildren===false)throw Error("Google did not grant access to the folder contents.");
    const data=await s.drive.list(path.at(-1).id);if(session!==s||epoch!==navEpoch)return;items=data.files;render();const saved=savePreference(s.root,path.at(-1).id);status((data.incomplete?"Drive reports an incomplete listing. Open missing items by ID.":items.length+" items · read-only")+(saved?"":" · Could not remember this folder on this device."));}
  catch(e){if(session===s&&epoch===navEpoch)error(e);}
}
async function show(f){
  if(!session)return;const s=session;closePreview();const epoch=previewEpoch;
  $("preview").hidden=false;$("previewName").textContent=f.name||"File";$("previewInfo").textContent=describe(f);$("openDrive").href=driveLink(f);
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
$("refresh").addEventListener("click",()=>{if(trail.length)navigate([...trail]);});
$("closePreview").addEventListener("click",closePreview);
$("openKnown").addEventListener("click",async()=>{
  if(!session)return;const s=session,lookup=++lookupEpoch,nav=navEpoch,preview=previewEpoch;
  const current=()=>session===s&&lookup===lookupEpoch&&nav===navEpoch&&preview===previewEpoch;
  try{const input=$("known").value.trim();driveId(input);const path=await s.drive.pathWithin(input,s.root);if(!current())return;
    const f=path.at(-1);if(f.mimeType===folder)await navigate(path);else await show(f);}
  catch(e){if(current())error(e);}
});
