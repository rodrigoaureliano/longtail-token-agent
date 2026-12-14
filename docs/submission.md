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

<!-- TODO before submitting: replace or confirm after the live test run; the points below come from building against the documented API. -->

- **What worked well:** having the aggregated market data (`/coins`, `/coins/markets`, categories) and the GeckoTerminal onchain data (pools, OHLCV, token info with holders and authorities) behind one key and one base URL made it possible to cover both listed and long-tail tokens with a single client. The `/coins/solana/contract/{mint}` lookup and `detail_platforms` make chain-specific resolution straightforward.
- **Token info is the most valuable endpoint for long-tail due diligence:** holder distribution plus mint/freeze authority in one call replaces several Solana RPC queries.
- **Suggestions:**
  - Document the exact value types of `mint_authority`, `freeze_authority` and `is_honeypot` (string "yes"/"no", boolean, address or null) so clients can interpret them without guessing.
  - Expose a category id (not only the display name) in `/coins/{id}` `categories`, so comparables don't need an extra `/coins/categories/list` call and name matching.
  - An `include=top_pools` style option on the token endpoint with `pool_created_at` would save a round trip for liquidity checks.
  - Clarify in the docs which onchain endpoints are available on the public (keyless) tier, the Demo plan and paid plans, and return a consistent error body when a plan does not cover an endpoint.
