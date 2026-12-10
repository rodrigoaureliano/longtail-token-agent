# Demo video script (3:00)

Goal: show in three minutes that the agent turns a ticker or mint address into a due-diligence memo where **every number links to the CoinGecko data behind it**, and that it works on long-tail tokens.

Before recording:
- Set `COINGECKO_API_KEY` in the terminal and paste the same key into the web page's key box (or use the Vercel deployment with the proxy).
- Pick two tokens the day before and do a dry run: one established token (for example `JUP`) and one small, recent Solana token from GeckoTerminal's "new pools" list (copy its mint address).
- Terminal font at 18pt or larger; browser zoom at 125%.
- Do not quote any figures in the voice-over that are not on screen; read them from the memo while recording.

| Time | On screen | Voice-over |
|---|---|---|
| 0:00–0:15 | Title card: "Long Tail Token DD — every number has a source" | "Due diligence on Solana tokens usually means ten browser tabs and numbers copied by hand. This agent does it in one command, and every figure it writes links back to the CoinGecko data it came from." |
| 0:15–0:35 | Terminal: `node bin/longtail-dd.js JUP --out jup.html`. The agent log scrolls on stderr. | "I give it a ticker. It searches CoinGecko, checks each candidate for a Solana deployment so it doesn't pick a namesake on another chain, then calls the onchain endpoints for pools, holders and security, the price history, and the category market data." |
| 0:35–1:05 | Open `jup.html`. Scroll the Verdict, Market snapshot and Price history sections. | "The memo starts with a verdict from transparent rules. Each flag shows the value that triggered it and links to the rule. Below are the market snapshot and ninety-day price behaviour: returns, drawdown, volatility." |
| 1:05–1:30 | Hover a figure to show the tooltip (source id + JSON path), click it to open the API URL; then click a source's "web page" link. | "Here's the point: hover any number and you see the request and the JSON path; click it and you get the raw API response. Computed numbers, like drawdown, name the formula. Nothing in this memo is typed by hand or invented by a model." |
| 1:30–1:55 | Scroll Liquidity and pools, Holder concentration, Security, Comparables. | "Liquidity is summed across pools with the deepest pool's share and the oldest pool's age. Holder concentration and mint and freeze authority come from GeckoTerminal token info. Comparables come from the token's most specific CoinGecko category." |
| 1:55–2:30 | Web page: paste the long-tail mint address, click "Run due diligence". Agent log fills, memo appears with HIGH or ELEVATED flags (whatever the real data shows). | "Now the long tail. This token isn't in CoinGecko's coin index, so the agent falls back to onchain data: price history from its pool's daily candles, liquidity, holders, authorities. These are the flags it raised today, each one linked." |
| 2:30–2:45 | Terminal: `node bin/longtail-dd.js JUP --narrative`; show the "Analyst summary" section. | "Optionally Claude writes a short summary. The model never writes a number itself: it can only insert fact tokens that the agent replaces with cited values, and any stray digit gets the summary thrown out." |
| 2:45–3:00 | README on GitHub: How it works, Risk rules; then `npm test` passing. | "It's open source under MIT, with a CLI, a static web page that deploys to Vercel, and tests, including one that fails if any number in the memo isn't a link. Thanks for watching." |

Fallback if a live call fails while recording: re-run (the client retries rate limits), or switch to the other token; never show figures that did not come from the run on screen.
