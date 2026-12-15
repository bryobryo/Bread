import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
const dir=mkdtempSync(join(tmpdir(),'bread-test-'));
const ctx = vm.createContext({crypto: globalThis.crypto});
try {
  execSync('tsc src/core.ts --target ES2022 --module none --strict --lib ES2022,DOM --outFile "' + join(dir, 'core.js') + '"', {stdio: 'inherit'});
  vm.runInContext(readFileSync(join(dir, 'core.js'), 'utf8'), ctx);
} finally {
  rmSync(dir, {recursive: true, force: true});
}
const Bread = ctx.Bread;
const plain=x=>JSON.parse(JSON.stringify(x));
const p=()=>Bread.demo();
test('presets generate exactly 170/400/830 holes; hole IDs are unique',()=>{
  for(const size of [170,400,830]){const b=Bread.preset(size);const hs=Bread.boardHoles(b);assert.equal(hs.length,size);assert.equal(new Set(hs.map(h=>h.id)).size,size);assert.equal(new Set(hs.map(h=>h.p.join(','))).size,size);}
});
test('custom geometry and split power rails are represented correctly',()=>{
  const b={...Bread.preset(400),columns:20,rows:4,gap:4,railHoles:12,split:true};const hs=Bread.boardHoles(b);assert.equal(hs.length,208);assert.notEqual(hs.find(h=>h.id==='T+1').net,hs.find(h=>h.id==='T+12').net);assert.equal(hs.find(h=>h.id==='D1').p[1],3);assert.equal(hs.find(h=>h.id==='E1').p[1],7);
});
test('DIP pin geometry and pin numbering, rotated coordinates',()=>{
  const doc=p(),c=doc.chips[0],pins=Bread.chipPins(doc,c);assert.equal(pins.length,14);assert.equal(pins.find(x=>x.number===1).ref.hole,'F5');assert.equal(pins.find(x=>x.number===14).ref.hole,'E5');assert.deepEqual(plain(Bread.rotate([2,3],90)),[-3,2]);
});
test('demo validates; JSON round trip is lossless',()=>{
  const doc=p(),data=JSON.stringify(doc),result=Bread.validate(JSON.parse(data));assert.equal(JSON.stringify(result),data);assert.equal(result.wires.length,7);
});
test('positive-length collinear overlaps only, for arbitrary slopes and reversed directions',()=>{
  const doc=p(),l=Bread.layout(doc);assert.equal(l.count,3);assert.equal(l.overlaps,3);assert.equal(l.conflicts.get('w1').has('w2'),true);assert.equal(l.conflicts.get('w1').has('w3'),true);assert.equal(l.conflicts.get('w5').has('w7'),false);assert.equal(l.conflicts.get('w7').size,0);
  const seg=(key,lo,hi)=>({key,lo,hi});assert.equal(Bread.overlap(seg('h:1',0,5),seg('h:1',5,9)),false);assert.equal(Bread.overlap(seg('h:1',0,5),seg('h:2',1,4)),false);assert.equal(Bread.overlap(seg('h:1',0,5),seg('v:2',0,3)),false);assert.equal(Bread.overlap(seg('h:1',0,5),seg('h:1',2,4)),true);
  const d=Bread.blank(),ref=hole=>({board:d.boards[0].id,hole}),w=(id,a,b)=>({id,from:ref(a),to:ref(b),color:'#2563eb'});
  d.wires=[w('a','A1','E5'),w('b','D4','B2'),w('c','A5','E1'),w('d','A2','E6')];Bread.validate(d);const s=Bread.segments(d);assert.equal(Bread.overlap(s[0],s[1]),true);assert.equal(Bread.overlap(s[0],s[2]),false);assert.equal(Bread.overlap(s[0],s[3]),false);const lay=Bread.layout(d);assert.notEqual(lay.layers.get('a'),lay.layers.get('b'));assert.equal(lay.conflicts.get('c').size,0);assert.equal(lay.conflicts.get('d').size,0);assert.ok(lay.paths.get('b').length>2);
});
test('automatic offset leaves endpoints and project unchanged, separates all tracks',()=>{
  const doc=p(),snapshot=JSON.stringify(doc),l=Bread.layout(doc);assert.equal(JSON.stringify(doc),snapshot);const tracks=[];
  for(const w of doc.wires){const a=l.paths.get(w.id),raw=Bread.wirePoints(doc,w);assert.deepEqual(plain(a[0]),plain(raw[0]));assert.deepEqual(plain(a.at(-1)),plain(raw.at(-1)));if(['w1','w2','w3'].includes(w.id)){const segment=a.slice(1).map((q,i)=>[a[i],q]).find(([u,v])=>u[1]===v[1]&&Math.min(u[0],v[0])<=13&&Math.max(u[0],v[0])>=17);assert.ok(segment);tracks.push(segment[0][1]);}}
  assert.equal(new Set(tracks).size,3);
});
test('straight and automatic orthogonal display share identical endpoint-only JSON',()=>{const d=p(),before=JSON.stringify(d),w=d.wires[3];assert.equal(Bread.wirePoints(d,w).length,2);const path=Bread.wirePoints(d,w,'orthogonal');assert.equal(path.length,3);for(let i=1;i<path.length;i++)assert.ok(path[i][0]===path[i-1][0]||path[i][1]===path[i-1][1]);for(const route of ['straight','orthogonal']){const l=Bread.layout(d,route);for(const wire of d.wires){const pts=l.paths.get(wire.id);assert.deepEqual(plain(pts[0]),plain(Bread.hole(d,wire.from).p));assert.deepEqual(plain(pts.at(-1)),plain(Bread.hole(d,wire.to).p));}}assert.equal(JSON.stringify(d),before);});
test('every pair of conflicting wires is assigned different layers',()=>{
  const l=Bread.layout(p());for(const [id,others] of l.conflicts)for(const q of others)assert.notEqual(l.layers.get(id),l.layers.get(q));
});
test('reject invalid JSON, bad pin anchors, duplicate holes, identical endpoints and board overlap',()=>{
  assert.throws(()=>Bread.validate({version:2}));let d=p();d.chips[0].anchor.hole='Z99';assert.throws(()=>Bread.validate(d));d=p();d.wires[1].from=d.wires[0].from;assert.throws(()=>Bread.validate(d));d=p();d.wires[0].to=d.wires[0].from;assert.throws(()=>Bread.validate(d));d=p();d.boards.push({...d.boards[0],id:'other'});assert.throws(()=>Bread.validate(d));
});
test('cache remains correct when board geometry changes',()=>{const b=Bread.preset(170);assert.equal(Bread.boardHoles(b).length,170);b.columns=20;assert.equal(Bread.boardHoles(b).length,200);b.x=10;assert.equal(Bread.boardHoles(b)[0].p[0],10);});

test('two-pin components have real endpoints, a central body and independent labels',()=>{const d=p(),part=d.components[0],g=Bread.partGeometry(d,part);assert.equal(g.length,4);assert.equal(g.width,1.9);assert.deepEqual(plain(g.mid),[8,9]);assert.equal(Bread.partError(d,part),null);assert.equal(Bread.occupied(d).get(Bread.refKey(part.from)),part.id);assert.equal(Bread.layout(d).layers.has(part.id),false);assert.deepEqual(plain(Bread.validate(plain(d)).components),plain(d.components));});
test('two-pin components reject collisions, same-hole and cross-board endpoints',()=>{let d=p();d.components[0].from=d.wires[0].from;assert.throws(()=>Bread.validate(d));d=p();d.components[0].to=d.components[0].from;assert.throws(()=>Bread.validate(d));d=p();let b=Bread.preset(170,50,0);d.boards.push(b);d.components[0].to={board:b.id,hole:'A1'};assert.throws(()=>Bread.validate(d));});
test('accept only the current project schema; reject unsupported versions and extra fields',()=>{for(const version of [1,2,4])assert.throws(()=>Bread.validate({...plain(p()),version}),/版本/);let d=p();d.wires[0].via=[[1,2]];assert.throws(()=>Bread.validate(d));d=p();delete d.chips;assert.throws(()=>Bread.validate(d));});
