// A Fact is a single value pulled from (or computed from) one CoinGecko response.
// Every number in the memo is rendered from a Fact, so every number carries a link.

export function fact(value, source, path, { fmt = 'number', note = null } = {}) {
  if (!source || !source.url) throw new Error(`fact for ${path} has no source`);
  return { kind: 'fact', value, fmt, source, path, note };
}

/** Read a dotted/bracket path from an object, e.g. "market_data.current_price.usd". */
export function pick(obj, path) {
  let cur = obj;
  for (const key of path.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[key];
  }
  return cur;
}

/** Build a fact straight from a JSON path, or null if the value is missing. */
export function factAt(obj, source, path, opts) {
  const v = pick(obj, path);
  if (v === undefined || v === null || v === '') return null;
  const num = typeof v === 'string' && opts?.fmt !== 'text' && opts?.fmt !== 'date' && opts?.fmt !== 'address' && /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(v) ? Number(v) : v;
  return fact(num, source, path, opts);
}

const compact = (n, digits = 2) => {
  const abs = Math.abs(n);
  const units = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];
  for (const [d, u] of units) if (abs >= d) return `${(n / d).toFixed(digits)}${u}`;
  return n.toFixed(digits);
};

function price(n) {
  if (n === 0) return '$0';
  const abs = Math.abs(n);
  if (abs >= 1) return `$${n.toLocaleString('en-US', { maximumFractionDigits: 4 })}`;
  // keep 4 significant digits for micro-cap prices
  return `$${n.toPrecision(4).replace(/\.?0+e/, 'e')}`;
}

export function formatValue(value, fmt) {
  if (value === null || value === undefined) return 'n/a';
  switch (fmt) {
    case 'usd':
      return `$${compact(Number(value))}`;
    case 'price':
      return price(Number(value));
    case 'pct':
      return `${Number(value) >= 0 ? '+' : ''}${Number(value).toFixed(2)}%`;
    case 'share':
      return `${Number(value).toFixed(2)}%`;
    case 'int':
      return Math.round(Number(value)).toLocaleString('en-US');
    case 'tokens':
      return compact(Number(value));
    case 'days':
      return `${Math.round(Number(value))}d`;
    case 'date':
      return String(value).slice(0, 10);
    case 'bool':
      return value ? 'yes' : 'no';
    case 'address':
      return String(value).length > 12 ? `${String(value).slice(0, 4)}…${String(value).slice(-4)}` : String(value);
    case 'text':
      return String(value);
    case 'ratio':
      return Number(value).toFixed(2);
    default:
      return typeof value === 'number' ? value.toLocaleString('en-US', { maximumFractionDigits: 4 }) : String(value);
  }
}

export const display = (f) => formatValue(f.value, f.fmt);
