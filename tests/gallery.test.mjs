import assert from "node:assert/strict";
import test from "node:test";
import * as impl from "../docs/drive.mjs";
async function testSuite(assert, impl){
  const {driveId,kind,previewable,driveLink,client}=impl;
  const root="root00000001",sub="folder000001",vid="video0000001",other="other0000001",outside="outside00001",folder="application/vnd.google-apps.folder";
  const records={
    [root]:{id:root,mimeType:folder,name:"Root"},
    [sub]:{id:sub,mimeType:folder,parents:[root]},
    [vid]:{id:vid,mimeType:"video/mp4",size:"3",capabilities:{canDownload:true},parents:[sub]},
    [outside]:{id:outside,mimeType:folder},
    [other]:{id:other,mimeType:"video/mp4",parents:[outside]}
  };
  const tests=[];
  async function check(name,fn){await fn();tests.push(name);}
  await check("valid Drive links and hostile input rejection",async()=>{assert(driveId("https://drive.google.com/drive/u/0/folders/"+root+"?usp=sharing")===root);assert(driveId("https://drive.google.com/file/d/"+vid+"/view")===vid);for(const s of ["https://evil.example/drive/folders/"+root,"' or trashed = false","javascript:alert(1)"]){let failed=false;try{driveId(s)}catch{failed=true}assert(failed);}});
  await check("safe preview whitelist and size/permission bounds",async()=>{assert(kind(records[vid])==="video");assert(previewable(records[vid]));assert(!previewable({...records[vid],mimeType:"image/svg+xml"}));assert(!previewable({...records[vid],size:"999999999"}));assert(!previewable({...records[vid],capabilities:{canDownload:false}}));assert(!previewable({...records[vid],size:undefined}));assert(driveLink(records[vid])==="https://drive.google.com/file/d/"+vid+"/view");});
  const requests=[];
  let mode="normal";
  function reply(body){return {ok:true,json:async()=>body};}
  const d=client("mock-token",async(url,options)=>{
    requests.push({url,options});const [path,query]=url.split("?");const params=Object.fromEntries(query.split("&").map(s=>s.split("=").map(decodeURIComponent)));
    assert(path.startsWith("https://www.googleapis.com/drive/v3/files"));
    assert(options.method==="GET"&&options.headers.Authorization==="Bearer mock-token"&&options.redirect==="error"&&options.cache==="no-store"&&options.credentials==="omit");
    assert(!url.includes("mock-token"));
    if(params.alt==="media"){
      const parts=mode==="oversize"?[new Uint8Array([1,2,3,4])]:mode==="short"?[new Uint8Array([1])]:[new Uint8Array([1,2]),new Uint8Array([3])];
      let i=0;return {ok:true,headers:{get:k=>k==="content-type"?"video/mp4":null},body:{getReader:()=>({read:async()=>i<parts.length?{done:false,value:parts[i++]}:{done:true},cancel:async()=>{},releaseLock(){}})}};
    }
    if(path.endsWith("/files")){
      assert(params.q==="'"+root+"' in parents and trashed = false");
      if(params.pageToken)return reply({files:[records[sub],{id:"shortcut0001",mimeType:"application/vnd.google-apps.shortcut",parents:[root]}],incompleteSearch:true,...(mode==="loop"?{nextPageToken:"p2"}:{})});
      return reply({files:[records[sub],records[other]],nextPageToken:"p2"});
    }
    const id=path.split("/").at(-1);return records[id]?reply(records[id]):{ok:false,status:404};
  });
  await check("paginated list filters foreign entries, shortcuts and duplicates",async()=>{const result=await d.list(root);assert(result.files.length===1&&result.files[0].id===sub&&result.incomplete);assert(requests.length===2);});
  await check("repeated page fails",async()=>{mode="loop";let failed=false;try{await d.list(root)}catch{failed=true}assert(failed);mode="normal";});
  await check("direct ID verifies root ancestry",async()=>{const p=await d.pathWithin(vid,root);assert(p.map(f=>f.id).join(",")===[root,sub,vid].join(","));let failed=false;try{await d.pathWithin(other,root)}catch{failed=true}assert(failed);});
  await check("media completes exact length; over/under reads rejected",async()=>{assert((await d.media(records[vid])).reduce((n,c)=>n+c.length,0)===3);for(const m of ["oversize","short"]){mode=m;let failed=false;try{await d.media(records[vid])}catch{failed=true}assert(failed);}mode="normal";});
  await check("HTTP 401 is distinguishable",async()=>{const e=client("x",async()=>({ok:false,status:401}));let status;try{await e.metadata(root)}catch(err){status=err.status}assert(status===401);});
  return tests;
}
test("Drive viewer contract",async()=>{await testSuite(assert.ok,impl);});
