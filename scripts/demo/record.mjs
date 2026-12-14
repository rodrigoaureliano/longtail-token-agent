// Records the demo video: runs the real CLI and web page, captures the screen with
// headless Chromium (Playwright), then burns English captions in with ffmpeg.
//
//   DEMO_SMALL=<long-tail mint> node scripts/demo/record.mjs
//
// Env:
//   DEMO_BIG        established token for the CLI part (default JUP)
//   DEMO_SMALL      long-tail Solana mint for the web part (required)
//   DEMO_OUT        output directory (default docs)
//   DEMO_FIXTURES=1 dry run against test fixtures (pipeline check only; never publish)
//   PLAYWRIGHT_MODULE path to the playwright package if it is not resolvable
//   COINGECKO_API_KEY / COINGECKO_PLAN are passed through to the CLI.

import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile, rm, readdir, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES = process.env.DEMO_FIXTURES === '1';
const BIG = process.env.DEMO_BIG || 'JUP';
const SMALL = process.env.DEMO_SMALL || (FIXTURES ? '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin' : null);
const OUT = path.resolve(root, process.env.DEMO_OUT || 'docs');
const WORK = path.join(root, 'out/demo');
if (!SMALL) throw new Error('Set DEMO_SMALL to a long-tail Solana mint address');

function loadPlaywright() {
  const req = createRequire(import.meta.url);
  for (const p of [process.env.PLAYWRIGHT_MODULE, 'playwright', '/opt/node-tools/node_modules/playwright'].filter(Boolean)) {
    try {
      return req(p);
    } catch { /* try next */ }
  }
  throw new Error('playwright not found; set PLAYWRIGHT_MODULE');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => (code === 0 ? resolve({ out, err }) : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}\n${err}`))));
  });
}

function serve(dir, port, extra) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  const srv = http.createServer(async (req, res) => {
    if (extra && (await extra(req, res))) return;
    const p = req.url === '/' ? '/index.html' : decodeURIComponent(req.url.split('?')[0]);
    try {
      const body = await readFile(path.join(dir, p));
      res.writeHead(200, { 'content-type': types[path.extname(p)] || 'text/plain' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((r) => srv.listen(port, () => r(srv)));
}

// Mock CoinGecko for the dry run.
async function fixtureHandler() {
  const { routes } = await import(path.join(root, 'test/fixtures/data.js'));
  return async (req, res) => {
    if (!req.url.startsWith('/api/v3')) return false;
    const u = new URL(req.url, 'http://x');
    const key = u.pathname.replace('/api/v3', '') + (u.search ? decodeURIComponent(u.search) : '');
    const body = routes[key] ?? routes[u.pathname.replace('/api/v3', '')];
    res.writeHead(body && !body.__status ? 200 : 404, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify(body && !body.__status ? body : { error: 'not found' }));
    return true;
  };
}

function terminalPage(title, lines) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{margin:0;background:#0d1117;color:#c9d1d9;font:20px/1.55 'DejaVu Sans Mono',ui-monospace,monospace}
  .bar{background:#161b22;color:#8b949e;font:15px system-ui,sans-serif;padding:10px 18px;border-bottom:1px solid #30363d}
  pre{margin:0;padding:22px 28px;white-space:pre-wrap;word-break:break-all}
  .p{color:#7ee787}.c{color:#fff}.w{color:#ffa657}.d{color:#8b949e}.ok{color:#7ee787}</style></head>
  <body><div class="bar">${esc(title)}</div><pre id="t"></pre><script>
  const L=${JSON.stringify(lines)};const t=document.getElementById('t');
  window.play=async(typeDelay,lineDelay)=>{for(const l of L){const span=document.createElement('span');span.className=l.cls||'';t.appendChild(span);
    if(l.type){for(const ch of l.text){span.textContent+=ch;await new Promise(r=>setTimeout(r,typeDelay));}}
    else{span.textContent=l.text;}
    t.appendChild(document.createTextNode('\\n'));window.scrollTo(0,document.body.scrollHeight);
    await new Promise(r=>setTimeout(r,l.wait??lineDelay));}};
  </script></body></html>`;
}

function cardPage(heading, sub, bullets = []) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{margin:0;height:100vh;display:flex;flex-direction:column;justify-content:center;padding:0 90px;box-sizing:border-box;
  background:linear-gradient(135deg,#0f1424,#1b2550 60%,#2f5bea);color:#fff;font-family:Inter,system-ui,sans-serif}
  h1{font-size:60px;margin:0 0 14px;letter-spacing:-.02em} p{font-size:26px;margin:0 0 28px;color:#cdd6f7;max-width:1000px}
  li{font-size:22px;margin:8px 0;color:#e6ebff}</style></head><body><h1>${esc(heading)}</h1><p>${esc(sub)}</p>
  <ul>${bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></body></html>`;
}


// Pretty JSON with the cited path highlighted, plus a fake address bar showing the real URL.
function jsonPage(url, data, jpath) {
  const want = jpath.split('.');
  const render = (v, p, ind) => {
    const pad = '  '.repeat(ind);
    const hit = p.length === want.length && p.every((k, i) => String(k) === want[i]);
    if (v && typeof v === 'object') {
      const arr = Array.isArray(v);
      const entries = arr ? v.map((x, i) => [i, x]) : Object.entries(v);
      if (!entries.length) return arr ? '[]' : '{}';
      const shown = entries.slice(0, 40);
      const body = shown.map(([k, x]) => `${pad}  ${arr ? '' : `<span class="k">"${esc(k)}"</span>: `}${render(x, [...p, k], ind + 1)}`).join(',\n');
      const more = entries.length > shown.length ? `,\n${pad}  <span class="d">… ${entries.length - shown.length} more</span>` : '';
      return `${arr ? '[' : '{'}\n${body}${more}\n${pad}${arr ? ']' : '}'}`;
    }
    const txt = typeof v === 'string' ? `<span class="s">"${esc(v)}"</span>` : `<span class="n">${esc(String(v))}</span>`;
    return hit ? `<span class="hit">${txt}</span>` : txt;
  };
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{margin:0;background:#fff;font:16px/1.5 'DejaVu Sans Mono',monospace;color:#24292f}
  .bar{position:sticky;top:0;background:#eef1f6;border-bottom:1px solid #d0d7de;padding:12px 18px;font:15px system-ui,sans-serif;color:#57606a;word-break:break-all}
  .bar b{color:#24292f} pre{margin:0;padding:18px 28px}
  .k{color:#0550ae}.s{color:#0a3069}.n{color:#953800}.d{color:#8c959f}
  .hit{background:#fff3b0;outline:2px solid #e3b341;border-radius:3px;padding:0 3px}</style></head>
  <body><div class="bar"><b>GET</b> ${esc(url)} &nbsp;·&nbsp; path: <b>${esc(jpath)}</b></div><pre>${render(data, [], 0)}</pre></body></html>`;
}

const ts = (ms) => {
  const t = Math.max(0, Math.round(ms));
  const h = String(Math.floor(t / 3600000)).padStart(2, '0');
  const m = String(Math.floor((t % 3600000) / 60000)).padStart(2, '0');
  const s = String(Math.floor((t % 60000) / 1000)).padStart(2, '0');
  return `${h}:${m}:${s},${String(t % 1000).padStart(3, '0')}`;
};

async function main() {
  await rm(WORK, { recursive: true, force: true });
  await mkdir(WORK, { recursive: true });
  await mkdir(OUT, { recursive: true });

  const mock = FIXTURES ? await fixtureHandler() : null;
  const mockSrv = FIXTURES ? await serve(WORK, 8790, mock) : null;
  const cliEnv = FIXTURES ? { COINGECKO_BASE_URL: 'http://localhost:8790/api/v3' } : {};

  // 1) Real CLI run
  const cmd = `longtail-dd ${BIG} --out jup.html --json jup.json`;
  console.log(`> ${cmd}`);
  const cli = await run('node', ['bin/longtail-dd.js', BIG, '--out', path.join(WORK, 'jup.html'), '--json', path.join(WORK, 'jup.json')], cliEnv);
  const report = JSON.parse(await readFile(path.join(WORK, 'jup.json'), 'utf8'));
  const logLines = cli.err.trim().split('\n').map((l) => ({ text: l, cls: l.includes('!') ? 'w' : 'd' }));
  await writeFile(
    path.join(WORK, 'term-cli.html'),
    terminalPage('bash — longtail-token-agent', [{ text: `$ ${cmd}`, cls: 'c', type: true, wait: 600 }, ...logLines, { text: '$', cls: 'p' }]),
  );

  // 1b) Same agent on the long-tail token (CLI), only to word the captions truthfully;
  // the web page below makes its own live calls.
  await run('node', ['bin/longtail-dd.js', SMALL, '--quiet', '--out', path.join(WORK, 'small.md'), '--json', path.join(WORK, 'small.json')], cliEnv);
  const small = JSON.parse(await readFile(path.join(WORK, 'small.json'), 'utf8'));
  const keyMissing = (r) => ['pools', 'info'].some((k) => r.errors?.[k]?.keyRequired);

  // 2) Real test run
  const tests = await run('npm', ['test', '--silent']);
  const testLines = tests.out
    .split('\n')
    .filter((l) => /^ok \d+|^not ok|^# (tests|pass|fail)/.test(l))
    .map((l) => ({ text: l, cls: l.startsWith('not') || /# fail [1-9]/.test(l) ? 'w' : 'ok' }));
  await writeFile(path.join(WORK, 'term-test.html'), terminalPage('bash — npm test', [{ text: '$ npm test', cls: 'c', type: true, wait: 500 }, ...testLines]));

  const name = report.identity.name?.value || BIG;
  await writeFile(
    path.join(WORK, 'title.html'),
    cardPage('Long Tail Token DD', 'Due diligence on Solana tokens, where every number links to the CoinGecko data it came from.', [
      'Input: a ticker or a Solana mint address',
      'Data: CoinGecko API, including GeckoTerminal onchain endpoints',
      'Output: a short memo with rule-based red flags and cited figures',
    ]),
  );
  await writeFile(
    path.join(WORK, 'end.html'),
    cardPage('Long Tail Token DD', 'github.com/rodrigoaureliano/longtail-token-agent', [
      'CLI + static web page (Vercel-ready) · MIT licence',
      'Works for listed tokens and the onchain-only long tail',
      'Tested: a test fails if any memo number is not a link',
    ]),
  );

  // 3) Web page
  execFileSync('node', ['scripts/build-web.mjs'], { cwd: root });
  const webSrv = await serve(path.join(root, 'public'), 8791);
  const workSrv = await serve(WORK, 8792, mock);

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: WORK, size: { width: 1280, height: 720 } } });
  const page = await context.newPage();
  const t0 = Date.now();
  if (FIXTURES) {
    await page.route('https://api.coingecko.com/**', async (route) => {
      const u = new URL(route.request().url());
      u.searchParams.delete('x_cg_demo_api_key');
      const r = await fetch(`http://localhost:8790${u.pathname}${u.search}`);
      await route.fulfill({ status: r.status, contentType: 'application/json', body: await r.text(), headers: { 'access-control-allow-origin': '*' } });
    });
  }

  const caps = [];
  const cap = (text) => {
    const now = Date.now() - t0;
    if (caps.length) caps[caps.length - 1].end = now;
    caps.push({ start: now, end: null, text });
  };
  const W = (ms) => page.waitForTimeout(ms);
  const scrollTo = async (sel, offset = 70) => {
    await page.evaluate(
      ([s, o]) => {
        const el = typeof s === 'string' ? [...document.querySelectorAll('h2')].find((h) => h.textContent.startsWith(s)) : null;
        const y = el ? el.getBoundingClientRect().top + window.scrollY - o : 0;
        window.scrollTo({ top: y, behavior: 'smooth' });
      },
      [sel, offset],
    );
    await W(900);
  };

  // Scene 0 — title
  await page.goto(`http://localhost:8792/title.html`);
  cap('Long Tail Token DD — Solana token due diligence where every number has a source.');
  await W(6500);

  // Scene 1 — CLI
  await page.goto(`http://localhost:8792/term-cli.html`);
  cap(`Step 1 — run the CLI with a ticker: ${BIG}.`);
  const play = page.evaluate(() => window.play(55, 900));
  await W(3500);
  cap('The agent resolves the ticker to its Solana deployment, then calls the CoinGecko endpoints one by one.');
  await play;
  await W(1500);
  cap('Every call is recorded as a numbered source with its URL and fetch time.');
  await W(3500);

  // Scene 2 — memo top
  await page.goto(`http://localhost:8792/jup.html`);
  cap(`Step 2 — the memo for ${name}. It opens with a verdict from transparent, rule-based red flags.`);
  await W(6000);
  cap(
    report.flags.length
      ? 'Each flag shows the value that triggered it and links to the rule it applies.'
      : 'No rule fired on the data retrieved. The memo also lists the checks it could not run, so the verdict never overstates.',
  );
  await W(4500);
  await scrollTo('Market snapshot');
  cap('Market snapshot: price, market cap, FDV, volume, supply and all-time high — all from CoinGecko.');
  await W(6000);

  // Scene 3 — hover + raw JSON
  const fact = page.locator('h2:has-text("Market snapshot") + .tw a.fact, h2:has-text("Market snapshot") ~ table a.fact').first();
  const anyFact = (await fact.count()) ? fact : page.locator('a.fact').nth(3);
  await anyFact.scrollIntoViewIfNeeded();
  await anyFact.hover();
  cap('Hover any number: the tooltip names the source request and the exact JSON path.');
  await W(5500);
  const href = await anyFact.getAttribute('href');
  const tip = (await anyFact.getAttribute('data-tip')) || '';
  const jpath = tip.split(' ')[1] || '';
  const headers = { accept: 'application/json' };
  const key = process.env.COINGECKO_API_KEY;
  if (key) headers[(process.env.COINGECKO_PLAN || '').toLowerCase() === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = key;
  const raw = await (await fetch(href, { headers })).json();
  await writeFile(path.join(WORK, 'json-view.html'), jsonPage(href, raw, jpath));
  await page.goto('http://localhost:8792/json-view.html');
  await page.evaluate(() => document.querySelector('.hit')?.scrollIntoView({ block: 'center' }));
  cap('Click it and you get the raw CoinGecko API response behind that figure. Nothing is typed by hand.');
  await W(6500);
  await page.goto(`http://localhost:8792/jup.html`);
  await W(500);

  // Scene 4 — rest of memo
  await scrollTo('Price history');
  cap('Price history: returns, drawdown and volatility computed from daily closes; each names its formula.');
  await W(6000);
  await scrollTo('Liquidity and pools');
  if (report.liquidity) {
    cap('Liquidity: reserves summed across Solana pools, the deepest pool’s share and the oldest pool’s age.');
    await W(6500);
    await scrollTo('Holder concentration');
    cap('Holders and security: concentration, mint and freeze authority, honeypot check, trust score.');
    await W(6500);
  } else {
    cap(
      keyMissing(report)
        ? 'Pools, holders and security come from CoinGecko’s onchain endpoints. This run used the keyless public API, so they are marked unavailable, not guessed.'
        : 'Pools, holders and security: the API returned no data for these in this run, so the memo says so instead of guessing.',
    );
    await W(5500);
    await scrollTo('Holder concentration');
    cap('With a free CoinGecko demo key, these sections fill in and the liquidity, holder and authority rules apply.');
    await W(5500);
  }
  await scrollTo('Comparables');
  cap('Comparables: peers from the token’s most specific CoinGecko category.');
  await W(6000);
  await scrollTo('Sources');
  cap('Sources: every request the agent made, with a link to the matching web page.');
  await W(4500);

  // Scene 5 — web page, long-tail token
  await page.goto('http://localhost:8791/');
  cap('Step 3 — the web page runs the same agent in the browser. Now a long-tail Solana token, by mint address.');
  await W(2500);
  await page.click('#q');
  await page.keyboard.type(SMALL, { delay: 25 });
  await W(600);
  await page.click('#go');
  cap(
    small.identity.coinId
      ? 'A small-cap Solana token: the mint resolves through CoinGecko’s contract endpoint, then the same calls run live.'
      : 'This token is not in CoinGecko’s coin index, so the agent works from its onchain pools instead.',
  );
  await page.waitForSelector('#memo h1', { timeout: 240_000 });
  // Word the rest of this scene from what the page actually rendered.
  const web = await page.evaluate(() => {
    const t = document.getElementById('memo').innerText;
    return { price: !/Price history unavailable/.test(t), pools: !/Pool data unavailable/.test(t), comps: !/Comparables unavailable/.test(t), flags: !!document.querySelector('#memo li.flag') };
  });
  await W(2500);
  await page.evaluate(() => document.getElementById('out').scrollIntoView({ behavior: 'smooth' }));
  await W(1200);
  cap(
    web.flags
      ? 'The flags raised for this token today, each linked to the data that triggered it.'
      : 'Verdict and market snapshot for this token today; every figure is a link to its API response.',
  );
  await W(6000);
  await scrollTo('Price history');
  cap(
    web.price
      ? 'Ninety days of daily closes: change, drawdown and volatility, computed and cited the same way.'
      : 'Price history could not be fetched in this run, and the memo says so rather than filling the gap.',
  );
  await W(5500);
  for (const h of ['Liquidity and pools', 'Token security flags']) {
    await scrollTo(h);
    await W(2800);
  }
  cap(
    web.pools
      ? 'Pools, holders and token authorities for the long tail — same rules, same citations.'
      : web.comps
        ? 'Onchain sections need an API key on this plan, so they show as unavailable. Then comparables from its category.'
        : 'Onchain sections need an API key on this plan, so they show as unavailable rather than guessed.',
  );
  await scrollTo('Comparables');
  await W(4500);

  // Scene 6 — tests
  await page.goto(`http://localhost:8792/term-test.html`);
  cap('Step 4 — tests, including one that fails if any number in a memo is not a link.');
  await page.evaluate(() => window.play(55, 180));
  await W(4000);

  // Scene 7 — end card
  await page.goto(`http://localhost:8792/end.html`);
  cap('Open source under MIT — CLI, web page and tests. Thanks for watching.');
  await W(6000);
  caps[caps.length - 1].end = Date.now() - t0;

  const video = page.video();
  await context.close();
  await browser.close();
  for (const s of [webSrv, workSrv, mockSrv]) s?.close();
  const webm = await video.path();

  const srt = caps.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end - 80)}\n${c.text}\n`).join('\n');
  const srtPath = path.join(WORK, 'captions.srt');
  await writeFile(srtPath, srt);
  await writeFile(path.join(OUT, 'demo.srt'), srt);

  const style = "FontName=Inter,FontSize=15,PrimaryColour=&H00FFFFFF,BackColour=&H96000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=18,MarginL=40,MarginR=40,Alignment=2";
  const sub = `subtitles=${srtPath.replace(/:/g, '\\:')}:force_style='${style}'`;
  const mp4 = path.join(OUT, 'demo.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', webm, '-vf', `fps=30,scale=1280:720,${sub}`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4]);

  // GIF: memo verdict + hover/raw JSON part
  const memoCap = caps.find((c) => c.text.startsWith('Step 2'));
  const gifStart = (memoCap.start / 1000).toFixed(2);
  const gif = path.join(OUT, 'demo.gif');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', gifStart, '-t', '14', '-i', mp4, '-vf', 'fps=8,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', gif]);

  const dur = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4]).toString().trim();
  console.log(`demo.mp4 ${(await stat(mp4)).size} bytes, ${Number(dur).toFixed(1)}s; demo.gif ${(await stat(gif)).size} bytes`);
  if (FIXTURES) console.log('NOTE: fixture dry run — do not publish this video.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
