// Builds the memo as a list of blocks, then renders it to Markdown or HTML.
// A block "part" is either plain prose (a string) or a Fact; Facts always render as links.
// Plain prose never carries data values — that is what makes "every number is cited" testable.

import { display } from './facts.js';

export const RULES_URL = 'https://github.com/rodrigoaureliano/longtail-token-agent#risk-rules';

const rule = (text) => ({ kind: 'rule', text });
const link = (text, url) => ({ kind: 'link', text, url });
const val = (f) => f || null;

function line(...parts) {
  return parts.filter((p) => p !== null && p !== undefined && p !== false);
}

function verdict(flags) {
  const high = flags.filter((f) => f.level === 'high').length;
  const med = flags.filter((f) => f.level === 'medium').length;
  if (high) return 'HIGH RISK — at least one critical red flag in the checked data.';
  if (med) return 'ELEVATED RISK — no critical flag, but several points need review.';
  return 'NO MAJOR RED FLAGS in the checked data (this is not an endorsement).';
}

export function buildMemo(r) {
  const B = [];
  const id = r.identity;
  const title = id.name ? [id.name, ' (', id.symbol, ')'] : ['Token ', id.address];
  B.push({ type: 'h1', parts: ['Due diligence memo: ', ...title] });
  B.push({
    type: 'p',
    parts: line(
      'Solana mint ',
      id.address,
      id.coinId ? ' · CoinGecko id ' : ' · not listed in the CoinGecko coin index',
      id.coinId ? link(id.coinId, `https://www.coingecko.com/en/coins/${id.coinId}`) : null,
      ' · generated ',
      { kind: 'stamp', text: r.generatedAt.slice(0, 16).replace('T', ' ') + ' UTC' },
      ' · data plan: ',
      { kind: 'stamp', text: r.plan },
    ),
  });

  // Verdict + flags
  B.push({ type: 'h2', parts: ['Verdict'] });
  B.push({ type: 'p', parts: [{ kind: 'strong', text: verdict(r.flags) }] });
  const unchecked = uncheckedSections(r);
  if (unchecked.length) {
    B.push({ type: 'p', parts: [{ kind: 'em', text: `Not checked (data unavailable): ${unchecked.join(', ')}. The verdict covers only the data that was retrieved.` }] });
  }
  if (r.flags.length) {
    B.push({
      type: 'ul',
      items: r.flags.map((f) => line(`[${f.level.toUpperCase()}] `, f.text, ': ', f.fact, f.rule ? ' ' : null, f.rule ? link(`(rule ${f.rule})`, RULES_URL) : null)),
    });
  }
  if (r.narrative) {
    B.push({ type: 'h2', parts: ['Analyst summary (LLM, number-checked)'] });
    B.push({ type: 'p', parts: r.narrative });
  }

  // Market
  const m = r.market || {};
  B.push({ type: 'h2', parts: ['Market snapshot'] });
  const mrows = [
    ['Price (USD)', m.price],
    ['24h change', m.change24h],
    ['Market cap', m.marketCap],
    ['Fully diluted valuation', m.fdv],
    ['24h volume (all venues)', m.volume24h],
    ['Market-cap rank', m.rank],
    ['Circulating supply', m.circulating],
    ['Total supply', m.totalSupply],
    ['All-time high', m.ath],
    ['All-time high date', m.athDate],
    ['Distance from all-time high', m.athChange],
  ].filter(([, f]) => f);
  if (mrows.length) B.push({ type: 'table', head: ['Metric', 'Value'], rows: mrows.map(([k, f]) => [[k], [f]]) });
  else B.push({ type: 'p', parts: ['No market data was returned.'] });

  // Price history
  B.push({ type: 'h2', parts: ['Price history'] });
  const p = r.price;
  if (p) {
    B.push({ type: 'p', parts: line('Daily closes from ', p.from, ' to ', p.to, ' (', p.points, ' points).') });
    const prow = [
      ['Change, 7d', p.change7d],
      ['Change, 30d', p.change30d],
      ['Change, 90d', p.change90d],
      ['Window low (daily close)', p.low],
      ['Window high (daily close)', p.high],
      ['Max drawdown in window', p.maxDrawdown],
      ['Annualised volatility', p.volatility],
    ].filter(([, f]) => f);
    B.push({ type: 'table', head: ['Metric', 'Value'], rows: prow.map(([k, f]) => [[k], [f]]) });
  } else B.push({ type: 'p', parts: [unavailable(r, 'priceHistory', 'Price history')] });

  // Liquidity
  B.push({ type: 'h2', parts: ['Liquidity and pools'] });
  const lq = r.liquidity;
  if (lq) {
    B.push({
      type: 'ul',
      items: [
        line('Total pool reserves: ', lq.totalReserve, ' across ', lq.poolCount, ' pools'),
        lq.tokenReserve ? line('Token-level reserve reported by GeckoTerminal: ', lq.tokenReserve) : null,
        line('Pool 24h volume: ', lq.totalVolume24h),
        lq.liquidityToMcap ? line('Reserves as share of valuation: ', lq.liquidityToMcap) : null,
        lq.topPoolShare ? line('Share of reserves in the deepest pool: ', lq.topPoolShare) : null,
        lq.oldestPoolAgeDays ? line('Age of the oldest pool: ', lq.oldestPoolAgeDays) : null,
      ].filter(Boolean),
    });
    B.push({
      type: 'table',
      head: ['Pool', 'DEX', 'Reserve', '24h volume', 'Created'],
      rows: lq.topPools.map((tp) => [[tp.name, ' ', link('↗', tp.webUrl)], [val(tp.dex) || '—'], [tp.reserve], [tp.volume24h], [val(tp.createdAt) || '—']]),
    });
  } else B.push({ type: 'p', parts: [unavailable(r, 'pools', 'Pool data')] });

  // Holders
  B.push({ type: 'h2', parts: ['Holder concentration'] });
  const h = r.holders;
  if (h && (h.count || h.top10)) {
    B.push({
      type: 'ul',
      items: [
        h.count ? line('Holder count: ', h.count, h.updated ? ' (as of ' : null, h.updated, h.updated ? ')' : null) : null,
        h.top10 ? line('Supply held by the top 10 wallets: ', h.top10) : null,
        h.r11to30 ? line('Held by wallets ranked 11 to 30: ', h.r11to30) : null,
        h.r31to50 ? line('Held by wallets ranked 31 to 50: ', h.r31to50) : null,
        h.rest ? line('Held by everyone else: ', h.rest) : null,
      ].filter(Boolean),
    });
  } else B.push({ type: 'p', parts: [unavailable(r, 'info', 'Holder distribution')] });
  if (h?.top?.length) {
    B.push({ type: 'table', head: ['Wallet', 'Label', 'Share'], rows: h.top.map((t) => [[t.address], [val(t.label) || '—'], [t.pct]]) });
  }

  // Security
  B.push({ type: 'h2', parts: ['Token security flags'] });
  const s = r.security;
  if (s) {
    B.push({
      type: 'ul',
      items: [
        s.mintAuthority ? line('Mint authority: ', s.mintAuthority) : null,
        s.freezeAuthority ? line('Freeze authority: ', s.freezeAuthority) : null,
        s.honeypot ? line('Honeypot check: ', s.honeypot) : null,
        s.gtScore ? line('GeckoTerminal trust score: ', s.gtScore) : null,
        s.website ? line('Website listed: ', s.website) : null,
        s.twitter ? line('X/Twitter handle listed: ', s.twitter) : null,
      ].filter(Boolean),
    });
  } else B.push({ type: 'p', parts: [unavailable(r, 'info', 'Security info')] });

  // Comparables
  B.push({ type: 'h2', parts: ['Comparables'] });
  const c = r.comparables;
  if (c) {
    B.push({
      type: 'p',
      parts: line(
        'Category: ',
        c.category,
        ' ',
        link('↗', c.categoryUrl),
        '. ',
        c.targetRank ? 'This token ranks ' : 'This token is outside the top of this category by market cap',
        c.targetRank ? c.targetRank : null,
        c.targetRank ? ' by market cap in the category.' : '.',
        c.medianPeerMcap ? ' Median peer market cap: ' : null,
        c.medianPeerMcap,
        c.medianPeerMcap && m.marketCap ? ' versus this token at ' : null,
        c.medianPeerMcap && m.marketCap ? m.marketCap : null,
        c.medianPeerMcap ? '.' : null,
      ),
    });
    const rowOf = (x, tag = '') => [[x.name, tag], [x.symbol], [val(x.price) || '—'], [val(x.marketCap) || '—'], [val(x.volume24h) || '—'], [val(x.change30d) || '—']];
    const rows = c.rows.map((x) => rowOf(x));
    if (c.target) rows.unshift(rowOf(c.target, ' ◀ this token'));
    B.push({ type: 'table', head: ['Name', 'Symbol', 'Price', 'Market cap', '24h volume', '30d change'], rows });
  } else B.push({ type: 'p', parts: [unavailable(r, 'comparables', 'Comparables')] });

  // Sources
  B.push({ type: 'h2', parts: ['Sources'] });
  B.push({
    type: 'p',
    parts: [
      'Every figure above links to the CoinGecko API request it came from; hover a figure to see the JSON path. API links need a CoinGecko key header (or the x_cg_demo_api_key query parameter). Computed figures name their formula in the link title.',
    ],
  });
  B.push({
    type: 'ol',
    items: r.sources.map((src) => line({ kind: 'stamp', text: src.id }, ' ', link(src.label, src.url), src.webUrl ? ' · ' : null, src.webUrl ? link('web page', src.webUrl) : null, ' · fetched ', { kind: 'stamp', text: src.fetchedAt })),
  });
  B.push({ type: 'p', parts: [{ kind: 'em', text: 'Automated research from public market data. Not financial advice.' }] });
  return B;
}

function unavailable(r, key, what) {
  const e = r.errors?.[key];
  if (!e) return `${what} unavailable.`;
  if (e.keyRequired || e.status === 401 || e.status === 403) {
    return `${what} unavailable: this CoinGecko endpoint requires an API key on the current plan (set COINGECKO_API_KEY; a free demo key works).`;
  }
  if (e.status === 429) return `${what} unavailable: CoinGecko rate limit reached; run again in a minute or use an API key.`;
  if (!e.status) return `${what} unavailable: ${e.message.replace(/\d/g, '')}.`;
  return `${what} unavailable: the API returned an error for this request (see the agent log).`;
}

/** Sections whose checks could not run, so the verdict does not overstate what was checked. */
function uncheckedSections(r) {
  const out = [];
  if (!r.liquidity) out.push('liquidity');
  if (!r.holders) out.push('holder concentration');
  if (!r.security) out.push('token security');
  if (!r.price) out.push('price history');
  return out;
}

// ---------------------------------------------------------------- renderers

const mdEsc = (s) => String(s).replace(/([|\[\]*_`])/g, '\\$1');

function factTitle(f) {
  return `${f.source.id || ''} ${f.path}${f.note ? ` — ${f.note}` : ''}`.trim().replace(/"/g, "'");
}

function partMd(p) {
  if (typeof p === 'string') return mdEsc(p);
  switch (p.kind) {
    case 'fact':
      return `[${mdEsc(display(p))}](${p.source.url} "${factTitle(p)}")`;
    case 'link':
      return `[${mdEsc(p.text)}](${p.url})`;
    case 'strong':
      return `**${mdEsc(p.text)}**`;
    case 'em':
      return `_${mdEsc(p.text)}_`;
    case 'stamp':
      return mdEsc(p.text);
    case 'rule':
      return mdEsc(p.text);
    default:
      return '';
  }
}
const partsMd = (ps) => ps.map(partMd).join('');

export function renderMarkdown(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.type === 'h1') out.push(`# ${partsMd(b.parts)}`);
    else if (b.type === 'h2') out.push(`## ${partsMd(b.parts)}`);
    else if (b.type === 'p') out.push(partsMd(b.parts));
    else if (b.type === 'ul') out.push(b.items.map((it) => `- ${partsMd(it)}`).join('\n'));
    else if (b.type === 'ol') out.push(b.items.map((it, i) => `${i + 1}. ${partsMd(it)}`).join('\n'));
    else if (b.type === 'table') {
      out.push(
        [`| ${b.head.join(' | ')} |`, `|${b.head.map(() => '---').join('|')}|`, ...b.rows.map((row) => `| ${row.map((cell) => partsMd(cell.map((x) => x ?? '—'))).join(' | ')} |`)].join('\n'),
      );
    }
    out.push('');
  }
  return out.join('\n');
}

const h = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function partHtml(p) {
  if (typeof p === 'string') return h(p);
  switch (p.kind) {
    case 'fact':
      return `<a class="fact" href="${h(p.source.url)}" data-tip="${h(factTitle(p))}" aria-label="${h(display(p))}: ${h(factTitle(p))}" target="_blank" rel="noopener">${h(display(p))}</a>`;
    case 'link':
      return `<a href="${h(p.url)}" target="_blank" rel="noopener">${h(p.text)}</a>`;
    case 'strong':
      return `<strong>${h(p.text)}</strong>`;
    case 'em':
      return `<em>${h(p.text)}</em>`;
    case 'stamp':
    case 'rule':
      return `<span class="meta">${h(p.text)}</span>`;
    default:
      return '';
  }
}
const partsHtml = (ps) => ps.map((x) => partHtml(x ?? '—')).join('');

export function renderHtml(blocks) {
  return blocks
    .map((b) => {
      if (b.type === 'h1') return `<h1>${partsHtml(b.parts)}</h1>`;
      if (b.type === 'h2') return `<h2>${partsHtml(b.parts)}</h2>`;
      if (b.type === 'p') return `<p>${partsHtml(b.parts)}</p>`;
      if (b.type === 'ul') return `<ul>${b.items.map((it) => `<li class="${flagClass(it)}">${partsHtml(it)}</li>`).join('')}</ul>`;
      if (b.type === 'ol') return `<ol class="sources">${b.items.map((it) => `<li>${partsHtml(it)}</li>`).join('')}</ol>`;
      if (b.type === 'table')
        return `<div class="tw"><table><thead><tr>${b.head.map((x) => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${b.rows
          .map((row) => `<tr>${row.map((cell) => `<td>${partsHtml(cell)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`;
      return '';
    })
    .join('\n');
}

function flagClass(parts) {
  const first = typeof parts[0] === 'string' ? parts[0] : '';
  const m = first.match(/^\[(HIGH|MEDIUM|INFO)\]/);
  return m ? `flag ${m[1].toLowerCase()}` : '';
}

export { rule };
