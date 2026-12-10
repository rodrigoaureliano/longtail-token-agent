// Optional LLM "analyst summary" (CLI only, needs ANTHROPIC_API_KEY or an `ant auth login` profile).
// Guard-rail: the model never writes numbers. It may only reference facts by {{F<n>}} tokens,
// which we substitute with the cited Fact. Any digit left in the prose rejects the summary.

export function collectFacts(report) {
  const out = [];
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    if (node.kind === 'fact') {
      out.push({ key: path, fact: node });
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (['sources', 'steps', 'errors', 'source', 'narrative'].includes(k)) continue;
      walk(v, path ? `${path}.${k}` : k);
    }
  };
  walk(report, '');
  return out.map((x, i) => ({ id: `F${i + 1}`, ...x }));
}

/** Parse "text {{F3}} more" into parts. Returns null if the prose contains any digit. */
export function parseNarrative(text, catalog) {
  const byId = new Map(catalog.map((c) => [c.id, c.fact]));
  const parts = [];
  let last = 0;
  const re = /\{\{\s*(F\d+)\s*\}\}/g;
  let m;
  while ((m = re.exec(text))) {
    parts.push(text.slice(last, m.index));
    const f = byId.get(m[1]);
    if (!f) return null; // reference to a fact that does not exist
    parts.push(f);
    last = re.lastIndex;
  }
  parts.push(text.slice(last));
  const prose = parts.filter((p) => typeof p === 'string').join('');
  if (/\d/.test(prose)) return null; // a number that is not a cited fact
  return parts.filter((p) => p !== '');
}

export async function writeNarrative(report, { display, log = () => {} } = {}) {
  let Anthropic;
  try {
    ({ default: Anthropic } = await import('@anthropic-ai/sdk'));
  } catch {
    log('! @anthropic-ai/sdk is not installed; skipping the LLM summary (npm install @anthropic-ai/sdk)');
    return null;
  }
  const catalog = collectFacts(report);
  const factsList = catalog.map((c) => `${c.id}\t${c.key}\t${display(c.fact)}${c.fact.note ? `\t(${c.fact.note})` : ''}`).join('\n');
  const flags = report.flags.map((f) => `[${f.level}] ${f.text}`).join('\n') || '(none)';

  const client = new Anthropic();
  const response = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 2000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    system:
      'You are a crypto due-diligence analyst writing a short, neutral summary for an investment memo. ' +
      'You must not write any digit or number yourself. Whenever you refer to a value, insert its token exactly as {{F<n>}} from the fact table. ' +
      'Only use facts in the table; do not add outside knowledge, prices, dates or predictions. No advice to buy or sell.',
    messages: [
      {
        role: 'user',
        content: `Token: ${report.identity.name ? display(report.identity.name) : 'unknown'}\n\nRule-based flags:\n${flags}\n\nFact table (id, key, value, note):\n${factsList}\n\nWrite one paragraph of four to six sentences covering liquidity, holder concentration, security flags, price behaviour and how it compares to its category. Plain text, no markdown.`,
      },
    ],
  });
  if (response.stop_reason === 'refusal') {
    log('! The model declined to write a summary; memo is unchanged');
    return null;
  }
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  const parts = parseNarrative(text, catalog);
  if (!parts) {
    log('! LLM summary rejected: it contained an uncited number or an unknown fact id');
    return null;
  }
  return parts;
}
