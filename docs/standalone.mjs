// An explicit opt-in for owner-trusted, self-contained documents. Old HTML
// continues through the inert atlas decoder. Never inject Drive HTML into Gallery.
import {ATLAS_LIMIT} from "./atlas.mjs";
const MARKER="<!doctype html>\n<!-- alfred-document:standalone/1 -->\n";
export function readStandalone(chunks){
  let size=0;
  for(const c of chunks){if(!(c instanceof Uint8Array))throw Error("Некорректный документ.");size+=c.byteLength;if(size>ATLAS_LIMIT)throw Error("Документ слишком большой.");}
  const bytes=new Uint8Array(size);let offset=0;
  for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
  const html=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);
  return html.startsWith(MARKER)?html:null;
}
export function releaseVersion(html){
  if(!html.startsWith(MARKER))return null;
  return /^<!-- alfred-release:(v(?:0[1-9]|[1-9][0-9]{1,8})) -->\n/.exec(html.slice(MARKER.length,MARKER.length+48))?.[1]??null;
}

// Keep navigation in the trusted parent, including in browser fullscreen.
// Never move a mounted iframe: that would restart the document.
function expandDocument(root,links){
  const doc=root.ownerDocument,bar=doc.createElement("div"),title=doc.createElement("strong");
  bar.className="document-tools";
  title.textContent=doc.getElementById("previewName").textContent;
  const close=doc.getElementById("closePreview"),logout=doc.getElementById("logout");
  const closeSlot=doc.createComment("close"),logoutSlot=doc.createComment("logout");
  close.replaceWith(closeSlot);
  logout.replaceWith(logoutSlot);
  bar.append(close,title);
  if(links){
    links.copy.setAttribute("aria-label",links.copy.textContent);
    links.copy.textContent="Ссылка";
    links.fallback.setAttribute("aria-label","Постоянная ссылка");
    bar.append(links.copy,links.fallback);
  }
  const screen=doc.createElement("button");
  screen.type="button";
  function update(){
    screen.textContent=doc.fullscreenElement===root?"В окно":"На весь экран";
  }
  if(doc.fullscreenEnabled&&root.requestFullscreen){
    update();
    doc.addEventListener("fullscreenchange",update);
    screen.addEventListener("click",async event=>{
      if(!event.isTrusted)return;
      try{
        if(doc.fullscreenElement===root)await doc.exitFullscreen();
        else await root.requestFullscreen();
      }catch{
        screen.textContent=doc.fullscreenElement===root?"Нажмите Esc":"Полный экран недоступен";
      }
    });
    bar.append(screen);
  }
  bar.append(logout);
  root.prepend(bar);
  root.classList.add("document-open");
  // Keep keyboard focus out of the covered library and restore prior state.
  const covered=[];
  for(let node=root;node.parentElement&&node!==doc.body;node=node.parentElement){
    for(const sibling of node.parentElement.children){
      if(sibling!==node&&!sibling.inert){sibling.inert=true;covered.push(sibling);}
    }
  }
  (screen.isConnected?screen:close).focus({preventScroll:true});
  return ()=>{
    doc.removeEventListener("fullscreenchange",update);
    if(doc.fullscreenElement===root)doc.exitFullscreen().catch(()=>{});
    for(const sibling of covered)sibling.inert=false;
    closeSlot.replaceWith(close);
    logoutSlot.replaceWith(logout);
  };
}

// One capability per verified document, with a fixed set of hash-bound JPEGs.
// Each request is [increasing serial, tile index]. Only the bytes (or null) return.
export function serveTiles(port,read,onExpired){
  let closed=false,last=0,remaining=4096;
  const pending=new Set();
  function close(){
    if(closed)return;
    closed=true;port.close();
    for(const task of pending)task.abort();
    pending.clear();
  }
  port.onmessage=async({data})=>{
    if(closed)return;
    if(!Array.isArray(data)||data.length!==2||!Number.isSafeInteger(data[0])||!Number.isSafeInteger(data[1])||
       data[0]<=last||data[1]<0||data[1]>=4096||pending.size>=4||remaining--<=0)return close();
    const [seq,index]=data;
    last=seq;
    const task=new AbortController();
    pending.add(task);
    const timer=setTimeout(()=>task.abort(),15000);
    try{
      const bytes=await read(index,task.signal);
      if(!closed&&!task.signal.aborted)port.postMessage([seq,bytes],[bytes]);
      else if(!closed)port.postMessage([seq,null]);
    }catch(e){
      if(closed)return;
      if(e.status===401){close();onExpired(e);}
      else port.postMessage([seq,null]);
    }finally{
      clearTimeout(timer);
      pending.delete(task);
    }
  };
  port.onmessageerror=close;
  return close;
}

export function mountStandalone(container,html,bookmark,verify,onExpired,approved=false){
  const doc=container.ownerDocument,w=doc.defaultView;
  const root=doc.createElement("section"),status=doc.createElement("p"),open=doc.createElement("button");
  root.className="standalone-view";
  status.setAttribute("role","status");
  status.textContent="Версия "+releaseVersion(html).toUpperCase()+" совпадает с личным архивом. Документ содержит JavaScript. Запускайте его только из доверенного источника.";
  open.type="button";open.className="primary";open.textContent="Открыть интерактивный документ";
  root.append(status,open);
  let links=null,collapse=null,closeTiles=null;
  if(bookmark&&/^[A-Za-z0-9_-]{10,150}$/.test(bookmark.file)&&/^[A-Za-z0-9_-]{10,150}$/.test(bookmark.root)){
    const copy=doc.createElement("button"),fallback=doc.createElement("input");
    copy.type="button";copy.textContent="Скопировать постоянную ссылку";fallback.readOnly=true;fallback.hidden=true;
    copy.addEventListener("click",async()=>{
      const link=w.location.origin+w.location.pathname+"#atlas="+bookmark.file+"&root="+bookmark.root;
      try{await w.navigator.clipboard.writeText(link);}catch{if(!disposed){fallback.value=link;fallback.hidden=false;fallback.select();}}
    });
    root.append(copy,fallback);
    links={copy,fallback};
  }
  let frame=null,timer=null,retry=null,receive=null,port=null,disposed=false;
  function cancelRetry(){
    if(retry!==null)w.clearTimeout(retry);
    retry=null;
  }
  function detach(){
    cancelRetry();
    if(receive)w.removeEventListener("message",receive);
    receive=null;
    if(timer!==null)w.clearTimeout(timer);
    timer=null;
    port?.close();port=null;
  }
  function stop(message){
    closeTiles?.();
    detach();html="";frame?.remove();frame=null;
    status.textContent=message;
  }
  function loadShell(src){
    frame?.remove();
    frame=doc.createElement("iframe");frame.title="Изолированный HTML";frame.className="standalone-frame";
    // Useful dimensions even if both copies of the stylesheet are unavailable.
    frame.width="100%";frame.height=String(Math.max(200,w.innerHeight-120));
    frame.setAttribute("sandbox","allow-scripts");frame.referrerPolicy="no-referrer";
    frame.setAttribute("allow","fullscreen 'none'; camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; clipboard-read 'none'; clipboard-write 'none'");
    frame.src=src;
    root.append(frame);
  }
  // Both explicit actions use the same second verification and isolated shell.
  async function launch(){
    if(disposed||open.disabled||frame||w!==w.top)return;
    open.disabled=true;
    status.textContent="Повторная проверка доступа и версии…";
    try{
      const ok=await verify();
      if(disposed)return;
      if(!ok)return stop("Файл или доступ изменились. Откройте документ заново.");
    }catch(e){
      if(disposed)return;
      stop("Не удалось подтвердить доступ и версию. Откройте документ заново.");
      if(e.status===401)onExpired(e);
      return;
    }
    status.textContent="Открываем документ…";
    receive=event=>{
      if(disposed||event.source!==frame.contentWindow||event.origin!=="null"||
         event.data!=="alfred-document-ready/1"||event.ports.length!==1)return;
      cancelRetry();
      w.removeEventListener("message",receive);receive=null;
      // The port belongs to the original launcher even if the frame navigates.
      // No token, ID, URL or privileged callback crosses this boundary.
      port=event.ports[0];
      port.onmessage=reply=>{
        if(disposed||!port||reply.data!=="alfred-document-loaded/1")return;
        detach();
        status.textContent="Изолированный просмотр. Ссылки на источники открывайте отдельно.";
        open.hidden=true;
        collapse=expandDocument(root,links);
      };
      const transfer=[];
      if(verify.readTile){
        const channel=new w.MessageChannel();
        closeTiles=serveTiles(channel.port1,verify.readTile,onExpired);
        transfer.push(channel.port2);
      }
      port.postMessage({type:"alfred-document/1",html},transfer);
      html="";
    };
    w.addEventListener("message",receive);
    timer=w.setTimeout(()=>stop("Не удалось открыть документ. Закройте его и повторите попытку."),10000);
    // Retry only before handing off any HTML. A stale frame can never supply
    // the port for its replacement because receive checks the current window.
    const primary=new URL("./document-frame.html",import.meta.url).href;
    const normal=new URL("./document-frame.html",doc.baseURI).href;
    const alternate=primary===normal?new URL("./recovery/document-frame.html",doc.baseURI).href:normal;
    loadShell(primary);
    retry=w.setTimeout(()=>{
      if(!disposed&&receive&&!port)loadShell(alternate);
    },3000);
  }
  open.addEventListener("click",event=>{if(event.isTrusted)void launch();});
  container.replaceChildren(root);
  if(approved===true){open.hidden=true;void launch();}
  return ()=>{disposed=true;detach();closeTiles?.();collapse?.();html="";frame?.remove();frame=null;root.remove();};
}
