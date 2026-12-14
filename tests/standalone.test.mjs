import test from "node:test";
import assert from "node:assert/strict";
import {readStandalone,releaseVersion} from "../docs/standalone.mjs";
import {client} from "../docs/drive.mjs";
import {createHash} from "node:crypto";
import {ATLAS_LIMIT} from "../docs/atlas.mjs";
const enc=new TextEncoder(),marker="<!doctype html>\n<!-- alfred-document:standalone/1 -->\n";
test("only explicit standalone prefix opts in, legacy HTML is inert",()=>{
  const text=marker+"<h1>Test</h1>";
  const bytes=enc.encode(text);
  assert.equal(readStandalone([bytes.slice(0,12),bytes.slice(12)]),text);
  for(const s of ["<html>"+marker,marker.replace("/1","/2"),"<script>bad()</script>"])assert.equal(readStandalone([enc.encode(s)]),null);
});
test("bounded UTF-8 bytes",()=>{
  assert.throws(()=>readStandalone([new Uint8Array(ATLAS_LIMIT+1)]));
  assert.throws(()=>readStandalone([new Uint8Array([0xff])]));
  assert.throws(()=>readStandalone([{}]));
});

test("require exact UTF-8 header and a bounded canonical archive number",()=>{
  assert.equal(readStandalone([enc.encode("\ufeff"+marker)]),null);
  const version=v=>releaseVersion(marker+"<!-- alfred-release:"+v+" -->\n<html>");
  for(const v of ["v01","v09","v10","v100"])assert.equal(version(v),v);
  for(const v of ["v00","v1","v001","v-2","V02","v02'","v2222222222"])assert.equal(version(v),null);
  assert.equal(releaseVersion(marker+"<html>"),null);
});

function release(){
  const root="folder000001",id="document0001",bytes=enc.encode(marker+"<!-- alfred-release:v02 -->\nExample");
  const owner={ownedByMe:true,shared:false,trashed:false};
  const dir={...owner,id:root,mimeType:"application/vnd.google-apps.folder",capabilities:{canListChildren:true}};
  const file={...owner,id,name:"guide_latest.html",mimeType:"text/html",size:String(bytes.length),parents:[root],
    sha256Checksum:createHash("sha256").update(bytes).digest("hex"),capabilities:{canDownload:true}};
  const copy={...structuredClone(file),id:"archive00001",name:"guide_v02.html"};
  const result={files:[copy]},calls=[];
  const api=client("fixture-only",async(url,request)=>{
    assert.equal(request.method,"GET");
    assert.equal(request.headers.Authorization,"Bearer fixture-only");
    const u=new URL(url),item=u.pathname.split("/").pop();
    assert.equal(u.searchParams.has("alt"),false);
    assert.match(u.searchParams.get("fields"),/ownedByMe,shared/);
    calls.push(item);
    if(item==="files"){
      assert.equal(u.searchParams.get("q"),"'folder000001' in parents and trashed = false and name = 'guide_v02.html'");
      assert.equal(u.searchParams.get("pageSize"),"2");
      return Response.json(result);
    }
    assert.ok([id,root].includes(item));
    return Response.json(item===id?file:dir);
  });
  const check=(v="v02")=>api.standaloneRelease(structuredClone(file),root,v,[bytes]);
  return {file,dir,copy,result,bytes,calls,check};
}

test("private release checks downloaded bytes and fetches only exact archive metadata",async()=>{
  const {check,calls,copy}=release();
  const verify=await check();
  assert.equal(await verify(),true);
  assert.deepEqual(calls,Array(2).fill(["document0001","folder000001","files"]).flat());
  copy.id="replacement01";
  assert.equal(await verify(),false);
});

test("reject non-private, unowned and incomplete metadata on each item",async()=>{
  for(const item of ["file","dir","copy"])for(const change of [
    {ownedByMe:false},{ownedByMe:undefined},{shared:true},{shared:undefined},{driveId:"shared000001"},{trashed:undefined}
  ]){
    const fixture=release();
    Object.assign(fixture[item],change);
    assert.equal(await fixture.check(),null);
  }
  for(const change of [{name:"guide_v03.html"},{id:"document0001"},{parents:["otherfolder1"]},
    {sha256Checksum:undefined},{sha256Checksum:"a".repeat(64)},{size:1},{mimeType:"text/plain"},{capabilities:{}}]){
    const {copy,check}=release();
    Object.assign(copy,change);
    assert.equal(await check(),null);
  }
});

test("reject missing, duplicate or incomplete archives and a changed digest at launch",async()=>{
  for(const change of [{files:[]},{incompleteSearch:true},{nextPageToken:"more"},{files:[{},{}]}]){
    const {result,check}=release();
    Object.assign(result,change);
    assert.equal(await check(),null);
  }
  const {check,file}=release(),verify=await check();
  file.sha256Checksum="a".repeat(64);
  assert.equal(await verify(),false);
});

test("untrusted names, absent checksums and mismatched bytes never initiate archive queries",async()=>{
  for(const change of [{name:"guide_v02.html"},{name:"guide'_latest.html"},{sha256Checksum:undefined}]){
    const {file,calls,check}=release();
    Object.assign(file,change);
    assert.equal(await check(),null);
    assert.deepEqual(calls,[]);
  }
  const {bytes,calls,check}=release();
  assert.equal(await check("v02'"),null);
  bytes[bytes.length-1]^=1;
  assert.equal(await check(),null);
  assert.deepEqual(calls,[]);
});
