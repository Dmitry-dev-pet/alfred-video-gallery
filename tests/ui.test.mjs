import assert from "node:assert/strict";
import test from "node:test";
import {category,selectItems,thumbnailBatch,thumbnailLimit} from "../docs/gallery-ui.mjs";
const make=(id,name,mimeType,size=1,modifiedTime="2026-01-01")=>({id,name,mimeType,size:String(size),modifiedTime,capabilities:{canDownload:true}});
const folder=make("folder00001","Project 1","application/vnd.google-apps.folder");
const first=make("video000001","Clip 2","video/mp4",100);
const second=make("video000002","Clip 10","video/mp4",200,"2026-12-01");
const audio=make("audio000001","Voice","audio/wav");
const doc=make("doc00000001","Notes","application/pdf");
const files=[second,doc,audio,first,folder];
test("type filters, natural names and stable folder-first sorts",()=>{
  assert.equal(category(doc),"document");
  assert.deepEqual(selectItems(files).map(f=>f.id),[folder,first,second,doc,audio].map(f=>f.id));
  assert.deepEqual(selectItems(files,"CLIP","video","date"),[second,first]);
  assert.deepEqual(selectItems(files,"","video","size"),[second,first]);
  assert.deepEqual(selectItems(files,"","folder"),[folder]);
  assert.deepEqual(selectItems(files,"","audio"),[audio]);
  assert.deepEqual(selectItems(files,"missing"),[]);
  assert.equal(files[0],second);
});
test("cover batches are bounded and never include unsupported, oversized, denied or cached media",()=>{
  const eight=Array.from({length:12},(_,i)=>make("cover"+i,"Cover "+i,"video/mp4",thumbnailLimit));
  assert.equal(thumbnailBatch(eight,new Map()).length,4);
  const tiny=eight.map(f=>({...f,size:"1"}));assert.equal(thumbnailBatch(tiny,new Map()).length,8);
  assert.equal(thumbnailBatch(tiny,new Map(Array.from({length:23},(_,i)=>["old"+i,"blob:mock"]))).length,1);
  assert.deepEqual(thumbnailBatch([folder,audio,doc,{...first,size:String(thumbnailLimit+1)},{...second,capabilities:{canDownload:false}},first],new Map([[first.id,"blob:mock"]])),[]);
});
