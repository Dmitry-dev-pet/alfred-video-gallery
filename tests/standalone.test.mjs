import test from "node:test";
import assert from "node:assert/strict";
import {readStandalone} from "../docs/standalone.mjs";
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
