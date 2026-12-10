// Vercel serverless proxy: lets the web page call CoinGecko with a server-side key
// (COINGECKO_API_KEY / COINGECKO_PLAN env vars) without exposing it to the browser.
const ALLOWED = /^\/(search|coins\/|onchain\/(networks\/solana\/|search\/pools)|ping)/;

export default async function handler(req, res) {
  const p = String(req.query.p || '');
  if (!p.startsWith('/') || !ALLOWED.test(p) || p.includes('..')) {
    res.status(400).json({ error: 'path not allowed' });
    return;
  }
  const key = process.env.COINGECKO_API_KEY;
  const pro = (process.env.COINGECKO_PLAN || '').toLowerCase() === 'pro';
  const base = key && pro ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
  const headers = { accept: 'application/json' };
  if (key) headers[pro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = key;
  try {
    const upstream = await fetch(base + p, { headers });
    const body = await upstream.text();
    res.setHeader('content-type', upstream.headers.get('content-type') || 'application/json');
    res.setHeader('cache-control', 's-maxage=60, stale-while-revalidate=300');
    res.status(upstream.status).send(body);
  } catch (err) {
    res.status(502).json({ error: `upstream error: ${err.message}` });
  }
}
