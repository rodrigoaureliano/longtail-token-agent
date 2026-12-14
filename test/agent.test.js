import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient, resolveAuth } from '../src/core/coingecko.js';
import { runDiligence, authorityActive } from '../src/core/agent.js';
import { buildMemo, renderMarkdown, renderHtml } from '../src/core/memo.js';
import { changeOver, maxDrawdown, annualizedVol, dailyCloses, chooseCategory, poolStats } from '../src/core/metrics.js';
import { formatValue } from '../src/core/facts.js';
import { parseNarrative, collectFacts } from '../src/narrative.js';
import { parseArgs } from '../src/cli.js';
import { fakeFetch, routes, JUP_MINT, LONGTAIL_MINT, NOW } from './fixtures/data.js';

const DAY = 86_400_000;
const run = async (input, opts = {}) => {
  const fetchImpl = fakeFetch();
  const client = createClient({ fetchImpl, now: () => new Date(NOW), maxRetries: 0, ...opts });
  const report = await runDiligence(input, { client, nowMs: NOW });
  return { report, fetchImpl, client };
};

// ------------------------------------------------------------------ client
test('auth: public, demo and pro plans pick the right host and header', () => {
  assert.equal(resolveAuth({}).plan, 'public');
  const demo = resolveAuth({ apiKey: 'k' });
  assert.equal(demo.base, 'https://api.coingecko.com/api/v3');
  assert.equal(demo.header, 'x-cg-demo-api-key');
  const pro = resolveAuth({ apiKey: 'k', plan: 'pro' });
  assert.equal(pro.base, 'https://pro-api.coingecko.com/api/v3');
  assert.equal(pro.header, 'x-cg-pro-api-key');
  assert.throws(() => resolveAuth({ plan: 'pro' }));
});

test('client never leaks the API key into citation URLs', async () => {
  const { client, fetchImpl } = await run('JUP', { apiKey: 'SECRET-KEY', keyInQuery: true });
  assert.ok(fetchImpl.calls.some((c) => c.url.includes('SECRET-KEY')), 'key is sent');
  for (const s of client.sources) assert.ok(!s.url.includes('SECRET-KEY'), s.url);
});

test('client retries on 429', async () => {
  let n = 0;
  const fetchImpl = async () => (++n === 1 ? { ok: false, status: 429, headers: new Map() } : { ok: true, status: 200, json: async () => ({ ok: 1 }) });
  const client = createClient({ fetchImpl, retryDelayMs: 1 });
  const { data } = await client.get('/ping');
  assert.deepEqual(data, { ok: 1 });
  assert.equal(n, 2);
});

test('client retries network errors (browser view of a throttled CORS response)', async () => {
  let n = 0;
  const fetchImpl = async () => {
    if (++n === 1) throw new TypeError('Failed to fetch');
    return { ok: true, status: 200, json: async () => ({ ok: 1 }) };
  };
  const client = createClient({ fetchImpl, retryDelayMs: 1 });
  assert.deepEqual((await client.get('/ping')).data, { ok: 1 });
  assert.equal(n, 2);
});

// ----------------------------------------------------------------- metrics
test('metrics: change, drawdown, volatility', () => {
  const s = [0, 1, 2, 3].map((d) => [d * DAY, [100, 150, 75, 90][d]]);
  assert.equal(changeOver(s, 3), -10);
  assert.equal(maxDrawdown(s), -50);
  assert.ok(annualizedVol(s) > 0);
  assert.equal(changeOver(s, 30), null, 'not enough history');
  assert.equal(dailyCloses([[0, 1], [1000, 2], [DAY + 5, 3]]).length, 2);
});

test('metrics: pool stats and category choice', () => {
  const ps = poolStats(
    [
      { attributes: { address: 'a', reserve_in_usd: '75', volume_usd: { h24: '10' }, pool_created_at: '2026-11-01T00:00:00Z' } },
      { attributes: { address: 'b', reserve_in_usd: '25', volume_usd: { h24: '5' }, pool_created_at: '2026-11-21T00:00:00Z' } },
    ],
    NOW,
  );
  assert.equal(ps.totalReserve, 100);
  assert.equal(ps.topShare, 75);
  assert.equal(Math.round(ps.oldestAgeDays), 30);
  const cat = chooseCategory(['Solana Ecosystem', 'Meme', 'Solana Meme'], [
    { category_id: 'solana-ecosystem', name: 'Solana Ecosystem' },
    { category_id: 'meme-token', name: 'Meme' },
    { category_id: 'solana-meme-coins', name: 'Solana Meme' },
  ]);
  assert.equal(cat.category_id, 'solana-meme-coins');
});

test('formatting', () => {
  assert.equal(formatValue(1_234_567, 'usd'), '$1.23M');
  assert.equal(formatValue(0.000012345, 'price'), '$0.00001234');
  assert.equal(formatValue(-5.123, 'pct'), '-5.12%');
  assert.equal(formatValue('2024-01-31T15:46:42Z', 'date'), '2024-01-31');
  assert.equal(authorityActive('no'), false);
  assert.equal(authorityActive(null), false);
  assert.equal(authorityActive('DevWa11et111'), true);
});

// ------------------------------------------------------------------- agent
test('agent: listed token resolved by ticker, picks the Solana deployment', async () => {
  const { report } = await run('$JUP');
  assert.equal(report.identity.coinId, 'jupiter-exchange-solana');
  assert.equal(report.identity.address.value, JUP_MINT);
  assert.equal(report.market.price.value, 0.9);
  assert.equal(report.liquidity.totalReserve.value, 10_000_000.5);
  assert.equal(report.liquidity.poolCount.value, 2);
  assert.equal(report.holders.top10.value, 45.1);
  assert.equal(report.comparables.category.value, 'Decentralized Exchange (DEX)');
  assert.equal(report.comparables.targetRank.value, 2);
  assert.equal(report.comparables.rows.length, 3);
  assert.equal(report.comparables.medianPeerMcap.value, 600_000_000);
  assert.ok(report.price.change90d.value < 0);
  assert.equal(Math.round(report.price.maxDrawdown.value), -40);
  const levels = report.flags.map((f) => f.level);
  assert.ok(!levels.includes('high'), JSON.stringify(report.flags.map((f) => f.text)));
  assert.ok(report.flags.some((f) => /Concentrated/.test(f.text)));
});

test('agent: long-tail onchain-only token raises the right red flags', async () => {
  const { report } = await run(LONGTAIL_MINT);
  assert.equal(report.identity.coinId, null);
  assert.equal(report.identity.symbol.value, 'TCAT');
  assert.equal(report.price.points.value, 3, 'falls back to pool OHLCV');
  const texts = report.flags.map((f) => f.text).join('\n');
  assert.match(texts, /Mint authority is not revoked/);
  assert.match(texts, /Top-10 holders control/);
  assert.match(texts, /Very thin onchain liquidity/);
  assert.match(texts, /short onchain trading history/);
  assert.match(texts, /Low GeckoTerminal trust score/);
  assert.doesNotMatch(texts, /honeypot/i, '"unknown" is not a positive honeypot flag');
  assert.ok(report.errors.comparables);
});

test('agent: every fact points at a request that was actually made', async () => {
  for (const input of ['JUP', LONGTAIL_MINT]) {
    const { report, client } = await run(input);
    const urls = new Set(client.sources.map((s) => s.url));
    for (const { key, fact } of collectFacts(report)) {
      assert.ok(urls.has(fact.source.url), `${key} cites ${fact.source.url}`);
    }
  }
});

// Keyless public API: every /onchain/* endpoint answers 401.
const keyless = () => {
  const inner = fakeFetch({ ...routes, '/search?query=NOPE': { coins: [] } });
  const fn = async (url, init) => {
    if (new URL(url).pathname.includes('/onchain/')) {
      fn.calls.push({ url, headers: init?.headers || {} });
      return { ok: false, status: 401, headers: new Map(), json: async () => ({}), text: async () => 'Requests without API key are not allowed for this endpoint.' };
    }
    return inner(url, init);
  };
  fn.calls = inner.calls;
  return fn;
};

test('agent: without an API key, onchain sections are marked unavailable (key required) and not retried', async () => {
  const fetchImpl = keyless();
  const client = createClient({ fetchImpl, now: () => new Date(NOW), maxRetries: 0 });
  const report = await runDiligence('JUP', { client, nowMs: NOW });
  assert.equal(report.market.price.value, 0.9, 'market data still works');
  assert.equal(report.liquidity, null);
  assert.equal(report.holders, null);
  assert.equal(report.security, null);
  assert.ok(report.errors.pools.keyRequired && report.errors.info.keyRequired);
  const onchainCalls = fetchImpl.calls.filter((c) => c.url.includes('/onchain/'));
  assert.equal(onchainCalls.length, 1, 'pools and info are skipped after the first 401');
  assert.equal(report.identity.address.path, 'detail_platforms.solana.contract_address');
  const md = renderMarkdown(buildMemo(report));
  assert.match(md, /Pool data unavailable: this CoinGecko endpoint requires an API key/);
  assert.match(md, /Security info unavailable: this CoinGecko endpoint requires an API key/);
  assert.match(md, /Not checked \(data unavailable\): liquidity, holder concentration, token security/);
});

test('resolve: unlisted ticker without a key fails with a clear message instead of a raw 401', async () => {
  const client = createClient({ fetchImpl: keyless(), maxRetries: 0 });
  await assert.rejects(runDiligence('NOPE', { client }), /needs a CoinGecko API key/);
});

// -------------------------------------------------------------------- memo
// Words in prose that contain digits but are labels, not data.
const LABEL_DIGITS = /\b(24h|7d|30d|90d|top 10|11 to 30|31 to 50|top-10)\b/gi;

test('memo: no number appears outside a link (nothing uncited)', async () => {
  for (const input of ['JUP', LONGTAIL_MINT]) {
    const { report } = await run(input);
    const md = renderMarkdown(buildMemo(report));
    const withoutLinks = md
      .replace(/\[(?:[^\]\\]|\\.)*\]\([^)]*\)/g, '') // markdown links (incl. their text)
      .replace(/^\d+\. S\d+ .*$/gm, '') // numbered source list lines (ids + fetch times)
      .replace(/generated [^·]+UTC/g, '')
      .replace(LABEL_DIGITS, '');
    const stray = withoutLinks.match(/\d/g);
    assert.equal(stray, null, `uncited digits in:\n${withoutLinks}`);
  }
});

test('memo: HTML links every figure and escapes text', async () => {
  const { report } = await run('JUP');
  const html = renderHtml(buildMemo(report));
  assert.match(html, /<a class="fact" href="https:\/\/api\.coingecko\.com\/api\/v3\/coins\/jupiter-exchange-solana\?/);
  assert.ok(html.includes('&lt;') || !html.includes('<script'));
});

// --------------------------------------------------------------- narrative
test('narrative guard: accepts fact tokens, rejects raw numbers and unknown ids', async () => {
  const { report } = await run('JUP');
  const cat = collectFacts(report);
  const ok = parseNarrative(`Liquidity is {{${cat[0].id}}} and holders are spread out.`, cat);
  assert.ok(ok && ok.some((p) => p.kind === 'fact'));
  assert.equal(parseNarrative('Price rose 50% last month.', cat), null);
  assert.equal(parseNarrative('See {{F99999}}.', cat), null);
});

test('cli: argument parsing', () => {
  const o = parseArgs(['JUP', '--out', 'm.md', '--days', '30', '--narrative']);
  assert.deepEqual([o.input, o.out, o.days, o.narrative], ['JUP', 'm.md', 30, true]);
  assert.throws(() => parseArgs(['--days', '1000']));
  assert.throws(() => parseArgs(['--bogus']));
});
