// Synthetic CoinGecko responses for offline tests. Shapes mirror the real API;
// values are made up and are only used by the test suite.

export const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
export const LONGTAIL_MINT = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
const NOW = Date.parse('2026-12-01T00:00:00Z');
const DAY = 86_400_000;

function chart() {
  const prices = [];
  for (let d = 90; d >= 0; d--) {
    // two points per day; price goes 1.00 -> peak 1.50 (day 60 ago) -> 0.90 today
    const t = NOW - d * DAY;
    const p = d > 60 ? 1 + (90 - d) * (0.5 / 30) : 1.5 - (60 - d) * (0.6 / 60);
    prices.push([t - 3_600_000, p * 0.99], [t, p]);
  }
  return { prices, market_caps: [], total_volumes: [] };
}

const pools = (mint, symbol) => ({
  data: [
    {
      id: 'solana_poolA',
      type: 'pool',
      attributes: {
        address: 'PoolAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        name: `${symbol} / SOL`,
        reserve_in_usd: '8000000.5',
        volume_usd: { h24: '2500000' },
        pool_created_at: '2024-01-31T00:00:00Z',
        transactions: { h24: { buys: 1200, sells: 1100 } },
      },
      relationships: { dex: { data: { id: 'raydium' } }, base_token: { data: { id: `solana_${mint}` } } },
    },
    {
      id: 'solana_poolB',
      type: 'pool',
      attributes: {
        address: 'PoolBbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        name: `${symbol} / USDC`,
        reserve_in_usd: '2000000',
        volume_usd: { h24: '500000' },
        pool_created_at: '2024-03-01T00:00:00Z',
        transactions: { h24: { buys: 300, sells: 280 } },
      },
      relationships: { dex: { data: { id: 'orca' } }, base_token: { data: { id: `solana_${mint}` } } },
    },
  ],
});

export const routes = {
  '/search?query=JUP': {
    coins: [
      { id: 'jupiter-ethereum-clone', symbol: 'JUP', name: 'Jupiter Clone', market_cap_rank: 2000 },
      { id: 'jupiter-exchange-solana', symbol: 'JUP', name: 'Jupiter', market_cap_rank: 60 },
    ],
  },
  '/coins/jupiter-exchange-solana': {
    id: 'jupiter-exchange-solana',
    symbol: 'jup',
    name: 'Jupiter',
    categories: ['Solana Ecosystem', 'Decentralized Exchange (DEX)', 'DEX Aggregator'],
    platforms: { solana: JUP_MINT },
    detail_platforms: { solana: { decimal_place: 6, contract_address: JUP_MINT } },
    market_cap_rank: 60,
    market_data: {
      current_price: { usd: 0.9 },
      price_change_percentage_24h: -2.5,
      market_cap: { usd: 1_200_000_000 },
      fully_diluted_valuation: { usd: 6_300_000_000 },
      total_volume: { usd: 90_000_000 },
      market_cap_rank: 60,
      circulating_supply: 1_350_000_000,
      total_supply: 7_000_000_000,
      ath: { usd: 2.0 },
      ath_date: { usd: '2024-01-31T15:46:42.000Z' },
      ath_change_percentage: { usd: -55 },
    },
  },
  '/coins/jupiter-exchange-solana/market_chart?vs_currency=usd&days=90': chart(),
  [`/onchain/networks/solana/tokens/${JUP_MINT}`]: {
    data: { id: `solana_${JUP_MINT}`, attributes: { address: JUP_MINT, name: 'Jupiter', symbol: 'JUP', price_usd: '0.9', total_reserve_in_usd: '10500000', volume_usd: { h24: '3000000' } } },
  },
  [`/onchain/networks/solana/tokens/${JUP_MINT}/pools?page=1`]: pools(JUP_MINT, 'JUP'),
  [`/onchain/networks/solana/tokens/${JUP_MINT}/info`]: {
    data: {
      attributes: {
        address: JUP_MINT,
        gt_score: 92.5,
        mint_authority: 'no',
        freeze_authority: 'no',
        is_honeypot: 'no',
        websites: ['https://jup.ag'],
        twitter_handle: 'JupiterExchange',
        holders: { count: 812345, distribution_percentage: { top_10: '45.1', '11_30': '12.3', '31_50': '4.4', rest: '38.2' }, last_updated: '2026-11-30T12:00:00Z' },
      },
    },
  },
  '/coins/categories/list': [
    { category_id: 'solana-ecosystem', name: 'Solana Ecosystem' },
    { category_id: 'decentralized-exchange', name: 'Decentralized Exchange (DEX)' },
    { category_id: 'dex-aggregator', name: 'DEX Aggregator' },
  ],
  '/coins/markets?vs_currency=usd&category=decentralized-exchange&order=market_cap_desc&per_page=9&page=1&price_change_percentage=30d': [
    { id: 'uniswap', symbol: 'uni', name: 'Uniswap', current_price: 7.5, market_cap: 4_500_000_000, total_volume: 200_000_000, price_change_percentage_30d_in_currency: 10.5 },
    { id: 'jupiter-exchange-solana', symbol: 'jup', name: 'Jupiter', current_price: 0.9, market_cap: 1_200_000_000, total_volume: 90_000_000, price_change_percentage_30d_in_currency: -20.1 },
    { id: 'raydium', symbol: 'ray', name: 'Raydium', current_price: 2.1, market_cap: 600_000_000, total_volume: 40_000_000, price_change_percentage_30d_in_currency: -5 },
    { id: 'orca', symbol: 'orca', name: 'Orca', current_price: 1.8, market_cap: 100_000_000, total_volume: 8_000_000, price_change_percentage_30d_in_currency: 3.2 },
  ],

  // ---- long-tail token: not in the coin index, risky profile ----
  [`/coins/solana/contract/${LONGTAIL_MINT}`]: { __status: 404, error: 'coin not found' },
  [`/onchain/networks/solana/tokens/${LONGTAIL_MINT}`]: {
    data: { attributes: { address: LONGTAIL_MINT, name: 'Tiny Cat', symbol: 'TCAT', price_usd: '0.000012345', fdv_usd: '450000', market_cap_usd: null, total_reserve_in_usd: '40000', volume_usd: { h24: '15000' } } },
  },
  [`/onchain/networks/solana/tokens/${LONGTAIL_MINT}/pools?page=1`]: {
    data: [
      {
        attributes: {
          address: 'TinyPool1111111111111111111111111111111111',
          name: 'TCAT / SOL',
          reserve_in_usd: '40000',
          volume_usd: { h24: '15000' },
          pool_created_at: '2026-11-20T00:00:00Z',
        },
        relationships: { dex: { data: { id: 'pump-fun' } } },
      },
    ],
  },
  [`/onchain/networks/solana/tokens/${LONGTAIL_MINT}/info`]: {
    data: {
      attributes: {
        address: LONGTAIL_MINT,
        gt_score: 21.1,
        mint_authority: 'DevWa11et1111111111111111111111111111111111',
        freeze_authority: 'no',
        is_honeypot: 'unknown',
        holders: { count: 312, distribution_percentage: { top_10: '78.4', '11_30': '10', '31_50': '4', rest: '7.6' }, last_updated: '2026-11-30T12:00:00Z' },
      },
    },
  },
  '/onchain/networks/solana/pools/TinyPool1111111111111111111111111111111111/ohlcv/day?limit=90&currency=usd': {
    data: {
      attributes: {
        ohlcv_list: [
          [NOW / 1000, 0, 0, 0, 0.000012345, 1000],
          [(NOW - 5 * DAY) / 1000, 0, 0, 0, 0.00005, 1000],
          [(NOW - 10 * DAY) / 1000, 0, 0, 0, 0.00002, 1000],
        ],
      },
    },
  },
};

export { NOW };

/** fetch stand-in: looks up the path+query after /api/v3 and records calls. */
export function fakeFetch(table = routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, headers: init.headers || {} });
    const u = new URL(url);
    const key = u.pathname.replace(/^\/api\/v3/, '') + (u.search ? decodeURIComponent(u.search).replace(/&?x_cg_(demo|pro)_api_key=[^&]*/, '').replace(/\?$/, '') : '');
    const body = table[key] ?? table[u.pathname.replace(/^\/api\/v3/, '')];
    if (body === undefined || body.__status) {
      const status = body?.__status || 404;
      return { ok: false, status, headers: new Map(), json: async () => ({}), text: async () => `not found: ${key}` };
    }
    return { ok: true, status: 200, headers: new Map(), json: async () => structuredClone(body), text: async () => JSON.stringify(body) };
  };
  fn.calls = calls;
  return fn;
}
