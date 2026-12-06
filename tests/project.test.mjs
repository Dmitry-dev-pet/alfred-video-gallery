import assert from "node:assert/strict";
import test from "node:test";
import {projectFolders,manifestSummary,inspectProject} from "../docs/project-ui.mjs";
const root={id:"projectRoot001",name:"Example"};
const roles=["Research","Voice","Footage","Graphics","Music","Project","Exports"];
const folders=roles.map((name,i)=>({id:"category000"+i,name:"0"+(i+1)+"_"+name,mimeType:"application/vnd.google-apps.folder",parents:[root.id]}));
const manifest={id:"manifest00001",name:"project.json",mimeType:"application/json",parents:[folders[5].id]};
const v1={id:"export0000001",name:"example_v1.mp4",mimeType:"video/mp4",modifiedTime:"2026-01-01"};
const v2={id:"export0000002",name:"example_v2.mp4",mimeType:"video/mp4",modifiedTime:"2026-01-02"};
test("Recognize category folders without changing ordinary folders",()=>{
  assert.equal(projectFolders(folders)[0].role,"Exports");assert.equal(projectFolders(folders).length,7);
  assert.equal(projectFolders([folders[0],folders[6]]),null);
  assert.equal(projectFolders([...folders,{...folders[6],id:"duplicate001"}]),null);
});
test("Manifest summary accepts bounded scalar fields only",()=>{
  assert.equal(manifestSummary({current_version:"V2",stage:"review",language:"en",latest_export:{drive_file_id:v2.id}}).ref,v2.id);
  assert.equal(manifestSummary({title:{html:"<script>"},status:"a".repeat(241)}).title,"");
  assert.equal(manifestSummary({status:"a".repeat(241)}).status,"");assert.throws(()=>manifestSummary([]));
});
test("Declared listed export, newest fallback, duplicate manifest and no arbitrary ID requests",async()=>{
  let reads=[],manifestReads=0,data={current_version:"V1",latest_export:{id:v1.id}};
  const drive={list:async id=>{reads.push(id);return {files:id===folders[6].id?[v1,v2]:[manifest],incomplete:false}},manifest:async(f,parent)=>{assert.equal(f.id,manifest.id);assert.equal(parent,folders[5].id);manifestReads++;return data}};
  const p=await inspectProject(drive,root,folders,{aborted:false});
  assert.equal(p.preferred.id,v1.id);assert.equal(p.selection,"Declared export");assert.equal(reads.length,2);
  data={latest_export:{id:"unlisted00001"}};const fallback=await inspectProject(drive,root,folders,{aborted:false});
  assert.equal(fallback.preferred.id,v2.id);assert.equal(fallback.selection,"Most recently modified listed export");assert.ok(fallback.issues.length);assert.equal(reads.length,4);assert.equal(manifestReads,2);
  const duplicate=await inspectProject(drive,root,[...folders,{...manifest,parents:[root.id]}],{aborted:false});assert.equal(duplicate.manifest,null);assert.equal(manifestReads,2);
});
test("Missing manifest and incomplete listing still provide real folder navigation",async()=>{
  const drive={list:async id=>({files:id===folders[6].id?[v1]:[],incomplete:true}),manifest:()=>{throw Error("Unexpected manifest request")}};
  const p=await inspectProject(drive,root,folders,{aborted:false});
  assert.equal(p.folders.length,7);assert.equal(p.preferred.id,v1.id);assert.equal(p.manifest,null);assert.equal(p.issues.length,3);
  assert.equal(await inspectProject(drive,root,[],{aborted:false}),null);
});
test("Cancelled project inspection cannot return private metadata",async()=>{
  const signal={aborted:false};const drive={list:async()=>{signal.aborted=true;return {files:[],incomplete:false}}};
  await assert.rejects(inspectProject(drive,root,folders,signal));
});
