# longtail-token-agent

**Solana token due diligence where every number is traceable.** Give it a ticker or a mint address; the agent pulls price history, liquidity and pools, holder concentration, token security flags and category comparables from the [CoinGecko API](https://www.coingecko.com/en/api) (including its GeckoTerminal onchain endpoints) and writes a short memo. **Every figure in the memo is a link to the exact API request it came from**, with the JSON path in the link title. Nothing is typed in by hand or made up by a model.

Built for the [Long Tail hackathon — AI Agents track](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data) (Superteam × CoinGecko).

- **CLI**: `longtail-dd JUP` prints a Markdown memo; `--out memo.html` writes a standalone page.
- **Web page**: static site (works on any static host); on Vercel it adds a small proxy so visitors don't need their own key.
- **Optional LLM summary** (`--narrative`): Claude writes a paragraph but may only refer to numbers through fact tokens that the agent substitutes with cited values. A summary containing any uncited digit is discarded.

## How it works

```
input ──► resolve ──► onchain token / pools / info ──► price history ──► category comps ──► facts ──► rules ──► memo
          (search,     (GeckoTerminal via CoinGecko)    (market_chart or   (categories list +
           contract)                                     pool OHLCV)        coins/markets)
```

1. **Resolve** the input. A mint address goes to `/coins/solana/contract/{mint}`; a ticker goes to `/search`, and each candidate's `/coins/{id}` is checked for a Solana deployment (so `JUP` resolves to Jupiter on Solana, not a namesake on another chain). Tokens not in the CoinGecko coin index fall back to `/onchain/search/pools?network=solana`, which is what makes it useful for the long tail.
2. **Gather** data. Each request is registered as a source (`S1`, `S2`, …) with its canonical URL (never the API key) and fetch time.

   | Topic | Endpoint(s) |
   |---|---|
   | Market snapshot | `/coins/{id}` (or `/onchain/networks/solana/tokens/{mint}` for unlisted tokens) |
   | Price history | `/coins/{id}/market_chart?days=90` (or `/onchain/networks/solana/pools/{pool}/ohlcv/day`) |
   | Liquidity & pools | `/onchain/networks/solana/tokens/{mint}/pools` |
   | Holders & security | `/onchain/networks/solana/tokens/{mint}/info` (holder count + distribution, mint/freeze authority, honeypot, GT score); `/top_holders` on Pro plans |
   | Comparables | `/coins/categories/list` + `/coins/markets?category=…` |

3. **Facts.** Every value becomes a `Fact { value, source, path, note }`. Derived figures (returns, drawdown, volatility, liquidity sums and ratios, median peer market cap) are computed in `src/core/metrics.js` and name their formula in `note`.
4. **Rules.** Deterministic red-flag rules (below) reference the fact that triggered them.
5. **Memo.** Rendered to Markdown or HTML from blocks in which data can only appear as a Fact, so it always renders as a link. A test strips every link from the memo and fails if any digit is left outside a short list of labels such as "24h" or "top 10".

## Quick start

Requires Node.js 18 or later. No runtime dependencies.

```bash
git clone https://github.com/rodrigoaureliano/longtail-token-agent
cd longtail-token-agent
export COINGECKO_API_KEY=CG-your-key      # optional; demo keys are free at coingecko.com/en/api
node bin/longtail-dd.js JUP
```

More examples:

```bash
node bin/longtail-dd.js DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --out bonk.html
node bin/longtail-dd.js wif --days 30 --json out/wif.json
COINGECKO_PLAN=pro node bin/longtail-dd.js JTO     # Pro key: pro-api host + top holders list
```

| Option | Meaning |
|---|---|
| `--out <file>` | Write the memo to `.md` or `.html` instead of stdout |
| `--json <file>` | Also write the full structured report (all facts and sources) |
| `--days <n>` | Price-history window, 2–365 (default 90) |
| `--narrative` | Add the guarded Claude summary (see below) |
| `--quiet` | Hide the agent log (printed to stderr) |

| Environment variable | Meaning |
|---|---|
| `COINGECKO_API_KEY` | CoinGecko key. Without it the keyless public API is used: market, price-history and category endpoints work, but every `/onchain/*` endpoint answers HTTP 401, so the liquidity, holder and security sections show as unavailable (key required) and unlisted tokens cannot be resolved by ticker. A free demo key unlocks them. |
| `COINGECKO_PLAN` | `demo` (default when a key is set; host `api.coingecko.com`, header `x-cg-demo-api-key`) or `pro` (host `pro-api.coingecko.com`, header `x-cg-pro-api-key`). |
| `COINGECKO_BASE_URL` | Override the API base URL (mirrors, local testing). |
| `ANTHROPIC_API_KEY` | Only for `--narrative`. Or sign in once with `ant auth login`. |

Install globally to get the `longtail-dd` command: `npm install -g .`

### Optional LLM summary

```bash
npm install @anthropic-ai/sdk
ant auth login            # or: export ANTHROPIC_API_KEY=...
node bin/longtail-dd.js JUP --narrative
```

The agent sends Claude (`claude-opus-5-5`) the rule flags and a table of facts (`F1 … Fn` with their display values) and asks for one paragraph that references values only as `{{F12}}` tokens. `src/narrative.js` replaces each token with the cited fact and rejects the paragraph if it contains any other digit or an unknown fact id. Server-side refusal fallback is enabled (`fallbacks: "default"`).

## Web page

```bash
npm run build:web          # assembles public/ (web/ + src/core/)
npx serve public           # or any static file server
```

The page runs the same agent core in the browser. Visitors can paste their own CoinGecko key (kept in `localStorage`, sent only to CoinGecko as a query parameter, never written into memo links), or rely on the server proxy when deployed on Vercel.

### Deploy to Vercel

1. Import the GitHub repository in Vercel (framework preset: **Other**). `vercel.json` already sets `npm run build:web` and the `public` output directory.
2. Optionally set `COINGECKO_API_KEY` (and `COINGECKO_PLAN=pro` for a Pro key) in the project's environment variables. `api/cg.js` then proxies an allow-listed set of read-only CoinGecko paths with the key server-side, and the page uses it automatically (`api/health` tells the page the proxy exists).

Any static host (GitHub Pages, Netlify, S3) also works with `public/`; there, visitors use their own key or the public API.

## Risk rules

The thresholds are deliberately simple and live in `RULES` in `src/core/agent.js`.

| Level | Rule | Data |
|---|---|---|
| HIGH | Mint authority not revoked | `info.mint_authority` |
| HIGH | Freeze authority set | `info.freeze_authority` |
| HIGH | Flagged as honeypot (`yes`/`true` only; `unknown` is not flagged) | `info.is_honeypot` |
| HIGH | Top-10 holders own more than 50% of supply | `info.holders.distribution_percentage.top_10` |
| MEDIUM | Top-10 holders own more than 30% | same |
| HIGH | Total pool reserves below $100,000 | sum of `pools[*].reserve_in_usd` |
| MEDIUM | Total pool reserves below $1,000,000 | same |
| MEDIUM | Pool reserves below 2% of market cap (or FDV) | reserves ÷ `market_cap` |
| MEDIUM | Oldest pool younger than 30 days | `pools[*].pool_created_at` |
| MEDIUM | GeckoTerminal score below 50 | `info.gt_score` |
| MEDIUM | Max drawdown in the window worse than −70% | daily closes |
| INFO | Annualised volatility above 150% | daily closes |
| INFO | More than 90% of reserves in a single pool | pools |
| INFO | Not in the CoinGecko coin index (onchain data only) | resolve step |

Verdict: any HIGH flag means **HIGH RISK**, otherwise any MEDIUM flag means **ELEVATED RISK**, otherwise **NO MAJOR RED FLAGS in the checked data**. The tool describes data; it does not give investment advice.

## Demo video

`docs/demo-script.md` is the shot list. `scripts/demo/record.mjs` records it from real runs: it runs the CLI and the web page against the live API, captures the screen with headless Chromium (Playwright) and burns English captions into an MP4 with ffmpeg.

```bash
DEMO_SMALL=<long-tail Solana mint> node scripts/demo/record.mjs   # writes docs/demo.mp4, docs/demo.gif, docs/demo.srt
```

`DEMO_FIXTURES=1` does a dry run against the test fixtures to check the pipeline; that output is not real data and should not be published.

## Tests

```bash
npm test
```

The suite runs offline against synthetic fixtures shaped like CoinGecko responses (`test/fixtures/data.js`). It covers plan and host selection, the API key never appearing in citations, retry on HTTP 429, metric math, ticker resolution that prefers the Solana deployment, the onchain-only fallback for unlisted tokens, the red-flag rules, "every fact cites a request that was actually made", "no digit in the memo outside a link", and the narrative guard.

## Project layout

```
bin/longtail-dd.js     CLI entry
src/cli.js             argument parsing, output files
src/core/coingecko.js  REST client + source registry (runs in Node and browsers)
src/core/resolve.js    ticker / id / mint → token identity
src/core/agent.js      orchestration, facts, risk rules
src/core/metrics.js    pure calculations
src/core/memo.js       memo blocks → Markdown / HTML
src/narrative.js       optional guarded Claude summary (Node only)
web/                   static page (index.html, app.js, style.css)
api/                   Vercel functions: CoinGecko proxy + health check
docs/demo-script.md    3-minute demo video script
docs/submission.md     hackathon form answers
scripts/demo/          demo video recorder (Playwright + ffmpeg)
```

## Limitations

- Without an API key, the onchain (GeckoTerminal) endpoints are not available: the memo still renders, marks those sections as unavailable and says the verdict only covers the data retrieved. The keyless API also throttles bursts (HTTP 429); the client backs off exponentially and honours `Retry-After`.
- Holder distribution and security fields come from GeckoTerminal's token info and can lag the chain (`holders.last_updated` is shown). Individual top-holder wallets need a Pro plan.
- Liquidity sums the first page of pools returned for the token (the deepest ones); very fragmented tokens may have more.
- Category comparables need the token to be in the CoinGecko coin index.
- API links in the memo point at the canonical request URL; opening them needs a CoinGecko key (header or `x_cg_demo_api_key` query parameter). Each source also links to the matching CoinGecko or GeckoTerminal web page.

## License

[MIT](LICENSE)
