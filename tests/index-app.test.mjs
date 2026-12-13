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
    replaceChildren(...v){for(const x of this.children)x.parentNode=null;this.children=[];this.append(...v);}
    append(...v){for(const x of v){if(x.parentNode)x.parentNode.children=x.parentNode.children.filter(y=>y!==x);x.parentNode=this;this.children.push(x);}}
    set src(v){this._src=v;if(this.tagName==="img"&&this.onload){this.naturalWidth=100;this.naturalHeight=100;this.onload();}}
    get src(){return this._src;}
    getContext(){return {drawImage(){}};}
    toBlob(fn){fn({type:"image/jpeg"});}
    querySelectorAll(){return this.children.filter(x=>["video","audio"].includes(x.tagName));}
    setAttribute(k,v){this[k]=v;}
    removeAttribute(k){if(k==="src")delete this._src;else delete this[k];}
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
  const sourceGraphic={...make("graphic00001","image.png"),mimeType:"image/png",parents:[dirs[3].id],sha256Checksum:"d".repeat(64)};
  const sourceScript={...make("script000001","script.txt"),mimeType:"text/plain",parents:[dirs[0].id],sha256Checksum:"e".repeat(64)};
  const sourceAudio={...make("audio0000001","voice.wav"),mimeType:"audio/wav",parents:[dirs[1].id],sha256Checksum:"f".repeat(64)};
  const sourceMap={...make("map000000001","map.json"),mimeType:"application/json",parents:[dirs[5].id],sha256Checksum:"a".repeat(64)};
  const archiveScript={...sourceScript,id:"script000002",name:"older_script.txt"};
  current.ru.narration=reference(sourceAudio);current.ru.observed_map=reference(sourceMap);
  const sourceCatalog={id:"sourcecat001",name:"story_source_catalog_v1.json",mimeType:"application/json",parents:[dirs[5].id]};
  const recovery={schema:"alfred.reel-source-recovery/1",project_id:"story",project_json_drive_id:manifest.id,project_manifest_sha256:row.manifest.sha256,revision:"RU V3",date:"2026-01-02",master_drive_id:ru.id,master_sha256:ru.sha256Checksum,graphics:[{...reference(sourceGraphic),folder_id:dirs[3].id,label_ru:"Исходная иллюстрация",asset_id:"IMAGE"}],scientific_sources:[{title:"Научная публикация",url:"https://example.com/paper"}],reference:{title:"Редакционный образец",url:"https://example.com/reference"},supplementary:[{...reference(sourceScript),folder_id:dirs[0].id,label_ru:"Утверждённый текст"},{...reference(sourceAudio),role:"narration",label_ru:"Запись голоса"}],footage:[{filename:sourceFilm.name,label_ru:"Полная хроника",asset_id:"FILM",folder_id:dirs[2].id,drive_id:sourceFilm.id,sha256:sourceFilm.sha256Checksum,bytes:Number(sourceFilm.size),public_url:"https://example.com/film",match_status:"original_film_available"}],shot_recovery:[{index:0,start_s:0,end_s:1,source_ids:["FILM"],status:"archival_film_available_exact_match_pending"}]};
  const records=new Map([root,project,...dirs,manifest,ru,en,old,historicalPt,sourceFilm,sourceGraphic,sourceScript,sourceAudio,sourceMap,archiveScript,sourceCatalog].map(f=>[f.id,f]));
  let scans=0,indexReads=0,mediaReads=0,plays=0,oauthDone,late=null,move=false,movedCategory=false,failIndex=false,lateArchive=null,sourceReads=0,sourceWait=null,registryMissing=false,mediaWait=null,sourceFolderScans=0,blobCounter=0;const liveBlobs=new Set(),revoked=[];
  const drive={metadata:async id=>records.get(id),research:async()=>null,catalog:async()=>{indexReads++;if(failIndex)throw Error("missing catalog.json");return {value:{schema:"alfred.reel-catalog/1",projects:[row]}};},
    pathWithin:async id=>{if(id===dirs[5].id)return [root,project,dirs[5]];if(dirs.some(d=>d.id===id))return [root,project,records.get(id)];if([sourceFilm,sourceGraphic,sourceScript,sourceAudio,sourceMap,archiveScript].some(f=>f.id===id)){const f=records.get(id);return [root,project,records.get(f.parents[0]),f];}if(id===manifest.id){if(late)await late.promise;return [root,project,dirs[5],manifest];}if(move)throw Error("outside");if(movedCategory)return [root,{id:"otherProject01",mimeType:folder},{...dirs[6],parents:["otherProject01"]},records.get(id)];return [root,project,dirs[6],records.get(id)];},
    jsonDocument:async id=>{if(id===sourceCatalog.id){sourceReads++;if(sourceWait)await sourceWait.promise;return {value:recovery};}return {value:raw,bytes:500,sha256:row.manifest.sha256};},list:async(id,signal,parent,exactName)=>{if(exactName==="story_source_catalog_v1.json")return {files:registryMissing?[]:[sourceCatalog],incomplete:false};if(dirs.some(d=>d.id===id)){sourceFolderScans++;return {files:[sourceFilm,sourceGraphic,sourceScript,sourceAudio,sourceMap,archiveScript].filter(f=>f.parents[0]===id),incomplete:false};}scans++;if(lateArchive&&id===project.id)await lateArchive.promise;return {files:id===root.id?[project]:[old],incomplete:false}},media:async()=>{mediaReads++;if(mediaWait)await mediaWait.promise;return [new Uint8Array([1,2,3])];},text:async()=> "fixture text"};
  const scope="https://www.googleapis.com/auth/drive.readonly";
  const google={accounts:{oauth2:{hasGrantedAllScopes:()=>true,initTokenClient:({callback})=>({requestAccessToken:()=>{oauthDone=callback({access_token:"mock",scope,expires_in:3600});}})}}};
  const window={google,scrollY:0,scrollTo:(x,y)=>{window.scrollY=y;},requestAnimationFrame:f=>f(),addEventListener(){}};
  const params={document,window,google,fetch:()=>{throw Error("Unexpected fetch");},OAUTH_CLIENT_ID:"mock.apps.googleusercontent.com",...impl,...ui,...index,client:()=>drive,AbortController:class{constructor(){const handlers=new Set();this.signal={aborted:false,addEventListener:(name,f)=>handlers.add(f),removeEventListener:(name,f)=>handlers.delete(f),handlers};}abort(){if(this.signal.aborted)return;this.signal.aborted=true;for(const f of [...this.signal.handlers])f();}},setTimeout:()=>1,clearTimeout(){},URL:{createObjectURL:()=>{const url="blob:fixture"+(++blobCounter);liveBlobs.add(url);return url;},revokeObjectURL(url){liveBlobs.delete(url);revoked.push(url);}},Blob:class{}};
  new Function(...Object.keys(params),appSource.replace(/^import .*;\n/gm,""))(...Object.values(params));
  const card=()=>$("catalogCards").children[0];
  $("root").value=root.id;$("login").click();await oauthDone;
  assert.ok($("researchSection").hidden);assert.equal($("researchNotice").textContent,"");
  assert.equal(scans,0);assert.equal(indexReads,1);assert.equal(mediaReads,0);assert.equal(card().children[1].textContent,"Story");
  window.scrollY=321;await card().click();
  assert.equal($("languageSelect").value,"ru");assert.ok($("projectMeta").textContent.includes("V3"));assert.ok(!$("playPreferred").hidden&&!$("historyView").open);assert.equal(mediaReads,0);
  $("languageSelect").value="en";await $("languageSelect").handlers.change();
  assert.ok($("projectMeta").textContent.includes("V2"));assert.equal(mediaReads,0);
  await $("playPreferred").click();assert.equal(mediaReads,1);assert.equal(plays,1);
  $("languageSelect").value="ru";await $("languageSelect").handlers.change();
  $("historyView").open=true;assert.equal($("projectExports").children.length,2);assert.ok($("projectExports").children[1].children[0].textContent.includes("PT"));await $("projectExports").children[1].click();assert.ok($("projectMeta").textContent.includes("PT"));await $("returnCurrent").click();await $("projectExports").children[0].click();assert.ok($("projectMeta").textContent.includes("V1"));assert.equal(mediaReads,1);
  await $("returnCurrent").click();assert.ok($("projectMeta").textContent.includes("V3"));
  const tab=role=>$("projectFolders").children.find(b=>b.dataset.role===role).children[0];
  const walk=e=>[e,...e.children.flatMap(walk)],nodes=()=>walk($("materialFiles"));
  const has=t=>nodes().some(n=>n.textContent===t),contains=t=>nodes().some(n=>n.textContent.includes(t));
  const clickText=t=>nodes().find(n=>n.tagName==="button"&&n.textContent===t).click();
  assert.deepEqual($("projectFolders").children.map(x=>x.dataset.role),["01_Research","script","03_Footage","04_Graphics","audio","montage"]);
  assert.equal(sourceReads,0);assert.ok($("materialFiles").hidden);
  await $("playPreferred").click();assert.equal(mediaReads,2);assert.equal(plays,2);
  await tab("01_Research").click();assert.equal(sourceReads,1);assert.equal(mediaReads,2);
  assert.ok(!$("preview").hidden&&$("openDrive").href.includes(ru.id));
  assert.ok(has("Научная публикация"));assert.ok(contains("Редакционный образец"));assert.ok(!has("Полная хроника"));assert.ok(!has("Исходная иллюстрация"));assert.ok(!has("Утверждённый текст"));assert.ok(!has("Запись голоса"));assert.ok(!contains("планов: исходники"));
  assert.ok(nodes().some(n=>n.href==="https://example.com/paper"));assert.ok(!nodes().some(n=>n.href==="https://example.com/film"));
  await tab("01_Research").click();assert.ok($("materialFiles").hidden);assert.ok(!$("preview").hidden);
  await tab("03_Footage").click();assert.ok(has("Полная хроника"));assert.ok(!has("Научная публикация"));assert.ok(!has("Исходная иллюстрация"));assert.ok(nodes().some(n=>n.href==="https://example.com/film"));
  await clickText("Смотреть");assert.ok($("openDrive").href.includes(sourceFilm.id));assert.equal(mediaReads,2);
  await tab("script").click();assert.ok($("preview").hidden);assert.ok(has("Утверждённый текст"));assert.ok(!has("Запись голоса"));
  await clickText("Показать файлы · 01_Research");assert.ok(has("older_script.txt"));assert.ok(!has("script.txt"));assert.equal(sourceFolderScans,1);
  await tab("audio").click();assert.ok(has("Запись голоса"));assert.ok(!has("Озвучка этой версии"));assert.ok(!has("Утверждённый текст"));
  await tab("montage").click();assert.ok(contains("планов: исходники"));assert.ok(has("Монтажная карта JSON"));assert.ok(!has("Полная хроника"));await clickText("Монтажная карта JSON");assert.ok($("openDrive").href.includes(sourceMap.id));
  await tab("04_Graphics").click();assert.ok(has("Исходная иллюстрация"));assert.ok(!has("Полная хроника"));assert.ok(!has("Научная публикация"));assert.equal(mediaReads,2);
  await clickText("Загрузить миниатюры");assert.equal(mediaReads,3);assert.ok(nodes().some(n=>n.tagName==="img"&&n.src?.startsWith("blob:")));assert.equal(liveBlobs.size,1);
  await tab("audio").click();assert.equal(liveBlobs.size,0);assert.ok(!has("Исходная иллюстрация"));
  await tab("04_Graphics").click();let finishMedia;mediaWait={promise:new Promise(r=>{finishMedia=r;})};const pendingThumb=clickText("Загрузить миниатюры");
  // Let the request reach the media read before cancelling it by switching section.
  for(let i=0;i<20&&mediaReads<4;i++)await Promise.resolve();
  assert.equal(mediaReads,4);await tab("script").click();finishMedia();await pendingThumb;mediaWait=null;
  assert.equal(liveBlobs.size,0);assert.ok(!nodes().some(n=>n.tagName==="img"));
  $("languageSelect").value="en";await $("languageSelect").handlers.change();
  await tab("03_Footage").click();assert.ok(contains("Реестр относится к RU V3"));assert.ok(!has("Полная хроника"));
  $("languageSelect").value="ru";await $("languageSelect").handlers.change();
  registryMissing=true;await tab("audio").click();assert.ok(contains("Реестр исходников для выбранной версии не найден"));assert.ok(has("Озвучка этой версии"));registryMissing=false;
  await tab("audio").click();
  let resolveSource;sourceWait={promise:new Promise(r=>{resolveSource=r;})};
  const sourcePending=tab("01_Research").click();
  $("languageSelect").value="en";await $("languageSelect").handlers.change();resolveSource();await sourcePending;sourceWait=null;
  assert.ok($("materialFiles").hidden);assert.ok(!has("Полная хроника"));assert.equal(mediaReads,4);
  $("languageSelect").value="ru";await $("languageSelect").handlers.change();
  move=true;await $("playPreferred").click();assert.equal(mediaReads,4);assert.ok(!$("openDrive").href);move=false;
  movedCategory=true;await $("playPreferred").click();assert.equal(mediaReads,4);assert.ok(!$("openDrive").href);movedCategory=false;
  $("backCatalog").click();assert.equal(window.scrollY,321);assert.equal(document.activeElement,card());assert.equal(indexReads,1);assert.equal(scans,0);
  let release;late={promise:new Promise(r=>{release=r;})};const pending=card().click();$("backCatalog").click();release();await pending;late=null;
  assert.ok($("projectView").hidden&&!$("catalogView").hidden);assert.equal(mediaReads,4);
  $("filesView").open=true;await $("filesView").handlers.toggle();assert.equal(scans,1);assert.equal(indexReads,1);
  let finishArchive;lateArchive={promise:new Promise(r=>{finishArchive=r;})};const pendingArchive=$("items").children[0].click();await card().click();finishArchive();await pendingArchive;lateArchive=null;$("backCatalog").click();$("filesView").open=true;await $("filesView").handlers.toggle();assert.equal(scans,3);assert.equal($("items").children[0].children[1].textContent,old.name);
  failIndex=true;await $("catalogRefresh").click();assert.equal(scans,3);assert.equal($("catalogCards").children.length,0);assert.ok($("catalogNotice").textContent.includes("missing catalog.json"));
  $("logout").click();assert.ok($("library").hidden&&$("projectView").hidden&&$("catalogCards").children.length===0);
}
test("JSON-first sign-in, current-language playback, lazy history/archive, stale responses and scroll restoration",async()=>{
  await exercise(assert,await readFile(new URL("../docs/app.mjs",import.meta.url),"utf8"),impl,ui,index);
});
