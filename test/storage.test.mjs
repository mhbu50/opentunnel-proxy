import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateServer, parseList } from '../src/storage.js';

test('validateServer accepts a good server', () => {
  assert.deepEqual(validateServer({ name: 'a', scheme: 'http', host: 'proxy.example.com', port: 8080 }), []);
});
test('validateServer rejects bad port/host/scheme', () => {
  assert.equal(validateServer({ name: 'a', scheme: 'ftp', host: 'bad host', port: 0 }).length, 3);
});
test('validateServer rejects SOCKS auth', () => {
  assert.equal(validateServer({ name: 'a', scheme: 'socks5', host: 'h', port: 1080, username: 'u' }).length, 1);
});
test('parseList splits on whitespace and commas', () => {
  assert.deepEqual(parseList('a.com, b.com\n\nc.com'), ['a.com', 'b.com', 'c.com']);
});
