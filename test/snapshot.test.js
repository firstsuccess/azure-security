import test from 'node:test';
import assert from 'node:assert/strict';
import {changes,openSnapshot,protect} from '../web/snapshot.js';
import {localDateTime} from '../web/audit.js';
test('snapshots encrypt, reject a different tenant and compare confirmed counts',async()=>{
  const p='a long password';
  const a={tenantId:'tenant-a',metrics:{confirmed:{count:2,status:'ok'},partial:{count:1,status:'partial'}}};
  const b={tenantId:'tenant-a',metrics:{confirmed:{count:3,status:'ok'},partial:{count:7,status:'ok'}}};
  const ciphertext=await protect(a,p);
  assert.equal(new TextDecoder().decode(ciphertext).includes('tenant-a'),false);
  assert.deepEqual(await openSnapshot(ciphertext,p,'tenant-a'),a);
  await assert.rejects(openSnapshot(ciphertext,p,'tenant-b'));
  await assert.rejects(openSnapshot(ciphertext,'wrong password','tenant-a'));
  assert.deepEqual(changes(a,b).map(row=>row.delta),[1,null]);
});
test('wall-clock dates use the selected timezone and reject nonexistent DST times',()=>{
  assert.equal(localDateTime('2026-11-30T09:15','Asia/Tokyo'),'2026-11-30T00:15:00.000Z');
  assert.equal(localDateTime('2026-11-01T01:15','America/New_York'),'2026-11-01T05:15:00.000Z');
  assert.throws(()=>localDateTime('2026-03-08T02:15','America/New_York'));
});
