import assert from "node:assert/strict";
import test from "node:test";
import {createHash,webcrypto} from "node:crypto";
import {client} from "../docs/drive.mjs";
if(!globalThis.crypto?.subtle)Object.defineProperty(globalThis,"crypto",{value:webcrypto,configurable:true});
const hash=b=>createHash("sha256").update(b).digest("hex");
test("Exact-name catalog query, native UTF-8 and SHA-256; duplicates and changed bytes rejected",async()=>{
  const root="root00000001",id="catalog00001",payload=new TextEncoder().encode('{"schema":"alfred.reel-catalog/1","projects":[],"title":"Пример"}');
  const file={id,name:"catalog.json",mimeType:"application/json",parents:[root],size:String(payload.length),sha256Checksum:hash(payload),capabilities:{canDownload:true}};
  let duplicate=false,shortcut=false,bad=false,reads=0,queries=[];
  const d=client("mock",async(url,options)=>{
    const u=new URL(url),q=u.searchParams;assert.equal(options.method,"GET");
    if(u.pathname.endsWith("/"+root))return {ok:true,json:async()=>({id:root,mimeType:"application/vnd.google-apps.folder"})};
    if(u.pathname.endsWith("/files")){queries.push(q.get("q"));return {ok:true,json:async()=>({files:duplicate?[file,{...file,id:"catalog00002",mimeType:shortcut?"application/vnd.google-apps.shortcut":file.mimeType}]:[file,{...file,id:"foreign00001",name:"other.json"}]})};}
    if(!q.has("alt"))return {ok:true,json:async()=>file};
    reads++;const bytes=payload.slice();if(bad)bytes[5]^=1;let i=0;
    return {ok:true,headers:{get:k=>k==="content-type"?"application/json":null},body:{getReader:()=>({read:async()=>i++?{done:true}:{done:false,value:bytes},cancel:async()=>{},releaseLock(){}})}};
  });
  const doc=await d.catalog(root);assert.equal(doc.value.title,"Пример");assert.equal(doc.sha256,hash(payload));
  assert.equal(queries[0],"'"+root+"' in parents and trashed = false and name = 'catalog.json'");
  duplicate=true;await assert.rejects(d.catalog(root));assert.equal(reads,1);shortcut=true;await assert.rejects(d.catalog(root));assert.equal(reads,1);duplicate=false;bad=true;await assert.rejects(d.catalog(root));assert.equal(reads,2);
});
test("Indexed media bytes are hash checked after exact metadata revalidation",async()=>{
  const id="video0000001",payload=new Uint8Array([1,2,3]),expectedSha256=hash(payload);
  const f={id,name:"story.mp4",mimeType:"video/mp4",parents:["folder000001"],size:"3",sha256Checksum:expectedSha256,capabilities:{canDownload:true}};
  let actual=f,bad=false,reads=0;
  const d=client("mock",async url=>{
    if(!url.includes("alt=media"))return {ok:true,json:async()=>actual};
    reads++;let n=0;return {ok:true,headers:{get:k=>k==="content-type"?"video/mp4":null},body:{getReader:()=>({read:async()=>n++?{done:true}:{done:false,value:bad?new Uint8Array([3,2,1]):payload},cancel:async()=>{},releaseLock(){}})}};
  });
  assert.equal((await d.media({...f,expectedSha256}))[0].length,3);bad=true;await assert.rejects(d.media({...f,expectedSha256}));assert.equal(reads,2);
  actual={...f,parents:["foreign00001"]};await assert.rejects(d.media({...f,expectedSha256}));assert.equal(reads,2);
});
