import assert from "node:assert/strict";
import test from "node:test";
import {parseIndex,readIndex,readIndexedProject,readIndexedCover,resolveIndexedVariant,defaultLanguage,durationLabel} from "../docs/index-ui.mjs";
const folder="application/vnd.google-apps.folder",root={id:"root00000001",mimeType:folder};
const roles=["01_Research","02_Voice","03_Footage","04_Graphics","05_Music","06_Project","07_Exports"];
function fixture(i=1){
  const project={id:"project0000"+i,mimeType:folder,parents:[root.id],name:"Example"};
  const dirs=roles.map((name,n)=>({id:"category"+i+"00"+n,name,mimeType:folder,parents:[project.id]}));
  const manifest={id:"manifest000"+i,name:"project.json",mimeType:"application/json",parents:[dirs[5].id]};
  const cover={id:"poster00000"+i,name:"cover.jpg",mimeType:"image/jpeg",parents:[project.id],size:"50",sha256Checksum:"c".repeat(64)};
  const video=(l,n)=>({id:"video000"+i+l+n,name:"story_"+l+"_v"+n+".mp4",mimeType:"video/mp4",parents:[dirs[6].id],size:"100",sha256Checksum:"a".repeat(64),modifiedTime:"2026-01-0"+i+"T10:00:00Z"});
  const ru=video("ru",3),en=video("en",2),old=video("ru",1);
  const ref=f=>({drive_id:f.id,filename:f.name,sha256:f.sha256Checksum,bytes:Number(f.size)});
  const current={en:{version:"V2",export:{...ref(en),duration_s:30}},ru:{version:"V3",export:{...ref(ru),duration_s:42}}};
  const raw={schema:"alfred.reel-project/1",project_id:"example-"+i,title:"Example "+i,project_folder_id:project.id,folders:Object.fromEntries(dirs.map(f=>[f.name,f.id])),current,history:{ru:[{version:"V1",export:ref(old)}]}};
  const row={project_id:raw.project_id,title:raw.title,project_folder_id:project.id,manifest:{drive_id:manifest.id,filename:manifest.name,sha256:"b".repeat(64),bytes:500},cover:ref(cover),current:Object.fromEntries(Object.entries(current).map(([l,v])=>[l,{...v,export:{...v.export,modified_at:ru.modifiedTime}}])),latest_export_at:ru.modifiedTime};
  const files=new Map([project,...dirs,manifest,cover,ru,en,old].map(f=>[f.id,f]));let reads=[],docSha=row.manifest.sha256;
  const drive={catalog:async()=>({value:{schema:"alfred.reel-catalog/1",projects:[row]}}),list:()=>{throw Error("Archive scan prohibited");},pathWithin:async(x,r)=>{assert.equal(r,root.id);return x===project.id?[root,project]:[root,project,dirs[5],manifest]},jsonDocument:async()=>({value:raw,sha256:docSha,bytes:500}),metadata:async x=>{reads.push(x);return files.get(x)},media:async(f)=>{reads.push("media:"+f.id);return [new Uint8Array(50)]}};
  return {row,raw,drive,files,project,dirs,ru,en,old,cover,reads,changeDigest:()=>{docSha="d".repeat(64)}};
}
const wrap=(...projects)=>({schema:"alfred.reel-catalog/1",projects});
test("v2 lists projects before their first export and opens their verified folders",async()=>{
  const f=fixture(),other=fixture(2);
  const draft={...f.row,current:{},latest_export_at:null};
  const catalog={schema:"alfred.reel-catalog/2",projects:[draft,other.row]};
  const rows=parseIndex(catalog);
  assert.deepEqual(rows.map(row=>row.id),[other.row.project_id,f.row.project_id]);
  assert.throws(()=>parseIndex(wrap(draft)));
  assert.throws(()=>parseIndex({...catalog,projects:[{...draft,latest_export_at:other.row.latest_export_at}]}));
  delete f.raw.history;
  f.raw.schema="alfred.reel-project/2";f.raw.current={};
  const project=await readIndexedProject(f.drive,root.id,rows[1],{});
  assert.equal(project.stale,false);assert.equal(project.current.length,0);assert.equal(project.folders.length,7);
  assert.ok(!f.reads.some(id=>id.startsWith("media:")));
});
test("Index only, export-date order, RU preference and strict duplicate/format checks",async()=>{
  const a=fixture(1),b=fixture(2);
  assert.deepEqual(parseIndex(wrap(a.row,b.row)).map(x=>x.id),["example-2","example-1"]);
  const rows=await readIndex(a.drive,root.id,{});assert.equal(defaultLanguage(rows[0].current),"ru");assert.equal(durationLabel(42),"0:42");
  assert.throws(()=>parseIndex(wrap(a.row,a.row)));
  assert.throws(()=>parseIndex(wrap({...a.row,latest_export_at:"2026-01-02T10:00:00Z"})));
  assert.throws(()=>parseIndex(wrap({...a.row,current:{}})));
  assert.throws(()=>parseIndex(wrap({...a.row,cover:{...a.row.cover,bytes:1048577}})));
  assert.deepEqual(a.reads,[]);
});
test("Selected project resolves declared variants, not folder contents, and reads history lazily",async()=>{
  const f=fixture(),row=parseIndex(wrap(f.row))[0];
  const p=await readIndexedProject(f.drive,root.id,row,{});
  assert.equal(p.stale,false);f.ru.modifiedTime=f.ru.modifiedTime.replace("Z",".000Z");assert.equal((await readIndexedProject(f.drive,root.id,row,{})).stale,false);assert.equal(defaultLanguage(p.current),"ru");assert.equal(p.current.find(v=>v.language==="ru").file.id,f.ru.id);
  assert.equal(p.history[0].ref.drive_id,f.old.id);assert.ok(!f.reads.includes(f.old.id));
  assert.equal((await resolveIndexedVariant(f.drive,p,p.history[0],{})).id,f.old.id);
  assert.ok(!f.reads.some(v=>v.startsWith("media:")));
});
test("Stale index uses newly verified manifest; moved exports and categories fail closed",async()=>{
  const f=fixture(),row=parseIndex(wrap(f.row))[0];f.changeDigest();f.raw.current.ru.version="V4";
  let p=await readIndexedProject(f.drive,root.id,row,{});assert.equal(p.stale,true);assert.equal(p.current.find(v=>v.language==="ru").version,"V4");
  f.ru.parents=["foreign00001"];await assert.rejects(readIndexedProject(f.drive,root.id,row,{}));f.ru.parents=[f.dirs[6].id];
  f.dirs[0].name="Other";await assert.rejects(readIndexedProject(f.drive,root.id,row,{}));
});
test("Cover requires verified ancestry, exact parent and matching digest",async()=>{
  const f=fixture(),row=parseIndex(wrap(f.row))[0];
  assert.equal((await readIndexedCover(f.drive,root.id,row,{})).file.id,f.cover.id);
  f.cover.sha256Checksum="d".repeat(64);await assert.rejects(readIndexedCover(f.drive,root.id,row,{}));
  f.cover.sha256Checksum="c".repeat(64);f.drive.pathWithin=async()=>[{id:"foreign00001"},f.project];
  await assert.rejects(readIndexedCover(f.drive,root.id,row,{}));assert.equal(f.reads.filter(x=>x.startsWith("media:")).length,1);
});
