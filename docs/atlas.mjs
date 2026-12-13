// Read only data from a compatible Alfred atlas. Never execute, inject, or navigate to its HTML.
export const ATLAS_LIMIT = 8 * 1024 * 1024;
const MAX_RECORDS = 600, MAX_PAINTINGS = 24;
const fail = () => { throw Error("Неподдерживаемый или повреждённый атлас."); };
const linkPattern = /^#atlas=([A-Za-z0-9_-]{10,150})&root=([A-Za-z0-9_-]{10,150})$/;

// Consume the private bookmark before loading Google Identity Services.
// Neither path nor query string carries the target. Never restore from storage.
export function takeAtlasLink(win) {
  const {hash,origin,pathname,search}=win.location;
  if(!hash)return null;
  win.history.replaceState(null,"",origin+pathname);
  const match=linkPattern.exec(hash);
  if(search||!match||match[1]===match[2])throw Error("Некорректная ссылка на атлас.");
  return {file:match[1],root:match[2]};
}

export async function linkedAtlas(drive,target,signal) {
  const path=await drive.pathWithin(target.file,target.root,signal);
  const f=path.at(-1),size=Number(f?.size);
  if(path.length<2||path[0].id!==target.root||f.id!==target.file||f.mimeType!=="text/html"||
    f.capabilities?.canDownload!==true||!Number.isSafeInteger(size)||size<=0||size>ATLAS_LIMIT)fail();
  return f;
}

function identifier(input) {
  const value=str(input,128);
  if(!value.trim()||/[\u0000-\u001f\u007f]/.test(value))fail();
  return value;
}
function str(value, max=12000) {
  if (typeof value !== "string" || value.length > max) fail();
  return value;
}
function array(value, max) {
  if (!Array.isArray(value) || value.length > max) fail();
  return value;
}
function url(value) {
  const s = str(value, 4096);
  if (!/^https:\/\//i.test(s)||/[\\\u0000-\u0020\u007f\u202a-\u202e\u2066-\u2069]/.test(s)) return null;
  try { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.password ? u.href : null; }
  catch { return null; }
}
function jpeg(value) {
  const prefix="data:image/jpeg;base64,";
  if(typeof value !== "string" || !value.startsWith(prefix)) fail();
  const raw=value.slice(prefix.length);
  if(raw.length > ATLAS_LIMIT || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length%4!==0) fail();
  let decoded;try{decoded=atob(raw);}catch{fail();}
  const bytes=new Uint8Array(decoded.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=decoded.charCodeAt(i);
  // Bound decoded image dimensions as well as compressed bytes. Only the
  // baseline/progressive JPEG frames used by atlas exports are supported.
  const word=i=>(bytes[i]<<8)|bytes[i+1];
  if(word(0)!==0xffd8||word(bytes.length-2)!==0xffd9)fail();
  let frame=false;
  for(let i=2;i+4<bytes.length;){
    if(bytes[i++]!==255)fail();
    while(bytes[i]===255)i++;
    const marker=bytes[i++],length=word(i);
    if(length<2||i+length>bytes.length-2)fail();
    if(marker===0xda){
      if(!frame||length<6)fail();
      return bytes;
    }
    if(marker===0xc0||marker===0xc2){
      const h=word(i+3),w=word(i+5);
      if(frame||length<11||bytes[i+2]!==8||!w||!h||w>8192||h>8192||w*h>16000000)fail();
      frame=true;
    }else if(![0xc4,0xdb,0xdd,0xfe].includes(marker)&&(marker<0xe0||marker>0xef))fail();
    i+=length;
  }
  fail();
}
function point(a) {
  if(a===null || a===undefined) return null;
  if(!Number.isFinite(a.u)||!Number.isFinite(a.v)||a.u<0||a.u>1||a.v<0||a.v>1)fail();
  return {u:a.u,v:a.v};
}
// V01 standalone export: <script>const pack=[JSON];let index=... .
// Future exports may use the inert, versioned data envelope below. No HTML parser is used.
export function decodeAtlas(chunks) {
  let size=0;
  for(const c of chunks){if(!(c instanceof Uint8Array))fail();size+=c.byteLength;if(size>ATLAS_LIMIT)fail();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
  let html;try{html=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}catch{fail();}
  const marker='<script type="application/json" id="alfred-atlas-data">',legacy='<script>const pack=';
  const versioned=html.includes(marker);
  if(versioned&&html.includes(legacy))fail();
  const tag=versioned?marker:legacy;
  if(html.indexOf(tag)!==html.lastIndexOf(tag))fail();
  let begin=html.indexOf(marker),end,raw;
  if(begin!==-1){begin+=marker.length;end=html.indexOf('</script>',begin);if(end<begin)fail();raw=html.slice(begin,end);}
  else{begin=html.indexOf(legacy);if(begin===-1)fail();begin+=legacy.length;end=html.indexOf(';let index=',begin);if(end<begin)fail();raw=html.slice(begin,end);}
  let payload;try{payload=JSON.parse(raw);}catch{fail();}
  const pack=versioned?(payload?.schema==='alfred-atlas/v1'?payload.paintings:null):payload;
  let count=0,references=0;
  const paintings=array(pack,MAX_PAINTINGS).map(p=>{
    const d=p?.data;if(!d || typeof d!=="object")fail();
    const title=str(d.painting_ru,256), labels=d.status_labels_ru||{};
    const sources=new Map();
    for(const s of array(d.sources,256)){
      const id=identifier(s.id);if(sources.has(id))fail();sources.set(id,{title:str(s.title,1024),url:url(s.url)});
    }
    const ids=new Set();
    const records=array(d.records,MAX_RECORDS).map(r=>{
      const id=identifier(r.id);if(ids.has(id)||++count>MAX_RECORDS)fail();ids.add(id);
      const status=str(r.verification,128),delta=str(r.delta_vs_v03??r.delta_vs_v14??r.delta??"",128);
      return {id,title:str(r.title_ru,1024),anchor:point(r.anchor),status,delta,
        statusLabel:typeof labels[status]==="string"?str(labels[status],256):status,
        proverbIds:array(r.proverb_ids??[],64).map(x=>str(x,128)),
        observation:str(r.observation_ru),interpretation:str(r.interpretation_ru),
        alternatives:array(r.alternative_interpretations_ru??[],32).map(x=>str(x)),
        production:str(r.production_note_ru??""),
        links:array(r.sources,64).map(s=>{
          const src=sources.get(identifier(s.source_id));if(!src||++references>4096)fail();
          const time=s.time_s===undefined?null:s.time_s;if(time!==null&&(!Number.isFinite(time)||time<0||time>1e7))fail();
          return {title:src.title,url:s.timestamp_url===undefined?src.url:url(s.timestamp_url),time,locator:str(s.section_or_locator??"",2048)};
        })};
    });
    return {title,records,preview:jpeg(p.preview)};
  });
  if(!paintings.length)fail();return paintings;
}

// Display coincident or close markers separately. A short leader line
// points back to the original normalized coordinate, even after a resize.
function layoutPins(pins,markers) {
  const width=pins.clientWidth,height=pins.clientHeight;
  if(!width||!height)return;
  const positions=[],step=30,pad=14;
  for(const {button,line,anchor} of markers){
    const u=anchor.u*width,v=anchor.v*height;
    let x,y;
    for(let i=0;i<49;i++){
      const radius=i?step*Math.ceil(i/8):0;
      const angle=(i-1)*Math.PI/4;
      x=Math.max(pad,Math.min(width-pad,u+radius*Math.cos(angle)));
      y=Math.max(pad,Math.min(height-pad,v+radius*Math.sin(angle)));
      if(!markersNear(x,y))break;
    }
    button.style.left=x+"px";button.style.top=y+"px";
    line.style.left=u+"px";line.style.top=v+"px";
    line.style.width=Math.hypot(x-u,y-v)+"px";
    line.style.transform="rotate("+Math.atan2(y-v,x-u)+"rad)";
    line.hidden=Math.hypot(x-u,y-v)<pad;
    positions.push([x,y]);
  }
  function markersNear(x,y){return positions.some(([a,b])=>(x-a)**2+(y-b)**2<step**2);}
}

// Trusted gallery-owned UI. Strings are text nodes; only validated HTTPS source links are clickable.
export function mountAtlas(container,paintings,bookmark) {
  const doc=container.ownerDocument,w=doc.defaultView;
  const el=(tag,cls,text)=>{
    const e=doc.createElement(tag);
    if(cls)e.className=cls;
    if(text!==undefined)e.textContent=text;
    return e;
  };
  const root=el("section","atlas-view"),tabs=el("div","atlas-tools");
  const query=el("input"),filter=el("select"),summary=el("p","atlas-summary");
  const layout=el("div","atlas-layout"),canvas=el("div","atlas-canvas");
  const img=el("img"),pins=el("div","atlas-pins"),panel=el("div","atlas-records");
  query.type="search";query.placeholder="Деталь, ID или трактовка";query.autocomplete="off";
  query.setAttribute("aria-label","Поиск в атласе");
  filter.setAttribute("aria-label","Фильтр атласа");
  summary.setAttribute("role","status");
  for(const [v,t] of [["all","Все записи"],["new","Новые сведения"],["uncertain","Требуют проверки"],["noanchor","Без координат"]]){
    const opt=el("option","",t);opt.value=v;filter.append(opt);
  }
  let current=0,selected=null,imageURL=null,disposed=false,markers=[];
  const buttons=paintings.map((p,i)=>{
    const b=el("button","",p.title);b.type="button";
    b.addEventListener("click",()=>switchPainting(i));tabs.append(b);return b;
  });
  tabs.append(query,filter);canvas.append(img,pins);layout.append(canvas,panel);
  root.append(tabs,summary,layout);
  if(bookmark&&/^[A-Za-z0-9_-]{10,150}$/.test(bookmark.file)&&/^[A-Za-z0-9_-]{10,150}$/.test(bookmark.root)){
    const row=el("div","atlas-bookmark"),button=el("button","","Скопировать ссылку на атлас");
    const fallback=el("input"),notice=el("span","atlas-meta");
    button.type="button";fallback.readOnly=true;fallback.hidden=true;fallback.autocomplete="off";
    fallback.setAttribute("aria-label","Приватная ссылка на атлас");notice.setAttribute("role","status");
    button.addEventListener("click",async()=>{
      const link=w.location.origin+w.location.pathname+"#atlas="+bookmark.file+"&root="+bookmark.root;
      try{
        await w.navigator.clipboard.writeText(link);
        if(!disposed)notice.textContent="Ссылка скопирована. Доступ проверит Google.";
      }catch{
        if(disposed)return;
        fallback.value=link;fallback.hidden=false;fallback.select();
        notice.textContent="Скопируйте ссылку. Доступ проверит Google.";
      }
    });
    row.append(button,notice,fallback);root.append(row);
  }
  container.replaceChildren(root);
  const position=()=>{if(!disposed)layoutPins(pins,markers);};
  const observer=new w.ResizeObserver(position);observer.observe(pins);
  img.addEventListener("load",position);
  img.addEventListener("error",()=>{
    if(!disposed){pins.replaceChildren();summary.textContent="Не удалось показать изображение. Записи доступны ниже.";}
  });
  function select(id,scroll=false){
    selected=id;
    for(const e of root.querySelectorAll("[data-record]")){
      const active=e.dataset.record===id;e.classList.toggle("active",active);
      if(e.tagName==="BUTTON")e.setAttribute("aria-pressed",String(active));
    }
    if(scroll)for(const e of panel.children)if(e.dataset.record===id){e.scrollIntoView({block:"nearest"});break;}
  }
  function addMarker(r){
    const label=r.id.split("-").at(-1);
    const button=el("button","atlas-pin",label.length<=4?label:"•"),line=el("span","atlas-leader");
    button.type="button";button.title=r.title;button.setAttribute("aria-label",r.id+" · "+r.title);
    button.dataset.record=r.id;
    button.addEventListener("click",()=>select(r.id,true));
    markers.push({button,line,anchor:r.anchor});pins.append(line,button);
  }
  function addCard(r){
    const card=el("article","atlas-card"),head=el("button","atlas-card-title",r.id+" · "+r.title);
    card.dataset.record=r.id;head.type="button";head.dataset.record=r.id;
    head.addEventListener("click",()=>select(r.id));
    card.append(head,el("p","atlas-meta",[r.statusLabel,...r.proverbIds].join(" · ")),el("p","",r.interpretation));
    const detail=el("div","atlas-detail");
    const coords=r.anchor?r.anchor.u+", "+r.anchor.v:"Не локализовано";
    for(const [label,value] of [["Наблюдение",r.observation],["Варианты",r.alternatives.join(" · ")],["Для сценария",r.production],["Координаты",coords]]){
      if(!value)continue;
      const line=el("p");line.append(el("strong","",label+" "),doc.createTextNode(value));detail.append(line);
    }
    for(const src of r.links){
      const line=el("p","atlas-source");
      const time=src.time===null?"":" · "+Math.floor(src.time/60)+":"+String(Math.floor(src.time%60)).padStart(2,"0");
      if(src.url){
        const a=el("a","",src.title+time+" ↗");
        a.href=src.url;a.target="_blank";a.rel="noopener noreferrer";a.referrerPolicy="no-referrer";
        line.append(a,el("bdi","atlas-host",new URL(src.url).host));
      }else line.append(doc.createTextNode(src.title+time+" (ссылка недоступна)"));
      if(src.locator)line.append(el("span","atlas-meta",src.locator));
      detail.append(line);
    }
    card.append(detail);panel.append(card);
  }
  function render(){
    if(disposed)return;
    const q=query.value.trim().toLocaleLowerCase(),f=filter.value,p=paintings[current];
    const rs=p.records.filter(r=>{
      if(f==="new"&&(!r.delta||r.delta.startsWith("already")))return false;
      if(f==="noanchor"&&r.anchor)return false;
      if(f==="uncertain"&&!/unresolved|needs|excerpt|interpretation|video_only|secondary|modern_language/.test(r.status))return false;
      return !q||[r.id,r.title,r.statusLabel,r.status,r.delta,...r.proverbIds,r.observation,r.interpretation,...r.alternatives,r.production,
        ...r.links.flatMap(s=>[s.title,s.locator])].some(s=>s.toLocaleLowerCase().includes(q));
    });
    markers=[];pins.replaceChildren();panel.replaceChildren();panel.scrollTop=0;
    for(const r of rs){if(r.anchor)addMarker(r);addCard(r);}
    summary.textContent=rs.length+" / "+p.records.length+" записей · "+markers.length+" с координатами";
    if(!rs.length)panel.append(el("p","atlas-empty","Ничего не найдено. Измените запрос или фильтр."));
    if(!rs.some(r=>r.id===selected))selected=rs[0]?.id??null;
    select(selected);position();
  }
  function switchPainting(i){
    if(disposed)return;
    current=i;selected=null;img.removeAttribute("src");
    if(imageURL)w.URL.revokeObjectURL(imageURL);
    imageURL=w.URL.createObjectURL(new Blob([paintings[i].preview],{type:"image/jpeg"}));
    img.src=imageURL;img.alt=paintings[i].title;
    buttons.forEach((b,j)=>b.setAttribute("aria-pressed",String(i===j)));render();
  }
  query.addEventListener("input",render);filter.addEventListener("change",render);switchPainting(0);
  return ()=>{
    if(disposed)return;
    disposed=true;observer.disconnect();img.removeAttribute("src");
    if(imageURL)w.URL.revokeObjectURL(imageURL);
    imageURL=null;markers=[];root.remove();
  };
}
