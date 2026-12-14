// longtail-dd: Solana token due diligence from CoinGecko data, every number cited.

import { writeFile, mkdir } from 'node:fs/promises';
import { createClient } from './core/coingecko.js';
import { runDiligence } from './core/agent.js';
import { buildMemo, renderMarkdown, renderHtml } from './core/memo.js';
import { display } from './core/facts.js';

const HELP = `Usage: longtail-dd <ticker | coingecko-id | solana-mint> [options]

Options:
  --out <file>        Write the memo to a file (.md or .html, chosen by extension)
  --json <file>       Also write the full structured report (facts + sources) as JSON
  --days <n>          Price-history window in days (default 90)
  --narrative         Add an LLM summary (Claude); numbers are only allowed as cited fact tokens
  --quiet             Do not print the agent log to stderr
  -h, --help          Show this help

Environment:
  COINGECKO_API_KEY   CoinGecko API key (optional; public API is used without it)
  COINGECKO_PLAN      demo (default when a key is set) or pro
  COINGECKO_BASE_URL  Override the API base URL (mirrors, testing)
  ANTHROPIC_API_KEY   Only for --narrative (or sign in with \`ant auth login\`)

Examples:
  longtail-dd JUP
  longtail-dd DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --out memo.md
`;

export function parseArgs(argv) {
  const opts = { days: 90, narrative: false, quiet: false, out: null, json: null, input: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--json') opts.json = argv[++i];
    else if (a === '--days') opts.days = Number(argv[++i]);
    else if (a === '--narrative') opts.narrative = true;
    else if (a === '--quiet') opts.quiet = true;
    else if (a.startsWith('-')) throw new Error(`Unknown option ${a}`);
    else if (!opts.input) opts.input = a;
    else throw new Error(`Unexpected argument ${a}`);
  }
  if (!Number.isFinite(opts.days) || opts.days < 2 || opts.days > 365) throw new Error('--days must be between 2 and 365');
  return opts;
}

export async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message + '\n\n' + HELP);
    process.exit(2);
  }
  if (opts.help || !opts.input) {
    console.log(HELP);
    process.exit(opts.help ? 0 : 2);
  }
  const log = opts.quiet ? () => {} : (m) => console.error(`  › ${m}`);
  const client = createClient({ apiKey: process.env.COINGECKO_API_KEY || undefined, plan: process.env.COINGECKO_PLAN || undefined, baseUrl: process.env.COINGECKO_BASE_URL || undefined });
  log(`CoinGecko plan: ${client.plan} (${client.base})`);

  const report = await runDiligence(opts.input, { client, log, days: opts.days });
  if (opts.narrative) {
    const { writeNarrative } = await import('./narrative.js');
    try {
      report.narrative = await writeNarrative(report, { display, log });
    } catch (e) {
      log(`! LLM summary failed: ${e.message}`);
    }
  }
  const blocks = buildMemo(report);
  const md = renderMarkdown(blocks);
  if (opts.out) {
    const html = opts.out.endsWith('.html');
    const body = html ? standaloneHtml(renderHtml(blocks), report) : md;
    await writeFile(opts.out, body);
    log(`Memo written to ${opts.out}`);
  } else {
    process.stdout.write(md);
  }
  if (opts.json) {
    const dir = opts.json.includes('/') ? opts.json.slice(0, opts.json.lastIndexOf('/')) : null;
    if (dir) await mkdir(dir, { recursive: true });
    await writeFile(opts.json, JSON.stringify(report, null, 2));
    log(`Report JSON written to ${opts.json}`);
  }
}

function standaloneHtml(body, report) {
  const title = report.identity.name ? `DD memo: ${report.identity.name.value}` : 'DD memo';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title.replace(/</g, '&lt;')}</title>
<style>body{font:15px/1.55 system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;color:#1d2433}a.fact{font-variant-numeric:tabular-nums;font-weight:600}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #e3e6ee;padding:.35rem .5rem;text-align:left}li.flag.high{color:#a3121f}li.flag.medium{color:#8a5a00}.meta{color:#667}a.fact{position:relative}a.fact:hover{background:#fff3b0}a.fact:hover::after{content:attr(data-tip);position:absolute;left:0;top:1.7em;background:#11151f;color:#e8ecf5;font:12px/1.4 ui-monospace,monospace;font-weight:400;padding:5px 9px;border-radius:6px;white-space:nowrap;z-index:20;box-shadow:0 4px 14px rgba(0,0,0,.25)}</style></head><body>${body}</body></html>`;
}

