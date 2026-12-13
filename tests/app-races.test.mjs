import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import * as impl from "../docs/drive.mjs";
import * as ui from "../docs/gallery-ui.mjs";
import * as index from "../docs/index-ui.mjs";
async function runAppRaceTests(assert,appSource,impl){
  class Element{
    constructor(tag){this.tagName=tag;this.dataset={};this.children=[];this.handlers={};this.textContent="";this.value="";this.hidden=false;}
    addEventListener(name,fn){this.handlers[name]=fn;}
    click(){return this.handlers.click?.();}
    focus(){document.activeElement=this;}
    replaceChildren(...children){this.children=children;}
    append(...children){this.children.push(...children);}
    querySelectorAll(){return [];}
    setAttribute(){}
    removeAttribute(k){delete this[k];}
    scrollIntoView(){}
  }
  const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Element(id));return ids.get(id);};
  const document={getElementById:$,createElement:tag=>new Element(tag)};
  const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
  const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  const folder="application/vnd.google-apps.folder",scope="https://www.googleapis.com/auth/drive.readonly";
  const root={id:"root00000001",mimeType:folder,name:"Root"},old={id:"oldFile00001",mimeType:"application/pdf",name:"Old"},newer={id:"newFile00001",mimeType:"application/pdf",name:"New"},other={id:"otherFile001",mimeType:"application/pdf",name:"Other"};
  const firstList=deferred(),lookups=[];let calls=0,oauthDone;
  const c={metadata:async()=>root,research:async()=>null,catalog:async()=>({value:{schema:"alfred.reel-catalog/1",projects:[]}}),list:()=>++calls===1?firstList.promise:Promise.resolve({files:[newer],incomplete:false}),pathWithin:(input,rootId)=>{assert(rootId===root.id);const pending=deferred();lookups.push({input,...pending});return pending.promise;}};
  const google={accounts:{oauth2:{hasGrantedAllScopes:()=>true,initTokenClient:({callback})=>({requestAccessToken:()=>{oauthDone=callback({access_token:"mock",scope,expires_in:3600});}})}}};
  const window={google,addEventListener(){}};
  const params={document,window,google,fetch:()=>{throw Error("Unexpected external request");},OAUTH_CLIENT_ID:"mock.apps.googleusercontent.com",...impl,...ui,...index,client:()=>c,AbortController:class{constructor(){this.signal={};}abort(){}},setTimeout:()=>1,clearTimeout:()=>{},URL:{revokeObjectURL(){}},Blob:class{}};
  new Function(...Object.keys(params),appSource.replace(/^import .*;\n/gm,""))(...Object.values(params));
  const tests=[];
  async function check(name,fn){await fn();tests.push(name);}
  const lookup=(file)=>{$("known").value=file.id;const promise=$("openKnown").click();const pending=lookups.at(-1);return {promise,pending};};
  $("root").value=root.id;$("login").click();await oauthDone;assert(calls===0);$("filesView").open=true;const archiveDone=$("filesView").handlers.toggle();await flush();assert(calls===1);
  await check("invalid ID lookup does not cancel pending folder listing",async()=>{
    $("known").value="bad";await $("openKnown").click();firstList.resolve({files:[newer],incomplete:false});await archiveDone;
    assert($("items").children.length===1&&$("items").children[0].children[1].textContent==="New");
  });
  await check("newer file preview supersedes older ID lookup",async()=>{
    const l=lookup(old);$("items").children[0].click();assert($("previewName").textContent==="New");
    l.pending.resolve([root,old]);await l.promise;assert($("previewName").textContent==="New");
  });
  await check("closing preview discards pending lookup",async()=>{
    const l=lookup(old);$("closePreview").click();l.pending.resolve([root,old]);await l.promise;assert($("preview").hidden&&$("previewName").textContent==="");
  });
  await check("navigation discards pending lookup and preserves listing",async()=>{
    const l=lookup(old);$("refresh").click();await flush();l.pending.resolve([root,old]);await l.promise;assert($("preview").hidden&&$("items").children[0].children[1].textContent==="New");
  });
  await check("latest ID lookup wins and normal ID lookup still opens file",async()=>{
    const a=lookup(old),b=lookup(other);b.pending.resolve([root,other]);await b.promise;assert($("previewName").textContent==="Other");a.pending.resolve([root,old]);await a.promise;assert($("previewName").textContent==="Other");
  });
  await check("category filter and search do not trigger extra Drive reads",async()=>{
    const before=calls;$("filter").value="video";$("filter").handlers.change();assert($("itemCount").textContent==="0 of 1 items");
    $("filter").value="document";$("filter").handlers.change();assert($("items").children[0].children[1].textContent==="New");
    $("search").value="other";$("search").handlers.input();assert($("itemCount").textContent==="0 of 1 items");
    $("search").value="";$("search").handlers.input();assert($("itemCount").textContent==="1 of 1 items"&&calls===before);
  });
  await check("grid render restores tile focus without stealing other controls' focus",async()=>{
    $("items").children[0].focus();$("sort").handlers.change();
    assert(document.activeElement===$("items").children[0]);
    $("search").focus();$("sort").handlers.change();
    assert(document.activeElement===$("search"));
  });
  await check("logout discards pending lookup",async()=>{
    const l=lookup(old);$("logout").click();l.pending.resolve([root,old]);await l.promise;assert($("setup").hidden===false&&$("library").hidden&&$("preview").hidden&&$("items").children.length===0);
  });
  return tests;
}
test("Gallery UI lookup races", async()=>{const source=await readFile(new URL("../docs/app.mjs",import.meta.url),"utf8");await runAppRaceTests(assert.ok,source,impl);});

