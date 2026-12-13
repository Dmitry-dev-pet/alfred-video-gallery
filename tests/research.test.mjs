import assert from "node:assert/strict";
import test from "node:test";
import {createHash,webcrypto} from "node:crypto";
import {client} from "../docs/drive.mjs";
import {parseResearch,researchKey} from "../docs/index-ui.mjs";

if(!globalThis.crypto?.subtle)Object.defineProperty(globalThis,"crypto",{value:webcrypto,configurable:true});
const row={title:"Collection",description:"Two paintings",filename:"latest.html",drive_id:"sample000001"};
const raw={schema:"alfred.research-index/1",atlases:[row]};
const hash=b=>createHash("sha256").update(b).digest("hex");

test("Only a bounded unique set of indexed atlas files is eligible",()=>{
  assert.deepEqual(parseResearch(null),[]);
  assert.deepEqual(parseResearch(raw),[{title:row.title,description:row.description,file:row.drive_id,name:row.filename}]);
  for(const bad of [{}, {...raw,schema:"other"}, {...raw,atlases:[row,row]},
    {...raw,atlases:Array.from({length:25},(_,i)=>({...row,drive_id:"sample00000"+i}))}])
    assert.throws(()=>parseResearch(bad));
  for(const bad of [{title:" "},{description:"x".repeat(221)},{filename:"file.pdf"},
    {filename:"../file.html"},{filename:""},{drive_id:"other/drive"},{drive_id:""}])
    assert.throws(()=>parseResearch({...raw,atlases:[{...row,...bad}]}));
});

test("Tab return hint is stable and cannot supply an address",async()=>{
  const key=await researchKey(row.drive_id);
  assert.match(key,/^[0-9a-f]{64}$/);
  assert.equal(key,await researchKey(row.drive_id));
  assert.notEqual(key,await researchKey("sample000002"));
  assert.ok(!key.includes(row.drive_id));
  await assert.rejects(researchKey("../"));
});

test("Optional research index uses one exact name, rejects ambiguity, moves and altered bytes",async()=>{
  const root="root00000001";
  let payload=Buffer.from(JSON.stringify(raw));
  const file={id:"research0001",name:"research.json",mimeType:"application/json",parents:[root],
    size:String(payload.length),sha256Checksum:hash(payload),capabilities:{canDownload:true}};
  let listing={files:[]},actual=file,reads=0;
  const d=client("test",async (address,options)=>{
    const u=new URL(address);
    assert.equal(options.method,"GET");assert.equal(options.cache,"no-store");
    if(u.pathname.endsWith("/"+root))return Response.json({id:root,mimeType:"application/vnd.google-apps.folder"});
    if(u.pathname.endsWith("/files")){
      assert.equal(u.searchParams.get("q"),"'" + root + "' in parents and trashed = false and name = 'research.json'");
      return Response.json(listing);
    }
    assert.ok(u.pathname.endsWith("/"+file.id));
    if(!u.searchParams.get("alt"))return Response.json(actual);
    reads++;return new Response(payload,{headers:{"Content-Type":"application/json"}});
  });
  assert.equal(await d.research(root),null);
  listing={files:[file]};assert.deepEqual(await d.research(root),raw);
  for(const patch of [{parents:["other0000001"]},{mimeType:"text/html"},{capabilities:{canDownload:false}},
    {name:"other.json"},{size:"262145"},{mimeType:"application/vnd.google-apps.shortcut"}]){
    actual={...file,...patch};await assert.rejects(d.research(root));
  }
  assert.equal(reads,1);
  actual={...file,sha256Checksum:"a".repeat(64)};await assert.rejects(d.research(root));
  actual=file;listing={files:[file,{...file,id:"research0002"}]};await assert.rejects(d.research(root));
  listing={files:[file],incompleteSearch:true};await assert.rejects(d.research(root));
  assert.equal(reads,2);
  payload=Buffer.from("null");
  actual={...file,size:String(payload.length),sha256Checksum:hash(payload)};
  listing={files:[actual]};
  await assert.rejects(d.research(root),/список исследований/);
  assert.equal(reads,3);
});
