import assert from "node:assert/strict";
import test from "node:test";
import {client,textPreviewable} from "../docs/drive.mjs";
test("Plain text preview is bounded, extension and MIME restricted, and revalidates the parent",async()=>{
  const id="script000001",parent="project000001",payload=Uint8Array.from("A subtitle line",c=>c.charCodeAt(0));
  const f={id,name:"script.srt",mimeType:"text/plain",size:String(payload.length),parents:[parent],capabilities:{canDownload:true}};
  assert.ok(textPreviewable(f));assert.equal(textPreviewable({...f,name:"script.html"}),false);assert.equal(textPreviewable({...f,size:"999999"}),false);
  let actual=f,reads=0;const d=client("mock",async(url,options)=>{
    assert.equal(options.method,"GET");if(!url.includes("alt=media"))return {ok:true,json:async()=>actual};
    reads++;let n=0;return {ok:true,headers:{get:k=>k==="content-type"?"text/plain":null},body:{getReader:()=>({read:async()=>n++?{done:true}:{done:false,value:payload},cancel:async()=>{},releaseLock(){}})}};
  });
  assert.equal(await d.text(f),"A subtitle line");actual={...f,parents:["outside00001"]};await assert.rejects(d.text(f));assert.equal(reads,1);
});
