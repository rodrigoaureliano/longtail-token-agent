# Long Tail hackathon — submission answers (AI Agents track)

## Project name

Long Tail Token DD

## One-line pitch

An AI due-diligence agent for Solana tokens that turns a ticker or mint address into a short risk memo in which every single number links to the CoinGecko API response it came from — nothing typed by hand, nothing invented by a model.

## How the CoinGecko API is used

The CoinGecko API is the agent's only data source; each memo is built from about eight to ten calls:

- **Resolution** — `/search` finds candidates for a ticker, and `/coins/{id}` is checked for a Solana deployment (`detail_platforms.solana`), so `JUP` resolves to Jupiter on Solana rather than a namesake on another chain. Mint addresses go through `/coins/solana/contract/{mint}`; tokens missing from the coin index fall back to `/onchain/search/pools?network=solana`.
- **Market snapshot** — `/coins/{id}` (price, market cap, FDV, volume, supply, all-time high), or `/onchain/networks/solana/tokens/{mint}` for unlisted tokens.
- **Price history** — `/coins/{id}/market_chart` (90 days), or `/onchain/networks/solana/pools/{pool}/ohlcv/day` of the deepest pool for long-tail tokens. The agent computes 7/30/90-day returns, max drawdown and annualised volatility.
- **Liquidity** — `/onchain/networks/solana/tokens/{mint}/pools`: total reserves, 24h pool volume, share of the deepest pool, age of the oldest pool, reserves relative to market cap.
- **Holders and security** — `/onchain/networks/solana/tokens/{mint}/info`: holder count and top-10 / 11–30 / 31–50 distribution, mint and freeze authority, honeypot flag, GeckoTerminal score; `/top_holders` on Pro plans.
- **Comparables** — `/coins/categories/list` picks the token's most specific category, and `/coins/markets?category=…` gives peers' price, market cap, volume and 30-day change.

Every response is registered as a numbered source with its canonical URL (never the API key) and fetch time. Every value in the memo is a "fact" carrying that URL and its JSON path, so readers can click any figure and see the raw data. Deterministic red-flag rules (mint authority not revoked, top-10 concentration, thin liquidity, young pools, deep drawdown, low trust score) cite the fact that triggered them. An optional Claude summary may refer to values only through fact tokens that the agent substitutes; any other digit in the text gets the summary discarded.

## How Solana is used

The agent is built for Solana tokens and especially the long tail of SPL tokens that trade on Raydium, Orca, Meteora and pump.fun pools before (or without ever) being listed in a coin index. It accepts Solana mint addresses directly, resolves tickers to their Solana deployment, reads Solana pool liquidity and daily candles through CoinGecko's onchain endpoints, and checks Solana-specific token risks: whether the SPL mint authority is still active (supply can be inflated) and whether a freeze authority is set (holder accounts can be frozen), alongside holder concentration. Every pool and token in the memo links to its GeckoTerminal Solana page.

## Feedback on the CoinGecko API

Based on live runs against the keyless public API (`api.coingecko.com/api/v3`) on 14 December 2026, with JUP, BONK, WIF and the small-cap Solana meme token FWOG (looked up by mint address).

- **What worked well:** `/search`, `/coins/{id}`, `/coins/solana/contract/{mint}`, `/coins/{id}/market_chart`, `/coins/categories/list` and `/coins/markets?category=…` all answered without a key, and the field names matched the docs exactly: no renames were needed in the agent. `detail_platforms.solana.contract_address` made it simple to pick the Solana deployment of a ticker (JUP resolved to `jupiter-exchange-solana`, not a namesake), and the contract lookup resolved FWOG straight from its pump.fun mint. `price_change_percentage=30d` on `/coins/markets` saved separate history calls for every peer.
- **Clear errors for plan limits:** every `/onchain/*` endpoint (token, pools, info, pool search) returns HTTP 401 without a key, with a JSON body (`status.error_code` 401, "Requests without API key are not allowed for this endpoint"). Because the status is reliable, the agent can label those memo sections "requires an API key" instead of failing, and skip the remaining onchain calls after the first 401.
- **Rate limiting was the main friction:** the keyless tier returned HTTP 429 within a handful of back-to-back calls (one memo needs five to ten). The 429 response body is plain text ("Throttled") rather than the JSON error object the 401 uses, and `Retry-After` was not always present, so clients have to guess the wait. We added exponential backoff that honours `Retry-After` when it is sent. In the browser, throttled calls surfaced only as "Failed to fetch" (apparently the 429 response carries no CORS headers), so the page could not even see the status; the client now retries network errors with the same backoff.
- **Suggestions:**
  - Return the same JSON error object for 429 as for 401, always with `Retry-After` and CORS headers, and document the keyless tier's per-minute budget.
  - State in the endpoint reference which endpoints work without a key, on the Demo plan and on paid plans (we only learned that all onchain endpoints need a key by calling them).
  - Expose category ids (not only display names) in `/coins/{id}` `categories`, so comparables do not need an extra `/coins/categories/list` call and name matching.
  - Document the value types of `mint_authority`, `freeze_authority` and `is_honeypot` in onchain token info (string, boolean, address or null). We could not check them live without a key, so the agent accepts all of these forms.
