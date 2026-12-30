import test from 'node:test';
import assert from 'node:assert/strict';
import {assetId,nextVideoInfo,syncDecision,validLibraryKey} from '../lib/library.mjs';
const day='2026-12-29T00:00:00.000Z',tomorrow='2026-12-30T00:00:00.000Z';
const old='a'.repeat(64), next='b'.repeat(64);
const key='chatbox', row={id:'existing-id',review:'approved',info:{libraryKey:key,sha:old,created:day}};
test('same video ID can replace its asset without readding the original',()=>{
  assert.equal(syncDecision({current:row,key,sha:next,versionAt:tomorrow}),'upload');
  const info=nextVideoInfo({current:row,info:{sha:next,versionAt:tomorrow},id:'sha256-'+next,key});
  const updated={...row,info};
  assert.equal(assetId(updated),'sha256-'+next);
  assert.equal(info.libraryKey,key);
  assert.deepEqual(info.previousShas,[old]);
  assert.equal(syncDecision({current:updated,key,sha:old,versionAt:'2027-01-01'}),'superseded');
  assert.equal(syncDecision({current:updated,matching:updated,key,sha:next,versionAt:tomorrow}),'current');
  assert.equal(syncDecision({current:updated,key,sha:'c'.repeat(64),versionAt:day}),'superseded');
});
test('deleted identities remain retired even with new bytes; aliases cannot duplicate a finished video',()=>{
  const deleted={...row,info:{...row.info,removed:true}};
  assert.equal(syncDecision({current:deleted,key,sha:next,versionAt:tomorrow}),'retired');
  assert.equal(syncDecision({matching:deleted,key:'another-key',sha:old,versionAt:tomorrow}),'retired');
  assert.equal(syncDecision({matching:row,key:'another-key',sha:old,versionAt:tomorrow}),'duplicate');
  assert.equal(validLibraryKey(key),true);
  assert.equal(validLibraryKey('../test'),false);
});
