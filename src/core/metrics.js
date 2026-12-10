// Pure computations over CoinGecko payloads. No I/O here, easy to unit test.

const DAY = 86_400_000;

/** Collapse [[ms, price], ...] into one closing price per UTC day, ascending. */
export function dailyCloses(prices) {
  const byDay = new Map();
  for (const [ts, p] of prices) {
    if (!Number.isFinite(p)) continue;
    const day = Math.floor(ts / DAY);
    const prev = byDay.get(day);
    if (!prev || ts >= prev[0]) byDay.set(day, [ts, p]);
  }
  return [...byDay.values()].sort((a, b) => a[0] - b[0]);
}

/** % change between the last point and the point closest to `days` earlier. */
export function changeOver(series, days) {
  if (series.length < 2) return null;
  const [lastTs, last] = series[series.length - 1];
  const target = lastTs - days * DAY;
  if (series[0][0] > target + DAY) return null; // not enough history
  let best = series[0];
  for (const pt of series) if (Math.abs(pt[0] - target) < Math.abs(best[0] - target)) best = pt;
  if (!best[1]) return null;
  return ((last - best[1]) / best[1]) * 100;
}

/** Largest peak-to-trough decline in %, returned as a negative number. */
export function maxDrawdown(series) {
  let peak = -Infinity;
  let mdd = 0;
  for (const [, p] of series) {
    if (p > peak) peak = p;
    if (peak > 0) mdd = Math.min(mdd, ((p - peak) / peak) * 100);
  }
  return series.length ? mdd : null;
}

/** Annualised volatility (%) of daily log returns. */
export function annualizedVol(series) {
  const closes = series.map((x) => x[1]).filter((p) => p > 0);
  if (closes.length < 3) return null;
  const rets = [];
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance) * Math.sqrt(365) * 100;
}

export function seriesFromOhlcv(ohlcvList) {
  // GeckoTerminal-style rows: [unix_seconds, open, high, low, close, volume], newest first
  return ohlcvList.map((r) => [Number(r[0]) * 1000, Number(r[4])]).sort((a, b) => a[0] - b[0]);
}

/** Summaries over the onchain /pools list. */
export function poolStats(pools, nowMs = Date.now()) {
  const rows = pools.map((p) => {
    const a = p.attributes || {};
    return {
      address: a.address,
      name: a.name,
      dex: p.relationships?.dex?.data?.id || null,
      reserve: Number(a.reserve_in_usd) || 0,
      volume24h: Number(a.volume_usd?.h24) || 0,
      createdAt: a.pool_created_at || null,
      buys24h: a.transactions?.h24?.buys ?? null,
      sells24h: a.transactions?.h24?.sells ?? null,
    };
  });
  const totalReserve = rows.reduce((s, r) => s + r.reserve, 0);
  const totalVolume = rows.reduce((s, r) => s + r.volume24h, 0);
  const sorted = [...rows].sort((a, b) => b.reserve - a.reserve);
  const top = sorted[0] || null;
  const created = rows.map((r) => Date.parse(r.createdAt)).filter(Number.isFinite);
  const oldest = created.length ? Math.min(...created) : null;
  return {
    rows: sorted,
    count: rows.length,
    totalReserve,
    totalVolume,
    topShare: top && totalReserve > 0 ? (top.reserve / totalReserve) * 100 : null,
    oldestAgeDays: oldest ? (nowMs - oldest) / DAY : null,
  };
}

/** Choose the most specific category to benchmark against. */
const GENERIC = /ecosystem|portfolio|holdings|launchpad|alleged|ftx|binance|coinbase|delisted|made in|index|top 100|stablecoin|wrapped|tokenized|bridged/i;
export function chooseCategory(coinCategories = [], categoryList = []) {
  const byName = new Map(categoryList.map((c) => [c.name.toLowerCase(), c]));
  const known = coinCategories.map((n) => byName.get(String(n).toLowerCase())).filter(Boolean);
  if (!known.length) return null;
  const specific = known.filter((c) => !GENERIC.test(c.name));
  const pool = specific.length ? specific : known;
  return pool.find((c) => /solana/i.test(c.name)) || pool[0];
}
