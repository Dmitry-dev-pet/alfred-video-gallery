import assert from "node:assert/strict";
import test from "node:test";
import {scanProduction,productionHint,productionStage,productionLimits} from "../docs/production-ui.mjs";
const folder="application/vnd.google-apps.folder";
const root={id:"root00000001",name:"Root",mimeType:folder};
const f=(id,name,parent,mimeType=folder)=>({id,name,parents:[parent],mimeType});
const story=f("story0000001","Story",root.id),empty=f("empty0000001","Empty",root.id),foreign=f("foreign00001","Foreign",root.id);
const exports=f("exports00001","07_Exports",story.id),voice=f("voice0000001","02_Voice",story.id),emptyExports=f("exports00002","07_Exports",empty.id),emptyVoice=f("voice0000002","02_Voice",empty.id);
const movie=(id,name,parent,modifiedTime)=>({...f(id,name,parent,"video/mp4"),size:"5",sha256Checksum:"a".repeat(64),modifiedTime});
const old=movie("oldvideo0001","story_ru_v1.mp4",exports.id,"2026-01-01T00:00:00Z"),fresh=movie("newvideo0001","story_ru_en_v2.mp4",exports.id,"2026-01-02T00:00:00Z"),outside=movie("outside00001","outside.mp4",foreign.id,"2026-01-03T00:00:00Z");
const index=[{folderId:story.id,title:"Indexed story",latest:Date.parse(old.modifiedTime),current:[{language:"ru",version:"V1",ref:{drive_id:old.id,filename:old.name,bytes:5,sha256:old.sha256Checksum}}]}];
function raw(file,dirs,files,issues=[]){return {file,standalone:false,project:{folders:dirs,exports:files,issues}};}
const rows=[raw(story,[{role:"Exports",file:exports},{role:"Voice",file:voice}],[outside,old,fresh]),raw(empty,[{role:"Exports",file:emptyExports},{role:"Voice",file:emptyVoice}],[])];
const helpers={catalogCandidates:(_root,files)=>files,readCatalogPage:async(_d,_r,_q,offset)=>({rows:offset?[]:rows,issues:[],discovered:[],next:offset+2})};
const ctrl=()=>new AbortController();
test("Indexed current stays distinct from a later multi-language filename; no outside media or approvals inferred",async()=>{
  const calls=[];const drive={list:async(id,_s,parent)=>{calls.push([id,parent]);return {files:id===root.id?[story,empty]:id===voice.id?[f("audio0000001","speech.wav",voice.id,"audio/wav"),outside]:[],incomplete:false};},media(){throw Error("No media reads");}};
  const result=await scanProduction(drive,root,index,ctrl().signal,helpers);const a=result.rows[0],b=result.rows[1];
  assert.equal(a.title,"Indexed story");assert.deepEqual(a.exports.map(x=>x.id),[fresh.id,old.id]);assert.deepEqual(a.newer.map(x=>x.id),[fresh.id]);assert.equal(a.current[0].found,true);assert.equal(a.materials.Voice,1);assert.equal(productionHint(fresh),"RU/EN V2");assert.equal(productionStage(a),"Есть видеоэкспорт");assert.equal(productionStage(b),"Первый экспорт не найден");assert.equal(a.publication,undefined);assert.deepEqual(calls,[[root.id,undefined],[voice.id,story.id],[emptyVoice.id,empty.id]]);
});
test("Failed or partial listing is unknown; an unobserved index row is not promoted",async()=>{
  const broken=raw(story,[{role:"Exports",file:exports},{role:"Voice",file:voice}],[],["Exports unavailable"]);
  const result=await scanProduction({list:async id=>({files:id===root.id?[story]:[],incomplete:true})},root,[...index,{folderId:foreign.id,title:"Not observed",latest:0,current:[]}],ctrl().signal,{...helpers,readCatalogPage:async()=>({rows:[broken],issues:[],discovered:[],next:1})});
  assert.equal(productionStage(result.rows.find(r=>r.id===story.id)),"Проверка экспортов неполная");assert.equal(result.rows.find(r=>r.id===story.id).materials.Voice,null);assert.equal(productionStage(result.rows.find(r=>r.id===foreign.id)),"В каталоге; в архиве не проверен");assert.ok(result.issues.length);
});
test("Cancellation and authorization failures propagate rather than publishing stale rows",async()=>{
  const a=ctrl();await assert.rejects(scanProduction({list:async()=>{a.abort();return {files:[]};}},root,[],a.signal,helpers),/Cancelled/);
  await assert.rejects(scanProduction({list:async id=>{if(id===root.id)return {files:[story,empty]};throw Object.assign(Error("Expired"),{status:401});}},root,index,ctrl().signal,helpers),/Expired/);
});
test("Candidate and material-list budgets stop the scan explicitly",async()=>{
  const candidates=Array.from({length:productionLimits.candidates+3},(_,i)=>f("sample"+i,"Sample "+i,root.id));
  const many=candidates.slice(0,productionLimits.candidates).map(p=>raw(p,["Research","Voice","Footage","Graphics","Music","Project"].map((role,i)=>({role,file:f(p.id+"dir"+i,role,p.id)})),[]));
  let n=0;const r=await scanProduction({list:async id=>{n++;return {files:id===root.id?candidates:[],incomplete:false};}},root,[],ctrl().signal,{catalogCandidates:(_r,files)=>files,readCatalogPage:async(_d,_r,q,o)=>({rows:many.slice(o,o+12),issues:[],discovered:[],next:Math.min(o+12,q.length)})});
  assert.equal(r.scanned,productionLimits.candidates);assert.equal(r.materialLists,productionLimits.materialLists);assert.equal(n,productionLimits.materialLists+1);assert.equal(r.truncated,true);
});
