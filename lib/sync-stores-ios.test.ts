// The iPhone app has no way to the computer over the home network
// (lib/sync-stores.ts): it asks for no permission that would need.
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.NEXT_PUBLIC_GIROVO_PLATFORM = 'ios';
const { storeFor } = await import('./sync-stores.ts');

test('the iPhone reaches a WebDAV folder, not the computer on the Wi-Fi', () => {
  const key = Buffer.alloc(32, 1);
  assert.equal(storeFor({ kind: 'lan', addresses: ['192.168.1.20'], port: 45123 }, key), null);
  assert.ok(storeFor({ kind: 'webdav', url: 'https://cloud.example/girovo', user: 'max', password: 'x' }, key));
});
