import assert from "node:assert/strict";
import test from "node:test";
import {execFileSync} from "node:child_process";
import {mkdir,mkdtemp,readFile,readdir,rm,symlink,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
const workflow=await readFile(new URL("../.github/workflows/publish-pages.yml",import.meta.url),"utf8");
const list=workflow.match(/for file in ([^\n;]+); do/)?.[1].trim().split(/\s+/);
test("Pages runtime allowlist covers every local script and module dependency",async()=>{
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

test("Pages stages only verified files and identical recovery assets",async t=>{
  const stage=workflow.match(/Stage only public runtime files\n +shell: bash\n +run: \|\n((?: {10}[^\n]*\n)+)/)?.[1];
  assert.ok(stage);
  const cwd=await mkdtemp(join(tmpdir(),"gallery-package-"));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const env={PATH:process.env.PATH,HOME:cwd,GIT_CONFIG_NOSYSTEM:"1"};
  const git=(...args)=>execFileSync("git",args,{cwd,env,stdio:"pipe"});
  const docs=join(cwd,"docs");
  await mkdir(docs);
  for(const name of [...list,"unlisted.txt"])await writeFile(join(docs,name),"fixture "+name);
  git("init","-q");
  git("add","docs");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.test","commit","-qm","fixture");
  const run=async()=>{
    const dir=await mkdtemp(join(cwd,"runner-"));
    execFileSync("bash",["-c",stage],{cwd,env:{...env,RUNNER_TEMP:dir},stdio:"pipe"});
    return join(dir,"gallery-public");
  };
  const out=await run();
  const copies=list.filter(f=>f!=="startup.mjs"&&(f.endsWith(".mjs")||f==="style.css"||f==="document-frame.html"));
  assert.deepEqual((await readdir(out)).sort(),[...list,"recovery"].sort());
  assert.deepEqual((await readdir(join(out,"recovery"))).sort(),copies.sort());
  for(const file of list)assert.equal(await readFile(join(out,file),"utf8"),"fixture "+file);
  for(const file of copies)assert.equal(await readFile(join(out,"recovery",file),"utf8"),"fixture "+file);
  const app=join(docs,"app.mjs");
  await writeFile(app,"");
  await assert.rejects(run,/Invalid file: docs\/app.mjs/);
  await writeFile(app,"different");
  await assert.rejects(run,/Unexpected content: docs\/app.mjs/);
  await rm(app);
  await symlink("drive.mjs",app);
  await assert.rejects(run,/Invalid file: docs\/app.mjs/);
});
