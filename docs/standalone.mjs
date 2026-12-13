// An explicit opt-in for owner-trusted, self-contained documents. Old HTML
// continues through the inert atlas decoder. Never inject Drive HTML into Gallery.
import {ATLAS_LIMIT} from "./atlas.mjs";
const MARKER="<!doctype html>\n<!-- alfred-document:standalone/1 -->\n";
export function readStandalone(chunks){
  let size=0;
  for(const c of chunks){if(!(c instanceof Uint8Array))throw Error("Некорректный документ.");size+=c.byteLength;if(size>ATLAS_LIMIT)throw Error("Документ слишком большой.");}
  const bytes=new Uint8Array(size);let offset=0;
  for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
  const html=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  return html.startsWith(MARKER)?html:null;
}
export function mountStandalone(container,html,bookmark){
  const doc=container.ownerDocument,w=doc.defaultView;
  const root=doc.createElement("section"),status=doc.createElement("p"),open=doc.createElement("button");
  root.className="standalone-view";status.textContent="Автономный HTML содержит собственный код. Открывайте только документы, которые вы создали или которым доверяете. Внешние ссылки внутри просмотра заблокированы; адрес можно скопировать и открыть отдельно.";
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
  let frame=null,timer=null,receive=null,disposed=false;
  function detach(){if(receive)w.removeEventListener("message",receive);receive=null;if(timer!==null)w.clearTimeout(timer);timer=null;}
  open.addEventListener("click",()=>{
    if(disposed||frame)return;
    open.disabled=true;
    frame=doc.createElement("iframe");frame.title="Изолированный HTML";frame.className="standalone-frame";
    frame.setAttribute("sandbox","allow-scripts");frame.referrerPolicy="no-referrer";
    frame.setAttribute("allow","camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; clipboard-read 'none'; clipboard-write 'none'");
    receive=event=>{
      if(disposed||event.source!==frame.contentWindow||event.origin!=="null"||event.data!=="alfred-document-ready/1")return;
      detach();
      // One message, only selected document bytes; no tokens, IDs, callbacks, or URLs.
      frame.contentWindow.postMessage({type:"alfred-document/1",html},"*");
      html="";status.textContent="Изолированный просмотр. Внешние ссылки открывайте отдельно.";
    };
    w.addEventListener("message",receive);
    timer=w.setTimeout(()=>{detach();frame?.remove();frame=null;status.textContent="Не удалось загрузить изолированный просмотр. Закройте документ и откройте его снова.";html="";},10000);
    frame.src=new URL("./document-frame.html",import.meta.url).href;
    root.append(frame);
  });
  container.replaceChildren(root);
  return ()=>{disposed=true;detach();html="";frame?.remove();frame=null;root.remove();};
}
