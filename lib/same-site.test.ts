import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromAnotherSite } from './same-site.ts';

const req = (headers: Record<string, string>) => new Request('http://localhost:3000/api/forget-device', { method: 'POST', headers });

test('Girovo\'s own page, and the routes in the app, are let through', () => {
  assert.equal(fromAnotherSite(req({})), false);
  assert.equal(fromAnotherSite(req({ host: 'localhost:3000', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' })), false);
  assert.equal(fromAnotherSite(req({ host: '127.0.0.1:3000', 'x-forwarded-host': 'girovo.test', origin: 'https://girovo.test' })), false);
  assert.equal(fromAnotherSite(undefined), false);
});

test('another website\'s page is not', () => {
  assert.equal(fromAnotherSite(req({ host: 'localhost:3000', origin: 'https://evil.example' })), true);
  assert.equal(fromAnotherSite(req({ host: 'localhost:3000', 'sec-fetch-site': 'cross-site' })), true);
  assert.equal(fromAnotherSite(req({ host: 'localhost:3000', origin: 'null' })), true);
  // The same name on another port is another site too.
  assert.equal(fromAnotherSite(req({ host: 'localhost:3000', origin: 'http://localhost:8080' })), true);
});
