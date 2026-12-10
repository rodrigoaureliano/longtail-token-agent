import { createClient } from './core/coingecko.js';
import { runDiligence } from './core/agent.js';
import { buildMemo, renderHtml, renderMarkdown } from './core/memo.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
const keyEl = $('key');
const planEl = $('plan');
let proxyAvailable = false;
let last = null;

keyEl.value = localStorage.getItem('cg_key') || '';
planEl.value = localStorage.getItem('cg_plan') || 'demo';

async function detectProxy() {
  try {
    const r = await fetch('api/health', { cache: 'no-store' });
    proxyAvailable = r.ok && (await r.json()).proxy === true;
  } catch {
    proxyAvailable = false;
  }
  $('routeHint').textContent = proxyAvailable
    ? 'Without a key, requests go through this site’s server proxy (which holds a CoinGecko key).'
    : 'Without a key, the public CoinGecko API is used (rate-limited; some onchain endpoints may need a key).';
}
detectProxy();

function makeClient() {
  const apiKey = keyEl.value.trim();
  if (apiKey) return createClient({ apiKey, plan: planEl.value, keyInQuery: true });
  if (proxyAvailable) return createClient({ proxyUrl: 'api/cg' });
  return createClient({});
}

function logLine(text) {
  const li = document.createElement('li');
  li.textContent = text;
  if (text.startsWith('!')) li.className = 'warn';
  $('log').appendChild(li);
}

function download(name, body, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('q').value.trim();
  if (!q) return;
  localStorage.setItem('cg_key', keyEl.value.trim());
  localStorage.setItem('cg_plan', planEl.value);
  $('go').disabled = true;
  $('log').innerHTML = '';
  $('logwrap').hidden = false;
  $('out').hidden = true;
  const client = makeClient();
  logLine(`Data route: ${client.plan}`);
  try {
    const report = await runDiligence(q, { client, log: logLine });
    const blocks = buildMemo(report);
    $('memo').innerHTML = renderHtml(blocks);
    last = { report, md: renderMarkdown(blocks) };
    $('out').hidden = false;
    $('out').scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    logLine(`! ${err.message}`);
  } finally {
    $('go').disabled = false;
  }
});

document.querySelectorAll('.examples button').forEach((b) =>
  b.addEventListener('click', () => {
    $('q').value = b.dataset.q;
    form.requestSubmit();
  }),
);
$('dlmd').addEventListener('click', () => last && download('dd-memo.md', last.md, 'text/markdown'));
$('dljson').addEventListener('click', () => last && download('dd-report.json', JSON.stringify(last.report, null, 2), 'application/json'));
