import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import * as impl from "../docs/drive.mjs";
import * as ui from "../docs/gallery-ui.mjs";
import * as index from "../docs/index-ui.mjs";
async function exercise(assert,appSource,impl,ui,index){
  class Element{
    constructor(tag){this.tagName=tag;this.children=[];this.handlers={};this.dataset={};this.value="";this.textContent="";this.hidden=true;this.open=false;}
    addEventListener(name,fn){this.handlers[name]=fn;}
    replaceChildren(...v){this.children=v;}
    append(...v){this.children.push(...v);}
    querySelectorAll(){return this.children.filter(x=>["video","audio"].includes(x.tagName));}
    setAttribute(k,v){this[k]=v;}
    removeAttribute(k){delete this[k];}
    scrollIntoView(){}
    focus(){document.activeElement=this;}
    click(){return this.handlers.click?.();}
    pause(){}
    load(){}
    play(){plays++;return Promise.resolve();}
  }
  const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Element(id));return ids.get(id);};
  const document={getElementById:$,createElement:t=>new Element(t)},folder="application/vnd.google-apps.folder";
  const root={id:"root00000001",mimeType:folder,name:"Root"},project={id:"project00001",mimeType:folder,name:"Story",parents:[root.id]};
  const roles=["01_Research","02_Voice","03_Footage","04_Graphics","05_Music","06_Project","07_Exports"];
  const dirs=roles.map((name,i)=>({id:"category000"+i,name,mimeType:folder,parents:[project.id]}));
  const manifest={id:"manifest00001",name:"project.json",mimeType:"application/json",parents:[dirs[5].id]};
  const make=(id,name)=>({id,name,mimeType:"video/mp4",size:"3",sha256Checksum:"a".repeat(64),modifiedTime:"2026-01-02T10:00:00Z",parents:[dirs[6].id],capabilities:{canDownload:true}});
  const ru=make("video0000001","story_ru_v3.mp4"),en=make("video0000002","story_en_v2.mp4"),old=make("video0000003","story_ru_v1.mp4"),historicalPt=make("video0000004","story_pt_v1.mp4");
  const reference=f=>({drive_id:f.id,filename:f.name,sha256:f.sha256Checksum,bytes:3,duration_s:42});
  const current={en:{version:"V2",export:reference(en)},ru:{version:"V3",export:reference(ru)}};
  const raw={schema:"alfred.reel-project/1",project_id:"story",title:"Story",project_folder_id:project.id,folders:Object.fromEntries(dirs.map(f=>[f.name,f.id])),current,history:{ru:[{version:"V1",export:reference(old)}],pt:[{version:"V1",export:reference(historicalPt)}]}};
  const row={project_id:"story",title:"Story",project_folder_id:project.id,manifest:{drive_id:manifest.id,filename:"project.json",bytes:500,sha256:"b".repeat(64)},current:Object.fromEntries(Object.entries(current).map(([k,v])=>[k,{...v,export:{...v.export,modified_at:ru.modifiedTime}}])),latest_export_at:ru.modifiedTime};
  const sourceFilm={...make("source000001","archive_film.mp4"),parents:[dirs[2].id],size:String(80*1024*1024),sha256Checksum:"c".repeat(64)};
  const sourceCatalog={id:"sourcecat001",name:"story_source_catalog_v1.json",mimeType:"application/json",parents:[dirs[5].id]};
  const recovery={schema:"alfred.reel-source-recovery/1",project_id:"story",project_json_drive_id:manifest.id,project_manifest_sha256:row.manifest.sha256,revision:"RU V3",date:"2026-01-02",master_drive_id:ru.id,master_sha256:ru.sha256Checksum,graphics:[],footage:[{filename:sourceFilm.name,label_ru:"Полная хроника",asset_id:"FILM",folder_id:dirs[2].id,drive_id:sourceFilm.id,sha256:sourceFilm.sha256Checksum,bytes:Number(sourceFilm.size),public_url:"https://example.com/film",match_status:"original_film_available"}],shot_recovery:[{index:0,start_s:0,end_s:1,source_ids:["FILM"],status:"archival_film_available_exact_match_pending"}]};
  const records=new Map([root,project,...dirs,manifest,ru,en,old,historicalPt,sourceFilm,sourceCatalog].map(f=>[f.id,f]));
  let scans=0,indexReads=0,mediaReads=0,plays=0,oauthDone,late=null,move=false,movedCategory=false,failIndex=false,lateArchive=null,sourceReads=0,sourceWait=null;
  const drive={metadata:async id=>records.get(id),catalog:async()=>{indexReads++;if(failIndex)throw Error("missing catalog.json");return {value:{schema:"alfred.reel-catalog/1",projects:[row]}};},
    pathWithin:async id=>{if(id===dirs[5].id)return [root,project,dirs[5]];if(id===sourceFilm.id)return [root,project,dirs[2],sourceFilm];if(id===manifest.id){if(late)await late.promise;return [root,project,dirs[5],manifest];}if(move)throw Error("outside");if(movedCategory)return [root,{id:"otherProject01",mimeType:folder},{...dirs[6],parents:["otherProject01"]},records.get(id)];return [root,project,dirs[6],records.get(id)];},
    jsonDocument:async id=>{if(id===sourceCatalog.id){sourceReads++;if(sourceWait)await sourceWait.promise;return {value:recovery};}return {value:raw,bytes:500,sha256:row.manifest.sha256};},list:async(id,signal,parent,exactName)=>{if(exactName==="story_source_catalog_v1.json")return {files:[sourceCatalog],incomplete:false};scans++;if(lateArchive&&id===project.id)await lateArchive.promise;return {files:id===root.id?[project]:[old],incomplete:false}},media:async()=>{mediaReads++;return [new Uint8Array([1,2,3])];}};
  const scope="https://www.googleapis.com/auth/drive.readonly";
  const google={accounts:{oauth2:{hasGrantedAllScopes:()=>true,initTokenClient:({callback})=>({requestAccessToken:()=>{oauthDone=callback({access_token:"mock",scope,expires_in:3600});}})}}};
  const window={google,scrollY:0,scrollTo:(x,y)=>{window.scrollY=y;},requestAnimationFrame:f=>f(),addEventListener(){}};
  const params={document,window,google,fetch:()=>{throw Error("Unexpected fetch");},OAUTH_CLIENT_ID:"mock.apps.googleusercontent.com",...impl,...ui,...index,client:()=>drive,AbortController:class{constructor(){this.signal={aborted:false};}abort(){this.signal.aborted=true;}},setTimeout:()=>1,clearTimeout(){},URL:{createObjectURL:()=>"blob:fixture",revokeObjectURL(){}},Blob:class{}};
  new Function(...Object.keys(params),appSource.replace(/^import .*;\n/gm,""))(...Object.values(params));
  const card=()=>$("catalogCards").children[0];
  $("root").value=root.id;$("login").click();await oauthDone;
  assert.equal(scans,0);assert.equal(indexReads,1);assert.equal(mediaReads,0);assert.equal(card().children[1].textContent,"Story");
  window.scrollY=321;await card().click();
  assert.equal($("languageSelect").value,"ru");assert.ok($("projectMeta").textContent.includes("V3"));assert.ok(!$("playPreferred").hidden&&!$("historyView").open);assert.equal(mediaReads,0);
  $("languageSelect").value="en";await $("languageSelect").handlers.change();
  assert.ok($("projectMeta").textContent.includes("V2"));assert.equal(mediaReads,0);
  await $("playPreferred").click();assert.equal(mediaReads,1);assert.equal(plays,1);
  $("languageSelect").value="ru";await $("languageSelect").handlers.change();
  $("historyView").open=true;assert.equal($("projectExports").children.length,2);assert.ok($("projectExports").children[1].children[0].textContent.includes("PT"));await $("projectExports").children[1].click();assert.ok($("projectMeta").textContent.includes("PT"));await $("returnCurrent").click();await $("projectExports").children[0].click();assert.ok($("projectMeta").textContent.includes("V1"));assert.equal(mediaReads,1);
  await $("returnCurrent").click();assert.ok($("projectMeta").textContent.includes("V3"));
  const sourceTab=()=>$("projectFolders").children.find(b=>b.dataset.role==="01_Research");
  const walk=e=>[e,...e.children.flatMap(walk)],sourceNodes=()=>walk($("materialFiles"));
  assert.equal(sourceReads,0);
  await sourceTab().click();assert.equal(sourceReads,1);assert.equal(mediaReads,1);
  assert.ok(sourceNodes().some(n=>n.textContent==="Источники и происхождение"));
  assert.ok(sourceNodes().some(n=>n.textContent==="Полная хроника"));
  assert.ok(sourceNodes().some(n=>n.textContent.includes("В этом реестре отдельный список научных публикаций")));
  assert.ok(sourceNodes().some(n=>n.href==="https://example.com/film"));
  await sourceNodes().find(n=>n.textContent==="Открыть файл").click();
  assert.ok($("openDrive").href.includes(sourceFilm.id));assert.equal(mediaReads,1);
  $("languageSelect").value="en";await $("languageSelect").handlers.change();
  await sourceTab().click();assert.equal(sourceReads,2);assert.ok(sourceNodes().some(n=>n.textContent.includes("Реестр относится к RU V3")));assert.ok(!sourceNodes().some(n=>n.textContent==="Полная хроника"));
  $("languageSelect").value="ru";await $("languageSelect").handlers.change();
  let resolveSource;sourceWait={promise:new Promise(r=>{resolveSource=r;})};
  const sourcePending=sourceTab().click();
  $("languageSelect").value="en";await $("languageSelect").handlers.change();resolveSource();await sourcePending;sourceWait=null;
  assert.ok(!sourceNodes().some(n=>n.textContent==="Полная хроника"));assert.equal(mediaReads,1);
  $("languageSelect").value="ru";await $("languageSelect").handlers.change();
  move=true;await $("playPreferred").click();assert.equal(mediaReads,1);assert.ok(!$("openDrive").href);move=false;
  movedCategory=true;await $("playPreferred").click();assert.equal(mediaReads,1);assert.ok(!$("openDrive").href);movedCategory=false;
  $("backCatalog").click();assert.equal(window.scrollY,321);assert.equal(document.activeElement,card());assert.equal(indexReads,1);assert.equal(scans,0);
  let release;late={promise:new Promise(r=>{release=r;})};const pending=card().click();$("backCatalog").click();release();await pending;late=null;
  assert.ok($("projectView").hidden&&!$("catalogView").hidden);assert.equal(mediaReads,1);
  $("filesView").open=true;await $("filesView").handlers.toggle();assert.equal(scans,1);assert.equal(indexReads,1);
  let finishArchive;lateArchive={promise:new Promise(r=>{finishArchive=r;})};const pendingArchive=$("items").children[0].click();await card().click();finishArchive();await pendingArchive;lateArchive=null;$("backCatalog").click();$("filesView").open=true;await $("filesView").handlers.toggle();assert.equal(scans,3);assert.equal($("items").children[0].children[1].textContent,old.name);
  failIndex=true;await $("catalogRefresh").click();assert.equal(scans,3);assert.equal($("catalogCards").children.length,0);assert.ok($("catalogNotice").textContent.includes("missing catalog.json"));
  $("logout").click();assert.ok($("library").hidden&&$("projectView").hidden&&$("catalogCards").children.length===0);
}
test("JSON-first sign-in, current-language playback, lazy history/archive, stale responses and scroll restoration",async()=>{
  await exercise(assert,await readFile(new URL("../docs/app.mjs",import.meta.url),"utf8"),impl,ui,index);
});
