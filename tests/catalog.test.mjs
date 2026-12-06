import assert from "node:assert/strict";
import test from "node:test";
import {catalogCandidates,readCatalogPage,filterCatalog,catalogTitle,displayTitle} from "../docs/catalog-ui.mjs";
import {namedPoster} from "../docs/project-ui.mjs";
const folder="application/vnd.google-apps.folder";
const root={id:"archive000001",name:"Archive",mimeType:folder};
const child=(name,i)=>({id:"project00000"+String(i).padStart(2,"0"),name,mimeType:folder,parents:[root.id]});
const p=child("sample-story",1),unrelated=child("documents",2),category=child("02_Voice",3);
const vid={id:"video0000001",name:"sample_v2.mp4",mimeType:"video/mp4",parents:[p.id]};
const poster={id:"poster000001",name:"cover.webp",mimeType:"image/webp",size:"500",capabilities:{canDownload:true},parents:[p.id]};
test("Catalog lists video folders and loose videos, not technical folders, unrelated files or external children",async()=>{
  const direct={...vid,id:"video0000002",parents:[root.id]},outside={...p,id:"outside00001",parents:["another00001"]};
  const candidates=catalogCandidates(root,[p,unrelated,category,direct,outside,poster]);
  assert.equal(candidates.length,3);
  const reads=[];
  const d={list:async(id,signal,parent)=>{reads.push([id,parent]);return {files:id===p.id?[vid,poster]:[],incomplete:false}},media:()=>{throw Error("No media during catalog scan")}};
  const page=await readCatalogPage(d,root,candidates,0,{aborted:false});
  assert.equal(page.rows.length,2);assert.equal(reads.length,2);assert.ok(reads.every(r=>r[1]===root.id));
  const project=page.rows.find(x=>!x.standalone);assert.equal(project.project.poster.id,poster.id);assert.equal(catalogTitle(project),"sample story");assert.equal(displayTitle(vid),"sample v2");
  assert.equal(filterCatalog(page.rows,"sample","with-video").length,2);assert.equal(filterCatalog(page.rows,"","without-video").length,0);
});
test("Catalog scans at most twelve candidate folders per batch and never invents results",async()=>{
  const candidates=Array.from({length:20},(_,i)=>child("story "+i,i));let calls=0;
  const d={list:async()=>{calls++;return {files:[],incomplete:false}}};
  const a=await readCatalogPage(d,root,candidates,0,{aborted:false});assert.equal(calls,12);assert.equal(a.remaining,8);assert.equal(a.rows.length,0);
  const b=await readCatalogPage(d,root,candidates,a.next,{aborted:false});assert.equal(calls,20);assert.equal(b.remaining,0);
});
test("Only unique small named raster posters are selected",()=>{
  assert.equal(namedPoster([poster]),poster);assert.equal(namedPoster([poster,{...poster,id:"duplicate0001"}]),null);
  assert.equal(namedPoster([{...poster,name:"random.webp"}]),null);assert.equal(namedPoster([{...poster,size:String(1024*1024+1)}]),null);
  assert.equal(namedPoster([{...poster,mimeType:"image/svg+xml"}]),null);
});
test("Catalogue abort and session expiry cannot return stale rows",async()=>{
  const signal={aborted:false};await assert.rejects(readCatalogPage({list:async()=>{signal.aborted=true;return {files:[],incomplete:false}}},root,[p],0,signal));
  const e=Error("Expired");e.status=401;await assert.rejects(readCatalogPage({list:async()=>{throw e}},root,[p],0,{aborted:false}));
});
