import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/cg.js';

function mockRes() {
  const res = { statusCode: 0, headers: {}, body: null };
  res.status = (c) => ((res.statusCode = c), res);
  res.json = (b) => ((res.body = b), res);
  res.send = (b) => ((res.body = b), res);
  res.setHeader = (k, v) => (res.headers[k] = v);
  return res;
}

test('proxy: rejects paths outside the allow-list', async () => {
  for (const p of ['/key', '/coins/../key', 'https://evil.example', '/onchain/networks/eth/tokens/x']) {
    const res = mockRes();
    await handler({ query: { p } }, res);
    assert.equal(res.statusCode, 400, p);
  }
});

test('proxy: forwards allowed paths with the server-side key header', async () => {
  const orig = globalThis.fetch;
  process.env.COINGECKO_API_KEY = 'srv-key';
  let seen;
  globalThis.fetch = async (url, init) => {
    seen = { url, init };
    return { status: 200, text: async () => '{"ok":1}', headers: new Map([['content-type', 'application/json']]) };
  };
  try {
    const res = mockRes();
    await handler({ query: { p: '/search?query=JUP' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(seen.url, 'https://api.coingecko.com/api/v3/search?query=JUP');
    assert.equal(seen.init.headers['x-cg-demo-api-key'], 'srv-key');
  } finally {
    globalThis.fetch = orig;
    delete process.env.COINGECKO_API_KEY;
  }
});
