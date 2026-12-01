import test from 'node:test';
import assert from 'node:assert/strict';
import { blankDraft, draftKey, readDraft, writeDraftRevision } from '../src/components/composer/draft';

test('a malformed device draft can be replaced by the next intentional edit', () => {
  let stored = '{';
  const storage = {getItem: () => stored, setItem: (_key: string, raw: string) => { stored = raw; }};
  const fresh = readDraft(stored, 'zh');
  assert.equal(fresh.subject, '');
  assert.equal(writeDraftRevision(storage, stored, {...fresh, subject:'月亮'}, 'tab-a').kind, 'saved');
  assert.equal(readDraft(stored, 'zh').subject, '月亮');
});

test('late successful clear and pending receipt cannot replace another tab’s intervening draft revision', () => {
  const data = new Map<string,string>();
  const storage = {getItem:(key:string)=>data.get(key)??null, setItem:(key:string,value:string)=>{data.set(key,value);}};
  const a = {...blankDraft('en'),id:'d1',ownerId:'account-a',subject:'Moon',intent:'intent-a'};
  const submitted = writeDraftRevision(storage, null, a, 'tab-a');
  assert.equal(submitted.kind,'saved');
  if (submitted.kind !== 'saved') return;
  const b = {...readDraft(submitted.raw,'en'), reason:'An updated observation',intent:null};
  const changed = writeDraftRevision(storage, submitted.raw, b, 'tab-b');
  assert.equal(changed.kind,'saved');
  for (const late of [blankDraft('en'),{...a,statusUrl:'/api/v1/operations/old'}]) {
    assert.deepEqual(writeDraftRevision(storage, submitted.raw, late, 'tab-a'),{kind:'conflict'});
    const latest=readDraft(storage.getItem(draftKey),'en');
    assert.equal(latest.reason,'An updated observation');
    assert.equal(latest.writer,'tab-b'); assert.equal(latest.revision,2); assert.equal(latest.statusUrl,null);
  }
});

test('old tabs cannot mistake a cleared draft for the original empty device slot', () => {
  const data = new Map<string,string>();
  const storage = {getItem:(key:string)=>data.get(key)??null, setItem:(key:string,value:string)=>{data.set(key,value);}};
  const original=writeDraftRevision(storage,null,{...blankDraft('zh'),id:'old',credit:'笔名'},'tab-a');
  assert.equal(original.kind,'saved');
  if (original.kind !== 'saved') return;
  const fresh=writeDraftRevision(storage,original.raw,{...blankDraft('zh'),id:'new'},'tab-b');
  assert.equal(fresh.kind,'saved');
  assert.equal(writeDraftRevision(storage,null,{...blankDraft('en'),subject:'Stale'},'tab-c').kind,'conflict');
  assert.deepEqual([readDraft(storage.getItem(draftKey),'zh').subject,readDraft(storage.getItem(draftKey),'zh').credit],['','']);
});
