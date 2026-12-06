import assert from "node:assert/strict";
import test from "node:test";
import {client} from "../docs/drive.mjs";
test("Manifest read revalidates exact metadata and bounds streamed bytes",async()=>{
  const parent="projectRoot001",id="manifest00001",payload=Uint8Array.from('{"version":"V2"}',c=>c.charCodeAt(0));
  const file={id,name:"project.json",mimeType:"application/json",parents:[parent],size:String(payload.length),capabilities:{canDownload:true}};
  let actual=file,reads=0,mode="normal";
  const d=client("mock",async(url,options)=>{
    assert.ok(url.startsWith("https://www.googleapis.com/drive/v3/files/"+id+"?"));assert.equal(options.method,"GET");
    if(!url.includes("alt=media"))return {ok:true,json:async()=>actual};
    reads++;let n=0;return {ok:true,headers:{get:k=>k==="content-type"?"application/json":null},body:{getReader:()=>({read:async()=>n++?{done:true}:{done:false,value:mode==="over"?new Uint8Array(payload.length+1):payload},cancel:async()=>{},releaseLock(){}})}};
  });
  assert.deepEqual(await d.manifest(file,parent),{version:"V2"});
  for(const bad of [{...file,parents:["outside00001"]},{...file,size:"262145"},{...file,mimeType:"image/svg+xml"},{...file,name:"other.json"}]){actual=bad;await assert.rejects(d.manifest(file,parent));}
  assert.equal(reads,1);actual=file;mode="over";await assert.rejects(d.manifest(file,parent));assert.equal(reads,2);
});
