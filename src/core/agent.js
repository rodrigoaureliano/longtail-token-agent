// The due-diligence agent: plans and runs the CoinGecko tool calls, then turns raw
// responses into Facts (value + source URL + JSON path) and rule-based flags.

import { fact, factAt, pick } from './facts.js';
import { resolveToken, tokenWebUrl, poolWebUrl, coinWebUrl } from './resolve.js';
import { dailyCloses, changeOver, maxDrawdown, annualizedVol, seriesFromOhlcv, poolStats, chooseCategory } from './metrics.js';

export const RULES = {
  top10HighPct: 50,
  top10MediumPct: 30,
  liquidityHighUsd: 100_000,
  liquidityMediumUsd: 1_000_000,
  liquidityToMcapMinPct: 2,
  minPoolAgeDays: 30,
  drawdownPct: -70,
  volatilityPct: 150,
  gtScoreMin: 50,
};

const DAY = 86_400_000;

/** Interpret an authority field from GeckoTerminal token info. */
export function authorityActive(v) {
  if (v === null || v === undefined || v === false) return false;
  const s = String(v).trim().toLowerCase();
  return !(s === '' || s === 'no' || s === 'none' || s === 'false' || s === 'null' || s === 'revoked');
}
/** 401/403 from CoinGecko: the endpoint is not available without (or on this) API key. */
export const isKeyError = (e) => !!e && (e.status === 401 || e.status === 403);
const yes = (v) => v === true || String(v).toLowerCase() === 'yes' || String(v).toLowerCase() === 'true';

export async function runDiligence(input, { client, log = () => {}, nowMs = Date.now(), days = 90, comps = 8 } = {}) {
  const steps = [];
  const L = (m) => {
    steps.push(m);
    log(m);
  };
  const errors = {};
  const safe = async (key, fn) => {
    try {
      return await fn();
    } catch (err) {
      errors[key] = { message: err.message, status: err.status ?? null, keyRequired: isKeyError(err) };
      L(`! ${key} unavailable: ${err.message}`);
      return null;
    }
  };

  const token = await resolveToken(client, input, L);
  const addr = token.address;
  L(`Resolved to ${token.coinId ? `CoinGecko id "${token.coinId}"` : 'an onchain-only token'} (mint ${addr})`);

  // --- Onchain tools (GeckoTerminal data served by the CoinGecko API) --------------
  L('Fetching onchain token, pools and token info (holders + security)');
  // The token call goes first: if the plan cannot use onchain endpoints (the keyless
  // public API answers 401), the other two are skipped instead of burning rate limit.
  const tok = await safe('onchainToken', () => client.get(`/onchain/networks/solana/tokens/${addr}`, {}, { label: 'Onchain token', webUrl: tokenWebUrl(addr) }));
  let pools = null;
  let info = null;
  if (isKeyError(errors.onchainToken)) {
    for (const key of ['pools', 'info']) errors[key] = { ...errors.onchainToken, keyRequired: true };
    errors.onchainToken.keyRequired = true;
    L('Onchain endpoints need a CoinGecko API key on this plan; skipping pools and token info');
  } else {
    [pools, info] = await Promise.all([
      safe('pools', () => client.get(`/onchain/networks/solana/tokens/${addr}/pools`, { page: 1 }, { label: 'Onchain pools for token', webUrl: tokenWebUrl(addr) })),
      safe('info', () => client.get(`/onchain/networks/solana/tokens/${addr}/info`, {}, { label: 'Onchain token info (holders, security)', webUrl: tokenWebUrl(addr) })),
    ]);
  }
  const tokA = tok?.data?.data?.attributes;
  const infoA = info?.data?.data?.attributes;

  const identity = {
    address: tok
      ? fact(addr, tok.source, 'data.attributes.address', { fmt: 'address' })
      : token.detail
        ? fact(addr, token.detailSource, token.detail.detail_platforms?.solana?.contract_address ? 'detail_platforms.solana.contract_address' : 'platforms.solana', { fmt: 'address' })
        : fact(addr, info?.source || { url: tokenWebUrl(addr) }, 'input', { fmt: 'address' }),
    name: null,
    symbol: null,
    coinId: token.coinId,
    via: token.via,
  };
  if (token.detail) {
    identity.name = factAt(token.detail, token.detailSource, 'name', { fmt: 'text' });
    identity.symbol = fact(String(token.detail.symbol).toUpperCase(), token.detailSource, 'symbol', { fmt: 'text' });
  } else if (tokA) {
    identity.name = factAt(tok.data, tok.source, 'data.attributes.name', { fmt: 'text' });
    identity.symbol = factAt(tok.data, tok.source, 'data.attributes.symbol', { fmt: 'text' });
  }

  // --- Market snapshot ---------------------------------------------------------
  const market = {};
  if (token.detail) {
    const d = token.detail;
    const s = token.detailSource;
    Object.assign(market, {
      price: factAt(d, s, 'market_data.current_price.usd', { fmt: 'price' }),
      change24h: factAt(d, s, 'market_data.price_change_percentage_24h', { fmt: 'pct' }),
      marketCap: factAt(d, s, 'market_data.market_cap.usd', { fmt: 'usd' }),
      fdv: factAt(d, s, 'market_data.fully_diluted_valuation.usd', { fmt: 'usd' }),
      volume24h: factAt(d, s, 'market_data.total_volume.usd', { fmt: 'usd' }),
      rank: factAt(d, s, 'market_data.market_cap_rank', { fmt: 'int' }) || factAt(d, s, 'market_cap_rank', { fmt: 'int' }),
      circulating: factAt(d, s, 'market_data.circulating_supply', { fmt: 'tokens' }),
      totalSupply: factAt(d, s, 'market_data.total_supply', { fmt: 'tokens' }),
      ath: factAt(d, s, 'market_data.ath.usd', { fmt: 'price' }),
      athDate: factAt(d, s, 'market_data.ath_date.usd', { fmt: 'date' }),
      athChange: factAt(d, s, 'market_data.ath_change_percentage.usd', { fmt: 'pct' }),
    });
    if (market.marketCap && market.marketCap.value === 0) market.marketCap = null; // CoinGecko uses 0 for "unknown"
  } else if (tokA) {
    Object.assign(market, {
      price: factAt(tok.data, tok.source, 'data.attributes.price_usd', { fmt: 'price' }),
      marketCap: factAt(tok.data, tok.source, 'data.attributes.market_cap_usd', { fmt: 'usd' }),
      fdv: factAt(tok.data, tok.source, 'data.attributes.fdv_usd', { fmt: 'usd' }),
      volume24h: factAt(tok.data, tok.source, 'data.attributes.volume_usd.h24', { fmt: 'usd' }),
    });
  }

  // --- Price history -------------------------------------------------------------
  let history = null;
  const poolS = pools ? poolStats(pools.data.data || [], nowMs) : null;
  if (token.coinId) {
    L(`Fetching ${days}-day price history`);
    const chart = await safe('priceHistory', () =>
      client.get(`/coins/${token.coinId}/market_chart`, { vs_currency: 'usd', days }, { label: `Price history (${days}d)`, webUrl: coinWebUrl(token.coinId) }),
    );
    if (chart?.data?.prices?.length) history = { series: dailyCloses(chart.data.prices), source: chart.source, path: 'prices' };
  } else if (poolS?.rows[0]) {
    const top = poolS.rows[0].address;
    L(`Token not listed; using daily OHLCV of its deepest pool`);
    const ohlcv = await safe('priceHistory', () =>
      client.get(`/onchain/networks/solana/pools/${top}/ohlcv/day`, { limit: days, currency: 'usd' }, { label: 'Top pool daily OHLCV', webUrl: poolWebUrl(top) }),
    );
    const list = ohlcv?.data?.data?.attributes?.ohlcv_list;
    if (list?.length) history = { series: seriesFromOhlcv(list), source: ohlcv.source, path: 'data.attributes.ohlcv_list[*][4]' };
  }
  let price = null;
  if (history && history.series.length >= 2) {
    const { series, source, path } = history;
    const c = (v, note, fmt = 'pct') => (v === null || v === undefined ? null : fact(v, source, path, { fmt, note }));
    price = {
      from: fact(new Date(series[0][0]).toISOString(), source, `${path} (first timestamp)`, { fmt: 'date' }),
      to: fact(new Date(series[series.length - 1][0]).toISOString(), source, `${path} (last timestamp)`, { fmt: 'date' }),
      points: fact(series.length, source, path, { fmt: 'int', note: 'number of daily closes' }),
      change7d: c(changeOver(series, 7), 'computed: % change of daily close over 7 days'),
      change30d: c(changeOver(series, 30), 'computed: % change of daily close over 30 days'),
      change90d: c(changeOver(series, 90), 'computed: % change of daily close over 90 days'),
      maxDrawdown: c(maxDrawdown(series), 'computed: largest peak-to-trough decline of daily closes'),
      volatility: series.length >= 7 ? c(annualizedVol(series), 'computed: stdev of daily log returns × √365', 'share') : null,
      low: fact(Math.min(...series.map((x) => x[1])), source, path, { fmt: 'price', note: 'computed: minimum daily close' }),
      high: fact(Math.max(...series.map((x) => x[1])), source, path, { fmt: 'price', note: 'computed: maximum daily close' }),
    };
  }

  // --- Liquidity -----------------------------------------------------------------
  let liquidity = null;
  if (poolS && poolS.count) {
    const s = pools.source;
    liquidity = {
      poolCount: fact(poolS.count, s, 'data.length', { fmt: 'int', note: 'pools returned on first page' }),
      totalReserve: fact(poolS.totalReserve, s, 'data[*].attributes.reserve_in_usd', { fmt: 'usd', note: 'computed: sum of pool reserves' }),
      totalVolume24h: fact(poolS.totalVolume, s, 'data[*].attributes.volume_usd.h24', { fmt: 'usd', note: 'computed: sum of pool 24h volume' }),
      topPoolShare: poolS.topShare === null ? null : fact(poolS.topShare, s, 'data[*].attributes.reserve_in_usd', { fmt: 'share', note: 'computed: deepest pool reserve / total reserve' }),
      oldestPoolAgeDays: poolS.oldestAgeDays === null ? null : fact(poolS.oldestAgeDays, s, 'data[*].attributes.pool_created_at', { fmt: 'days', note: 'computed: now − earliest pool_created_at' }),
      tokenReserve: tokA ? factAt(tok.data, tok.source, 'data.attributes.total_reserve_in_usd', { fmt: 'usd' }) : null,
      topPools: poolS.rows.slice(0, 5).map((r) => {
        const i = (pools.data.data || []).findIndex((p) => p.attributes?.address === r.address);
        const base = `data.${i}`;
        const src = { ...s, webUrl: poolWebUrl(r.address) };
        return {
          name: fact(r.name, s, `${base}.attributes.name`, { fmt: 'text' }),
          dex: r.dex ? fact(r.dex, s, `${base}.relationships.dex.data.id`, { fmt: 'text' }) : null,
          reserve: fact(r.reserve, s, `${base}.attributes.reserve_in_usd`, { fmt: 'usd' }),
          volume24h: fact(r.volume24h, s, `${base}.attributes.volume_usd.h24`, { fmt: 'usd' }),
          createdAt: r.createdAt ? fact(r.createdAt, s, `${base}.attributes.pool_created_at`, { fmt: 'date' }) : null,
          webUrl: src.webUrl,
        };
      }),
    };
    const mc = market.marketCap || market.fdv;
    if (mc && mc.value > 0) {
      liquidity.liquidityToMcap = fact((poolS.totalReserve / mc.value) * 100, s, 'data[*].attributes.reserve_in_usd', {
        fmt: 'share',
        note: `computed: total pool reserve / ${market.marketCap ? 'market cap' : 'FDV'} (${mc.source.id})`,
      });
    }
  }

  // --- Holders -------------------------------------------------------------------
  let holders = null;
  if (infoA?.holders) {
    const s = info.source;
    const d = info.data;
    holders = {
      count: factAt(d, s, 'data.attributes.holders.count', { fmt: 'int' }),
      top10: factAt(d, s, 'data.attributes.holders.distribution_percentage.top_10', { fmt: 'share' }),
      r11to30: factAt(d, s, 'data.attributes.holders.distribution_percentage.11_30', { fmt: 'share' }),
      r31to50: factAt(d, s, 'data.attributes.holders.distribution_percentage.31_50', { fmt: 'share' }),
      rest: factAt(d, s, 'data.attributes.holders.distribution_percentage.rest', { fmt: 'share' }),
      updated: factAt(d, s, 'data.attributes.holders.last_updated', { fmt: 'date' }),
      top: [],
    };
  }
  if (client.plan === 'pro' || client.plan === 'proxy') {
    const th = await safe('topHolders', () =>
      client.get(`/onchain/networks/solana/tokens/${addr}/top_holders`, { holders: 10 }, { label: 'Top holders', webUrl: tokenWebUrl(addr) }),
    );
    const list = th?.data?.data?.attributes?.holders;
    if (list?.length) {
      holders = holders || { top: [] };
      holders.top = list.slice(0, 10).map((h, i) => ({
        address: fact(h.address, th.source, `data.attributes.holders.${i}.address`, { fmt: 'address' }),
        label: h.label ? fact(h.label, th.source, `data.attributes.holders.${i}.label`, { fmt: 'text' }) : null,
        pct: fact(Number(h.percentage), th.source, `data.attributes.holders.${i}.percentage`, { fmt: 'share' }),
      }));
    }
  }

  // --- Security ------------------------------------------------------------------
  let security = null;
  if (infoA) {
    const s = info.source;
    const d = info.data;
    security = {
      mintAuthority: 'mint_authority' in infoA ? fact(infoA.mint_authority ?? 'none', s, 'data.attributes.mint_authority', { fmt: 'text' }) : null,
      freezeAuthority: 'freeze_authority' in infoA ? fact(infoA.freeze_authority ?? 'none', s, 'data.attributes.freeze_authority', { fmt: 'text' }) : null,
      honeypot: 'is_honeypot' in infoA ? fact(infoA.is_honeypot ?? 'unknown', s, 'data.attributes.is_honeypot', { fmt: 'text' }) : null,
      gtScore: factAt(d, s, 'data.attributes.gt_score', { fmt: 'ratio' }),
      website: Array.isArray(infoA.websites) && infoA.websites[0] ? fact(infoA.websites[0], s, 'data.attributes.websites.0', { fmt: 'text' }) : null,
      twitter: infoA.twitter_handle ? fact(infoA.twitter_handle, s, 'data.attributes.twitter_handle', { fmt: 'text' }) : null,
    };
  }

  // --- Comparables ---------------------------------------------------------------
  let comparables = null;
  if (token.detail?.categories?.length) {
    L('Finding the most specific CoinGecko category for comparables');
    const cats = await safe('categories', () => client.get('/coins/categories/list', {}, { label: 'Category list' }));
    const cat = cats && chooseCategory(token.detail.categories, cats.data);
    if (cat) {
      L(`Benchmarking against category "${cat.name}"`);
      const mk = await safe('comparables', () =>
        client.get(
          '/coins/markets',
          { vs_currency: 'usd', category: cat.category_id, order: 'market_cap_desc', per_page: comps + 1, page: 1, price_change_percentage: '30d' },
          { label: `Category markets: ${cat.name}`, webUrl: `https://www.coingecko.com/en/categories/${cat.category_id}` },
        ),
      );
      if (mk && Array.isArray(mk.data)) {
        const s = mk.source;
        const rows = mk.data.map((c, i) => ({
          isTarget: c.id === token.coinId,
          name: fact(c.name, s, `${i}.name`, { fmt: 'text' }),
          symbol: fact(String(c.symbol).toUpperCase(), s, `${i}.symbol`, { fmt: 'text' }),
          price: c.current_price == null ? null : fact(c.current_price, s, `${i}.current_price`, { fmt: 'price' }),
          marketCap: c.market_cap ? fact(c.market_cap, s, `${i}.market_cap`, { fmt: 'usd' }) : null,
          volume24h: c.total_volume == null ? null : fact(c.total_volume, s, `${i}.total_volume`, { fmt: 'usd' }),
          change30d: c.price_change_percentage_30d_in_currency == null ? null : fact(c.price_change_percentage_30d_in_currency, s, `${i}.price_change_percentage_30d_in_currency`, { fmt: 'pct' }),
          webUrl: coinWebUrl(c.id),
        }));
        const peers = rows.filter((r) => !r.isTarget).slice(0, comps);
        const mcaps = peers.map((r) => r.marketCap?.value).filter((v) => v > 0).sort((a, b) => a - b);
        const median = mcaps.length ? (mcaps.length % 2 ? mcaps[(mcaps.length - 1) / 2] : (mcaps[mcaps.length / 2 - 1] + mcaps[mcaps.length / 2]) / 2) : null;
        const targetIdx = rows.findIndex((r) => r.isTarget);
        comparables = {
          category: fact(cat.name, cats.source, `[category_id=${cat.category_id}].name`, { fmt: 'text' }),
          categoryUrl: `https://www.coingecko.com/en/categories/${cat.category_id}`,
          rows: peers,
          target: targetIdx >= 0 ? rows[targetIdx] : null,
          targetRank: targetIdx >= 0 ? fact(targetIdx + 1, s, `${targetIdx}`, { fmt: 'int', note: 'computed: position by market cap in this category' }) : null,
          medianPeerMcap: median ? fact(median, s, '[*].market_cap', { fmt: 'usd', note: 'computed: median market cap of listed peers' }) : null,
        };
      }
    }
  } else if (!token.coinId) {
    errors.comparables = { message: 'Token is not listed on CoinGecko, so it has no category to benchmark against', status: null };
  }

  const report = {
    input,
    generatedAt: new Date(nowMs).toISOString(),
    plan: client.plan,
    identity,
    market,
    price,
    liquidity,
    holders,
    security,
    comparables,
    errors,
    steps,
    sources: client.sources,
  };
  report.flags = evaluateFlags(report);
  L(`Done: ${report.flags.length} flag(s), ${client.sources.length} source request(s)`);
  return report;
}

/** Deterministic red-flag rules. Each flag references the fact that triggered it. */
export function evaluateFlags(r) {
  const flags = [];
  const add = (level, text, f, rule) => flags.push({ level, text, fact: f, rule });
  const sec = r.security;
  if (sec?.mintAuthority && authorityActive(sec.mintAuthority.value)) add('high', 'Mint authority is not revoked: supply can still be inflated', sec.mintAuthority, null);
  if (sec?.freezeAuthority && authorityActive(sec.freezeAuthority.value)) add('high', 'Freeze authority is set: holder accounts can be frozen', sec.freezeAuthority, null);
  if (sec?.honeypot && yes(sec.honeypot.value)) add('high', 'Flagged as a possible honeypot', sec.honeypot, null);
  if (sec?.gtScore && sec.gtScore.value < RULES.gtScoreMin) add('medium', 'Low GeckoTerminal trust score', sec.gtScore, `< ${RULES.gtScoreMin}`);

  const t10 = r.holders?.top10;
  if (t10 && t10.value > RULES.top10HighPct) add('high', 'Top-10 holders control most of the supply', t10, `> ${RULES.top10HighPct}%`);
  else if (t10 && t10.value > RULES.top10MediumPct) add('medium', 'Concentrated holder base', t10, `> ${RULES.top10MediumPct}%`);

  const liq = r.liquidity?.totalReserve;
  if (liq && liq.value < RULES.liquidityHighUsd) add('high', 'Very thin onchain liquidity', liq, `< $${RULES.liquidityHighUsd.toLocaleString('en-US')}`);
  else if (liq && liq.value < RULES.liquidityMediumUsd) add('medium', 'Thin onchain liquidity', liq, `< $${RULES.liquidityMediumUsd.toLocaleString('en-US')}`);
  const ltm = r.liquidity?.liquidityToMcap;
  if (ltm && ltm.value < RULES.liquidityToMcapMinPct) add('medium', 'Liquidity is small relative to valuation', ltm, `< ${RULES.liquidityToMcapMinPct}%`);
  const age = r.liquidity?.oldestPoolAgeDays;
  if (age && age.value < RULES.minPoolAgeDays) add('medium', 'Token has a short onchain trading history', age, `< ${RULES.minPoolAgeDays}d`);
  if (r.liquidity?.topPoolShare && r.liquidity.topPoolShare.value > 90 && r.liquidity.poolCount.value > 1) add('info', 'Liquidity sits almost entirely in one pool', r.liquidity.topPoolShare, '> 90%');

  const dd = r.price?.maxDrawdown;
  if (dd && dd.value < RULES.drawdownPct) add('medium', 'Deep drawdown in the analysed window', dd, `< ${RULES.drawdownPct}%`);
  const vol = r.price?.volatility;
  if (vol && vol.value > RULES.volatilityPct) add('info', 'Very high realised volatility', vol, `> ${RULES.volatilityPct}%`);
  if (!r.identity.coinId) add('info', 'Not listed in the CoinGecko coin index (onchain data only)', r.identity.address, null);
  return flags;
}

export { DAY };
