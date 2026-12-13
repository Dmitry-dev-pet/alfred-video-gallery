import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
test("Pages runtime allowlist covers every local script and module dependency",async()=>{
  const workflow=await readFile(new URL("../.github/workflows/publish-pages.yml",import.meta.url),"utf8");
  const list=workflow.match(/for file in ([^\n;]+); do/)?.[1].trim().split(/\s+/);
  assert.ok(list);assert.equal(new Set(list).size,list.length);
  const required=new Set(["index.html","privacy.html","style.css"]),seen=new Set();
  const visit=async file=>{
    if(seen.has(file))return;seen.add(file);required.add(file);
    const s=await readFile(new URL("../docs/"+file,import.meta.url),"utf8");
    for(const m of s.matchAll(/(?:from\s+["']|src=["']|href=["']|new URL\(["'])\.\/([a-zA-Z0-9._-]+\.(?:mjs|html))["']/g))await visit(m[1]);
  };
  await visit("index.html");await visit("privacy.html");
  assert.deepEqual([...required].sort(),[...list].sort());
});
