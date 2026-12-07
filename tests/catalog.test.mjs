import assert from "node:assert/strict";
import test from "node:test";
import {catalogCandidates,readCatalogPage,filterCatalog,catalogTitle,displayTitle,exportLanguage,exportVersion,exportOptions,projectLanguages,declaredVariant,languageOf,versionOf} from "../docs/catalog-ui.mjs";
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

test("Grouped archive discovery flattens up to three folder levels without scanning project categories",async()=>{
  const group=child("Collection",10),topic={...child("Documentaries",11),parents:[group.id]},story={...child("Example story",12),parents:[topic.id]};
  const roles=["Research","Voice","Footage","Graphics","Music","Project","Exports"].map((r,i)=>({...child("0"+(i+1)+"_"+r,20+i),parents:[story.id]}));
  const exports={...vid,parents:[roles[6].id]},calls=[];
  const data=new Map([[group.id,[topic]],[topic.id,[story]],[story.id,roles],[roles[5].id,[]],[roles[6].id,[exports]]]);
  const d={list:async(id,signal,parent)=>{calls.push([id,parent]);return {files:data.get(id)||[],incomplete:false}},media:()=>{throw Error("Unexpected media read")}};
  const queue=catalogCandidates(root,[group]);let cursor=0,rows=[];
  for(let i=0;i<3;i++){const page=await readCatalogPage(d,root,queue,cursor,{aborted:false});queue.push(...page.discovered);cursor=page.next;rows.push(...page.rows);}
  assert.equal(rows.length,1);assert.deepEqual(rows[0].path.map(f=>f.id),[root.id,group.id,topic.id,story.id]);assert.equal(rows[0].project.exports[0].id,exports.id);
  assert.deepEqual(calls.map(x=>x[0]).sort(),[group.id,topic.id,story.id,roles[5].id,roles[6].id].sort());
});
test("Invalid nested chain is rejected and deeper folders are not scanned",async()=>{
  const group=child("Group",10),leaf={...child("Leaf",11),parents:["foreign00001"],catalogPath:[root,group,{...child("Leaf",11),parents:[group.id]}]};let reads=0;
  const d={list:async()=>{reads++;return {files:[],incomplete:false}}};
  assert.equal((await readCatalogPage(d,root,[leaf],0,{aborted:false})).rows.length,0);assert.equal(reads,0);
  assert.equal(catalogCandidates(group,[{...child("Too deep",12),parents:[group.id]}],[root,child("Other",13),child("Middle",14),group]).length,0);
});
test("Explicit filename language and version tokens only; preserve unknown and preferred exports",()=>{
  const en={...vid,id:"english00001",name:"story_en_v12.mp4"},ru={...vid,id:"russian00001",name:"story-RU-v2.mp4"},u={...vid,id:"unknown00001",name:"unrelated_renewal.mp4"};
  const p={preferred:ru,exports:[en,u,ru]};
  assert.equal(exportLanguage(en),"en");assert.equal(exportLanguage(ru),"ru");assert.equal(exportLanguage(u),"und");assert.equal(exportLanguage({...u,name:"story_ru_en.mp4"}),"und");
  assert.equal(exportVersion(en),"V12");assert.equal(exportVersion(u),"");assert.deepEqual(projectLanguages(p),["en","ru","und"]);assert.deepEqual(exportOptions(p,"all"),[ru,en,u]);assert.deepEqual(exportOptions(p,"en"),[en]);assert.deepEqual(exportOptions(p,"und"),[u]);
});

test("Each language prioritizes its declared current version; older variants stay selectable",()=>{
  const ru={...vid,id:"russian00001",name:"story_ru_v7.mp4"},en={...vid,id:"english00001",name:"story_v4.mp4"},older={...vid,id:"english00002",name:"story_en_v3.mp4"};
  const p={preferred:ru,exports:[older,en,ru],declaredExports:[{language:"ru",version:"V7",file:ru},{language:"en",version:"V4",file:en}]};
  assert.deepEqual(projectLanguages(p),["en","ru"]);assert.equal(languageOf(p,en),"en");assert.equal(versionOf(p,en),"V4");assert.equal(declaredVariant(p,older),null);
  assert.deepEqual(exportOptions(p,"en"),[en,older]);assert.deepEqual(exportOptions(p,"all"),[ru,en,older]);
});
