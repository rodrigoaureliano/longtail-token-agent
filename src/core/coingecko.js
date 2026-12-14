// Minimal CoinGecko REST client that records every request as a citable source.
// Works in Node 18+ and in the browser (uses global fetch).

export const PUBLIC_BASE = 'https://api.coingecko.com/api/v3';
export const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';

export class CoinGeckoError extends Error {
  constructor(message, { status, path } = {}) {
    super(message);
    this.name = 'CoinGeckoError';
    this.status = status;
    this.path = path;
  }
}

/**
 * Pick base URL and auth header for a plan.
 * plan: 'pro' | 'demo' | 'public'. With a key and no plan we assume 'demo'
 * (CoinGecko's free keyed tier); set COINGECKO_PLAN=pro for paid keys.
 */
export function resolveAuth({ apiKey, plan } = {}) {
  const p = (plan || (apiKey ? 'demo' : 'public')).toLowerCase();
  if (p === 'pro') {
    if (!apiKey) throw new Error('COINGECKO_PLAN=pro requires COINGECKO_API_KEY');
    return { plan: 'pro', base: PRO_BASE, header: 'x-cg-pro-api-key', query: 'x_cg_pro_api_key' };
  }
  if (p === 'demo' && apiKey) {
    return { plan: 'demo', base: PUBLIC_BASE, header: 'x-cg-demo-api-key', query: 'x_cg_demo_api_key' };
  }
  return { plan: 'public', base: PUBLIC_BASE, header: null, query: null };
}

function buildQuery(params = {}) {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    usp.set(k, String(v));
  }
  const s = usp.toString();
  return s ? `?${s}` : '';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * createClient options:
 *  - apiKey, plan            : CoinGecko credentials (never written into citations)
 *  - fetchImpl               : injectable fetch (tests)
 *  - keyInQuery              : send key as query param (avoids CORS preflight in browsers)
 *  - proxyUrl                : e.g. '/api/cg' — route requests through a server proxy
 *                              that adds the key; citations still show canonical URLs
 *  - maxRetries              : retries on HTTP 429 / 5xx
 */
export function createClient({
  apiKey,
  plan,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  keyInQuery = false,
  proxyUrl = null,
  baseUrl = null, // override the API host (tests, mirrors); citations use it too
  maxRetries = 4,
  retryDelayMs = 2000,
  maxRetryWaitMs = 65_000,
  now = () => new Date(),
} = {}) {
  if (!fetchImpl) throw new Error('No fetch implementation available');
  const auth = proxyUrl ? { plan: 'proxy', base: PUBLIC_BASE, header: null, query: null } : resolveAuth({ apiKey, plan });
  if (baseUrl) auth.base = baseUrl.replace(/\/$/, '');
  const sources = [];
  const byUrl = new Map();

  function register({ url, label, webUrl, status }) {
    if (byUrl.has(url)) return byUrl.get(url);
    const src = {
      id: `S${sources.length + 1}`,
      label,
      url,
      webUrl: webUrl || null,
      fetchedAt: now().toISOString(),
      status,
    };
    sources.push(src);
    byUrl.set(url, src);
    return src;
  }

  async function get(path, params = {}, { label, webUrl } = {}) {
    const qs = buildQuery(params);
    const citeUrl = `${auth.base}${path}${qs}`; // canonical URL, never contains the key
    let requestUrl;
    const headers = { accept: 'application/json' };
    if (proxyUrl) {
      requestUrl = `${proxyUrl}?p=${encodeURIComponent(path + qs)}`;
    } else if (auth.header && keyInQuery) {
      requestUrl = `${auth.base}${path}${buildQuery({ ...params, [auth.query]: apiKey })}`;
    } else {
      requestUrl = citeUrl;
      if (auth.header) headers[auth.header] = apiKey;
    }

    let attempt = 0;
    for (;;) {
      let res;
      try {
        res = await fetchImpl(requestUrl, { headers });
      } catch (err) {
        // In browsers a throttled response without CORS headers surfaces as a network
        // error ("Failed to fetch"), so network errors get the same backoff as 429.
        if (attempt < maxRetries) {
          await sleep(Math.min(retryDelayMs * 2 ** attempt, maxRetryWaitMs));
          attempt++;
          continue;
        }
        throw new CoinGeckoError(`Network error calling ${path}: ${err.message}`, { path });
      }
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        // Respect Retry-After; otherwise back off exponentially. The keyless public API
        // throttles bursts hard, so short fixed delays are not enough.
        const ra = Number(res.headers?.get?.('retry-after'));
        const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : retryDelayMs * 2 ** attempt;
        await sleep(Math.min(wait, maxRetryWaitMs));
        attempt++;
        continue;
      }
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.text()).slice(0, 200); } catch { /* ignore */ }
        throw new CoinGeckoError(`CoinGecko ${res.status} on ${path}${detail ? `: ${detail}` : ''}`, { status: res.status, path });
      }
      const data = await res.json();
      const source = register({ url: citeUrl, label: label || path, webUrl, status: res.status });
      return { data, source };
    }
  }

  return { get, sources, plan: auth.plan, base: auth.base };
}
