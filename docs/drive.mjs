import {ATLAS_LIMIT} from "./atlas.mjs";
export function driveRef(input) {
  const s=String(input??"").trim();
  if(/^[A-Za-z0-9_-]{10,150}$/.test(s)) return {id:s};
  const m=s.match(/^https:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|file\/d\/)([A-Za-z0-9_-]{10,150})(?:\/(?:view|edit))?\/?(?:\?([^#]*))?(?:#.*)?$/);
  if(!m) throw Error("Enter a Drive folder/file link or ID.");
  let resourceKey;
  for(const param of (m[2]||"").split("&")){
    const [name,...parts]=param.split("=");
    if(decodeURIComponent(name).toLowerCase()!=="resourcekey")continue;
    const value=decodeURIComponent(parts.join("="));
    if(resourceKey!==undefined||!/^[A-Za-z0-9_-]{1,256}$/.test(value))throw Error("Invalid Drive resource key.");
    resourceKey=value;
  }
  return resourceKey===undefined?{id:m[1]}:{id:m[1],resourceKey};
}
export function driveId(input){return driveRef(input).id;}

export function kind(f) {
  if(f.mimeType==="text/html")return "atlas";
  if(["video/mp4","video/webm","video/ogg"].includes(f.mimeType))return "video";
  if(["audio/mpeg","audio/mp4","audio/wav","audio/x-wav","audio/ogg","audio/webm","audio/flac","audio/x-flac","audio/aac"].includes(f.mimeType))return "audio";
  if(["image/jpeg","image/png","image/webp","image/gif","image/avif"].includes(f.mimeType))return "img";
  return null;
}

export function previewable(f,limit=64*1024*1024){
  const n=Number(f.size);
  if(kind(f)==="atlas")limit=Math.min(limit,ATLAS_LIMIT);
  return !!kind(f)&&f.capabilities?.canDownload===true&&Number.isSafeInteger(n)&&n>0&&n<=limit;
}

export const textLimit=256*1024;
export function textPreviewable(f){
  const n=Number(f.size);
  return /\.(txt|md|srt|vtt|json)$/i.test(String(f.name||""))&&["text/plain","text/markdown","text/vtt","application/x-subrip","application/json","application/octet-stream"].includes(f.mimeType)&&f.capabilities?.canDownload===true&&Number.isSafeInteger(n)&&n>0&&n<=textLimit;
}
export function driveLink(f){
  const url=f.mimeType==="application/vnd.google-apps.folder"?"https://drive.google.com/drive/folders/"+driveId(f.id):"https://drive.google.com/file/d/"+driveId(f.id)+"/view";
  return /^[A-Za-z0-9_-]{1,256}$/.test(f.resourceKey||"")?url+"?resourcekey="+encodeURIComponent(f.resourceKey):url;
}

// Parse only a bounded, inert index inside the already hash-verified document.
// The sandbox selects a row number. It cannot supply a path, ID, URL or byte range.
function tileIndex(chunks){
  const marker='<script type="application/json" id="alfred-tiles">';
  const decoder=new TextDecoder();
  const html=chunks.map(c=>decoder.decode(c,{stream:true})).join("")+decoder.decode(),start=html.indexOf(marker);
  if(start<0||start!==html.lastIndexOf(marker))return null;
  const first=start+marker.length,end=html.indexOf("</script>",first);
  if(end<first||end-first>512*1024)return null;
  let index;
  try{index=JSON.parse(html.slice(first,end));}catch{return null;}
  const {packs,tiles}=index??{};
  const hash=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
  const positive=(n,max)=>Number.isSafeInteger(n)&&n>0&&n<=max;
  if(index?.schema!=="alfred.tiles/1"||index.edge!==1024||
     !Array.isArray(packs)||!positive(packs.length,64)||
     !Array.isArray(tiles)||!positive(tiles.length,4096))return null;
  if(!packs.every(p=>Array.isArray(p)&&p.length===2&&hash(p[0])&&positive(p[1],8*1024*1024))||
     new Set(packs.map(p=>p[0])).size!==packs.length)return null;
  let pack=0,offset=0;
  for(const entry of tiles){
    if(!Array.isArray(entry)||entry.length!==4||!packs[pack]||entry[0]!==pack||entry[1]!==offset||
       !positive(entry[2],2*1024*1024)||!hash(entry[3]))return null;
    offset+=entry[2];
    if(offset>packs[pack][1])return null;
    if(offset===packs[pack][1]){pack++;offset=0;}
  }
  return pack===packs.length?{packs,tiles}:null;
}

export function client(token,fetcher,signal){
  const base="https://www.googleapis.com/drive/v3/files",folder="application/vnd.google-apps.folder",shortcut="application/vnd.google-apps.shortcut";
  const fields="id,name,mimeType,size,modifiedTime,sha256Checksum,parents,trashed,driveId,resourceKey,ownedByMe,shared,capabilities(canDownload,canListChildren)";
  const resourceKeys=new Map();
  function remember(f){
    const id=driveId(f.id);
    if(f.resourceKey!==undefined){
      if(!/^[A-Za-z0-9_-]{1,256}$/.test(f.resourceKey))throw Error("Invalid Drive resource key.");
      resourceKeys.set(id,f.resourceKey);
    }
    const key=resourceKeys.get(id);
    return key?{...f,resourceKey:key}:f;
  }
  async function get(path,params,requestSignal=signal,referenced=[],range=null){
    const query=Object.entries(params).map(([k,v])=>encodeURIComponent(k)+"="+encodeURIComponent(v)).join("&");
    const headers={Authorization:"Bearer "+token};
    if(range)headers.Range=range;
    const pairs=[...new Set(referenced)].filter(id=>resourceKeys.has(id)).map(id=>id+"/"+resourceKeys.get(id));
    if(pairs.length)headers["X-Goog-Drive-Resource-Keys"]=pairs.join(",");
    const r=await fetcher(base+path+"?"+query,{method:"GET",headers,credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal:requestSignal});
    if(!r.ok){const e=Error(r.status===401?"Session expired. Sign in again.":r.status===403?"Google denied read access.":r.status===404?"File unavailable.":"Drive error "+r.status);e.status=r.status;throw e;}return r;
  }
  async function metadata(input,requestSignal=signal){
    const ref=remember(driveRef(input)),id=ref.id;
    const f=await(await get("/"+id,{fields,supportsAllDrives:"true"},requestSignal,[id])).json();
    if(f.id!==id||f.trashed||f.mimeType===shortcut)throw Error("Unavailable item.");return remember(f);
  }
  async function list(input,requestSignal=signal,expectedParent=null,exactName=null){
    if(exactName!==null&&!["catalog.json","research.json"].includes(exactName)&&!/^[A-Za-z0-9_-]{1,100}_source_catalog_v1\.json$/.test(exactName))throw Error("Unsupported exact name.");
    const f=await metadata(input,requestSignal),id=f.id;
    if(expectedParent!==null&&(!f.parents?.includes(driveId(expectedParent))||f.parents.length!==1))throw Error("Folder is no longer a direct child.");
    if(f.mimeType!==folder||f.capabilities?.canListChildren===false)throw Error("Folder cannot be listed.");
    const driveIdParam=f.driveId?driveId(f.driveId):null;
    let next,incomplete=false;const seen=new Set(),files=new Map();
    do{
      const data=await(await get("",{q:"'"+id+"' in parents and trashed = false"+(exactName?" and name = '"+exactName+"'":""),fields:"nextPageToken,incompleteSearch,files("+fields+")",pageSize:1000,orderBy:"folder,name_natural",supportsAllDrives:"true",includeItemsFromAllDrives:"true",corpora:driveIdParam?"drive":"user",...(driveIdParam?{driveId:driveIdParam}:{}),...(next?{pageToken:next}:{})},requestSignal,[id,...(driveIdParam?[driveIdParam]:[])])).json();
      incomplete||=data.incompleteSearch===true;
      for(const f of data.files??[])if(!f.trashed&&f.parents?.includes(id)&&/^[A-Za-z0-9_-]{10,150}$/.test(f.id)&&(exactName?f.name===exactName:f.mimeType!==shortcut))files.set(f.id,remember(f));
      next=data.nextPageToken;if(next&&seen.has(next))throw Error("Repeated Drive page.");if(next)seen.add(next);
    }while(next);
    return {files:[...files.values()],incomplete};
  }
  async function pathWithin(id,root,requestSignal=signal){
    root=driveId(root);const path=[await metadata(id,requestSignal)],seen=new Set();
    while(path[0].id!==root){
      const f=path[0];
      if(seen.has(f.id)||seen.size>=64||f.parents?.length!==1)throw Error("Item is outside the selected folder or its path cannot be verified.");
      seen.add(f.id);const p=await metadata(f.parents[0],requestSignal);if(p.mimeType!==folder)throw Error("Invalid parent.");path.unshift(p);
    }
    if(path[0].mimeType!==folder)throw Error("Root is not a folder.");
    return path;
  }
  async function readBytes(f,requestSignal,limit){
    const ref=remember(f);const r=await get("/"+driveId(ref.id),{alt:"media",supportsAllDrives:"true"},requestSignal,[ref.id]);
    const mime=(r.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
    if(mime&&mime!=="application/octet-stream"&&mime!==f.mimeType)throw Error("Unexpected media type.");
    const size=Number(f.size),declared=r.headers.get("content-length");
    if(declared!==null&&Number(declared)>limit)throw Error("Preview size limit.");
    if(!r.body?.getReader)throw Error("Streaming unavailable.");
    const reader=r.body.getReader(),chunks=[];let total=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit||total>size)throw Error("Preview size limit.");chunks.push(value);}if(total!==size)throw Error("Incomplete media.");}
    finally{try{await reader.cancel();}catch{}reader.releaseLock();}
    return chunks;
  }
  async function media(f,requestSignal=signal,limit=64*1024*1024){
    if(!previewable(f,limit))throw Error("Use the Drive viewer.");
    if(!f.expectedSha256)return readBytes(f,requestSignal,limit);
    const actual=await metadata(f.id,requestSignal);
    if(!previewable(actual,limit)||actual.name!==f.name||actual.mimeType!==f.mimeType||Number(actual.size)!==Number(f.size)||actual.parents?.length!==1||actual.parents[0]!==f.parents?.[0]||(actual.sha256Checksum&&actual.sha256Checksum!==f.expectedSha256))throw Error("Indexed media metadata changed.");
    const chunks=await readBytes(actual,requestSignal,limit);
    if(await digestChunks(chunks,Number(actual.size))!==f.expectedSha256)throw Error("Indexed media digest mismatch.");
    return chunks;
  }
  async function manifest(f,parent,requestSignal=signal){
    const limit=256*1024;parent=driveId(parent);
    if(f.name!=="project.json"||!f.parents?.includes(parent))throw Error("Not a listed project manifest.");
    const actual=await metadata(f.id,requestSignal),size=Number(actual.size);
    if(actual.name!=="project.json"||actual.parents?.length!==1||actual.parents[0]!==parent||!["application/json","text/plain","application/octet-stream"].includes(actual.mimeType)||actual.capabilities?.canDownload!==true||!Number.isSafeInteger(size)||size<=0||size>limit)throw Error("Invalid project manifest metadata.");
    if(requestSignal?.aborted)throw Error("Cancelled");
    const chunks=await readBytes(actual,requestSignal,limit),bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  }
  async function digestChunks(chunks,size){
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    if(offset!==size||!globalThis.crypto?.subtle)throw Error("Secure SHA-256 verification unavailable.");
    const hash=await globalThis.crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
  }
  // Only a private release pair may offer an executable preview. The selected
  // bytes are hashed locally. The numbered copy is queried by exact name only.
  async function standaloneRelease(f,root,version,chunks,requestSignal=signal){
    const stem=/^([A-Za-z0-9_-]{1,100})_latest\.html$/.exec(f.name)?.[1];
    const size=Number(f.size),parent=f.parents?.[0],digest=f.sha256Checksum;
    const privateItem=item=>item?.ownedByMe===true&&item.shared===false&&item.trashed===false&&!item.driveId;
    const matches=(item,name)=>privateItem(item)&&item.name===name&&item.mimeType==="text/html"&&
      item.parents?.length===1&&item.parents[0]===parent&&item.capabilities?.canDownload===true&&
      Number(item.size)===size&&item.sha256Checksum===digest;
    if(!stem||!/^v(?:0[1-9]|[1-9][0-9]{1,8})$/.test(version)||!parent||
       !previewable(f)||!matches(f,f.name)||!/^[a-f0-9]{64}$/.test(digest)||
       await digestChunks(chunks,size)!==digest)return null;
    const archive=stem+"_"+version+".html";
    let archiveId;
    async function verify(){
      const path=await pathWithin(f.id,root,requestSignal);
      const dir=path.at(-2),latest=path.at(-1);
      if(requestSignal?.aborted||!privateItem(dir)||dir.id!==parent||dir.capabilities?.canListChildren!==true||
         latest.id!==f.id||!matches(latest,f.name))return false;
      const result=await (await get("",{
        q:"'"+driveId(parent)+"' in parents and trashed = false and name = '"+archive+"'",
        fields:"nextPageToken,incompleteSearch,files("+fields+")",corpora:"user",pageSize:2
      },requestSignal,[parent])).json();
      if(requestSignal?.aborted||result.incompleteSearch||result.nextPageToken||
         !Array.isArray(result.files)||result.files.length!==1)return false;
      const copy=result.files[0];
      if(!matches(copy,archive)||!/^[-_A-Za-z0-9]{10,150}$/.test(copy.id)||copy.id===f.id||
         (archiveId&&archiveId!==copy.id))return false;
      archiveId=copy.id;
      return true;
    }
    if(!await verify())return null;
    const index=tileIndex(chunks);
    if(index)verify.readTile=tileReader(index,parent,root,privateItem);
    return verify;
  }
  function tileReader({packs,tiles},parent,root,privateItem){
    const known=new Map();
    async function lookup(sha,size,abort){
      const name="tiles-"+sha+".bin";
      const dir=(await pathWithin(parent,root,abort)).at(-1);
      if(!privateItem(dir)||dir.mimeType!==folder||dir.capabilities?.canListChildren!==true)throw Error("Folder changed.");
      const result=await (await get("",{
        q:"'"+driveId(parent)+"' in parents and trashed = false and name = '"+name+"'",
        fields:"nextPageToken,incompleteSearch,files("+fields+")",corpora:"user",pageSize:2
      },abort,[parent])).json();
      const f=result.files?.[0];
      if(result.nextPageToken||result.incompleteSearch||!Array.isArray(result.files)||result.files.length!==1||
         !privateItem(f)||f.name!==name||!["application/octet-stream","image/jpeg"].includes(f.mimeType)||f.sha256Checksum!==sha||
         Number(f.size)!==size||f.parents?.length!==1||f.parents[0]!==parent||f.capabilities?.canDownload!==true||
         !/^[-_A-Za-z0-9]{10,150}$/.test(f.id))throw Error("Invalid tile pack.");
      return remember(f).id;
    }
    return async (number,abort)=>{
      if(abort.aborted||!Number.isSafeInteger(number)||!tiles[number])throw Error("Invalid tile.");
      const [pack,start,length,expected]=tiles[number],[sha,size]=packs[pack];
      // Only coalesce concurrent checks. A subsequent pan rechecks access.
      if(!known.has(pack))known.set(pack,lookup(sha,size,abort));
      const entry=known.get(pack);
      let id;
      try{id=await entry;}finally{if(known.get(pack)===entry)known.delete(pack);}
      if(abort.aborted)throw Error("Closed.");
      const end=start+length-1;
      const response=await get("/"+id,{alt:"media",supportsAllDrives:"true"},abort,[id],"bytes="+start+"-"+end);
      const reader=response.body?.getReader();
      if(!reader)throw Error("No tile stream.");
      try{
        // Content-Range can be hidden by CORS. Always require 206, the exact
        // length and the independently pinned tile digest, even in that case.
        const range=response.headers.get("content-range"),n=response.headers.get("content-length");
        if(response.status!==206||(range!==null&&range!=="bytes "+start+"-"+end+"/"+size)||
           (n!==null&&Number(n)!==length))throw Error("Unexpected tile range.");
        const data=new Uint8Array(length);
        let pos=0;
        for(;;){
          const {value,done}=await reader.read();
          if(done)break;
          if(abort.aborted||pos+value.length>length)throw Error("Oversized tile.");
          data.set(value,pos);pos+=value.length;
        }
        if(pos!==length||data[0]!==255||data[1]!==216||data[length-2]!==255||data[length-1]!==217||
           await digestChunks([data],length)!==expected)throw Error("Tile mismatch.");
        return data.buffer;
      }finally{try{await reader.cancel();}catch{}reader.releaseLock();}
    };
  }
  async function jsonDocument(id,parent,name,requestSignal=signal){
    if(!["catalog.json","project.json","research.json"].includes(name)&&!/^[A-Za-z0-9_-]{1,100}_source_catalog_v1\.json$/.test(name))throw Error("Unsupported JSON document.");
    parent=driveId(parent);
    const actual=await metadata(id,requestSignal),size=Number(actual.size);
    if(actual.name!==name||actual.parents?.length!==1||actual.parents[0]!==parent||!["application/json","text/plain","application/octet-stream"].includes(actual.mimeType)||actual.capabilities?.canDownload!==true||!Number.isSafeInteger(size)||size<=0||size>textLimit)throw Error("Invalid JSON document metadata.");
    const chunks=await readBytes(actual,requestSignal,textLimit);
    const sha256=await digestChunks(chunks,size);
    if(actual.sha256Checksum&&actual.sha256Checksum!==sha256)throw Error("JSON digest mismatch.");
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    return {value:JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)),sha256,bytes:size};
  }
  async function catalog(root,requestSignal=signal){
    root=driveId(root);
    const result=await list(root,requestSignal,null,"catalog.json");
    if(result.incomplete||result.files.length!==1||result.files[0].parents?.length!==1||result.files[0].parents[0]!==root)throw Error("В выбранной папке не найден единственный catalog.json. Проверьте папку в настройках.");
    return jsonDocument(result.files[0].id,root,"catalog.json",requestSignal);
  }
  async function research(root,requestSignal=signal){
    root=driveId(root);
    const result=await list(root,requestSignal,null,"research.json");
    if(result.incomplete||result.files.length>1)throw Error("Проверьте список исследований.");
    if(!result.files.length)return null;
    const {value}=await jsonDocument(result.files[0].id,root,"research.json",requestSignal);
    if(value===null)throw Error("Проверьте список исследований.");
    return value;
  }
  async function text(f,requestSignal=signal){
    if(!textPreviewable(f)||f.parents?.length!==1)throw Error("Use the Drive viewer.");
    const actual=await metadata(f.id,requestSignal);
    if(!textPreviewable(actual)||actual.name!==f.name||actual.parents?.length!==1||actual.parents[0]!==f.parents[0])throw Error("Text file metadata changed.");
    const chunks=await readBytes(actual,requestSignal,textLimit),bytes=new Uint8Array(Number(actual.size));let offset=0;
    if(f.expectedSha256&&await digestChunks(chunks,Number(actual.size))!==f.expectedSha256)throw Error("Indexed text digest mismatch.");
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  }
  return {metadata,list,pathWithin,media,standaloneRelease,manifest,text,jsonDocument,catalog,research};
}
