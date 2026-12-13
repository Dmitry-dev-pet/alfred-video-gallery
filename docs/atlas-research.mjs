// Optional, inert research index. The original atlas decoder and map stay unchanged.
const MARKER='<script type="application/json" id="alfred-research-data">';
const MAX_INDEX=512*1024,MAX_HTML=8*1024*1024;
const invalid=()=>{throw Error("Некорректный исследовательский индекс.");};
function str(v,max=4096){if(typeof v!=="string"||v.length>max)invalid();return v;}
function id(v){const s=str(v,128);if(!s.trim()||/[\u0000-\u001f\u007f]/.test(s))invalid();return s;}
function arr(v,max){if(!Array.isArray(v)||v.length>max)invalid();return v;}
function safeURL(v){
  const s=str(v,4096);
  if(!/^https:\/\//i.test(s)||/[\\\u0000-\u0020\u007f\u202a-\u202e\u2066-\u2069]/.test(s))invalid();
  let u;try{u=new URL(s);}catch{invalid();}
  if(u.protocol!=="https:"||u.username||u.password)invalid();return u.href;
}
function unique(items,key){const keys=items.map(key);if(new Set(keys).size!==keys.length)invalid();return items;}
export function normalizeResearchIndex(data,paintings){
  if(data?.schema!=="alfred.atlas-research/1")invalid();
  let refs=0,findings=0;
  function reference(r){
    if(!Number.isSafeInteger(r?.painting)||r.painting<0||r.painting>=paintings.length||++refs>8192)invalid();
    const key=id(r.id);
    if(!paintings[r.painting].records.some(x=>x.id===key))invalid();
    return {painting:r.painting,id:key};
  }
  const references=v=>unique(arr(v,600).map(reference),r=>r.painting+":"+r.id);
  const sources=unique(arr(data.sources,512).map(s=>({
    id:id(s.id),title:str(s.title,1024),url:safeURL(s.url),language:str(s.language??"",64),
    type:str(s.type??"",128),note:str(s.note??"",8192),captions:str(s.captions??"",1024),records:references(s.records)
  })),s=>s.id);
  const sourceIds=new Set(sources.map(s=>s.id));
  const batches=unique(arr(data.batches,128).map(b=>{
    const date=str(b.date,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(date))invalid();
    return {id:id(b.id),date,scope:str(b.scope,4096),
      limitations:arr(b.limitations,32).map(x=>str(x,4096)),
      findings:unique(arr(b.findings,256).map(f=>{
        if(++findings>1200)invalid();
        const ss=unique(arr(f.sources,64).map(id),x=>x);
        if(!ss.length||ss.some(x=>!sourceIds.has(x)))invalid();
        return {id:id(f.id),title:str(f.title,1024),status:str(f.status,128),summary:str(f.summary,8192),
          caveat:str(f.caveat,4096),locator:str(f.locator??"",2048),works:arr(f.works,24).map(x=>str(x,256)),
          records:references(f.records),sources:ss};
      }),f=>f.id)};
  }),b=>b.id);
  const links=unique(arr(data.links,600).map(l=>({title:str(l.title,1024),from:reference(l.from),
    targets:arr(l.targets,24).map(x=>str(x,256)),note:str(l.note,4096)})),l=>l.from.painting+":"+l.from.id);
  return {sources,batches,links};
}
export function decodeResearchIndex(chunks,paintings){
  let n=0;for(const c of chunks){if(!(c instanceof Uint8Array))invalid();n+=c.byteLength;if(n>MAX_HTML)invalid();}
  const bytes=new Uint8Array(n);let p=0;for(const c of chunks){bytes.set(c,p);p+=c.byteLength;}
  const html=new TextDecoder("utf-8",{fatal:true}).decode(bytes),start=html.indexOf(MARKER);
  if(start<0)return null;
  if(start!==html.lastIndexOf(MARKER))invalid();
  const end=html.indexOf("</script>",start+MARKER.length);
  if(end<0||end-start-MARKER.length>MAX_INDEX)invalid();
  const raw=html.slice(start+MARKER.length,end);
  if(new TextEncoder().encode(raw).byteLength>MAX_INDEX)invalid();
  return normalizeResearchIndex(JSON.parse(raw),paintings);
}
const statusText={in_research_record:"Связано с записью",candidate_for_future_work:"Кандидат для новой картины",
  requires_reconciliation:"Расхождение — проверить"};
const uncertainty=/unresolved|needs|excerpt|interpretation|video_only|secondary|modern_language/;
function legacySources(paintings){
  const byURL=new Map();
  paintings.forEach((p,i)=>p.records.forEach(r=>r.links.forEach(s=>{
    if(!s.url)return;
    const key=s.title+"\n"+s.url;
    if(!byURL.has(key))byURL.set(key,{title:s.title,url:s.url,language:"",type:"",note:"Ссылка из карточки записи",captions:"",records:[]});
    const v=byURL.get(key);if(!v.records.some(x=>x.painting===i&&x.id===r.id))v.records.push({painting:i,id:r.id});
  })));
  return [...byURL.values()];
}
// All UI is owned by Gallery; no incoming HTML, CSS, or scripts are mounted.
export function mountResearchAtlas(container,paintings,bookmark,chunks,mountMap){
  let index=null,bad=false;
  try{index=decodeResearchIndex(chunks,paintings);}catch{bad=true;}
  const doc=container.ownerDocument,w=doc.defaultView;
  const el=(tag,cls,value)=>{const e=doc.createElement(tag);if(cls)e.className=cls;if(value!==undefined)e.textContent=value;return e;};
  const root=el("section","atlas-research-view"),nav=el("nav","atlas-research-nav"),
    map=el("div"),pane=el("section","atlas-research-pane");
  nav.setAttribute("aria-label","Разделы атласа");pane.hidden=true;
  const tabs=[["map","Картины"],["sources","Источники"],["findings","Находки"],["links","Связи"],["checks","Проверка"],["history","История"]];
  const buttons=new Map(tabs.map(([key,label])=>{const b=el("button","",label);b.type="button";b.addEventListener("click",()=>show(key));nav.append(b);return [key,b];}));
  root.append(nav,map,pane);container.replaceChildren(root);
  const clean=mountMap(map,paintings,bookmark);
  const sources=index?.sources??legacySources(paintings),sourceById=new Map(sources.filter(s=>s.id).map(s=>[s.id,s]));
  let disposed=false;
  function note(s){pane.append(el("p","atlas-meta",s));}
  function card(title){const a=el("article","atlas-card");a.append(el("h3","",title));pane.append(a);return a;}
  function line(a,s,cls=""){if(s)a.append(el("p",cls,s));}
  function external(a,s){if(!s?.url)return;const link=el("a","",s.title+" ↗");link.href=s.url;link.target="_blank";link.rel="noopener noreferrer";link.referrerPolicy="no-referrer";a.append(link,el("bdi","atlas-host",new URL(s.url).host));}
  function openRecord(r){
    show("map");
    const toolbar=map.querySelector(".atlas-tools"),q=toolbar?.querySelector("input"),filter=toolbar?.querySelector("select");
    if(q)q.value="";if(filter)filter.value="all";
    toolbar?.querySelectorAll("button")[r.painting]?.click();
    const b=[...map.querySelectorAll(".atlas-card-title")].find(x=>x.dataset.record===r.id);
    if(b){b.click();b.focus({preventScroll:true});b.scrollIntoView({block:"nearest"});}
  }
  function recordButtons(a,refs){
    if(!refs.length)return;
    const details=el("details"),sum=el("summary","", "Связанные записи · "+refs.length);
    details.append(sum);
    for(const r of refs){const p=paintings[r.painting],rec=p.records.find(x=>x.id===r.id);
      const b=el("button","atlas-research-record",p.title+" · "+rec.id+" · "+rec.title);b.type="button";
      b.addEventListener("click",()=>openRecord(r));details.append(b);}
    a.append(details);
  }
  function noIndex(){note(bad?"Исследовательский индекс повреждён. Карты и записи доступны; расширенные сведения не показаны.":"В этой архивной версии нет отдельного журнала исследований.");}
  function show(key){
    if(disposed)return;
    for(const [k,b] of buttons)b.setAttribute("aria-pressed",String(k===key));
    map.hidden=key!=="map";pane.hidden=key==="map";pane.replaceChildren();
    if(key==="map")return;
    if(key==="sources"){
      pane.append(el("h2","","Библиотека источников"));
      if(!index){noIndex();note("Ниже — только ссылки из доступных карточек, не полный реестр.");}
      const q=el("input");q.type="search";q.placeholder="Название, язык, тип источника";q.setAttribute("aria-label","Поиск источников");
      const list=el("div","atlas-research-list"),count=el("p","atlas-meta");count.setAttribute("role","status");pane.append(q,count,list);
      function render(){
        const search=q.value.trim().toLocaleLowerCase();
        const matches=sources.filter(s=>[s.title,s.language,s.type,s.note,s.url].some(x=>x.toLocaleLowerCase().includes(search)));
        list.replaceChildren();count.textContent=matches.length+" / "+sources.length+" источников";
        for(const s of matches){const a=el("article","atlas-card");external(a,s);line(a,[s.language,s.type].filter(Boolean).join(" · "),"atlas-meta");line(a,s.note);line(a,s.captions,"atlas-meta");recordButtons(a,s.records);
          const findings=(index?.batches??[]).flatMap(b=>b.findings.filter(f=>f.sources.includes(s.id)).map(f=>({batch:b.id,finding:f.id,title:f.title})));
          if(findings.length){const d=el("details"),sum=el("summary","","Находки из источника · "+findings.length);d.append(sum);
            for(const f of findings){const b=el("button","atlas-research-record",f.title);b.type="button";b.addEventListener("click",()=>{show("findings");const target=[...pane.querySelectorAll("[data-finding]")].find(x=>x.dataset.batch===f.batch&&x.dataset.finding===f.finding);target?.scrollIntoView({block:"start"});target?.focus({preventScroll:true});});d.append(b);}a.append(d);}
          list.append(a);}
      }
      q.addEventListener("input",render);render();return;
    }
    if(key==="checks"){
      pane.append(el("h2","","Что требует проверки"));
      const disputed=[],unlocated=[];
      paintings.forEach((p,i)=>p.records.forEach(r=>{const ref={painting:i,id:r.id};if(uncertainty.test(r.status))disputed.push(ref);if(!r.anchor)unlocated.push(ref);}));
      for(const [title,refs] of [["Оговорки и спорные трактовки",disputed],["Без координат (не обязательно ошибка)",unlocated]]){
        const a=card(title+" · "+refs.length);recordButtons(a,refs);}
      for(const b of index?.batches??[])for(const f of b.findings)if(f.status==="requires_reconciliation"){
        const a=card(f.title);line(a,b.date,"atlas-meta");line(a,f.summary);line(a,f.caveat);for(const s of f.sources)external(a,sourceById.get(s));recordButtons(a,f.records);}
      return;
    }
    if(!index){noIndex();return;}
    if(key==="links"){
      pane.append(el("h2","","Связи между произведениями"));note("Тематические указатели не доказывают заимствование. Цели без карты пока не кликабельны.");
      for(const l of index.links){const a=card(l.title);line(a,l.targets.join(" · "));line(a,l.note,"atlas-meta");recordButtons(a,[l.from]);}return;
    }
    const batches=[...index.batches].sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
    if(key==="history"){
      pane.append(el("h2","","История исследовательских проходов"));note("Это журнал исследования, а не история всех версий файла.");
      for(const b of batches){const a=card(b.date+" · "+b.findings.length+" находок");line(a,b.scope);for(const l of b.limitations)line(a,l,"atlas-meta");}return;
    }
    pane.append(el("h2","","Новые находки"));
    for(const b of batches){pane.append(el("h3","",b.date));note(b.scope);
      for(const f of b.findings){const a=card(f.title);a.dataset.batch=b.id;a.dataset.finding=f.id;a.tabIndex=-1;line(a,Object.hasOwn(statusText,f.status)?statusText[f.status]:("Статус: "+f.status),"atlas-meta");line(a,f.works.join(" · "),"atlas-meta");line(a,f.summary);line(a,f.caveat);line(a,f.locator,"atlas-meta");for(const s of f.sources)external(a,sourceById.get(s));recordButtons(a,f.records);}}
  }
  show("map");
  return ()=>{if(disposed)return;disposed=true;clean();root.remove();};
}
