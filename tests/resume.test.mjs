import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import * as impl from "../docs/drive.mjs";
import * as ui from "../docs/gallery-ui.mjs";
import * as index from "../docs/index-ui.mjs";

async function resumeTests(assert,appSource,impl){
  const root={id:"root00000001",mimeType:"application/vnd.google-apps.folder",name:"Root"};
  const sub={id:"child0000001",mimeType:root.mimeType,name:"Child",parents:[root.id]};
  const outside="outside00001",key="alfred-video-gallery.folder.v1",scope="https://www.googleapis.com/auth/drive.readonly";
  const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  function mount({store=storage,denyRoot=false,denyLast=false}={}){
    class Element{
      constructor(){this.dataset={};this.children=[];this.handlers={};this.textContent="";this.value="";this.checked=false;this.hidden=false;}
      addEventListener(name,fn){this.handlers[name]=fn;}
      click(){return this.handlers.click?.();}
      replaceChildren(...children){this.children=children;}
      append(...children){this.children.push(...children);}
      querySelectorAll(){return [];}
      setAttribute(){}
      removeAttribute(k){delete this[k];}
      scrollIntoView(){}
    }
    const ids=new Map(),$=id=>{if(!ids.has(id))ids.set(id,new Element());return ids.get(id);};
    const document={getElementById:$,createElement:()=>new Element()},events={},prompts=[],lookups=[],listed=[];
    let authDone,expiry;
    const google={accounts:{oauth2:{hasGrantedAllScopes:()=>true,initTokenClient:({callback})=>({requestAccessToken:({prompt})=>{prompts.push(prompt);authDone=callback({access_token:"mock-never-save-token",scope,expires_in:3600});}})}}};
    const window={google,localStorage:store,addEventListener:(name,fn)=>events[name]=fn};
    const c={
      metadata:async input=>{if(denyRoot)throw Error("Not permitted");assert(impl.driveId(input)===root.id);return root;},
      pathWithin:async(input,r)=>{lookups.push([input,r]);assert(r===root.id);if(denyLast||input!==sub.id)throw Error("Outside or missing");return [root,sub];},
      research:async()=>null,catalog:async()=>({value:{schema:"alfred.reel-catalog/1",projects:[]}}),
      list:async id=>{listed.push(id);return {files:id===root.id?[sub]:[],incomplete:false};}
    };
    const params={document,window,google,fetch:()=>{throw Error("Unexpected external request");},OAUTH_CLIENT_ID:"mock.apps.googleusercontent.com",...impl,...ui,...index,client:()=>c,AbortController:class{constructor(){this.signal={};}abort(){}},setTimeout:fn=>{expiry=fn;return 1;},clearTimeout:()=>{},URL:{revokeObjectURL(){}},Blob:class{}};
    new Function(...Object.keys(params),appSource.replace(/^import .*;\n/gm,""))(...Object.values(params));
    return {$,events,prompts,lookups,listed,login:async(id="login")=>{$(id).click();await authDone;},expire:()=>expiry?.()};
  }
  const tests=[];
  async function check(name,fn){await fn();tests.push(name);}
  const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  await check("new visitor opts in; only validated bare IDs are saved",async()=>{
    values.clear();const a=mount();assert(!a.$("rememberFolder").checked&&a.$("root").value==="");
    a.$("root").value="https://drive.google.com/drive/folders/"+root.id+"?resourcekey=0-private_Key";
    a.$("rememberFolder").checked=true;await a.login();assert(a.prompts[0]==="select_account");
    assert(values.get(key)===JSON.stringify({root:root.id,last:root.id}));
    assert(a.listed.length===0);a.$("filesView").open=true;await a.$("filesView").handlers.toggle();a.$("items").children[0].click();await flush();
    assert(values.get(key)===JSON.stringify({root:root.id,last:root.id}));
    assert(!values.get(key).includes("token")&&!values.get(key).includes("resourcekey")&&!values.get(key).includes("private_Key"));
    a.events.pagehide();assert(a.$("items").children.length===0&&a.$("library").hidden&&values.has(key));
  });
  await check("reload opens catalog root and uses one user-initiated OAuth request",async()=>{
    const a=mount();assert(a.$("root").value===root.id&&a.$("rememberFolder").checked&&a.prompts.length===0);
    await a.login();assert(a.prompts[0]===""&&a.lookups.length===0&&a.listed.length===0);
    a.expire();assert(a.$("library").hidden&&a.$("root").value===root.id&&values.has(key));
  });
  await check("archive navigation returns to parent without replacing saved root",async()=>{
    storage.setItem(key,JSON.stringify({root:root.id,last:sub.id}));const a=mount();await a.login();
    assert(a.$("up").hidden);a.$("filesView").open=true;await a.$("filesView").handlers.toggle();a.$("items").children[0].click();await flush();assert(!a.$("up").hidden&&a.$("folderTitle").textContent==="Child");
    a.$("up").click();await flush();
    assert(a.$("up").hidden&&a.$("folderTitle").textContent==="Root"&&values.get(key)===JSON.stringify({root:root.id,last:root.id}));
  });
  await check("account switch explicitly chooses another account",async()=>{
    const a=mount();assert(!a.$("switchAccount").hidden);await a.login("switchAccount");assert(a.prompts[0]==="select_account");
  });
  await check("stale or cross-root saved child falls back to selected root",async()=>{
    storage.setItem(key,JSON.stringify({root:root.id,last:outside}));
    const a=mount();await a.login();assert(a.lookups.length===0&&a.listed.length===0&&values.get(key)===JSON.stringify({root:root.id,last:root.id}));
  });
  await check("wrong account cannot restore or browse the saved folder",async()=>{
    const a=mount({denyRoot:true});await a.login();assert(a.$("library").hidden&&a.listed.length===0&&a.lookups.length===0&&a.$("root").value===root.id);
  });
  await check("explicit sign-out removes saved folder",async()=>{
    const a=mount();await a.login();a.$("catalogSearch").value="private search";a.$("logout").click();assert(a.$("catalogSearch").value==="");assert(!values.has(key)&&a.$("root").value===""&&!a.$("rememberFolder").checked&&a.$("library").hidden);
  });
  await check("opt-out stores nothing and removes prior preference",async()=>{
    storage.setItem(key,JSON.stringify({root:root.id,last:root.id}));const a=mount();a.$("rememberFolder").checked=false;a.$("rememberFolder").handlers.change();
    await a.login();assert(!values.has(key)&&a.prompts[0]==="select_account");
  });
  await check("malformed or overbroad stored preference is ignored",async()=>{
    for(const v of ["not json",JSON.stringify({root:"https://evil.example/",last:sub.id}),JSON.stringify({root:root.id,last:sub.id,token:"bad"})]){
      storage.setItem(key,v);const a=mount();assert(a.$("root").value===""&&!a.$("rememberFolder").checked&&a.prompts.length===0);
    }
    values.clear();
  });
  await check("storage denial does not stop read-only browsing",async()=>{
    const a=mount({store:{getItem(){throw Error("blocked");},setItem(){throw Error("blocked");},removeItem(){throw Error("blocked");}}});
    a.$("root").value=root.id;a.$("rememberFolder").checked=true;await a.login();
    assert(!a.$("library").hidden&&a.listed.length===0&&a.$("status").textContent.includes("Не удалось запомнить"));
    a.$("logout").click();assert(a.$("library").hidden&&a.$("status").textContent.includes("Не удалось подтвердить"));
  });
  return tests;
}
test("Optional folder memory and one-click OAuth resume",async()=>{const source=await readFile(new URL("../docs/app.mjs",import.meta.url),"utf8");await resumeTests(assert.ok,source,impl);});
