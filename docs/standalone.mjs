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
export function mountStandalone(container,html,bookmark,verify,onExpired){
  const doc=container.ownerDocument,w=doc.defaultView;
  const root=doc.createElement("section"),status=doc.createElement("p"),open=doc.createElement("button");
  root.className="standalone-view";
  status.setAttribute("role","status");
  status.textContent="Версия "+releaseVersion(html).toUpperCase()+" совпадает с личным архивом. Документ содержит JavaScript. Запускайте его только из доверенного источника.";
  open.type="button";open.textContent="Открыть интерактивный документ";
  root.append(status,open);
  if(bookmark&&/^[A-Za-z0-9_-]{10,150}$/.test(bookmark.file)&&/^[A-Za-z0-9_-]{10,150}$/.test(bookmark.root)){
    const copy=doc.createElement("button"),fallback=doc.createElement("input");
    copy.type="button";copy.textContent="Скопировать постоянную ссылку";fallback.readOnly=true;fallback.hidden=true;
    copy.addEventListener("click",async()=>{
      const link=w.location.origin+w.location.pathname+"#atlas="+bookmark.file+"&root="+bookmark.root;
      try{await w.navigator.clipboard.writeText(link);}catch{if(!disposed){fallback.value=link;fallback.hidden=false;fallback.select();}}
    });
    root.append(copy,fallback);
  }
  let frame=null,timer=null,receive=null,port=null,disposed=false;
  function detach(){
    if(receive)w.removeEventListener("message",receive);
    receive=null;
    if(timer!==null)w.clearTimeout(timer);
    timer=null;
    port?.close();port=null;
  }
  function stop(message){
    detach();html="";frame?.remove();frame=null;
    status.textContent=message;
  }
  open.addEventListener("click",async event=>{
    if(!event.isTrusted||disposed||open.disabled||frame||w!==w.top)return;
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
    frame=doc.createElement("iframe");frame.title="Изолированный HTML";frame.className="standalone-frame";
    frame.setAttribute("sandbox","allow-scripts");frame.referrerPolicy="no-referrer";
    frame.setAttribute("allow","camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; clipboard-read 'none'; clipboard-write 'none'");
    receive=event=>{
      if(disposed||event.source!==frame.contentWindow||event.origin!=="null"||
         event.data!=="alfred-document-ready/1"||event.ports.length!==1)return;
      w.removeEventListener("message",receive);receive=null;
      // The port belongs to the original launcher even if the frame navigates.
      // No token, ID, URL or privileged callback crosses this boundary.
      port=event.ports[0];
      port.onmessage=reply=>{
        if(disposed||!port||reply.data!=="alfred-document-loaded/1")return;
        detach();
        status.textContent="Изолированный просмотр. Ссылки на источники открывайте отдельно.";
      };
      port.postMessage({type:"alfred-document/1",html});
      html="";
    };
    w.addEventListener("message",receive);
    timer=w.setTimeout(()=>stop("Не удалось открыть документ. Закройте его и повторите попытку."),10000);
    frame.src=new URL("./document-frame.html",import.meta.url).href;
    root.append(frame);
  });
  container.replaceChildren(root);
  return ()=>{disposed=true;detach();html="";frame?.remove();frame=null;root.remove();};
}
