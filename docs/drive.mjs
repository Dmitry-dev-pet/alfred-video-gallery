export function driveId(input) {
  const s=String(input??"").trim();
  if(/^[A-Za-z0-9_-]{10,150}$/.test(s)) return s;
  const m=s.match(/^https:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|file\/d\/)([A-Za-z0-9_-]{10,150})(?:\/(?:view|edit))?\/?(?:[?#].*)?$/);
  if(!m) throw Error("Enter a Drive folder/file link or ID.");
  return m[1];
}

export function kind(f) {
  if(["video/mp4","video/webm","video/ogg"].includes(f.mimeType))return "video";
  if(["audio/mpeg","audio/mp4","audio/wav","audio/x-wav","audio/ogg","audio/webm","audio/flac","audio/x-flac","audio/aac"].includes(f.mimeType))return "audio";
  if(["image/jpeg","image/png","image/webp","image/gif","image/avif"].includes(f.mimeType))return "img";
  return null;
}

export function previewable(f,limit=64*1024*1024){
  const n=Number(f.size);
  return !!kind(f)&&f.capabilities?.canDownload===true&&Number.isSafeInteger(n)&&n>0&&n<=limit;
}

export function driveLink(f){
  return f.mimeType==="application/vnd.google-apps.folder"?"https://drive.google.com/drive/folders/"+driveId(f.id):"https://drive.google.com/file/d/"+driveId(f.id)+"/view";
}

export function client(token,fetcher,signal){
  const base="https://www.googleapis.com/drive/v3/files",folder="application/vnd.google-apps.folder",shortcut="application/vnd.google-apps.shortcut";
  const fields="id,name,mimeType,size,modifiedTime,parents,trashed,capabilities(canDownload,canListChildren)";
  async function get(path,params,requestSignal=signal){
    const query=Object.entries(params).map(([k,v])=>encodeURIComponent(k)+"="+encodeURIComponent(v)).join("&");
    const r=await fetcher(base+path+"?"+query,{method:"GET",headers:{Authorization:"Bearer "+token},credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal:requestSignal});
    if(!r.ok){const e=Error(r.status===401?"Session expired. Sign in again.":r.status===403?"Google denied read access.":r.status===404?"File unavailable.":"Drive error "+r.status);e.status=r.status;throw e;}return r;
  }
  async function metadata(id){
    id=driveId(id);const f=await(await get("/"+id,{fields,supportsAllDrives:"true"})).json();
    if(f.id!==id||f.trashed||f.mimeType===shortcut)throw Error("Unavailable item.");return f;
  }
  async function list(id){
    id=driveId(id);let next,incomplete=false;const seen=new Set(),files=new Map();
    do{
      const data=await(await get("",{q:"'"+id+"' in parents and trashed = false",fields:"nextPageToken,incompleteSearch,files("+fields+")",pageSize:1000,orderBy:"folder,name_natural",supportsAllDrives:"true",includeItemsFromAllDrives:"true",corpora:"user",...(next?{pageToken:next}:{})})).json();
      incomplete||=data.incompleteSearch===true;
      for(const f of data.files??[])if(!f.trashed&&f.parents?.includes(id)&&/^[A-Za-z0-9_-]{10,150}$/.test(f.id)&&f.mimeType!==shortcut)files.set(f.id,f);
      next=data.nextPageToken;if(next&&seen.has(next))throw Error("Repeated Drive page.");if(next)seen.add(next);
    }while(next);
    return {files:[...files.values()],incomplete};
  }
  async function pathWithin(id,root){
    root=driveId(root);const path=[await metadata(id)],seen=new Set();
    while(path[0].id!==root){
      const f=path[0];
      if(seen.has(f.id)||seen.size>=64||f.parents?.length!==1)throw Error("Item is outside the selected folder or its path cannot be verified.");
      seen.add(f.id);const p=await metadata(f.parents[0]);if(p.mimeType!==folder)throw Error("Invalid parent.");path.unshift(p);
    }
    if(path[0].mimeType!==folder)throw Error("Root is not a folder.");
    return path;
  }
  async function media(f,requestSignal=signal,limit=64*1024*1024){
    if(!previewable(f,limit))throw Error("Use the Drive viewer.");
    const r=await get("/"+driveId(f.id),{alt:"media",supportsAllDrives:"true"},requestSignal);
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
  return {metadata,list,pathWithin,media};
}
