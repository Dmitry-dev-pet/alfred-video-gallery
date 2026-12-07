import assert from "node:assert/strict";
import test from "node:test";
import {parseSourceRecovery,readSourceRecovery,resolveRecoveryAsset} from "../docs/index-ui.mjs";
import {client} from "../docs/drive.mjs";
const mime="application/vnd.google-apps.folder",root={id:"root00000001",mimeType:mime};
function fixture(){
  const project={id:"project00001",mimeType:mime,parents:[root.id],name:"Example"};
  const folder=(name,id)=>({name,id,mimeType:mime,parents:[project.id]});
  const folders=[folder("06_Project","folder000001"),folder("04_Graphics","folder000002"),folder("03_Footage","folder000003")].map(file=>({name:file.name,file}));
  const p={project,projectId:"example",manifest:{id:"manifest0001",sha256:"a".repeat(64)},folders};
  const v={ref:{drive_id:"master000001",sha256:"b".repeat(64)}};
  const a={filename:"illustration.png",label_ru:"Схема",asset_id:"A",folder_id:folders[1].file.id,drive_id:"source000001",sha256:"c".repeat(64),bytes:10,publication_cleared:false};
  const b={filename:"film.mp4",asset_id:"B",folder_id:folders[2].file.id,drive_id:"source000002",sha256:"d".repeat(64),bytes:100,public_url:"https://example.com/film",source_range_s:[2,4]};
  const raw={schema:"alfred.reel-source-recovery/1",project_id:p.projectId,project_json_drive_id:p.manifest.id,project_manifest_sha256:p.manifest.sha256,revision:"RU V1",date:"2026-01-01",master_drive_id:v.ref.drive_id,master_sha256:v.ref.sha256,graphics:[a],footage:[b],supplementary:[],shot_recovery:[{index:0,start_s:0,end_s:1,source_ids:["A"],status:"independent_image_recovered"},{index:1,start_s:1,end_s:2,source_ids:["B"],status:"archival_film_available_exact_match_pending"},{index:2,start_s:2,end_s:3,source_ids:["C"],status:"original_image_missing"}]};
  const registry={id:"registry0001",name:"example_source_catalog_v1.json",parents:[folders[0].file.id],mimeType:"application/json"};
  let calls=[],result={files:[registry],incomplete:false},path=[root,project,folders[0].file];
  const drive={pathWithin:async()=>path,list:async(...a)=>{calls.push(a);return result},jsonDocument:async()=>{calls.push("json");return {value:raw}},metadata:async()=>({id:a.drive_id,name:a.filename,parents:[a.folder_id],mimeType:"image/png",size:"10",sha256Checksum:a.sha256})};
  return {p,v,raw,registry,calls,drive,changeResult:x=>{result=x},changePath:x=>{path=x},root};
}
test("Source register preserves status, explicit film range and missing science",()=>{
  const f=fixture(),data=parseSourceRecovery(f.raw,f.p,f.v);
  assert.equal(data.state,"ready");
  assert.deepEqual(data.counts,{confirmed:1,pending:1,missing:1,other:0});
  assert.equal(data.graphics[0].file.role,"04_Graphics");
  assert.equal(data.footage[0].url,"https://example.com/film");
  assert.deepEqual(data.footage[0].range,[2,4]);
  assert.equal(data.scientific.length,0);
  assert.equal(data.publicationApproved,false);
});
test("Version, manifest, and external link boundaries",()=>{
  const f=fixture();
  assert.equal(parseSourceRecovery(f.raw,f.p,{ref:{drive_id:"different0001",sha256:f.v.ref.sha256}}).state,"other-version");
  assert.throws(()=>parseSourceRecovery({...f.raw,project_manifest_sha256:"e".repeat(64)},f.p,f.v));
  assert.throws(()=>parseSourceRecovery({...f.raw,project_id:"other"},f.p,f.v));
  f.raw.footage[0].public_url="javascript:alert(1)";
  f.raw.graphics[0].folder_id="foreign00001";
  const d=parseSourceRecovery(f.raw,f.p,f.v);
  assert.equal(d.footage[0].url,null);assert.equal(d.graphics[0].file,null);
  assert.throws(()=>parseSourceRecovery({...f.raw,shot_recovery:[...f.raw.shot_recovery,f.raw.shot_recovery[0]]},f.p,f.v));
});
test("Only exact verified category lookup, duplicate and moved registries fail closed",async()=>{
  const f=fixture();
  const data=await readSourceRecovery(f.drive,f.root.id,f.p,f.v,{});
  assert.equal(data.state,"ready");
  assert.equal(f.calls[0][3],"example_source_catalog_v1.json");
  assert.equal(f.calls[0][2],f.p.project.id);
  f.changeResult({files:[],incomplete:false});assert.equal((await readSourceRecovery(f.drive,f.root.id,f.p,f.v,{})).state,"missing");
  f.changeResult({files:[f.registry,{...f.registry,id:"registry0002"}],incomplete:false});await assert.rejects(readSourceRecovery(f.drive,f.root.id,f.p,f.v,{}));
  f.changeResult({files:[],incomplete:true});await assert.rejects(readSourceRecovery(f.drive,f.root.id,f.p,f.v,{}));
  f.changePath([f.root,{...f.p.project,id:"foreign00001"},f.p.folders[0].file]);await assert.rejects(readSourceRecovery(f.drive,f.root.id,f.p,f.v,{}));
});
test("Source assets require expected role, exact metadata and digest",async()=>{
  const f=fixture(),d=parseSourceRecovery(f.raw,f.p,f.v);
  const a=await resolveRecoveryAsset(f.drive,f.p,d.graphics[0],{});
  assert.equal(a.expectedSha256,f.raw.graphics[0].sha256);
  const good=f.drive.metadata;f.drive.metadata=async id=>({...await good(id),parents:["foreign00001"]});
  await assert.rejects(resolveRecoveryAsset(f.drive,f.p,d.graphics[0],{}));
  await assert.rejects(resolveRecoveryAsset(f.drive,f.p,{file:null},{}));
});
test("Drive transport permits only literal safe source registry names",async()=>{
  const f=fixture(),category=f.p.folders[0].file;let queries=[];
  const d=client("mock",async url=>{
    const u=new URL(url);
    if(u.pathname.endsWith("/"+category.id))return {ok:true,json:async()=>category};
    queries.push(u.searchParams.get("q"));return {ok:true,json:async()=>({files:[f.registry,{...f.registry,id:"other000001",name:"other.json"}]})};
  });
  const result=await d.list(category.id,undefined,f.p.project.id,f.registry.name);
  assert.equal(result.files.length,1);
  assert.equal(queries[0],"'"+category.id+"' in parents and trashed = false and name = '"+f.registry.name+"'");
  await assert.rejects(d.list(category.id,undefined,f.p.project.id,"anything' or true"));
  assert.equal(queries.length,1);
});

test("Audio with inherited category must exactly match selected manifest; actual and historical ranges remain distinct",()=>{
  const f=fixture(),narration={drive_id:"voice0000001",filename:"voice.wav",sha256:"f".repeat(64)},music={drive_id:"music0000001",filename:"track.m4a",sha256:"9".repeat(64)};
  f.p.folders.push({name:"02_Voice",file:{id:"folder000004"}},{name:"05_Music",file:{id:"folder000005"}});
  f.v.materials={narration,music};
  f.raw.supplementary=[{...narration,role:"narration",duration_s:82.5},{...music,role:"music"},{...music,drive_id:"foreign00001",role:"music"}];
  f.raw.footage[0].v19_render={start_s:7.6,end_s:15.6};
  f.raw.shot_recovery[1].historical_provenance=["Earlier version, candidate range"];
  f.raw.shot_recovery[1].source_ranges={B:{start_s:1,end_s:3}};
  f.raw.shot_recovery.push({index:3,start_s:3,end_s:4,source_ids:["B"],status:"original_video_inputs_recovered",source_ranges:{B:{start_s:7.6,end_s:15.6},C:{start_s:1,end_s:2}}});
  f.raw.animation_sources=[{title:"Early procedural archive",members:["index.html"],status:"not an exact layered restore"}];
  const d=parseSourceRecovery(f.raw,f.p,f.v);
  assert.equal(d.supplementary[0].file.role,"02_Voice");
  assert.equal(d.supplementary[0].duration,82.5);
  assert.equal(d.supplementary[1].file.role,"05_Music");
  assert.equal(d.supplementary[2].file,null);
  assert.deepEqual(d.footage[0].renderRange,[7.6,15.6]);
  assert.deepEqual(d.shots[1].historical,["Earlier version, candidate range"]);
  assert.deepEqual(d.shots[1].exactRanges,[]);
  assert.deepEqual(d.shots[3].exactRanges,[{assetId:"B",range:[7.6,15.6]}]);
  assert.deepEqual(d.animation[0].members,["index.html"]);
});

test("Explicit immutable version pin survives manifest revision and never scans",async()=>{
  const f=fixture(),pin={drive_id:"registry0001",filename:"example_source_catalog_v1.json",sha256:"8".repeat(64),bytes:900};
  f.v.materials={source_catalog:pin};f.p.manifest.sha256="7".repeat(64);
  f.drive.metadata=async()=>({...f.registry,size:String(pin.bytes),sha256Checksum:pin.sha256});
  f.drive.jsonDocument=async()=>({value:f.raw,sha256:pin.sha256,bytes:pin.bytes});
  assert.equal((await readSourceRecovery(f.drive,f.root.id,f.p,f.v,{})).state,"ready");assert.equal(f.calls.length,0);
  f.drive.jsonDocument=async()=>({value:f.raw,sha256:"0".repeat(64),bytes:pin.bytes});
  await assert.rejects(readSourceRecovery(f.drive,f.root.id,f.p,f.v,{}));
  f.drive.metadata=async()=>({...f.registry,parents:["foreign00001"],size:String(pin.bytes),sha256Checksum:pin.sha256});
  await assert.rejects(readSourceRecovery(f.drive,f.root.id,f.p,f.v,{}));
  f.v.materials.source_catalog=null;
  await assert.rejects(readSourceRecovery(f.drive,f.root.id,f.p,f.v,{}));
});
test("Versioned projection is bound to the exact export, edit plan and technical register",()=>{
  const f=fixture(),edl={drive_id:"editplan0001",filename:"edit.json",sha256:"e".repeat(64),bytes:50},technical={drive_id:"technical001",filename:"technical.json",sha256:"f".repeat(64),bytes:60};
  f.v.version="V4";f.v.ref.duration_s=3;f.v.materials={edit_plan:edl,technical_source_catalog:technical};
  const v2={...f.raw,schema:"alfred.reel-source-recovery/2",revision:"V4",edit_plan:edl,technical_registry:technical};
  delete v2.project_manifest_sha256;v2.graphics[0].timeline_intervals=[[0,1]];
  v2.shot_recovery=[
    {index:0,start_s:0,end_s:1,source_ids:["A"],status:"independent_replacement_generated"},
    {index:1,start_s:1,end_s:2,source_ids:["B"],status:"independent_source_verified",source_ranges:{B:{start_s:4,end_s:5}}},
    {index:2,start_s:2,end_s:3,source_ids:[],status:"procedural_graphic"}
  ];
  const d=parseSourceRecovery(v2,f.p,f.v,true);
  assert.equal(d.counts.confirmed,3);assert.deepEqual(d.graphics[0].intervals,[[0,1]]);
  assert.deepEqual(d.shots[1].exactRanges,[{assetId:"B",range:[4,5]}]);
  assert.throws(()=>parseSourceRecovery(v2,f.p,f.v));
  assert.throws(()=>parseSourceRecovery({...v2,revision:"V3"},f.p,f.v,true));
  assert.throws(()=>parseSourceRecovery({...v2,edit_plan:{...edl,sha256:"0".repeat(64)}},f.p,f.v,true));
  assert.throws(()=>parseSourceRecovery({...v2,shot_recovery:v2.shot_recovery.slice(0,2)},f.p,f.v,true));
  assert.equal(parseSourceRecovery({...v2,master_sha256:"0".repeat(64)},f.p,f.v,true).state,"other-version");
});
