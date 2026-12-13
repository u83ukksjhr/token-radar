// The launch radar's value model. Pure functions, no I/O.
//
// IMPLIED VALUE
//   implied = tvl_usd
//           x baseMultiple(tvl_usd)
//           x growthMultiple(change_7d)
//           x ageMultiple(listed_at age)
//           x categoryMultiple(category)
//
// baseMultiple is a log curve between 1.60x at $5M TVL and 0.22x at $10B TVL. Small protocols
// have more room to re-rate; large ones already carry most of their value in the record.
// growthMultiple = 1 + clamp(change_7d, -50, +150) / 300, so a -50% week is 0.83x and a +150%
// week is 1.50x. ageMultiple is 0.60x at 30 days with no token, rising linearly to 1.50x at four
// years: an old protocol still without a token has survived and is closer to a launch. A missing
// listed_at uses 365 days. categoryMultiple is a table of launch-relevant categories, never a list
// of protocol names.
//
// The board ranks launch candidates: records with no gecko_id and no symbol, screened with the same
// product rule the watchlist uses (not an exchange, not a bridged/wrapped/staked product, not a
// versioned pool). Protocols whose token already trades are kept apart in the Live view and are
// never mixed into the implied ranking.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelParams {
  base_multiple_high: number;
  base_multiple_low: number;
  tvl_low_usd: number;
  tvl_high_usd: number;
  growth_floor: number;
  growth_cap: number;
  growth_divisor: number;
  age_floor_days: number;
  age_cap_days: number;
  age_mult_low: number;
  age_mult_high: number;
  unknown_age_days: number;
}

export const MODEL: ModelParams = {
  base_multiple_high: 1.6,
  base_multiple_low: 0.22,
  tvl_low_usd: 5_000_000,
  tvl_high_usd: 10_000_000_000,
  growth_floor: -50,
  growth_cap: 150,
  growth_divisor: 300,
  age_floor_days: 30,
  age_cap_days: 1460,
  age_mult_low: 0.6,
  age_mult_high: 1.5,
  unknown_age_days: 365,
};

export const MODEL_VERSION = 'signal-1';
export const MAX_BOARD_ROWS = 400;
export const LIVE_ROWS = 40;

/** Category multipliers: launch-relevant sectors get more than infrastructure or screened products. */
export const CATEGORY_FACTORS: Record<string, number> = {
  'Lending': 1.18,
  'Uncollateralized Lending': 1.12,
  'CDP': 1.15,
  'CDP Manager': 1.12,
  'Collateral Markets': 1.16,
  'Dexs': 1.12,
  'Yield': 1.08,
  'Yield Aggregator': 1.06,
  'Leveraged Farming': 1.04,
  'Farm': 1.0,
  'Derivatives': 1.14,
  'Interest Rate Derivatives': 1.1,
  'Options Vault': 1.06,
  'Synthetics': 1.08,
  'Prediction Market': 1.06,
  'RWA': 1.22,
  'Indexes': 1.12,
  'Basis Trading': 1.1,
  'Anchor BTC': 1.08,
  'Decentralized BTC': 1.08,
  'Liquid Restaking': 1.2,
  'Restaking': 1.18,
  'Restaked BTC': 1.15,
  'Liquid Staking': 0.9,
  'Staking Pool': 0.92,
  'Risk Curators': 1.1,
  'Onchain Capital Allocator': 1.08,
  'Liquidity Manager': 1.02,
  'Governance Incentives': 0.95,
  'Chain': 1.3,
  'Payments': 1.15,
  'Privacy': 1.1,
  'Bridge': 0.8,
  'Canonical Bridge': 0.75,
  'Cross Chain Bridge': 0.8,
  'CEX': 0.55,
  'Stablecoin Wrapper': 0.85,
  'Dual-Token Stablecoin': 0.9,
  'Insurance': 0.95,
  'Launchpad': 1.0,
  'Token Locker': 0.8,
  'OTC Marketplace': 0.9,
  'Crypto Card Issuer': 0.85,
  'CeDeFi': 1.05,
};

export function categoryFactor(category: string | null | undefined): number {
  if (!category) return 1;
  return CATEGORY_FACTORS[category] ?? 1;
}

const DAY_MS = 86_400_000;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_NAME = /\b(wrapped|staked|staking)\b/i;
const SCREENED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);

/** Whole days from listedAt to asOf, clamped at zero; null when either day is missing or bad. */
export function ageDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const from = Date.parse(`${listedAt}T00:00:00Z`);
  const to = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.max(0, Math.floor((to - from) / DAY_MS));
}

/** True when DefiLlama's record carries no token: no gecko_id and no symbol. */
export function preToken(p: SnapshotProtocol): boolean {
  return !p.gecko_id && !p.symbol;
}

/** The watchlist's product screen: a real launch candidate, not an exchange or wrapped product. */
export function launchCandidate(p: SnapshotProtocol): boolean {
  return (
    preToken(p) &&
    p.category !== null &&
    !SCREENED_CATEGORIES.has(p.category) &&
    !EXCHANGE_PREFIX.test(p.name) &&
    !VERSIONED_NAME.test(p.name) &&
    !WRAPPED_NAME.test(p.name)
  );
}

export function baseMultiple(tvlUsd: number, model: ModelParams = MODEL): number {
  const clamped = Math.min(model.tvl_high_usd, Math.max(model.tvl_low_usd, tvlUsd));
  const span = Math.log10(model.tvl_high_usd / model.tvl_low_usd);
  const at = Math.log10(clamped / model.tvl_low_usd) / span;
  return model.base_multiple_high + (model.base_multiple_low - model.base_multiple_high) * at;
}

export function growthMultiple(change7d: number | null, model: ModelParams = MODEL): number {
  const raw = change7d === null || !Number.isFinite(change7d) ? 0 : change7d;
  const applied = Math.min(model.growth_cap, Math.max(model.growth_floor, raw));
  return 1 + applied / model.growth_divisor;
}

export function ageMultiple(age: number | null, model: ModelParams = MODEL): number {
  const days = age === null ? model.unknown_age_days : age;
  const span = model.age_cap_days - model.age_floor_days;
  const at = Math.min(1, Math.max(0, (days - model.age_floor_days) / span));
  return model.age_mult_low + (model.age_mult_high - model.age_mult_low) * at;
}

export interface ValueContext {
  asOf: string;
  model?: ModelParams;
}

export interface ValueBreakdown {
  implied_value_usd: number;
  tvl_usd: number;
  base_multiple: number;
  growth_pct: number;
  growth_multiplier: number;
  age_days: number | null;
  age_multiplier: number;
  category_multiplier: number;
  total_multiplier: number;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Every factor and the resulting whole-dollar implied value for one protocol. */
export function valueBreakdown(p: SnapshotProtocol, ctx: ValueContext): ValueBreakdown {
  const model = ctx.model ?? MODEL;
  const age = ageDays(p.listed_at, ctx.asOf);
  const rawGrowth = p.change_7d === null || !Number.isFinite(p.change_7d) ? 0 : p.change_7d;
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const base = baseMultiple(p.tvl_usd, model);
  const growth = growthMultiple(p.change_7d, model);
  const ageMult = ageMultiple(age, model);
  const catMult = categoryFactor(p.category);
  const total = base * growth * ageMult * catMult;
  return {
    implied_value_usd: Math.max(1, Math.round(p.tvl_usd * total)),
    tvl_usd: p.tvl_usd,
    base_multiple: round4(base),
    growth_pct: round4(growthPct),
    growth_multiplier: round4(growth),
    age_days: age,
    age_multiplier: round4(ageMult),
    category_multiplier: round4(catMult),
    total_multiplier: round4(total),
  };
}

/** The model's dollars for one protocol. */
export function valueOf(p: SnapshotProtocol, ctx: ValueContext): number {
  return valueBreakdown(p, ctx).implied_value_usd;
}

export interface BoardRow extends ValueBreakdown {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  symbol: string | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelParams;
  model_version: string;
  category_factors: Record<string, number>;
  watchlist_size: number;
  board_size: number;
  pre_token_size: number;
  screened_size: number;
  early_size: number;
  live_size: number;
  live_total: number;
  max_value_usd: number;
  rows: BoardRow[];
  live: LiveRow[];
}

export type FarmPlan = (p: SnapshotProtocol, value: ValueBreakdown) => string[];

/**
 * Rank launch candidates by implied value. Every watchlist slug is a floor: it is added even when
 * its value is low. The union is capped at MAX_BOARD_ROWS by swapping out the lowest non-watchlist
 * rows if a future snapshot has more candidates than the gate allows.
 */
export function buildBoard(snapshot: Snapshot, farmPlan: FarmPlan, model: ModelParams = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);
  const candidates = snapshot.protocols
    .filter(launchCandidate)
    .map((p) => ({ p, value: valueBreakdown(p, { asOf: snapshot.as_of, model }) }))
    .sort((a, b) => b.value.implied_value_usd - a.value.implied_value_usd || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));

  const chosen = new Map(candidates.slice(0, MAX_BOARD_ROWS).map((item) => [item.p.slug, item]));
  for (const slug of snapshot.watchlist) {
    if (chosen.has(slug)) continue;
    const p = index.get(slug);
    if (p === undefined || !launchCandidate(p)) continue;
    if (chosen.size >= MAX_BOARD_ROWS) {
      for (let i = candidates.length - 1; i >= 0; i--) {
        const item = candidates[i]!;
        if (!watch.has(item.p.slug) && chosen.has(item.p.slug)) {
          chosen.delete(item.p.slug);
          break;
        }
      }
    }
    chosen.set(slug, { p, value: valueBreakdown(p, { asOf: snapshot.as_of, model }) });
  }

  const ranked = [...chosen.values()].sort(
    (a, b) => b.value.implied_value_usd - a.value.implied_value_usd || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1),
  );

  return ranked.map((item, i) => ({
    rank: i + 1,
    slug: item.p.slug,
    name: item.p.name,
    category: item.p.category,
    chains: item.p.chains,
    change_7d: item.p.change_7d,
    mcap_usd: item.p.mcap_usd,
    listed_at: item.p.listed_at,
    token_status: 'pre-token',
    watchlist: watch.has(item.p.slug),
    farm_steps: farmPlan(item.p, item.value),
    ...item.value,
  }));
}

/** Live-token protocols, by market cap, shown apart from the implied ranking. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !preToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      symbol: p.symbol,
    }));
}

/** Everything the dashboard renders. */
export function buildRadar(snapshot: Snapshot, board: BoardRow[], model: ModelParams = MODEL): RadarData {
  const preTokenSize = snapshot.protocols.filter(preToken).length;
  const screenedSize = snapshot.protocols.filter((p) => preToken(p) && !launchCandidate(p)).length;
  const liveTotal = snapshot.protocols.length - preTokenSize;
  const watch = new Set(snapshot.watchlist);
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    category_factors: CATEGORY_FACTORS,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    pre_token_size: preTokenSize,
    screened_size: screenedSize,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    live_size: Math.min(LIVE_ROWS, liveTotal),
    live_total: liveTotal,
    max_value_usd: board[0]?.implied_value_usd ?? 0,
    rows: board,
    live: liveRows(snapshot),
  };
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** Parse and minimally validate the sealed snapshot. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string') throw new SnapshotError('snapshot has no as_of');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot has no source');
  if (typeof o.floor_usd !== 'number') throw new SnapshotError('snapshot has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot has no protocols');
  if (!Array.isArray(o.watchlist)) throw new SnapshotError('snapshot has no watchlist');
  const protocols = o.protocols.map((entry, i) => {
    if (typeof entry !== 'object' || entry === null) throw new SnapshotError(`protocols[${i}] is not an object`);
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Array.isArray(p.chains)) {
      throw new SnapshotError(`protocols[${i}] is missing slug, name, tvl_usd or chains`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: p.chains.filter((c): c is string => typeof c === 'string'),
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist.filter((s): s is string => typeof s === 'string'),
  };
}

/** The gate's board rules, checked before writing. Returns the first problem, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const values = new Set<number>();
  for (const row of board) {
    if (!slugs.has(row.slug)) return `unknown slug ${row.slug}`;
    if (seen.has(row.slug)) return `duplicate slug ${row.slug}`;
    seen.add(row.slug);
    if (!Number.isInteger(row.rank) || row.rank < 1) return `bad rank at ${row.slug}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1 || row.implied_value_usd > 1e14) return `bad value at ${row.slug}`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `farm_steps count at ${row.slug}`;
    for (const step of row.farm_steps) {
      const n = step.trim().length;
      if (n < 20 || n > 600) return `farm step length ${n} at ${row.slug}`;
    }
    values.add(row.implied_value_usd);
  }
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `ranks are not 1..N at ${board[i]!.slug}`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `values rise at ${board[i]!.slug}`;
  }
  if (values.size < 2) return 'every implied value is the same';
  const missing = snapshot.watchlist.filter((slug) => !seen.has(slug));
  if (missing.length > 0) return `watchlist missing ${missing.slice(0, 3).join(', ')}`;
  return null;
}
