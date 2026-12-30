// The iPhone app has no sync (app/api/sync/route.ts): no place on the network
// opens there, whatever a file or a request says.
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.NEXT_PUBLIC_GIROVO_PLATFORM = 'ios';
const { storeFor } = await import('./sync-stores.ts');

test('the iPhone meets no other device', () => {
  const key = Buffer.alloc(32, 1);
  assert.equal(storeFor({ kind: 'lan', addresses: ['192.168.1.20'], port: 45123 }, key), null);
  assert.equal(storeFor({ kind: 'webdav', url: 'https://cloud.example/girovo', user: 'max', password: 'x' }, key), null);
});
