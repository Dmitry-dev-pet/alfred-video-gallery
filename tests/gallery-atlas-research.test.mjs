import assert from 'node:assert/strict';
import test from 'node:test';
import {decodeResearchIndex,normalizeResearchIndex} from '../docs/atlas-research.mjs';

const paintings=[{records:[{id:'one'}]},{records:[{id:'two'}]}];
const marker='<script type="application/json" id="alfred-research-data">';
const ref={painting:1,id:'two'};
const fixture=()=>({
  schema:'alfred.atlas-research/1',
  sources:[{id:'s',title:'Museum',url:'https://example.test/a',language:'de',note:'<img src=x>',records:[ref]}],
  batches:[{id:'b',date:'2026-01-01',scope:'Scope',limitations:['Limit'],findings:[{
    id:'f',title:'Finding',status:'requires_reconciliation',summary:'Summary',caveat:'Caveat',
    works:['Future work'],records:[ref],sources:['s']}]}],
  links:[{title:'Link',from:ref,targets:['Future work'],note:'Not proof'}]
});
const bytes=s=>[new TextEncoder().encode(s)];
const block=x=>marker+JSON.stringify(x)+'</script>';

test('old atlases have no optional index; new index preserves links and inert text',()=>{
  assert.equal(decodeResearchIndex(bytes('<script>const pack=[];let index=0;</script>'),paintings),null);
  const x=decodeResearchIndex(bytes(block(fixture())),paintings);
  assert.deepEqual(x.sources[0].records,[ref]);
  assert.equal(x.sources[0].note,'<img src=x>');
  assert.equal(x.batches[0].findings[0].sources[0],'s');
  assert.deepEqual(x.links[0].from,ref);
});
test('unknown schemas, duplicate IDs and invalid record or source references fail closed',()=>{
  for(const mutate of [
    x=>x.schema='other',x=>x.sources.push(x.sources[0]),x=>x.sources[0].records=[{painting:0,id:'missing'}],
    x=>x.batches[0].findings[0].sources=['missing'],x=>x.links[0].from={painting:3,id:'two'},
    x=>x.batches.push(x.batches[0]),x=>x.sources[0].records=[ref,ref]
  ]){const x=fixture();mutate(x);assert.throws(()=>normalizeResearchIndex(x,paintings));}
});
test('unsafe URLs, ambiguous or oversized metadata, malformed UTF-8 rejected',()=>{
  for(const url of ['javascript:alert(1)','data:text/html,test','http://example.test/','https://user:pass@example.test/','https://exam\nple.test/','https:\\example.test/']){
    const x=fixture();x.sources[0].url=url;assert.throws(()=>decodeResearchIndex(bytes(block(x)),paintings));
  }
  assert.throws(()=>decodeResearchIndex(bytes(block(fixture())+block(fixture())),paintings));
  assert.throws(()=>decodeResearchIndex(bytes(marker+'{'+'</script>'),paintings));
  assert.throws(()=>decodeResearchIndex(bytes(marker+' '.repeat(524289)+'</script>'),paintings));
  assert.throws(()=>decodeResearchIndex([new Uint8Array([0xff])],paintings));
});
