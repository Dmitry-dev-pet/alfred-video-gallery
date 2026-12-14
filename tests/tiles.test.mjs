import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {client} from "../docs/drive.mjs";
import {serveTiles} from "../docs/standalone.mjs";

const hash=b=>createHash("sha256").update(b).digest("hex");
const first=Buffer.from([255,216,1,255,217]),second=Buffer.from([255,216,2,3,255,217]);
const blob=Buffer.concat([first,second]);
const base={schema:"alfred.tiles/1",edge:1024,packs:[[hash(blob),blob.length]],
  tiles:[[0,0,first.length,hash(first)],[0,first.length,second.length,hash(second)]]};

async function setup(index=base){
  const root="folder000001",id="document0001",owner={ownedByMe:true,shared:false,trashed:false};
  const bytes=Buffer.from('<script type="application/json" id="alfred-tiles">'+JSON.stringify(index)+'</script>');
  const dir={...owner,id:root,mimeType:"application/vnd.google-apps.folder",capabilities:{canListChildren:true}};
  const file={...owner,id,name:"guide_latest.html",mimeType:"text/html",size:String(bytes.length),parents:[root],
    sha256Checksum:hash(bytes),capabilities:{canDownload:true}};
  const copy={...file,id:"archive00001",name:"guide_v02.html"};
  const pack={...file,id:"tilepack0001",name:"tiles-"+hash(blob)+".bin",mimeType:"image/jpeg",
    size:String(blob.length),sha256Checksum:hash(blob)};
  const list={files:[pack]},calls=[],reply={status:206,range:"bytes 5-10/11",bytes:second};
  let lookups=0;
  const api=client("fixture-only",async(url,request)=>{
    assert.equal(request.method,"GET");
    assert.equal(request.headers.Authorization,"Bearer fixture-only");
    assert.equal(request.redirect,"error");
    assert.equal(request.credentials,"omit");
    const u=new URL(url),item=u.pathname.split("/").pop();
    assert.equal(u.origin,"https://www.googleapis.com");
    if(item==="files"){
      const q=u.searchParams.get("q");
      if(q.includes(copy.name))return Response.json({files:[copy]});
      assert.equal(q,"'folder000001' in parents and trashed = false and name = 'tiles-"+hash(blob)+".bin'");
      lookups++;
      return Response.json(list);
    }
    if(item===id||item===root)return Response.json(item===id?file:dir);
    assert.equal(item,pack.id);
    assert.equal(u.searchParams.get("alt"),"media");
    calls.push(request.headers.Range);
    return new Response(reply.bytes,{status:reply.status,headers:reply.range?{"Content-Range":reply.range}:{}});
  });
  const verify=await api.standaloneRelease(file,root,"v02",[bytes.subarray(0,20),bytes.subarray(20)]);
  assert.equal(await verify(),true);
  assert.equal(lookups,0);
  return {verify,read:(n=1)=>verify.readTile(n,new AbortController().signal),pack,dir,list,calls,reply};
}

test("tile requests read one bounded range in the verified folder",async()=>{
  const {read,calls,reply,pack}=await setup();
  for(const n of [-1,0.1,2,"1","https://invalid.example/"])await assert.rejects(read(n));
  assert.deepEqual(calls,[]);
  pack.mimeType="application/octet-stream";
  assert.deepEqual(Buffer.from(await read()),second);
  reply.range=null; // CORS may omit this header.
  assert.deepEqual(Buffer.from(await read()),second);
  assert.deepEqual(calls,["bytes=5-10","bytes=5-10"]);
});

test("invalid or unbound ranges do not enable a tile channel",async()=>{
  for(const patch of [{schema:"unknown"},{edge:8192},{tiles:[]},{packs:[["other",11]]},
      {tiles:[[0,0,4,hash(first)]]},{tiles:[[0,0,5,hash(first)],[0,4,7,hash(second)]]},
      {tiles:[[0,0,11,"x"]]},{packs:[[hash(blob),9000000]]}]){
    const {verify}=await setup({...base,...patch});
    assert.equal(verify.readTile,undefined);
  }
});

test("moved, shared, replaced and ambiguous packs cannot be read",async()=>{
  for(const change of [{shared:true},{ownedByMe:false},{driveId:"otherdrive01"},{parents:["otherfolder1"]},
    {sha256Checksum:hash(first)},{size:10},{name:"unrelated.bin"},{mimeType:"text/html"},{capabilities:{}}]){
    const {pack,read,calls}=await setup();
    Object.assign(pack,change);
    await assert.rejects(read());assert.deepEqual(calls,[]);
  }
  for(const key of ["duplicate","partial","parent"]){
    const {dir,list,read,calls}=await setup();
    if(key==="duplicate")list.files.push(list.files[0]);
    if(key==="partial")list.incompleteSearch=true;
    if(key==="parent")dir.shared=true;
    await assert.rejects(read());assert.deepEqual(calls,[]);
  }
});

test("no fall back to whole packs or unchecked bytes",async()=>{
  for(const patch of [{status:200},{range:"bytes 0-5/11"},{bytes:first},{bytes:blob},
                      {bytes:Buffer.from([255,216,3,2,255,217])}]){
    const {read,reply}=await setup();Object.assign(reply,patch);
    await assert.rejects(read());
  }
});

test("tile port rejects arbitrary commands, bounds work and aborts on disposal",async()=>{
  for(const command of [null,{id:"fakeid12345"},[1,-1],[1,"1"],[2,0,3],new Array(2)]){
    let closed=false;
    const port={close(){closed=true;}};
    serveTiles(port,()=>assert.fail("invalid operation"));
    await port.onmessage({data:command});
    assert.equal(closed,true);
  }
  const port={close(){},postMessage(){assert.fail("late reply");}};
  const tasks=[];
  const close=serveTiles(port,(_,signal)=>new Promise(resolve=>{
    tasks.push(signal);signal.addEventListener("abort",()=>resolve(new ArrayBuffer(4)));
  }));
  const requests=[1,2,3,4,5].map(n=>port.onmessage({data:[n,0]}));
  assert.equal(tasks.length,4);assert.ok(tasks.every(s=>s.aborted));
  close();await Promise.all(requests);
});

test("tile authorization expiry is reported once to the session owner",async()=>{
  let expired=0;
  const port={close(){},postMessage(){assert.fail("unexpected response");}};
  serveTiles(port,async()=>{throw Object.assign(Error(),{status:401});},()=>expired++);
  await port.onmessage({data:[1,0]});
  await port.onmessage({data:[2,0]});
  assert.equal(expired,1);
});
