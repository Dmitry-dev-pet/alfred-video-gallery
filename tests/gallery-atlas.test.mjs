import assert from 'node:assert/strict';
import test from 'node:test';
import {decodeAtlas,ATLAS_LIMIT} from '../docs/atlas.mjs';
const pack=()=>[{data:{painting_ru:'Test',status_labels_ru:{museum:'Museum'},sources:[{id:'src',title:'Museum',url:'https://example.com/art'}],records:[{id:'R-01',title_ru:'Detail',anchor:{u:.5,v:.5},verification:'museum',observation_ru:'Observed',interpretation_ru:'Meaning',sources:[{source_id:'src',time_s:12,timestamp_url:'https://example.com/art?t=12'}]}]},preview:'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q=='}];
const bytes=s=>[new TextEncoder().encode(s)];
const legacy=p=>bytes('<html><script>const pack='+JSON.stringify(p)+';let index=0;window.stolen=true;</script></html>');
const envelope=p=>bytes('<script type="application/json" id="alfred-atlas-data">'+JSON.stringify({schema:'alfred-atlas/v1',paintings:p})+'</script>');
test('legacy and inert atlas data decode without executing scripts',()=>{for(const f of [legacy,envelope]){const p=decodeAtlas(f(pack()));assert.equal(p[0].records[0].links[0].time,12);assert.equal(p[0].preview[0],255);assert.equal(globalThis.stolen,undefined);}});
test('arbitrary HTML, malformed data and executable payloads rejected',()=>{for(const bad of ['<script>alert(1)</script>','<script>const pack=alert(1);let index=0;</script>','<script>const pack=[];let index=0;</script>'])assert.throws(()=>decodeAtlas(bytes(bad)));assert.throws(()=>decodeAtlas([new Uint8Array(ATLAS_LIMIT+1)]));assert.throws(()=>decodeAtlas([new Uint8Array([0xff])]));});
test('schema, duplicate identifiers, coordinates and image type are bounded',()=>{for(const mutate of [p=>p[0].data.records[0].anchor.u=2,p=>p[0].data.records.push(p[0].data.records[0]),p=>p[0].data.records[0].sources[0].source_id='missing',p=>p[0].preview='data:image/svg+xml;base64,PHN2Zz4=',p=>p[0].preview='data:image/jpeg;base64,PHN2Zz4=',p=>p[0].data.records[0].title_ru='x'.repeat(1025)]){const p=pack();mutate(p);assert.throws(()=>decodeAtlas(legacy(p)));}});
test('unsafe source URLs stripped; markup remains inert text',()=>{const p=pack(),r=p[0].data.records[0];r.title_ru='<img src=x onerror=alert(1)>';for(const bad of ['javascript:alert(1)','data:text/html,test','http://example.com/','https://user:pass@example.com/','https://exa\nmple.com/']){r.sources[0].timestamp_url=bad;const d=decodeAtlas(legacy(p));assert.equal(d[0].records[0].links[0].url,null);assert.equal(d[0].records[0].title,r.title_ru);}});

test('ambiguous data blocks, unknown versions and unbounded JPEG frames fail closed',()=>{
  const text=new TextDecoder().decode(legacy(pack())[0]);
  assert.throws(()=>decodeAtlas(bytes(text+text)));
  assert.throws(()=>decodeAtlas(bytes('<script type="application/json" id="alfred-atlas-data">'+JSON.stringify(pack())+'</script>')));
  for(const image of ['/9j/2Q==','/9j/wAALCP////8BAREA/9k=']){
    const p=pack();p[0].preview='data:image/jpeg;base64,'+image;
    assert.throws(()=>decodeAtlas(legacy(p)));
  }
});
test('blank IDs, excessive references and missing coordinates are distinguished',()=>{
  const p=pack(),r=p[0].data.records[0];r.anchor=null;
  assert.equal(decodeAtlas(legacy(p))[0].records[0].anchor,null);
  for(const value of ['','   ','\u0000']){r.id=value;assert.throws(()=>decodeAtlas(legacy(p)));}
  r.id='R-01';r.sources=Array(65).fill(r.sources[0]);assert.throws(()=>decodeAtlas(legacy(p)));
});

import {takeAtlasLink,linkedAtlas} from '../docs/atlas.mjs';
test('the private fragment is removed before auth and accepts only one file and root',()=>{
  const file='testFile0001',root='testFolder01',hash='#atlas='+file+'&root='+root;
  const removed=[];
  const consume=(hash,search='')=>takeAtlasLink({
    location:{hash,search,origin:'https://example.test',pathname:'/gallery/'},
    history:{replaceState:(_,__,url)=>removed.push(url)}
  });
  assert.equal(consume(''),null);
  assert.deepEqual(consume(hash),{file,root});
  for(const bad of [hash+'&root='+root,hash+'&access_token=foo','#atlas='+file,'#atlas=../fake&root='+root,hash.replace(root,file),hash+'%0a']){
    assert.throws(()=>consume(bad));
  }
  assert.throws(()=>consume(hash,'?root=other'));
  assert.equal(removed.length,8);
  assert.ok(removed.every(value=>value==='https://example.test/gallery/'));
});
test('bookmarks cannot open unrelated files, unsupported types or oversized HTML',async()=>{
  const target={file:'testFile0001',root:'testFolder01'};
  const valid={id:target.file,mimeType:'text/html',size:10,capabilities:{canDownload:true}};
  const resolve=(file,root=target.root)=>linkedAtlas({pathWithin:async(id,parent)=>{
    assert.equal(id,target.file);assert.equal(parent,target.root);return [{id:root},file];
  }},target);
  assert.deepEqual(await resolve(valid),valid);
  await assert.rejects(resolve(valid,'otherRoot000'));
  for(const change of [{id:'wrongId0000'},{mimeType:'image/jpeg'},{size:0},{size:ATLAS_LIMIT+1},{capabilities:{}}]){
    await assert.rejects(resolve({...valid,...change}));
  }
});
