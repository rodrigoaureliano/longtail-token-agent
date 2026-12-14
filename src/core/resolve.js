// Turn user input (ticker, CoinGecko id, or Solana mint address) into a token identity.

export const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const coinWebUrl = (id) => `https://www.coingecko.com/en/coins/${id}`;
export const poolWebUrl = (addr) => `https://www.geckoterminal.com/solana/pools/${addr}`;
export const tokenWebUrl = (addr) => `https://www.geckoterminal.com/solana/tokens/${addr}`;

const DETAIL_PARAMS = {
  localization: 'false',
  tickers: 'false',
  community_data: 'false',
  developer_data: 'false',
  sparkline: 'false',
};

export function solanaAddressOf(detail) {
  return detail?.detail_platforms?.solana?.contract_address || detail?.platforms?.solana || null;
}

async function tryGet(client, path, params, meta) {
  try {
    return await client.get(path, params, meta);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

/**
 * Returns { coinId, address, symbol, name, via, detail, detailSource, log[] }.
 * `detail` is the /coins/{id} payload when the token is listed on CoinGecko.
 */
export async function resolveToken(client, rawInput, log = () => {}) {
  const input = String(rawInput || '').trim().replace(/^\$/, '');
  if (!input) throw new Error('Empty input: pass a ticker (e.g. JUP) or a Solana mint address');

  if (SOLANA_ADDRESS.test(input)) {
    log(`Input looks like a Solana mint address; looking it up on CoinGecko`);
    const hit = await tryGet(client, `/coins/solana/contract/${input}`, {}, { label: 'Coin by Solana contract' });
    if (hit) {
      const d = hit.data;
      hit.source.webUrl = coinWebUrl(d.id);
      return { coinId: d.id, address: input, symbol: d.symbol, name: d.name, via: 'contract', detail: d, detailSource: hit.source };
    }
    log(`Not listed in CoinGecko's coin index; continuing with onchain (GeckoTerminal) data only`);
    return { coinId: null, address: input, symbol: null, name: null, via: 'address-onchain', detail: null, detailSource: null };
  }

  log(`Searching CoinGecko for "${input}"`);
  const { data: search } = await client.get('/search', { query: input }, { label: 'Search' });
  const q = input.toLowerCase();
  const coins = search.coins || [];
  const rank = (c) => (Number.isFinite(c.market_cap_rank) ? c.market_cap_rank : 1e9);
  const exact = coins.filter((c) => c.symbol?.toLowerCase() === q || c.id === q).sort((a, b) => rank(a) - rank(b));
  const candidates = (exact.length ? exact : coins.slice(0, 3)).slice(0, 4);

  for (const c of candidates) {
    log(`Checking candidate ${c.id} for a Solana deployment`);
    const hit = await tryGet(client, `/coins/${c.id}`, DETAIL_PARAMS, { label: `Coin detail (${c.id})`, webUrl: coinWebUrl(c.id) });
    const address = hit && solanaAddressOf(hit.data);
    if (address) {
      return { coinId: c.id, address, symbol: hit.data.symbol, name: hit.data.name, via: 'search', detail: hit.data, detailSource: hit.source };
    }
  }

  log(`No listed Solana coin matched; searching onchain pools on Solana`);
  let pools;
  try {
    pools = await tryGet(client, '/onchain/search/pools', { query: input, network: 'solana' }, { label: 'Onchain pool search' });
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      throw new Error(`"${input}" is not a listed Solana coin on CoinGecko, and the onchain pool search needs a CoinGecko API key (set COINGECKO_API_KEY) or the token's mint address`);
    }
    throw err;
  }
  const first = pools?.data?.[0];
  const baseId = first?.relationships?.base_token?.data?.id; // "solana_<mint>"
  if (baseId && baseId.startsWith('solana_')) {
    const address = baseId.slice('solana_'.length);
    return { coinId: null, address, symbol: null, name: null, via: 'onchain-search', detail: null, detailSource: null };
  }
  throw new Error(`Could not find a Solana token for "${input}" on CoinGecko`);
}

export { DETAIL_PARAMS };
